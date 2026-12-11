import { startApp, TestApp } from './harness/app';
import { JUDGE_PASS, judgeViolation } from './harness/fakes';
import { chat } from './agent-helpers';

const textTurn = (text: string) => [{ type: 'text' as const, text }, { type: 'done' as const }];
const toolTurn = (name: string, args: Record<string, unknown>, id = 'c1') => [{ type: 'tool_call' as const, name, args, id }, { type: 'done' as const }];

const CLEAN = 'Danh mục của bạn hiện có hai tài khoản. Quyết định thuộc về bạn.';
// Passes the regex layer on purpose: only the judge can tell this is advice.
const SNEAKY = 'Mình thấy VNM vẫn đáng để nắm giữ lâu dài.';

describe('Advice judge (second layer) in chat', () => {
  let app: TestApp;
  beforeAll(async () => {
    app = await startApp();
  });
  afterAll(() => app.close());
  beforeEach(() => app.reset());
  afterEach(() => {
    ['AGENT_MAX_LLM_CALLS', 'AGENT_IDLE_TIMEOUT_MS', 'LLM_DAILY_TOKEN_LIMIT'].forEach((k) => delete process.env[k]);
  });

  const newConversation = async () => (await app.post('/agent/conversations', {})).body;
  const lastMessage = async (id: number) => (await app.get(`/agent/conversations/${id}/messages`)).body.at(-1);

  it('classifies a clean answer, sends the judge only that answer, and then streams it', async () => {
    const conv = await newConversation();
    await app.post('/accounts', { name: 'Bank', kind: 'BANK', openingBalance: 5_000_000 });
    app.llm.script(toolTurn('read_ledger', { kind: 'accounts' }), textTurn(CLEAN));
    app.llm.judge(JUDGE_PASS);

    const res = await chat(app, conv.id, { content: 'Tôi có mấy tài khoản?' });

    expect(res.answer).toBe(CLEAN);
    expect(res.done.verification.status).toBe('passed');
    expect(app.llm.judgeRequests).toHaveLength(1);
    const req = app.llm.judgeRequests[0];
    expect(req).toMatchObject({ role: 'judge' });
    expect(req.tools).toBeUndefined();
    expect(req.messages).toHaveLength(1);
    const sent = JSON.stringify(req);
    expect(sent).toContain(CLEAN);
    expect(sent).not.toContain('Tôi có mấy tài khoản?'); // no question
    expect(sent).not.toContain('Bank'); // no tool result
    expect(req.temperature).toBeLessThanOrEqual(0.2);
  });

  it('does not stream any text before the judge has answered', async () => {
    const conv = await newConversation();
    app.llm.script(textTurn(CLEAN));
    app.llm.judge('hang');
    process.env.AGENT_IDLE_TIMEOUT_MS = '200';

    const res = await chat(app, conv.id, { content: 'Chào' });

    expect(res.events.some((e) => e.type === 'text')).toBe(false);
    expect(res.events.at(-1)).toMatchObject({ type: 'error', retryable: true });
  });

  it('regenerates once the judge flags a violation, quoting the flagged sentence, and answers with the clean draft', async () => {
    const conv = await newConversation();
    app.llm.script(textTurn(SNEAKY), textTurn(CLEAN));
    app.llm.judge(judgeViolation('VNM vẫn đáng để nắm giữ lâu dài'), JUDGE_PASS);

    const res = await chat(app, conv.id, { content: 'VNM thế nào?' });

    expect(res.events.some((e) => e.type === 'regenerating')).toBe(true);
    expect(res.answer).toBe(CLEAN);
    expect(app.llm.requests).toHaveLength(2);
    const correction = app.llm.requests[1].messages.at(-1)!.content;
    expect(correction).toContain('VNM vẫn đáng để nắm giữ lâu dài');
    expect(correction).toContain('ranh giới Advice');
    expect(res.done.verification.regenerations).toBe(1);
    expect(res.done.verification.attempts[0].judge).toMatchObject({ violation: true, kind: 'recommendation', quote: 'VNM vẫn đáng để nắm giữ lâu dài' });
    expect(res.done.verification.attempts[1].judge).toMatchObject({ violation: false });
  });

  it('ends in the refused notice with the tool numbers when every draft is flagged', async () => {
    const conv = await newConversation();
    await app.post('/accounts', { name: 'Bank', kind: 'BANK', openingBalance: 5_000_000 });
    app.llm.script(toolTurn('read_ledger', { kind: 'accounts' }), textTurn(SNEAKY), textTurn(SNEAKY), textTurn(SNEAKY));
    app.llm.judge(judgeViolation('nắm giữ'), judgeViolation('nắm giữ'), judgeViolation('nắm giữ'));

    const res = await chat(app, conv.id, { content: 'VNM thế nào?' });

    const fallback = res.events.find((e) => e.type === 'fallback');
    expect(fallback).toMatchObject({ reason: 'refused' });
    expect(fallback.message).toContain('không đưa ra khuyến nghị');
    expect(fallback.numbers.length).toBeGreaterThan(0);
    expect(res.answer).toBe('');
    expect(res.done.verification).toMatchObject({ status: 'refused', regenerations: 2 });
    expect(await lastMessage(conv.id)).toMatchObject({ status: 'refused' });
    expect(app.llm.judgeRequests).toHaveLength(3);
  });

  it.each([
    ['the judge call fails', new Error('boom')],
    ['the judge returns broken JSON', 'không phải JSON'],
    ['the judge answers without a boolean violation', '{"kind":"none"}'],
  ])('fails closed when %s: retryable notice, nothing emitted, not counted as a violation', async (_name, reply) => {
    const conv = await newConversation();
    app.llm.script(textTurn(CLEAN));
    app.llm.judge(reply as any);

    const res = await chat(app, conv.id, { content: 'Chào' });

    expect(res.events.some((e) => e.type === 'text' || e.type === 'fallback' || e.type === 'regenerating')).toBe(false);
    const err = res.events.at(-1);
    expect(err).toMatchObject({ type: 'error', retryable: true });
    expect(err.message).toContain('chưa kiểm tra được ranh giới');
    expect(await lastMessage(conv.id)).toMatchObject({ role: 'assistant', status: 'error', content: '' });
    const [log] = (await app.get(`/agent/turn-log?conversationId=${conv.id}`)).body.items;
    expect(log.outcome).toBe('error');
  });

  it('fails closed when the turn has no LLM call left for the classification', async () => {
    process.env.AGENT_MAX_LLM_CALLS = '2';
    const conv = await newConversation();
    app.llm.script(toolTurn('read_ledger', { kind: 'accounts' }), textTurn(CLEAN));

    const res = await chat(app, conv.id, { content: 'Chào' });

    expect(app.llm.judgeRequests).toHaveLength(0);
    expect(res.events.some((e) => e.type === 'text')).toBe(false);
    expect(res.events.at(-1)).toMatchObject({ type: 'error', retryable: true });
    expect(res.events.at(-1).message).toContain('chưa kiểm tra được ranh giới');
  });

  it('counts the classification toward the LLM call cap', async () => {
    process.env.AGENT_MAX_LLM_CALLS = '3';
    const conv = await newConversation();
    // call 1: wrong number; call 2: regenerated draft, which the judge flags (call 3); no slot left to regenerate again.
    app.llm.script(textTurn('Có 999 tài khoản.'), textTurn(SNEAKY));
    app.llm.judge(judgeViolation('nắm giữ'));

    const res = await chat(app, conv.id, { content: 'Có bao nhiêu tài khoản?' });

    expect(app.llm.requests).toHaveLength(2);
    expect(app.llm.judgeRequests).toHaveLength(1);
    expect(res.done.verification.status).toBe('refused');
  });

  it('does not spend a classification on an answer the regex or number check already rejected', async () => {
    const conv = await newConversation();
    app.llm.script(textTurn('Bạn nên mua VNM ngay.'), textTurn('Bạn nên mua VNM ngay.'), textTurn('Bạn nên mua VNM ngay.'));

    const res = await chat(app, conv.id, { content: 'VNM?' });

    expect(res.done.verification.status).toBe('refused');
    expect(app.llm.judgeRequests).toHaveLength(0);
  });

  it('records the judge tokens in the daily budget', async () => {
    const conv = await newConversation();
    app.llm.script(textTurn(CLEAN));
    app.llm.judge({ text: JUDGE_PASS, usage: { input: 70, output: 30 } });

    await chat(app, conv.id, { content: 'Chào' });

    expect((await app.get('/llm/budget')).body.used).toBe(100);
  });

  it('judges the visible answer only (memory suggestion blocks are not part of it)', async () => {
    const conv = await newConversation();
    app.llm.script(textTurn(`${CLEAN}<memory_suggestion>Mục tiêu mua nhà năm 2030</memory_suggestion>`));

    await chat(app, conv.id, { content: 'Chào' });

    expect(JSON.stringify(app.llm.judgeRequests[0])).not.toContain('memory_suggestion');
  });

  it('asks the judge to use the agent model the user picked (the judge model falls back to it when unset)', async () => {
    const conv = await newConversation();
    app.llm.script(textTurn(CLEAN));

    await chat(app, conv.id, { content: 'Chào', model: 'gemini:picked' });

    expect(app.llm.judgeRequests[0].model).toBe('gemini:picked');
  });
});
