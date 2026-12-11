import { startApp, TestApp } from './harness/app';

describe('Holding changes, Holdings and cost basis', () => {
  let app: TestApp;
  beforeAll(async () => {
    app = await startApp();
  });
  afterAll(() => app.close());
  beforeEach(() => app.reset());

  const account = async (name: string, kind: string, openingBalance = 0) =>
    (await app.post('/accounts', { name, kind, openingBalance })).body;
  const balance = async (id: number) => (await app.get(`/accounts/${id}`)).body.balance;
  const holdings = async () => (await app.get('/holdings')).body as any[];
  const change = (accountId: number, o: Record<string, unknown>) =>
    app.post('/holding-changes', { accountId, assetClass: 'GOLD', asset: 'VNM', ...o });

  it('rejects stock holding changes and manual stock prices while stocks are paused', async () => {
    const acc = await account('Vàng', 'GOLD', 10_000_000);
    const buy = await app.post('/holding-changes', { accountId: acc.id, assetClass: 'STOCK', asset: 'VNM', type: 'BUY', date: '2026-11-01', quantity: 1, price: 60000 });
    expect(buy.status).toBe(400);
    const price = await app.post('/prices', { asset: 'VNM', assetClass: 'STOCK', price: 60000 });
    expect(price.status).toBe(400);
  });

  it('sells half of VNM: fee and tax reduce proceeds, realized P/L uses average cost', async () => {
    const ssi = await account('SSI', 'GOLD', 10_000_000);
    const buy = await change(ssi.id, { type: 'BUY', date: '2026-11-01', quantity: 100, price: 60000, fee: 30000 });
    expect(buy.status).toBe(201);
    expect(await balance(ssi.id)).toBe(10_000_000 - 6_030_000);
    let [h] = await holdings();
    expect(h).toMatchObject({ accountId: ssi.id, asset: 'VNM', quantity: 100, cost: 6_030_000, avgCost: 60300, realizedPnl: 0 });

    const sell = await change(ssi.id, { type: 'SELL', date: '2026-11-20', quantity: 50, price: 70000, fee: 20000, tax: 35000 });
    expect(sell.status).toBe(201);
    expect(await balance(ssi.id)).toBe(10_000_000 - 6_030_000 + 3_445_000);
    [h] = await holdings();
    expect(h).toMatchObject({ quantity: 50, cost: 3_015_000, avgCost: 60300, realizedPnl: 430_000 });
  });

  it('blocks selling more than held, including via edit and delete of earlier buys', async () => {
    const ssi = await account('SSI', 'GOLD');
    const b = await change(ssi.id, { type: 'BUY', date: '2026-11-01', quantity: 100, price: 60000 });
    const over = await change(ssi.id, { type: 'SELL', date: '2026-11-02', quantity: 101, price: 60000 });
    expect(over.status).toBe(400);
    const s = await change(ssi.id, { type: 'SELL', date: '2026-11-02', quantity: 100, price: 60000 });
    expect(s.status).toBe(201);
    expect((await app.patch(`/holding-changes/${b.body.id}`, { quantity: 50 })).status).toBe(400);
    expect((await app.delete(`/holding-changes/${b.body.id}`)).status).toBe(400);
    expect((await app.patch(`/holding-changes/${b.body.id}`, { date: '2026-11-03' })).status).toBe(400);
    expect(await holdings()).toHaveLength(1);
    expect((await holdings())[0].quantity).toBe(0);
  });

  it('recomputes cost basis, realized P/L and balance after edit and delete', async () => {
    const ssi = await account('SSI', 'GOLD', 20_000_000);
    const b1 = await change(ssi.id, { type: 'BUY', date: '2026-11-01', quantity: 100, price: 60000 });
    await change(ssi.id, { type: 'BUY', date: '2026-11-05', quantity: 100, price: 80000 });
    const sell = await change(ssi.id, { type: 'SELL', date: '2026-11-10', quantity: 100, price: 90000 });
    let [h] = await holdings();
    expect(h).toMatchObject({ quantity: 100, avgCost: 70000, cost: 7_000_000, realizedPnl: 2_000_000 });
    expect(await balance(ssi.id)).toBe(20_000_000 - 6_000_000 - 8_000_000 + 9_000_000);

    await app.patch(`/holding-changes/${b1.body.id}`, { price: 70000 });
    [h] = await holdings();
    expect(h).toMatchObject({ avgCost: 75000, realizedPnl: 1_500_000 });

    await app.delete(`/holding-changes/${sell.body.id}`);
    [h] = await holdings();
    expect(h).toMatchObject({ quantity: 200, cost: 15_000_000, realizedPnl: 0 });
    expect(await balance(ssi.id)).toBe(20_000_000 - 7_000_000 - 8_000_000);
  });

  it('buys gold stored in a gold account with money from a bank account', async () => {
    const bank = await account('VCB', 'BANK', 300_000_000);
    const gold = await account('Vàng cất giữ', 'GOLD');
    const res = await change(gold.id, {
      assetClass: 'GOLD', asset: 'SJC', type: 'BUY', date: '2026-11-03', quantity: 3, price: 80_000_000, fee: 500000, cashAccountId: bank.id,
    });
    expect(res.status).toBe(201);
    expect(await balance(bank.id)).toBe(300_000_000 - 240_500_000);
    expect(await balance(gold.id)).toBe(0);
    const [h] = await holdings();
    expect(h).toMatchObject({ accountId: gold.id, asset: 'SJC', assetClass: 'GOLD', quantity: 3, cost: 240_500_000 });
    // Buying is not spending
    expect((await app.get('/transactions')).body).toEqual([]);
  });

  it('withdrawing cash from a securities account is a plain Transfer', async () => {
    const ssi = await account('SSI', 'GOLD', 5_000_000);
    const bank = await account('VCB', 'BANK');
    await app.post('/transfers', { fromAccountId: ssi.id, toAccountId: bank.id, amount: 2_000_000, date: '2026-11-04' });
    expect(await balance(ssi.id)).toBe(3_000_000);
    expect(await balance(bank.id)).toBe(2_000_000);
    expect((await app.get('/transactions')).body).toEqual([]);
  });

  it('records dividends as investment income linked to the source Holding', async () => {
    const ssi = await account('SSI', 'GOLD');
    const bank = await account('VCB', 'BANK');
    await change(ssi.id, { type: 'BUY', date: '2026-11-01', quantity: 100, price: 60000 });
    const cats = (await app.get('/categories')).body as any[];
    const inv = cats.find((c) => c.system === 'INVESTMENT_INCOME');
    const salary = cats.find((c) => c.name === 'Lương');
    const div = await app.post('/transactions', {
      accountId: bank.id, categoryId: inv.id, amount: 200000, date: '2026-11-15', sourceHolding: { accountId: ssi.id, asset: 'VNM' },
    });
    expect(div.status).toBe(201);
    expect(div.body).toMatchObject({ type: 'INCOME', sourceHolding: { accountId: ssi.id, asset: 'VNM' } });
    expect(await balance(bank.id)).toBe(200000);
    expect((await holdings())[0]).toMatchObject({ income: 200000, quantity: 100, cost: 6_000_000 });
    const bad = (body: object) => app.post('/transactions', { accountId: bank.id, amount: 1, date: '2026-11-15', ...body });
    expect((await bad({ categoryId: salary.id, sourceHolding: { accountId: ssi.id, asset: 'VNM' } })).status).toBe(400);
    expect((await bad({ categoryId: inv.id, sourceHolding: { accountId: ssi.id, asset: 'FPT' } })).status).toBe(404);
  });

  it('treats USD as a Holding bought with bank money', async () => {
    const bank = await account('VCB', 'BANK', 100_000_000);
    const wallet = await account('Ví USD', 'CASH');
    await change(wallet.id, { assetClass: 'FOREIGN_CURRENCY', asset: 'USD', type: 'BUY', date: '2026-11-02', quantity: 1000, price: 25400, cashAccountId: bank.id });
    expect(await balance(bank.id)).toBe(100_000_000 - 25_400_000);
    expect((await holdings())[0]).toMatchObject({ asset: 'USD', assetClass: 'FOREIGN_CURRENCY', quantity: 1000, avgCost: 25400 });
  });

  it('opens a savings book as a buy and settles it as a sell; actual interest overrides the estimate', async () => {
    const bank = await account('VCB', 'BANK', 100_000_000);
    const book = { accountId: bank.id, assetClass: 'SAVINGS', asset: 'TK-VCB-1', quantity: 1 };
    await app.post('/holding-changes', { ...book, type: 'BUY', date: '2026-01-01', price: 50_000_000, annualRate: 5 });
    expect(await balance(bank.id)).toBe(50_000_000);
    const open = (await app.get('/holdings?asOf=2026-07-02')).body[0];
    expect(open).toMatchObject({ quantity: 1, cost: 50_000_000, estimatedInterest: 1_246_575 });
    const settle = await app.post('/holding-changes', { ...book, type: 'SELL', date: '2026-07-02', price: 50_000_000, interest: 1_300_000 });
    expect(settle.status).toBe(201);
    expect(await balance(bank.id)).toBe(101_300_000);
    expect((await holdings())[0]).toMatchObject({ quantity: 0, realizedPnl: 1_300_000, estimatedInterest: null });
    expect((await app.post('/holding-changes', { ...book, quantity: 2, type: 'BUY', date: '2026-08-01', price: 1 })).status).toBe(400);
  });

  it('merges the same asset across Accounts in the Portfolio while keeping two Holdings', async () => {
    const a = await account('SSI', 'GOLD');
    const b = await account('VPS', 'GOLD');
    await change(a.id, { type: 'BUY', date: '2026-11-01', quantity: 100, price: 60000 });
    await change(b.id, { type: 'BUY', date: '2026-11-01', quantity: 50, price: 66000 });
    await change(b.id, { asset: 'FPT', type: 'BUY', date: '2026-11-01', quantity: 10, price: 130000 });
    expect(await holdings()).toHaveLength(3);
    const p = (await app.get('/portfolio')).body;
    expect(p.totalCost).toBe(6_000_000 + 3_300_000 + 1_300_000);
    const vnm = p.positions.find((x: any) => x.asset === 'VNM');
    expect(vnm).toMatchObject({ quantity: 150, cost: 9_300_000, avgCost: 62000 });
    expect(vnm.holdings.map((h: any) => h.accountId)).toEqual([a.id, b.id]);
    expect(vnm.costWeight).toBeCloseTo(9_300_000 / 10_600_000, 6);
  });

  it('validates input', async () => {
    const ssi = await account('SSI', 'GOLD');
    const base = { type: 'BUY', date: '2026-11-01', quantity: 1, price: 1000 };
    expect((await change(ssi.id, { ...base, quantity: 0 })).status).toBe(400);
    expect((await change(ssi.id, { ...base, type: 'HOLD' })).status).toBe(400);
    expect((await change(ssi.id, { ...base, price: 1.5 })).status).toBe(400);
    expect((await change(ssi.id, { ...base, asset: '' })).status).toBe(400);
    expect((await change(ssi.id, { ...base, assetClass: 'NOPE' })).status).toBe(400);
    expect((await change(ssi.id, { ...base, tax: 5 })).status).toBe(400);
    expect((await change(9999, base)).status).toBe(404);
    expect((await change(ssi.id, { ...base, cashAccountId: 9999 })).status).toBe(404);
    expect((await app.get('/holding-changes/9999')).status).toBe(404);
  });
});
