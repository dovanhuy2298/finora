import { startApp, TestApp } from './harness/app';

describe('api seam', () => {
  let app: TestApp;
  beforeAll(async () => {
    app = await startApp();
  });
  afterAll(() => app.close());
  beforeEach(() => app.reset());

  it('GET /health reports ok when the database is reachable', async () => {
    const res = await app.get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('streams scripted LLM events over SSE', async () => {
    app.llm.script([{ type: 'text', text: 'Xin chào' }, { type: 'done' }]);
    const events = await app.sse('/__test/chat?q=hi');
    expect(events.map((e) => e.data)).toEqual([
      { type: 'text', text: 'Xin chào' },
      { type: 'done' },
    ]);
  });

  it('fake price source can be fresh, stale or failing', async () => {
    const source = app.priceSource;
    source.setPrice('VNM', 70000);
    const fresh = await source.getQuote('VNM');
    source.mode = 'stale';
    const stale = await source.getQuote('VNM');
    expect(Date.parse(fresh!.asOf) - Date.parse(stale!.asOf)).toBeGreaterThan(60 * 60 * 1000);
    source.mode = 'error';
    await expect(source.getQuote('VNM')).rejects.toThrow();
  });
});
