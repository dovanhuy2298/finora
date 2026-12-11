import { startApp, TestApp } from './harness/app';
import { captureLogs } from './harness/log-capture';
import { chat } from './agent-helpers';

const toolTurn = (name: string, args: Record<string, unknown>, id = 'c1') => [{ type: 'tool_call' as const, name, args, id }, { type: 'done' as const }];
const textTurn = (text: string) => [{ type: 'text' as const, text }, { type: 'done' as const }];
const TUESDAY = '2026-12-08T09:00:00.000Z';
const QUESTION = 'Tài khoản 0123456789 của tôi còn bao nhiêu, cho câu-hỏi-bí-mật?';
const CSV = ['Ngày,Diễn giải,Ghi nợ,Ghi có', '05/12/2026,Cà phê-bí-mật,"45.000",'].join('\n');

describe('Flow logging: agent, digest, import, price', () => {
  let app: TestApp;
  let logs: ReturnType<typeof captureLogs>;
  beforeAll(async () => { app = await startApp(); logs = captureLogs(); });
  afterAll(async () => { await app.close(); logs.restore(); });
  beforeEach(async () => { await app.reset(); app.news.reset(); app.llm.script(); app.clock.set(TUESDAY); logs.clear(); });

  const of = (ctx: string) => logs.lines.filter((l) => l.context === ctx).map((l) => l.message);
  const noSecrets = () => {
    const all = logs.text();
    for (const s of ['0123456789', 'câu-hỏi-bí-mật', 'bí-mật', 'Cà phê', '20000000', '20.000.000']) expect(all).not.toContain(s);
  };
  const bank = async (opening = 20_000_000) => (await app.post('/accounts', { name: 'Bank', kind: 'BANK', openingBalance: opening })).body;

  describe('Agent', () => {
    it('logs a chat turn: conversation id, rounds, tool name + ms, checker pass, total; never the question or numbers', async () => {
      await bank();
      const conv = (await app.post('/agent/conversations', {})).body;
      app.llm.script(toolTurn('read_ledger', { kind: 'accounts' }), textTurn('Bạn có tài khoản Bank.'));
      const res = await chat(app, conv.id, { content: QUESTION });
      expect(res.done).toBeTruthy();
      const m = of('Agent');
      expect(m).toContain(`turn start conv=${conv.id} msgLen=${QUESTION.length}`);
      expect(m.some((x) => /^tool conv=\d+ name=read_ledger ok=true \d+ms$/.test(x))).toBe(true);
      expect(m).toContain(`check conv=${conv.id} attempt=1 pass`);
      expect(m.some((x) => new RegExp(`^turn end conv=${conv.id} outcome=answered rounds=3 tools=1 attempts=1 \\d+ms$`).test(x))).toBe(true);
      noSecrets();
    });

    it('logs number-checker rejects with attempt and counts, and a boundary refusal', async () => {
      await bank();
      const conv = (await app.post('/agent/conversations', {})).body;
      app.llm.script(textTurn('Bạn có 7777 tài khoản.'), textTurn('Bạn có 7777 tài khoản.'), textTurn('Bạn có 7777 tài khoản.'), textTurn('Bạn có 7777 tài khoản.'));
      await chat(app, conv.id, { content: 'Có bao nhiêu tài khoản?' });
      const m = of('Agent');
      expect(m.some((x) => /^check conv=\d+ attempt=1 reject unmatched=1 boundary=0$/.test(x))).toBe(true);
      expect(m.some((x) => /outcome=unverified/.test(x))).toBe(true);
      expect(logs.text()).not.toContain('7777');
    });

    it('logs an error outcome with the failed turn', async () => {
      const conv = (await app.post('/agent/conversations', {})).body;
      app.llm.script(); // no scripted turn: the fake throws
      await chat(app, conv.id, { content: 'xin chào' });
      expect(of('Agent').some((x) => /^turn end conv=\d+ outcome=error /.test(x))).toBe(true);
    });
  });

  describe('Digest', () => {
    it('logs period, generation time and whether the checker forced a regeneration', async () => {
      const acc = await bank(0);
      const cat = ((await app.get('/categories')).body as any[]).find((c) => c.name === 'Lương');
      await app.post('/transactions', { accountId: acc.id, categoryId: cat.id, amount: 15_000_000, date: '2026-12-01' });
      const ok = 'Tuần này bạn thu 15000000. Không có khoản chi. Dòng tiền ròng là 15000000.';
      app.llm.script(textTurn('Tuần này bạn thu 999. Hai. Ba.'), textTurn(ok), textTurn(ok));
      await app.post('/digests/ensure');
      const m = of('Digest');
      expect(m.some((x) => /^generate kind=week period=2026-11-30\.\.2026-12-06 trigger=ensure narrative=\w+ regenerations=\d+ checker=(true|false) \d+ms$/.test(x))).toBe(true);
      expect(m.some((x) => /kind=week .*checker=true/.test(x) || /kind=month .*checker=true/.test(x))).toBe(true);
      const id = ((await app.get('/digests?kind=week')).body as any[])[0].id;
      logs.clear();
      app.llm.script(textTurn(ok));
      await app.post(`/digests/${id}/regenerate`);
      expect(of('Digest').some((x) => /trigger=regenerate/.test(x))).toBe(true);
      noSecrets();
    });
  });

  describe('Import', () => {
    it('logs kind, status and whether the LLM mapping fell back to manual', async () => {
      const acc = await bank();
      app.llm.script(textTurn('not json'));
      const r = await app.post('/imports', { accountId: acc.id, filename: 'sao-ke.csv', contentBase64: Buffer.from(CSV).toString('base64') });
      expect(r.status).toBe(201);
      expect(of('Import')).toContain(`create id=${r.body.id} kind=csv status=needs_mapping mapping=manual`);
      noSecrets();
      logs.clear();
      app.llm.script(textTurn(JSON.stringify({ date: 0, description: 1, debit: 2, credit: 3 })));
      const r2 = await app.post('/imports', { accountId: acc.id, filename: 'sao-ke.csv', contentBase64: Buffer.from(CSV).toString('base64') });
      expect(of('Import')).toContain(`create id=${r2.body.id} kind=csv status=needs_mapping mapping=llm`);
    });
  });

  describe('Price', () => {
    it('logs asset, adapter, outcome, ms and cache hit', async () => {
      app.priceSource.setPrice('VNM', 70000);
      await app.get('/prices/VNM?assetClass=GOLD');
      await app.get('/prices/VNM?assetClass=GOLD');
      let m = of('Price');
      expect(m.some((x) => /^quote asset=VNM adapter=fake ok cache=miss \d+ms$/.test(x))).toBe(true);
      expect(m).toContain('quote asset=VNM cache=hit');
      logs.clear();
      app.priceSource.mode = 'error';
      await app.get('/prices/FPT?assetClass=GOLD');
      m = of('Price');
      expect(m.some((x) => /^quote asset=FPT adapter=- failed cache=miss \d+ms$/.test(x))).toBe(true);
      expect(logs.lines.find((l) => l.message.includes('asset=FPT'))!.level).toBe('warn');
    });
  });
});
