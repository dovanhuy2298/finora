import { startApp, TestApp } from './harness/app';
import { chat } from './agent-helpers';

const toolTurn = (name: string, args: Record<string, unknown>, id = 'c1') => [{ type: 'tool_call' as const, name, args, id }, { type: 'done' as const }];
const textTurn = (text: string) => [{ type: 'text' as const, text }, { type: 'done' as const }];

const ENV_KEYS = ['AGENT_MAX_LLM_CALLS', 'AGENT_MAX_TOOLS_PER_ROUND', 'AGENT_TURN_TIMEOUT_MS', 'AGENT_IDLE_TIMEOUT_MS', 'AGENT_MAX_MESSAGE_CHARS', 'AGENT_TOOL_RESULT_MAX_CHARS'];

describe('Agent per-turn caps and size caps', () => {
  let app: TestApp;
  beforeAll(async () => {
    app = await startApp();
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(() => app.reset());
  afterEach(() => {
    ENV_KEYS.forEach((k) => delete process.env[k]);
    delete (app.llm as any).stream; // drop a per-test stream override, back to the scripted prototype method
  });

  const newConversation = async () => (await app.post('/agent/conversations', {})).body;

  describe('LLM call cap', () => {
    it('stops the turn at the 8th LLM call when the model keeps calling tools, with a retryable error naming the cap', async () => {
      const conv = await newConversation();
      app.llm.script(...Array.from({ length: 12 }, (_, i) => toolTurn('read_ledger', { kind: 'accounts' }, `c${i}`)));

      const res = await chat(app, conv.id, { content: 'Liệt kê' });

      expect(app.llm.calls).toBe(8);
      const err = res.events.at(-1);
      expect(err).toEqual(expect.objectContaining({ type: 'error', retryable: true }));
      expect(err.message).toContain('8');
      const saved = (await app.get(`/agent/conversations/${conv.id}/messages`)).body.at(-1);
      expect(saved).toEqual(expect.objectContaining({ status: 'error', content: '' }));
    });

    it('counts regenerations toward the same cap instead of restarting it', async () => {
      process.env.AGENT_MAX_LLM_CALLS = '4';
      const conv = await newConversation();
      app.llm.script(
        toolTurn('read_ledger', { kind: 'accounts' }, 'a'), toolTurn('read_ledger', { kind: 'accounts' }, 'b'),
        textTurn('Có 999 tài khoản.'), toolTurn('read_ledger', { kind: 'accounts' }, 'c'), textTurn('Có 999 tài khoản.'), textTurn('Có 999 tài khoản.'),
      );
      const res = await chat(app, conv.id, { content: 'Có bao nhiêu tài khoản?' });
      expect(app.llm.calls).toBeLessThanOrEqual(4);
      expect(res.events.at(-1)).toEqual(expect.objectContaining({ type: 'done' }));
    });

    it('keeps a slot for the classification call: near the cap it stops regenerating and falls back to unverified', async () => {
      const conv = await newConversation();
      // 6 tool rounds + a wrong answer = 7 calls; a regeneration would leave no slot for the classifier.
      app.llm.script(
        ...Array.from({ length: 6 }, (_, i) => toolTurn('read_ledger', { kind: 'accounts' }, `c${i}`)),
        textTurn('Có 999 tài khoản.'), textTurn('Có 999 tài khoản.'),
      );
      const res = await chat(app, conv.id, { content: 'Có bao nhiêu tài khoản?' });
      expect(app.llm.calls).toBe(7);
      expect(res.done.verification.status).toBe('unverified');
    });
  });

  describe('tool commands per round', () => {
    it('runs only 4 of 5 commands requested in one round', async () => {
      const conv = await newConversation();
      const five = Array.from({ length: 5 }, (_, i) => ({ type: 'tool_call' as const, name: 'read_ledger', args: { kind: 'accounts' }, id: `t${i}` }));
      app.llm.script([...five, { type: 'done' as const }], textTurn('Xong.'));

      const res = await chat(app, conv.id, { content: 'Đọc năm lần' });

      expect(res.events.filter((e) => e.type === 'tool_call')).toHaveLength(4);
      expect(res.events.filter((e) => e.type === 'tool_result')).toHaveLength(4);
      expect(app.llm.requests[1].messages.filter((m) => m.role === 'tool')).toHaveLength(4);
      expect(res.done).toBeDefined();
    });
  });

  describe('time caps', () => {
    it('cuts the stream when no new token arrives within the idle window', async () => {
      process.env.AGENT_IDLE_TIMEOUT_MS = '150';
      const conv = await newConversation();
      app.llm.stream = async function* () {
        yield { type: 'text' as const, text: 'Đang nghĩ' };
        await new Promise(() => undefined);
      };
      const res = await chat(app, conv.id, { content: 'Chào' });
      const err = res.events.at(-1);
      expect(err).toEqual(expect.objectContaining({ type: 'error', retryable: true }));
      expect(err.message).toContain('giây');
      const saved = (await app.get(`/agent/conversations/${conv.id}/messages`)).body.at(-1);
      expect(saved.content).toBe('');
    });

    it('cuts the turn at the overall time cap even while tokens keep arriving', async () => {
      process.env.AGENT_TURN_TIMEOUT_MS = '300';
      const conv = await newConversation();
      app.llm.stream = async function* () {
        for (;;) {
          await new Promise((r) => setTimeout(r, 40));
          yield { type: 'text' as const, text: 'x' };
        }
      };
      const res = await chat(app, conv.id, { content: 'Chào' });
      expect(res.events.at(-1)).toEqual(expect.objectContaining({ type: 'error', retryable: true }));
    });
  });

  describe('size caps', () => {
    it('rejects a message over 4,000 characters with a Vietnamese 400 and accepts exactly 4,000', async () => {
      const conv = await newConversation();
      const bad = await app.post(`/agent/conversations/${conv.id}/messages`, { content: 'a'.repeat(4001) });
      expect(bad.status).toBe(400);
      expect(JSON.stringify(bad.body)).toContain('4.000');
      expect((await app.get(`/agent/conversations/${conv.id}/messages`)).body).toEqual([]);

      app.llm.script(textTurn('Ok.'));
      expect((await chat(app, conv.id, { content: 'a'.repeat(4000) })).status).toBe(200);
    });

    it('cuts a large tool result by rows, marks truncated, and treats figures from the cut part as unverified', async () => {
      process.env.AGENT_TOOL_RESULT_MAX_CHARS = '1500';
      const conv = await newConversation();
      for (let i = 1; i <= 15; i++) await app.post('/accounts', { name: `Tài khoản số ${i}`, kind: 'BANK', openingBalance: i === 15 ? 7654321 : i * 1000 });

      app.llm.script(toolTurn('read_ledger', { kind: 'accounts' }), ...Array.from({ length: 3 }, () => textTurn('Tài khoản cuối có 7654321 đồng.')));
      const res = await chat(app, conv.id, { content: 'Tài khoản cuối có bao nhiêu?' });

      const seen = app.llm.requests[1].messages.find((m) => m.role === 'tool')!.content;
      expect(seen.length).toBeLessThan(2500);
      expect(seen).toContain('"truncated":true');
      expect(seen).not.toContain('7654321');
      expect(res.done.verification.status).toBe('unverified');
    });

    it('leaves a result under the cap untouched', async () => {
      const conv = await newConversation();
      await app.post('/accounts', { name: 'Ví', kind: 'BANK', openingBalance: 1500000 });
      app.llm.script(toolTurn('read_ledger', { kind: 'accounts' }), textTurn('Ví có 1500000 đồng.'));
      const res = await chat(app, conv.id, { content: 'Ví?' });
      expect(res.done.verification.status).toBe('passed');
      expect(app.llm.requests[1].messages.find((m) => m.role === 'tool')!.content).toContain('"truncated":false');
    });
  });
});
