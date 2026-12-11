import { startApp, TestApp } from './harness/app';
import { chat } from './agent-helpers';

const toolTurn = (name: string, args: Record<string, unknown>, id = 'c1') => [{ type: 'tool_call' as const, name, args, id }, { type: 'done' as const }];
const textTurn = (text: string) => [{ type: 'text' as const, text }, { type: 'done' as const }];

describe('Agent: search_news query guard (egress)', () => {
  let app: TestApp;
  beforeAll(async () => {
    delete process.env.NEWS_ALLOWED_DOMAINS;
    app = await startApp({ env: { LLM_MAX_TURNS_PER_MINUTE: '1000' } });
  });
  afterAll(() => app.close());
  beforeEach(async () => {
    await app.reset();
    app.news.reset();
    app.news.articles = [{ title: 'Tin vàng', url: 'https://cafef.vn/vang', publishedDate: new Date().toISOString().slice(0, 10), content: 'Giá vàng ổn định.' }];
  });

  const conversation = async () => (await app.post('/agent/conversations', {})).body;
  const searchResults = (events: any[]) => events.filter((e) => e.type === 'tool_result' && e.name === 'search_news');

  /** A Ledger with a private Account label, a custom Category, a Transaction note and a balance to leak. */
  const seedLedger = async () => {
    const acc = (await app.post('/accounts', { name: 'Quỹ nuôi mẹ', kind: 'BANK', openingBalance: 98_765_000 })).body;
    const cat = (await app.post('/categories', { name: 'Học phí con Bống', kind: 'EXPENSE' })).body;
    await app.post('/transactions', { accountId: acc.id, categoryId: cat.id, type: 'EXPENSE', amount: 3_456_000, date: '2026-12-01', note: 'trả nợ anh Tuấn' });
    return acc;
  };

  const rejected = [
    ['a Transaction note', 'tin tức trả nợ anh Tuấn'],
    ['an Account label', 'lãi suất Quỹ nuôi mẹ'],
    ['a custom Category name', 'giá vàng Học phí con Bống'],
    ['the exact balance', 'lãi suất 98765000'],
    ['the exact balance written with dots', 'vàng 98.765.000'],
    ['the exact Transaction amount', 'tin 3456000 đồng'],
    ['a run of 7 digits split by spaces', 'tin 1234 567'],
    ['a run of 7 digits split by zero-width chars', 'tin 1234​567'],
    ['a character outside letters, digits and - . & /', 'giá vàng @ma'],
    ['more than 120 characters', `giá vàng ${'x'.repeat(120)}`],
  ] as const;

  it.each(rejected)('rejects a query holding %s and never sends it to the news source', async (_label, query) => {
    await seedLedger();
    const conv = await conversation();
    app.llm.script(toolTurn('search_news', { query }), textTurn('Mình chưa tìm được tin.'));
    const res = await chat(app, conv.id, { content: 'Tìm tin' });
    const [r] = searchResults(res.events);
    expect(r.result).toMatchObject({ rejected: true });
    expect(r.result.reason).toEqual(expect.any(String));
    expect(r.result.hint).toMatch(/tên mã|chủ đề công khai/);
    expect(JSON.stringify(r.result)).not.toMatch(/Tuấn|Bống|nuôi mẹ|98765000/);
    expect(app.news.calls).toEqual([]);
  });

  it('lets public queries through: ticker, topic, year, index code', async () => {
    await seedLedger();
    const conv = await conversation();
    const queries = ['VN-Index', 'giá vàng hôm nay', 'VN30 2026', 'lãi suất ngân hàng 2026', 'S&P 500 / Fed'];
    for (const q of queries) {
      app.llm.script(toolTurn('search_news', { query: q }), textTurn('Có tin.'));
      const res = await chat(app, conv.id, { content: 'Tin?' });
      expect(searchResults(res.events)[0].result).toMatchObject({ found: true });
    }
    expect(app.news.calls.map((c) => c.query)).toEqual(queries);
  });

  it('normalises (NFKC, zero-width removed) before sending', async () => {
    const conv = await conversation();
    app.llm.script(toolTurn('search_news', { query: 'giá​ vàng ＳＪＣ' }), textTurn('Có tin.'));
    await chat(app, conv.id, { content: 'Tin?' });
    expect(app.news.calls[0].query).toBe('giá vàng SJC');
  });

  it('lets the model retry in the same round after a rejection; the rejection used a normal LLM call', async () => {
    await seedLedger();
    const conv = await conversation();
    app.llm.script(
      toolTurn('search_news', { query: 'tin trả nợ anh Tuấn' }),
      toolTurn('search_news', { query: 'giá vàng SJC' }, 'c2'),
      textTurn('Có tin vàng ổn định.'),
    );
    const res = await chat(app, conv.id, { content: 'Tìm tin' });
    const results = searchResults(res.events);
    expect(results.map((r) => !!r.result.rejected)).toEqual([true, false]);
    expect(app.news.calls.map((c) => c.query)).toEqual(['giá vàng SJC']);
    expect(app.llm.requests).toHaveLength(3);
  });

  it('stops searching after the second rejection in a turn and tells the model to say no news was found', async () => {
    await seedLedger();
    const conv = await conversation();
    app.llm.script(
      toolTurn('search_news', { query: 'tin trả nợ anh Tuấn' }),
      toolTurn('search_news', { query: 'lãi suất 98765000' }, 'c2'),
      toolTurn('search_news', { query: 'giá vàng SJC' }, 'c3'),
      textTurn('Mình chưa tìm được tin.'),
    );
    const res = await chat(app, conv.id, { content: 'Tìm tin' });
    const results = searchResults(res.events);
    expect(results).toHaveLength(3);
    expect(results.map((r) => r.result.rejected)).toEqual([true, true, true]);
    expect(results[2].result.reason).toMatch(/dừng tìm tin/);
    expect(app.news.calls).toEqual([]); // not even the clean third query reached the source
  });

  it('records every rejection in the turn log', async () => {
    await seedLedger();
    const conv = await conversation();
    app.llm.script(
      toolTurn('search_news', { query: 'tin trả nợ anh Tuấn' }),
      toolTurn('search_news', { query: 'giá vàng SJC' }, 'c2'),
      textTurn('Có tin.'),
    );
    await chat(app, conv.id, { content: 'Tìm tin' });
    const [log] = (await app.get(`/agent/turn-log?conversationId=${conv.id}`)).body.items;
    expect(log.verification.newsRejections).toBe(1);
  });
});
