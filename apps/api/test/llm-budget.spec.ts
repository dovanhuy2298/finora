import { startApp, TestApp } from './harness/app';
import { chat } from './agent-helpers';

const used = (input: number, output: number, t = 'Ok.') => [{ type: 'text' as const, text: t }, { type: 'done' as const, usage: { input, output } }];
const plain = (t: string) => [{ type: 'text' as const, text: t }, { type: 'done' as const }];
const NARRATIVE = 'Tuần này bạn thu 15000000 và chi 6000000. Dòng tiền ròng là 9000000. Mua sắm là khoản chi lớn nhất.';
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

// 05:00 UTC = 12:00 in Vietnam (UTC+7); 17:30 UTC is 00:30 the next Vietnam day.
const NOON_VN = '2026-12-10T05:00:00.000Z';
const AFTER_MIDNIGHT_VN = '2026-12-10T17:30:00.000Z';

async function seedIncome(app: TestApp) {
  const bank = (await app.post('/accounts', { name: 'Bank', kind: 'BANK', openingBalance: 0 })).body;
  const cat = ((await app.get('/categories')).body as any[]).find((c) => c.name === 'Lương');
  await app.post('/transactions', { accountId: bank.id, categoryId: cat.id, amount: 15_000_000, date: '2026-12-01' });
  return bank;
}

describe('Daily token budget', () => {
  let app: TestApp;
  beforeAll(async () => { app = await startApp({ env: { LLM_DAILY_TOKEN_LIMIT: '1000' } }); });
  afterAll(() => app.close());
  beforeEach(async () => { await app.reset(); app.llm.script(); app.clock.set(NOON_VN); });

  const conversation = async () => (await app.post('/agent/conversations', {})).body;
  const budget = async () => (await app.get('/llm/budget')).body;

  it('reports used, limit and a warning flag from 80%', async () => {
    expect(await budget()).toMatchObject({ day: '2026-12-10', used: 0, limit: 1000, warning: false, blocked: false });
    const conv = await conversation();
    app.llm.script(used(700, 50));
    await chat(app, conv.id, { content: 'Chào' });
    expect(await budget()).toMatchObject({ used: 750, warning: false, blocked: false });
    app.llm.script(used(40, 10));
    await chat(app, conv.id, { content: 'Chào nữa' });
    expect(await budget()).toMatchObject({ used: 800, warning: true, blocked: false });
  });

  it('at 100% a new chat turn gets 429 with the retry time, and it works again after 00:00 Vietnam time', async () => {
    const conv = await conversation();
    app.llm.script(used(900, 100));
    await chat(app, conv.id, { content: 'Chào' });
    expect(await budget()).toMatchObject({ used: 1000, blocked: true });

    const res = await app.post(`/agent/conversations/${conv.id}/messages`, { content: 'Chào nữa' });
    expect(res.status).toBe(429);
    expect(res.body.code).toBe('daily_budget_exhausted');
    expect(res.body.retryAt).toBe('2026-12-10T17:00:00.000Z');
    expect(((await app.get(`/agent/conversations/${conv.id}/messages`)).body as any[]).filter((m) => m.role === 'user')).toHaveLength(1);

    app.clock.set(AFTER_MIDNIGHT_VN);
    expect(await budget()).toMatchObject({ day: '2026-12-11', used: 0, blocked: false });
    app.llm.script(used(10, 10));
    expect((await chat(app, conv.id, { content: 'Chào nữa' })).status).toBe(200);
  });

  it('Import shares the budget: blocked at 100%', async () => {
    const conv = await conversation();
    app.llm.script(used(900, 100));
    await chat(app, conv.id, { content: 'Chào' });
    const bank = (await app.post('/accounts', { name: 'Bank', kind: 'BANK', openingBalance: 0 })).body;
    const res = await app.post('/imports', { accountId: bank.id, filename: 'bill.png', contentBase64: PNG });
    expect(res.status).toBe(429);
    expect(res.body.code).toBe('daily_budget_exhausted');
  });

  it('Digest ensure() stays silent when the budget is gone, and generates the next day', async () => {
    await seedIncome(app);
    const conv = await conversation();
    app.llm.script(used(900, 100));
    await chat(app, conv.id, { content: 'Chào' });

    const blocked = await app.post('/digests/ensure');
    expect(blocked.status).toBe(201);
    expect(blocked.body.generated).toEqual([]);
    expect(blocked.body.week).toBeNull();
    expect(app.llm.calls).toBe(1);

    app.clock.set(AFTER_MIDNIGHT_VN);
    app.llm.script(used(5, 5, NARRATIVE), used(5, 5, NARRATIVE));
    const next = await app.post('/digests/ensure');
    expect(next.body.generated).toContain('week');
  });
});

describe('Digest regeneration limit', () => {
  let app: TestApp;
  beforeAll(async () => { app = await startApp(); });
  afterAll(() => app.close());

  it('allows 3 regenerations per Digest per day; the 4th gets 429 with the retry time', async () => {
    await app.reset();
    app.clock.set(NOON_VN);
    await seedIncome(app);
    app.llm.script(plain(NARRATIVE), plain(NARRATIVE));
    const week = (await app.post('/digests/ensure')).body.week;

    for (let i = 0; i < 3; i++) {
      app.llm.script(plain(NARRATIVE));
      expect((await app.post(`/digests/${week.id}/regenerate`)).status).toBe(201);
    }
    app.llm.script(plain(NARRATIVE));
    const fourth = await app.post(`/digests/${week.id}/regenerate`);
    expect(fourth.status).toBe(429);
    expect(fourth.body.retryAt).toBe('2026-12-10T17:00:00.000Z');
    expect(app.llm.calls).toBe(0);

    app.clock.set(AFTER_MIDNIGHT_VN);
    app.llm.script(plain(NARRATIVE));
    expect((await app.post(`/digests/${week.id}/regenerate`)).status).toBe(201);
  });
});
