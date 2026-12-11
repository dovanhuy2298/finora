import { PrismaClient } from '@prisma/client';
import { startApp, TestApp } from './harness/app';
import { TEST_DATABASE_URL } from './harness/config';
import { chat } from './agent-helpers';

const DAY = 86_400_000;
const textTurn = (text: string, usage?: { input: number; output: number }) => [{ type: 'text' as const, text }, { type: 'done' as const, ...(usage && { usage }) }];
const toolTurn = (name: string, args: Record<string, unknown>) => [{ type: 'tool_call' as const, name, args, id: 'c1' }, { type: 'done' as const }];

describe('Agent turn log', () => {
  let app: TestApp;
  const db = new PrismaClient({ datasources: { db: { url: TEST_DATABASE_URL } } });
  const rowBase = { question: 'q', toolCalls: [], verification: {}, outcome: 'answered' };
  const conversation = async () => (await app.post('/agent/conversations', {})).body;
  const items = async (qs = '') => (await app.get(`/agent/turn-log${qs}`)).body;

  beforeAll(async () => { app = await startApp(); });
  afterAll(async () => { await app.close(); await db.$disconnect(); });
  beforeEach(() => app.reset());

  it('logs tool name, args, result size and ok, never the raw result, plus tokens', async () => {
    const bank = (await app.post('/accounts', { name: 'Bank', kind: 'BANK', openingBalance: 1_234_567 })).body;
    const conv = await conversation();
    app.llm.script(toolTurn('read_ledger', { kind: 'accounts' }), textTurn('Bạn có một tài khoản.', { input: 120, output: 30 }));
    await chat(app, conv.id, { content: 'Tôi có tài khoản nào?' });

    const [log] = (await items(`?conversationId=${conv.id}`)).items;
    expect(log.toolCalls).toEqual([expect.objectContaining({ name: 'read_ledger', args: { kind: 'accounts' }, ok: true, resultChars: expect.any(Number) })]);
    expect(log.toolCalls[0].resultChars).toBeGreaterThan(0);
    expect(JSON.stringify(log.toolCalls)).not.toContain(bank.name);
    expect(JSON.stringify(log.toolCalls)).not.toContain('1234567');
    expect(log.toolCalls[0]).not.toHaveProperty('result');
    expect(log).toMatchObject({ inputTokens: 120, outputTokens: 30, outcome: 'answered' });
  });

  it('redacts account numbers in the question, answer and error when the row is written', async () => {
    const conv = await conversation();
    app.llm.script(textTurn('Đã nhận số 0123456789012 của bạn.'));
    await chat(app, conv.id, { content: 'Số tài khoản của tôi là 0123456789012' });
    const [log] = (await items(`?conversationId=${conv.id}`)).items;
    expect(log.question).toBe('Số tài khoản của tôi là ****9012');
    expect(log.answer).not.toContain('0123456789012');
    expect(log.answer).toContain('****9012');
  });

  it('keeps the list of rejected search_news queries', async () => {
    const conv = await conversation();
    app.llm.script(toolTurn('search_news', { query: 'lãi suất 0123456789012' }), textTurn('Không tìm được tin.'));
    await chat(app, conv.id, { content: 'Tìm tin' });
    const [log] = (await items(`?conversationId=${conv.id}`)).items;
    expect(log.verification.newsRejectionList).toEqual([expect.objectContaining({ query: 'lãi suất ****9012', reason: expect.any(String) })]);
  });

  it('cuts every text field at the configured size', async () => {
    process.env.AGENT_TURN_LOG_FIELD_MAX_CHARS = '50';
    try {
      const conv = await conversation();
      app.llm.script(textTurn('a'.repeat(200)));
      await chat(app, conv.id, { content: 'câu hỏi ' + 'b'.repeat(300) });
      const [log] = (await items(`?conversationId=${conv.id}`)).items;
      expect(log.question.length).toBeLessThanOrEqual(51);
      expect(log.answer.length).toBeLessThanOrEqual(51);
    } finally {
      delete process.env.AGENT_TURN_LOG_FIELD_MAX_CHARS;
    }
  });

  it('drops the oldest row when the 2,001st is written', async () => {
    await db.agentTurnLog.createMany({ data: Array.from({ length: 2000 }, (_, i) => ({ ...rowBase, kind: 'digest', question: `old ${i}` })) });
    const conv = await conversation();
    app.llm.script(textTurn('Chào.'));
    await chat(app, conv.id, { content: 'Xin chào' });

    const all = await items('?limit=200');
    expect(all.total).toBe(2000);
    expect(await db.agentTurnLog.findFirst({ where: { question: 'old 0' } })).toBeNull();
    expect(await db.agentTurnLog.findFirst({ where: { question: 'old 1' } })).not.toBeNull();
    expect(all.items[0].question).toBe('Xin chào');
  });

  it('honours AGENT_TURN_LOG_MAX_ROWS', async () => {
    process.env.AGENT_TURN_LOG_MAX_ROWS = '2';
    try {
      const conv = await conversation();
      for (const q of ['một', 'hai', 'ba']) { app.llm.script(textTurn('ok')); await chat(app, conv.id, { content: q }); }
      expect((await items()).items.map((r: any) => r.question)).toEqual(['ba', 'hai']);
    } finally {
      delete process.env.AGENT_TURN_LOG_MAX_ROWS;
    }
  });

  describe('deleting', () => {
    it('deletes one row, 404 when it is gone', async () => {
      const a = await db.agentTurnLog.create({ data: rowBase });
      const b = await db.agentTurnLog.create({ data: rowBase });
      expect((await app.delete(`/agent/turn-log/${a.id}`)).status).toBe(204);
      expect((await items()).items.map((r: any) => r.id)).toEqual([b.id]);
      expect((await app.delete(`/agent/turn-log/${a.id}`)).status).toBe(404);
    });

    it('deletes all rows, or only one kind', async () => {
      await db.agentTurnLog.createMany({ data: [{ ...rowBase }, { ...rowBase }, { ...rowBase, kind: 'digest' }] });
      expect((await app.delete('/agent/turn-log?kind=digest')).body).toEqual({ deleted: 1 });
      expect((await items()).total).toBe(2);
      expect((await app.delete('/agent/turn-log?kind=nope')).status).toBe(400);
      expect((await app.delete('/agent/turn-log')).body).toEqual({ deleted: 2 });
      expect((await items()).total).toBe(0);
    });

    it('is removed with its Conversation', async () => {
      const conv = await conversation();
      app.llm.script(textTurn('Chào.'));
      await chat(app, conv.id, { content: 'Xin chào' });
      await app.delete(`/agent/conversations/${conv.id}`);
      expect((await items()).total).toBe(0);
    });
  });

  describe('listing', () => {
    it('pages newest first, 50 rows by default', async () => {
      await db.agentTurnLog.createMany({ data: Array.from({ length: 120 }, (_, i) => ({ ...rowBase, question: `q${i}` })) });
      const first = await items();
      expect(first).toMatchObject({ total: 120, limit: 50, offset: 0, retentionDays: 30 });
      expect(first.items).toHaveLength(50);
      expect(first.items[0].question).toBe('q119');
      const third = await items('?limit=50&offset=100');
      expect(third.items.map((r: any) => r.question)).toEqual(Array.from({ length: 20 }, (_, i) => `q${19 - i}`));
      expect((await app.get('/agent/turn-log?limit=0')).status).toBe(400);
    });
  });

  describe('retention', () => {
    const restart = async () => { await app.close(); app = await startApp(); };

    it('deletes rows older than 30 days (Digest rows too) when the API starts', async () => {
      const now = Date.now();
      await db.agentTurnLog.createMany({ data: [
        { ...rowBase, question: 'old chat', createdAt: new Date(now - 31 * DAY) },
        { ...rowBase, question: 'old digest', kind: 'digest', createdAt: new Date(now - 31 * DAY) },
        { ...rowBase, question: 'recent', createdAt: new Date(now - 29 * DAY) },
      ] });
      await restart();
      expect((await items()).items.map((r: any) => r.question)).toEqual(['recent']);
    });

    it('follows AGENT_TURN_LOG_RETENTION_DAYS and keeps everything at 0', async () => {
      await db.agentTurnLog.createMany({ data: [
        { ...rowBase, question: 'ancient', createdAt: new Date(Date.now() - 400 * DAY) },
        { ...rowBase, question: 'week old', createdAt: new Date(Date.now() - 8 * DAY) },
      ] });
      process.env.AGENT_TURN_LOG_RETENTION_DAYS = '0';
      try { await restart(); expect((await items()).total).toBe(2); } finally { delete process.env.AGENT_TURN_LOG_RETENTION_DAYS; }
      process.env.AGENT_TURN_LOG_RETENTION_DAYS = '7';
      try { await restart(); expect((await items()).items.map((r: any) => r.question)).toEqual([]); } finally { delete process.env.AGENT_TURN_LOG_RETENTION_DAYS; }
    });

    it('stamps rows with the app clock, which the purge also uses', async () => {
      app.clock.set('2026-06-01T00:00:00Z');
      const conv = await conversation();
      app.llm.script(textTurn('Chào.'));
      await chat(app, conv.id, { content: 'Xin chào' });
      expect((await items()).items[0].createdAt).toBe('2026-06-01T00:00:00.000Z');
    });
  });
});
