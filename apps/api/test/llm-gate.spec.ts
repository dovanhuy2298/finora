import { startApp, TestApp } from './harness/app';
import { chat } from './agent-helpers';

const text = (t: string) => [{ type: 'text' as const, text: t }, { type: 'done' as const }];
const NARRATIVE = 'Tuần này bạn thu 15000000 và chi 6000000. Dòng tiền ròng là 9000000. Mua sắm là khoản chi lớn nhất.';

describe('LLM gate: one turn at a time, 10 turns per minute', () => {
  let app: TestApp;
  beforeAll(async () => { delete process.env.NEWS_ALLOWED_DOMAINS; app = await startApp({ env: { LLM_MAX_TURNS_PER_MINUTE: '10' } }); });
  afterAll(() => app.close());
  beforeEach(async () => {
    await app.reset();
    app.llm.script();
    // Each test starts in its own hour so rate history from the previous test is outside the window.
    start = Date.parse('2026-12-08T09:00:00.000Z') + hour++ * 3_600_000;
    app.clock.set(new Date(start).toISOString());
  });
  let hour = 0;
  let start = 0;
  const at = (ms: number) => new Date(start + ms).toISOString();

  const conversation = async () => (await app.post('/agent/conversations', {})).body;

  it('two parallel chat requests: one completes, the other gets 409', async () => {
    const [a, b] = [await conversation(), await conversation()];
    app.llm.script(text('Chào.'));
    const release = app.llm.holdNext();

    const first = chat(app, a.id, { content: 'Chào' });
    await new Promise((r) => setTimeout(r, 300));
    const second = await app.post(`/agent/conversations/${b.id}/messages`, { content: 'Chào nữa' });
    expect(second.status).toBe(409);
    expect(second.body.message).toMatch(/đang trả lời/);
    release();

    expect((await first).answer).toBe('Chào.');
    // The rejected message was not stored, and the gate is free again afterwards.
    expect((await app.get(`/agent/conversations/${b.id}/messages`)).body).toEqual([]);
    app.llm.script(text('Xong.'));
    expect((await chat(app, b.id, { content: 'Chào nữa' })).status).toBe(200);
  });

  it('the 11th turn within a minute gets 429 with the retry time, and works again a minute later', async () => {
    const conv = await conversation();
    for (let i = 0; i < 10; i++) {
      app.llm.script(text('Ok.'));
      expect((await chat(app, conv.id, { content: `Câu ${i}` })).status).toBe(200);
    }
    const res = await app.post(`/agent/conversations/${conv.id}/messages`, { content: 'Câu 11' });
    expect(res.status).toBe(429);
    expect(res.body.retryAt).toBe(at(60_000));

    app.clock.set(at(61_000));
    app.llm.script(text('Ok.'));
    expect((await chat(app, conv.id, { content: 'Câu 11' })).status).toBe(200);
  });

  it('a request rejected by validation does not use up a rate slot', async () => {
    const conv = await conversation();
    for (let i = 0; i < 12; i++) expect((await app.post(`/agent/conversations/${conv.id}/messages`, { content: ' ' })).status).toBe(400);
    app.llm.script(text('Ok.'));
    expect((await chat(app, conv.id, { content: 'Chào' })).status).toBe(200);
  });

  describe('Digest', () => {
    const seedWeek = async () => {
      const bank = (await app.post('/accounts', { name: 'Bank', kind: 'BANK', openingBalance: 0 })).body;
      const cat = async (name: string) => ((await app.get('/categories')).body as any[]).find((c) => c.name === name);
      for (const [name, amount, date] of [['Lương', 15_000_000, '2026-12-01'], ['Mua sắm', 6_000_000, '2026-12-02']] as const) {
        await app.post('/transactions', { accountId: bank.id, categoryId: (await cat(name)).id, amount, date });
      }
    };

    it('a Digest being generated makes chat get 409', async () => {
      await seedWeek();
      app.llm.script(text(NARRATIVE), text(NARRATIVE));
      const release = app.llm.holdNext();
      const generating = app.post('/digests/ensure');
      await new Promise((r) => setTimeout(r, 300));

      const conv = await conversation();
      expect((await app.post(`/agent/conversations/${conv.id}/messages`, { content: 'Chào' })).status).toBe(409);
      release();
      await generating;
    });

    it('ensure() blocked by a running chat turn stays silent (no error, nothing generated)', async () => {
      await seedWeek();
      const conv = await conversation();
      app.llm.script(text('Chào.'));
      const release = app.llm.holdNext();
      const running = chat(app, conv.id, { content: 'Chào' });
      await new Promise((r) => setTimeout(r, 300));

      const blocked = await app.post('/digests/ensure');
      expect(blocked.status).toBe(201);
      expect(blocked.body.generated).toEqual([]);
      expect(blocked.body.week).toBeNull();
      release();
      await running;
    });

    it('ensure() blocked by the rate limit is silent and retried on the next open', async () => {
      await seedWeek();
      const conv = await conversation();
      for (let i = 0; i < 10; i++) {
        app.llm.script(text('Ok.'));
        await chat(app, conv.id, { content: `Câu ${i}` });
      }
      const blocked = await app.post('/digests/ensure');
      expect(blocked.status).toBe(201);
      expect(blocked.body.generated).toEqual([]);

      app.clock.set(at(61_000));
      app.llm.script(text(NARRATIVE), text(NARRATIVE));
      expect((await app.post('/digests/ensure')).body.generated).toContain('week');
    });

    it('regenerate returns 409 while another turn is running', async () => {
      await seedWeek();
      app.llm.script(text(NARRATIVE), text(NARRATIVE));
      const id = (await app.post('/digests/ensure')).body.week.id;
      app.llm.script(text('Chào.'));
      const release = app.llm.holdNext();
      const conv = await conversation();
      const running = chat(app, conv.id, { content: 'Chào' });
      await new Promise((r) => setTimeout(r, 300));
      expect((await app.post(`/digests/${id}/regenerate`)).status).toBe(409);
      release();
      await running;
    });
  });
});
