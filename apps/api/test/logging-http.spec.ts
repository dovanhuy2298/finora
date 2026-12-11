import { startApp, TestApp } from './harness/app';
import { captureLogs } from './harness/log-capture';

describe('HTTP logging', () => {
  let app: TestApp;
  let logs: ReturnType<typeof captureLogs>;
  beforeAll(async () => { app = await startApp(); logs = captureLogs(); });
  afterAll(async () => { await app.close(); logs.restore(); });
  beforeEach(async () => { await app.reset(); logs.clear(); });

  it('logs one line per request: method, path without query, status, ms', async () => {
    await app.get('/health?token=SECRET-QUERY');
    const line = logs.lines.find((l) => l.context === 'HTTP' && l.message.includes('/health'))!;
    expect(line.message).toMatch(/^GET \/health 200 \d+ms$/);
    expect(logs.text()).not.toContain('SECRET-QUERY');
  });

  it('logs 4xx as a compact warn, without a stack', async () => {
    const res = await app.get('/does-not-exist');
    expect(res.status).toBe(404);
    const warn = logs.lines.find((l) => l.level === 'warn' && l.message.includes('404'))!;
    expect(warn.message).toContain('GET /does-not-exist 404');
    expect(logs.lines.some((l) => l.trace)).toBe(false);
  });

  it('logs an unexpected exception as error with its stack', async () => {
    app.priceSource.mode = 'error';
    // Any 5xx path: the health check fails when the database is unreachable, so provoke a bare Error instead.
    const res = await app.get('/__test/boom');
    expect(res.status).toBe(500);
    const err = logs.lines.find((l) => l.level === 'error' && l.context === 'Exception')!;
    expect(err.message).toContain('GET /__test/boom');
    expect(err.message).toContain('kaboom');
    expect(err.trace).toContain('at ');
  });

  it('logs SSE open and close with the total time', async () => {
    app.llm.script([{ type: 'text', text: 'Xin chào' }, { type: 'done' }]);
    await app.sse('/__test/chat?q=cau-hoi-bi-mat');
    const msgs = logs.lines.filter((l) => l.context === 'HTTP').map((l) => l.message);
    expect(msgs.some((m) => /^SSE open GET \/__test\/chat$/.test(m))).toBe(true);
    expect(msgs.some((m) => /^SSE close GET \/__test\/chat 200 \d+ms$/.test(m))).toBe(true);
    expect(logs.text()).not.toContain('cau-hoi-bi-mat');
  });
});
