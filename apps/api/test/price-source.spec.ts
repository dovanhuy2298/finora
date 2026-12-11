import { startApp, TestApp } from './harness/app';

describe('Price Source: freshness levels, manual prices, valuation', () => {
  let app: TestApp;
  const savedEnv = { ...process.env };
  beforeAll(async () => {
    app = await startApp();
  });
  afterAll(() => app.close());
  beforeEach(async () => {
    process.env = { ...savedEnv, PRICE_CACHE_SECONDS: '0' };
    await app.reset();
    app.priceSource.mode = 'fresh';
    app.priceSource.prices = {};
    app.priceSource.calls = 0;
  });
  afterAll(() => {
    process.env = savedEnv;
  });

  const account = async (name: string, kind: string, openingBalance = 0) =>
    (await app.post('/accounts', { name, kind, openingBalance })).body;
  const buy = (accountId: number, o: Record<string, unknown>) =>
    app.post('/holding-changes', { accountId, type: 'BUY', date: '2026-11-01', ...o });
  const portfolio = async (q = '') => (await app.get(`/portfolio${q}`)).body;
  const pos = (p: any, asset: string) => p.positions.find((x: any) => x.asset === asset);

  async function seed() {
    const ssi = await account('SSI', 'GOLD', 100_000_000);
    const gold = await account('Vàng', 'GOLD', 300_000_000);
    await buy(ssi.id, { assetClass: 'GOLD', asset: 'VNM', quantity: 100, price: 60000 });
    await buy(gold.id, { assetClass: 'GOLD', asset: 'SJC', quantity: 2, price: 80_000_000 });
    return { ssi, gold };
  }

  it('values the Portfolio with fresh prices: market value, unrealized P/L, weights, source label', async () => {
    await seed();
    app.priceSource.setPrice('VNM', 70000);
    app.priceSource.setPrice('SJC', 90_000_000);
    const p = await portfolio();
    expect(pos(p, 'VNM')).toMatchObject({
      price: 70000, priceStatus: 'fresh', priceSource: 'fake', priceManual: false,
      marketValue: 7_000_000, unrealizedPnl: 1_000_000,
    });
    expect(pos(p, 'SJC')).toMatchObject({ priceStatus: 'fresh', marketValue: 180_000_000, unrealizedPnl: 20_000_000 });
    expect(pos(p, 'VNM').priceAsOf).toEqual(expect.any(String));
    expect(p).toMatchObject({ totalCost: 166_000_000, totalMarketValue: 187_000_000, totalUnrealizedPnl: 21_000_000, unpricedAssets: [] });
    expect(pos(p, 'VNM').weight).toBeCloseTo(7 / 187, 6);
    expect(pos(p, 'SJC').weight).toBeCloseTo(180 / 187, 6);
  });

  it('marks a price older than the threshold as stale but still values with it', async () => {
    await seed();
    app.priceSource.setPrice('SJC', 90_000_000);
    app.priceSource.mode = 'stale';
    const p = await portfolio();
    expect(pos(p, 'SJC')).toMatchObject({ priceStatus: 'stale', marketValue: 180_000_000, priceSource: 'fake' });
    expect(app.clock.now().getTime() - Date.parse(pos(p, 'SJC').priceAsOf)).toBeGreaterThan(23 * 3600 * 1000);
  });

  it('thresholds come from the configuration', async () => {
    await seed();
    app.priceSource.setPrice('SJC', 90_000_000);
    app.priceSource.mode = 'stale';
    process.env.PRICE_FRESH_MINUTES_GOLD = String(48 * 60);
    expect(pos(await portfolio(), 'SJC').priceStatus).toBe('fresh');
  });

  it('shows no price when the source fails or has none, and excludes it from totals', async () => {
    await seed();
    app.priceSource.setPrice('VNM', 70000);
    app.priceSource.mode = 'error';
    let p = await portfolio();
    expect(pos(p, 'VNM')).toMatchObject({ priceStatus: 'none', price: null, marketValue: null, unrealizedPnl: null, weight: null });
    expect(p.totalMarketValue).toBe(0);
    expect(p.unpricedAssets.sort()).toEqual(['SJC', 'VNM']);
    expect(p.totalCost).toBe(166_000_000);

    app.priceSource.mode = 'fresh';
    p = await portfolio();
    expect(pos(p, 'SJC').priceStatus).toBe('none');
    expect(pos(p, 'VNM').priceStatus).toBe('fresh');
    expect(p.unpricedAssets).toEqual(['SJC']);
    expect(p.totalMarketValue).toBe(7_000_000);
  });

  it('falls back to the last stored price when the source fails', async () => {
    await seed();
    app.priceSource.setPrice('VNM', 70000);
    await portfolio();
    app.priceSource.mode = 'error';
    expect(pos(await portfolio(), 'VNM')).toMatchObject({ price: 70000, priceStatus: 'fresh', marketValue: 7_000_000 });
  });

  it('a manual price is a labeled Price Source record that revives a failed source', async () => {
    await seed();
    app.priceSource.mode = 'error';
    const res = await app.post('/prices', { asset: 'SJC', assetClass: 'GOLD', price: 85_000_000 });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ asset: 'SJC', price: 85_000_000, manual: true, source: 'manual', label: 'do bạn nhập tay' });
    const p = await portfolio();
    expect(pos(p, 'SJC')).toMatchObject({ priceStatus: 'fresh', priceManual: true, priceSource: 'manual', marketValue: 170_000_000, unrealizedPnl: 10_000_000 });
    expect(pos(p, 'VNM').priceStatus).toBe('none');
    const latest = await app.get('/prices/SJC?assetClass=GOLD');
    expect(latest.body).toMatchObject({ price: 85_000_000, manual: true, priceStatus: 'fresh' });
  });

  it('a manual price with an old time is stale, and validates input', async () => {
    await seed();
    app.priceSource.mode = 'error';
    await app.post('/prices', { asset: 'SJC', assetClass: 'GOLD', price: 85_000_000, asOf: '2026-11-01T00:00:00Z' });
    expect(pos(await portfolio(), 'SJC')).toMatchObject({ priceStatus: 'stale', priceManual: true });
    expect((await app.post('/prices', { asset: 'SJC', assetClass: 'GOLD', price: -1 })).status).toBe(400);
    expect((await app.post('/prices', { asset: 'SJC', assetClass: 'BOND', price: 1 })).status).toBe(400);
    expect((await app.post('/prices', { assetClass: 'GOLD', price: 1 })).status).toBe(400);
  });

  it('caches quotes briefly so repeated reads hit the source once', async () => {
    await seed();
    app.priceSource.setPrice('VNM', 70000);
    process.env.PRICE_CACHE_SECONDS = '60';
    await portfolio();
    const after = app.priceSource.calls;
    await portfolio();
    expect(app.priceSource.calls).toBe(after);
  });

  it('values savings at principal plus estimated interest without a price', async () => {
    const bank = await account('Bank', 'BANK', 100_000_000);
    await app.post('/holding-changes', { accountId: bank.id, type: 'BUY', assetClass: 'SAVINGS', asset: 'TK-A', date: '2026-01-01', quantity: 1, price: 100_000_000, annualRate: 5 });
    const p = await portfolio('?asOf=2026-12-31');
    const s = pos(p, 'TK-A');
    expect(s.priceStatus).toBe('notApplicable');
    expect(s.marketValue).toBe(100_000_000 + s.estimatedInterest);
    expect(s.estimatedInterest).toBeGreaterThan(0);
  });

  it('snapshots prices on demand and serves the history', async () => {
    await seed();
    app.priceSource.setPrice('VNM', 70000);
    const snap = await app.post('/prices/snapshot');
    expect(snap.status).toBe(201);
    expect(snap.body.recorded).toBe(1);
    app.priceSource.setPrice('VNM', 71000);
    await app.post('/prices/snapshot');
    const h = await app.get('/prices/VNM/history');
    expect(h.body.map((r: any) => r.price)).toEqual([71000, 70000]);
    expect(h.body[0]).toMatchObject({ source: 'fake', manual: false });
  });

  it('a day with Holdings but no (or only partial) prices has no value (null), never 0', async () => {
    const ssi = await account('SSI', 'GOLD', 100_000_000);
    await buy(ssi.id, { assetClass: 'GOLD', asset: 'VNM', quantity: 100, price: 60000, date: '2026-11-02' });
    await app.post('/prices', { asset: 'VNM', assetClass: 'GOLD', price: 65000, asOf: '2026-11-04T08:00:00Z' });
    const byDate = Object.fromEntries((await app.get('/portfolio/history?from=2026-11-01&to=2026-11-05')).body.map((p: any) => [p.date, p]));
    expect(byDate['2026-11-01'].totalMarketValue).toBe(0); // nothing held yet: genuinely zero
    expect(byDate['2026-11-02']).toMatchObject({ totalMarketValue: null, unpricedAssets: ['VNM'] });
    expect(byDate['2026-11-03'].totalMarketValue).toBeNull();
    expect(byDate['2026-11-04'].totalMarketValue).toBe(6_500_000);
  });

  it('builds the Portfolio value series over time from stored prices', async () => {
    const ssi = await account('SSI', 'GOLD', 100_000_000);
    await buy(ssi.id, { assetClass: 'GOLD', asset: 'VNM', quantity: 100, price: 60000, date: '2026-11-02' });
    await app.post('/prices', { asset: 'VNM', assetClass: 'GOLD', price: 62000, asOf: '2026-11-02T08:00:00Z' });
    await app.post('/prices', { asset: 'VNM', assetClass: 'GOLD', price: 65000, asOf: '2026-11-04T08:00:00Z' });
    const res = await app.get('/portfolio/history?from=2026-11-01&to=2026-11-05');
    expect(res.status).toBe(200);
    const byDate = Object.fromEntries(res.body.map((p: any) => [p.date, p]));
    expect(res.body).toHaveLength(5);
    expect(byDate['2026-11-01']).toMatchObject({ totalMarketValue: 0, totalCost: 0 });
    expect(byDate['2026-11-02']).toMatchObject({ totalMarketValue: 6_200_000, totalCost: 6_000_000 });
    expect(byDate['2026-11-03'].totalMarketValue).toBe(6_200_000);
    expect(byDate['2026-11-04'].totalMarketValue).toBe(6_500_000);
    expect((await app.get('/portfolio/history?from=2026-11-05&to=2026-11-01')).status).toBe(400);
  });

  it('stores interest rates as records with source and date', async () => {
    const r = await app.post('/interest-rates', { bank: 'Vietcombank', termMonths: 12, rate: 4.7, source: 'vietcombank.com.vn', date: '2026-12-01' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ bank: 'Vietcombank', termMonths: 12, rate: 4.7, source: 'vietcombank.com.vn', date: '2026-12-01' });
    await app.post('/interest-rates', { bank: 'ACB', termMonths: 12, rate: 4.9, source: 'nhập tay', date: '2026-12-02' });
    const list = await app.get('/interest-rates?termMonths=12');
    expect(list.body.map((x: any) => x.bank)).toEqual(['ACB', 'Vietcombank']);
    expect((await app.post('/interest-rates', { bank: 'X', termMonths: 12, rate: 4 })).status).toBe(400);
  });
});
