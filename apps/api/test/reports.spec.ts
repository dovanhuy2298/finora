import { startApp, TestApp } from './harness/app';

describe('Reports, metrics and Budget', () => {
  let app: TestApp;
  beforeAll(async () => {
    app = await startApp();
  });
  afterAll(() => app.close());
  beforeEach(() => app.reset());

  const account = async (name: string, openingBalance = 0, kind = 'BANK') =>
    (await app.post('/accounts', { name, kind, openingBalance })).body;
  const cat = async (name: string) => ((await app.get('/categories')).body as any[]).find((c) => c.name === name);
  const txn = async (acc: any, name: string, amount: number, date: string) => {
    const c = await cat(name);
    const r = await app.post('/transactions', { accountId: acc.id, categoryId: c.id, amount, date });
    expect(r.status).toBe(201);
  };
  const now = new Date();
  const ym = (offset: number) => {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
    return d.toISOString().slice(0, 7);
  };

  /** Tháng 12: thu 20,2tr (lương 20tr + thưởng 0,2tr), chi 12tr; plus noise that must be excluded. */
  const december = async () => {
    const bank = await account('Bank', 0);
    const sec = await account('CK', 0, 'GOLD');
    await txn(bank, 'Lương', 20_000_000, '2026-12-01');
    await txn(bank, 'Thưởng', 200_000, '2026-12-02');
    await txn(bank, 'Nhà ở và hóa đơn', 8_000_000, '2026-12-03');
    await txn(bank, 'Ăn uống', 4_000_000, '2026-12-04');
    // excluded from income/expense: a Transfer, a buy cash flow, a balance adjustment
    await app.post('/transfers', { fromAccountId: bank.id, toAccountId: sec.id, amount: 5_000_000, date: '2026-12-05' });
    await app.post('/holding-changes', { accountId: sec.id, cashAccountId: bank.id, asset: 'VNM', assetClass: 'GOLD', type: 'BUY', date: '2026-12-06', quantity: 10, price: 60_000 });
    const balNow = (await app.get(`/accounts/${bank.id}`)).body.balance;
    await app.post(`/accounts/${bank.id}/balance-adjustments`, { actualBalance: balNow - 1_000_000, date: '2026-12-07' });
    return bank;
  };

  describe('overview (single source of the dashboard numbers)', () => {
    it('net worth, Portfolio allocation percents and the 30-day change come from the api; unpriced days are null', async () => {
      app.clock.set('2026-12-04T09:00:00Z');
      const bank = await account('Bank', 300_000_000);
      const ssi = await account('SSI', 100_000_000, 'GOLD');
      await app.post('/holding-changes', { accountId: ssi.id, assetClass: 'FOREIGN_CURRENCY', asset: 'VNM', type: 'BUY', date: '2026-11-02', quantity: 100, price: 60_000 });
      await app.post('/holding-changes', { accountId: bank.id, assetClass: 'GOLD', asset: 'SJC', type: 'BUY', date: '2026-11-02', quantity: 2, price: 80_000_000 });
      await app.post('/prices', { asset: 'VNM', assetClass: 'FOREIGN_CURRENCY', price: 62_000, asOf: '2026-11-10T08:00:00Z' });
      await app.post('/prices', { asset: 'SJC', assetClass: 'GOLD', price: 80_000_000, asOf: '2026-11-10T08:00:00Z' });
      app.priceSource.setPrice('VNM', 62_000);
      app.priceSource.setPrice('SJC', 85_000_000);

      const res = await app.get('/reports/overview');
      expect(res.status).toBe(200);
      expect(res.body.netWorth).toMatchObject({ cash: 234_000_000, portfolioValue: 176_200_000, total: 410_200_000, unpricedAssets: [] });
      expect(res.body.allocation).toEqual([
        { assetClass: 'GOLD', value: 170_000_000, weightPercent: 96.5 },
        { assetClass: 'FOREIGN_CURRENCY', value: 6_200_000, weightPercent: 3.5 },
      ]);
      const h = res.body.history;
      expect(h.points).toHaveLength(30);
      expect(h.points[0]).toEqual({ date: '2026-11-05', totalMarketValue: null });
      expect(h.points.find((p: any) => p.date === '2026-11-10').totalMarketValue).toBe(166_200_000);
      expect(h.points[29]).toEqual({ date: '2026-12-04', totalMarketValue: 176_200_000 });
      expect(h.changePercent).toBe(6);
    });

    it('with an unpriced Holding, net worth lists it and leaves it out of the allocation', async () => {
      app.priceSource.prices = {};
      const ssi = await account('SSI', 100_000_000, 'GOLD');
      await app.post('/holding-changes', { accountId: ssi.id, assetClass: 'GOLD', asset: 'VNM', type: 'BUY', date: '2026-11-02', quantity: 100, price: 60_000 });
      const res = await app.get('/reports/overview');
      expect(res.body.netWorth).toMatchObject({ cash: 94_000_000, portfolioValue: 0, total: 94_000_000, unpricedAssets: ['VNM'] });
      expect(res.body.allocation).toEqual([]);
      expect(res.body.history.changePercent).toBeNull();
    });
  });

  describe('monthly income / expense / net', () => {
    it('tháng 12: thu 20,2tr, chi 12tr, ròng 8,2tr, tiết kiệm ~40,6%, excluding transfers, buys and adjustments', async () => {
      await december();
      const res = await app.get('/reports/monthly?from=2026-12&to=2026-12');
      expect(res.status).toBe(200);
      expect(res.body.months).toEqual([
        expect.objectContaining({ month: '2026-12', income: 20_200_000, expense: 12_000_000, net: 8_200_000, savingsRate: 40.6 }),
      ]);
      expect(typeof res.body.definitions.income).toBe('string');
      const sr = await app.get('/reports/savings-rate?month=2026-12');
      expect(sr.body).toEqual(expect.objectContaining({ month: '2026-12', savingsRate: 40.6 }));
      expect(typeof sr.body.definition).toBe('string');
    });

    it('interest received when a savings book settles is investment income of the settlement month, and is counted once in cash', async () => {
      const bank = await account('Bank', 100_000_000);
      const book = { accountId: bank.id, assetClass: 'SAVINGS', asset: 'TK-1', quantity: 1, price: 50_000_000 };
      await app.post('/holding-changes', { ...book, type: 'BUY', date: '2026-09-01', annualRate: 5 });
      await txn(bank, 'Lương', 10_000_000, '2026-12-01');
      await app.post('/holding-changes', { ...book, type: 'SELL', date: '2026-12-10', interest: 1_250_000 });

      const dec = (await app.get('/reports/monthly?from=2026-11&to=2026-12')).body.months;
      expect(dec[0]).toEqual(expect.objectContaining({ month: '2026-11', income: 0, investmentIncome: 0 }));
      expect(dec[1]).toEqual(expect.objectContaining({ month: '2026-12', income: 11_250_000, investmentIncome: 1_250_000, net: 11_250_000 }));
      // cash: 100tr - 50tr principal out + 10tr salary + (50tr principal + 1,25tr interest) back; interest not added twice
      expect((await app.get(`/accounts/${bank.id}`)).body.balance).toBe(100_000_000 - 50_000_000 + 10_000_000 + 51_250_000);
      const period = (await app.get('/reports/period?from=2026-12-01&to=2026-12-31')).body;
      expect(period).toEqual(expect.objectContaining({ income: 11_250_000, investmentIncome: 1_250_000 }));
      expect((await app.get('/reports/spending-by-category?from=2026-12-01&to=2026-12-31')).body.total).toBe(0);
    });

    it('lists empty months in the range with zeros and null savings rate', async () => {
      const bank = await account('Bank');
      await txn(bank, 'Lương', 10_000_000, '2026-10-05');
      const res = await app.get('/reports/monthly?from=2026-10&to=2026-12');
      expect(res.body.months.map((m: any) => [m.month, m.income, m.expense])).toEqual([
        ['2026-10', 10_000_000, 0], ['2026-11', 0, 0], ['2026-12', 0, 0],
      ]);
      expect(res.body.months[1].savingsRate).toBeNull();
    });

    it('shows investment income as its own line', async () => {
      const bank = await account('Bank');
      await app.get('/categories');
      const inv = (await app.get('/categories')).body.find((c: any) => c.system === 'INVESTMENT_INCOME');
      await app.post('/transactions', { accountId: bank.id, categoryId: inv.id, amount: 300_000, date: '2026-12-10' });
      const m = (await app.get('/reports/monthly?from=2026-12&to=2026-12')).body.months[0];
      expect(m.income).toBe(300_000);
      expect(m.investmentIncome).toBe(300_000);
    });

    it('rejects a malformed or reversed range', async () => {
      expect((await app.get('/reports/monthly?from=2026-13&to=2026-12')).status).toBe(400);
      expect((await app.get('/reports/monthly?from=2026-12&to=2026-10')).status).toBe(400);
    });
  });

  describe('spending by category', () => {
    it('sums expenses per Category in a date range, largest first, with share', async () => {
      await december();
      const res = await app.get('/reports/spending-by-category?from=2026-12-01&to=2026-12-31');
      expect(res.status).toBe(200);
      expect(res.body.total).toBe(12_000_000);
      expect(res.body.categories.map((c: any) => [c.name, c.amount, c.share])).toEqual([
        ['Nhà ở và hóa đơn', 8_000_000, 66.7], ['Ăn uống', 4_000_000, 33.3],
      ]);
      const narrow = await app.get('/reports/spending-by-category?from=2026-12-04&to=2026-12-04');
      expect(narrow.body.total).toBe(4_000_000);
    });
  });

  describe('month comparison', () => {
    it('compares a month with the previous one, per Category', async () => {
      const bank = await account('Bank');
      await txn(bank, 'Lương', 10_000_000, '2026-11-01');
      await txn(bank, 'Ăn uống', 3_000_000, '2026-11-05');
      await txn(bank, 'Lương', 12_000_000, '2026-12-01');
      await txn(bank, 'Ăn uống', 4_500_000, '2026-12-05');
      await txn(bank, 'Giải trí', 500_000, '2026-12-06');
      const res = await app.get('/reports/month-comparison?month=2026-12');
      expect(res.status).toBe(200);
      expect(res.body.current).toEqual(expect.objectContaining({ month: '2026-12', income: 12_000_000, expense: 5_000_000, net: 7_000_000 }));
      expect(res.body.previous).toEqual(expect.objectContaining({ month: '2026-11', income: 10_000_000, expense: 3_000_000, net: 7_000_000 }));
      expect(res.body.change).toEqual({ income: 2_000_000, expense: 2_000_000, net: 0 });
      const food = res.body.categories.find((c: any) => c.name === 'Ăn uống');
      expect(food).toEqual(expect.objectContaining({ current: 4_500_000, previous: 3_000_000, change: 1_500_000 }));
    });

    it('says "chưa đủ dữ liệu" when the previous month has no data', async () => {
      const bank = await account('Bank');
      await txn(bank, 'Lương', 12_000_000, '2026-12-01');
      const res = await app.get('/reports/month-comparison?month=2026-12');
      expect(res.body.status).toBe('insufficient_data');
      expect(res.body.message).toBe('chưa đủ dữ liệu');
    });
  });

  describe('emergency fund and investable cash', () => {
    const history = async () => {
      // three full months before the current one: income 20tr, expense 10tr each
      const bank = await account('Bank', 0);
      const sav = await account('Tiết kiệm', 0, 'GOLD');
      for (const off of [-3, -2, -1]) {
        await txn(bank, 'Lương', 20_000_000, `${ym(off)}-05`);
        await txn(bank, 'Ăn uống', 10_000_000, `${ym(off)}-10`);
      }
      return { bank, sav };
    };

    it('reports insufficient data without a full month of history', async () => {
      const bank = await account('Bank', 5_000_000);
      await txn(bank, 'Ăn uống', 100_000, `${ym(0)}-01`);
      for (const path of ['/metrics/emergency-fund', '/metrics/investable-cash']) {
        const res = await app.get(path);
        expect(res.status).toBe(200);
        expect(res.body.status).toBe('insufficient_data');
        expect(res.body.message).toBe('chưa đủ dữ liệu');
      }
    });

    it('divides cash + savings by the average monthly expense, ignoring securities/gold', async () => {
      const { bank, sav } = await history();
      // bank balance 3 x 10tr = 30tr. 20tr goes into a savings book, 7tr into stock (excluded from the fund).
      await app.post('/holding-changes', { accountId: sav.id, cashAccountId: bank.id, asset: 'So 6T', assetClass: 'SAVINGS', type: 'BUY', date: `${ym(-1)}-20`, quantity: 1, price: 20_000_000, annualRate: 5 });
      await app.post('/holding-changes', { accountId: sav.id, cashAccountId: bank.id, asset: 'VNM', assetClass: 'GOLD', type: 'BUY', date: `${ym(-1)}-21`, quantity: 100, price: 70_000 });
      const res = await app.get('/metrics/emergency-fund');
      expect(res.body).toEqual(expect.objectContaining({
        status: 'ok', basedOnMonths: 3, avgMonthlyExpense: 10_000_000,
        cashBalance: 3_000_000, savingsValue: 20_000_000, months: 2.3, targetMonths: 6,
      }));
      expect(res.body.note).toBe('dựa trên 3 tháng');
      expect(typeof res.body.definition).toBe('string');
    });

    it('uses only the full months that exist, up to three, and says how many', async () => {
      const bank = await account('Bank', 0);
      await txn(bank, 'Lương', 20_000_000, `${ym(-4)}-05`);
      await txn(bank, 'Ăn uống', 99_000_000, `${ym(-4)}-06`); // older than the 3 latest full months: ignored
      await txn(bank, 'Ăn uống', 8_000_000, `${ym(-2)}-06`);
      await txn(bank, 'Ăn uống', 12_000_000, `${ym(-1)}-06`);
      const res = await app.get('/metrics/emergency-fund');
      expect(res.body.basedOnMonths).toBe(3);
      expect(res.body.avgMonthlyExpense).toBeCloseTo(20_000_000 / 3, 0);
    });

    it('averages over fewer months when history is short', async () => {
      const bank = await account('Bank', 0);
      await txn(bank, 'Ăn uống', 8_000_000, `${ym(-2)}-06`);
      await txn(bank, 'Ăn uống', 12_000_000, `${ym(-1)}-06`);
      const res = await app.get('/metrics/emergency-fund');
      expect(res.body.basedOnMonths).toBe(2);
      expect(res.body.avgMonthlyExpense).toBe(10_000_000);
      expect(res.body.note).toBe('dựa trên 2 tháng');
    });

    it('target defaults to 6 months and is adjustable; investable cash = avg net + surplus over target', async () => {
      const { bank, sav } = await history();
      await app.post('/holding-changes', { accountId: sav.id, cashAccountId: bank.id, asset: 'So', assetClass: 'SAVINGS', type: 'BUY', date: `${ym(-1)}-20`, quantity: 1, price: 20_000_000, annualRate: 5 });
      // cash 10tr + savings 20tr = 30tr, avg expense 10tr, target 6 -> needs 60tr, surplus 0
      let inv = (await app.get('/metrics/investable-cash')).body;
      expect(inv).toEqual(expect.objectContaining({ status: 'ok', avgMonthlyNet: 10_000_000, surplusOverTarget: 0, investableCash: 10_000_000, targetMonths: 6, basedOnMonths: 3 }));

      expect((await app.put('/settings/emergency-fund-target', { months: 0 })).status).toBe(400);
      const set = await app.put('/settings/emergency-fund-target', { months: 2 });
      expect(set.body.months).toBe(2);
      // needs 20tr, has 30tr -> surplus 10tr
      inv = (await app.get('/metrics/investable-cash')).body;
      expect(inv).toEqual(expect.objectContaining({ targetMonths: 2, surplusOverTarget: 10_000_000, investableCash: 20_000_000 }));
      expect((await app.get('/metrics/emergency-fund')).body.targetMonths).toBe(2);
    });
  });

  describe('Budget', () => {
    it('sets a limit for the current month, tracks usage, and never blocks a Transaction', async () => {
      const bank = await account('Bank');
      const food = await cat('Ăn uống');
      const set = await app.put(`/budgets/${ym(0)}/${food.id}`, { limit: 1_000_000 });
      expect(set.status).toBe(200);
      await txn(bank, 'Ăn uống', 1_500_000, `${ym(0)}-02`); // over the limit, still accepted
      await txn(bank, 'Ăn uống', 700_000, `${ym(-1)}-02`); // other month, ignored
      const res = await app.get(`/budgets?month=${ym(0)}`);
      expect(res.body.budgets).toEqual([
        expect.objectContaining({ categoryId: food.id, name: 'Ăn uống', limit: 1_000_000, spent: 1_500_000, remaining: -500_000, percentUsed: 150, over: true }),
      ]);
    });

    it('Categories without a limit have no bar; only expense Categories take a valid limit', async () => {
      const food = await cat('Ăn uống');
      const salary = await cat('Lương');
      expect((await app.get(`/budgets?month=${ym(0)}`)).body.budgets).toEqual([]);
      expect((await app.put(`/budgets/${ym(0)}/${salary.id}`, { limit: 1 })).status).toBe(400);
      expect((await app.put(`/budgets/${ym(0)}/${food.id}`, { limit: -5 })).status).toBe(400);
      expect((await app.put(`/budgets/${ym(0)}/99999`, { limit: 5 })).status).toBe(404);
    });

    it('copies last month into a new month; edits change only the current month onward; the past is locked', async () => {
      const food = await cat('Ăn uống');
      const fun = await cat('Giải trí');
      await app.put(`/budgets/${ym(0)}/${food.id}`, { limit: 3_000_000 });
      await app.put(`/budgets/${ym(0)}/${fun.id}`, { limit: 500_000 });

      const next = (await app.get(`/budgets?month=${ym(1)}`)).body;
      expect(next.copiedFrom).toBe(ym(0));
      expect(next.budgets.map((b: any) => [b.name, b.limit]).sort()).toEqual([['Giải trí', 500_000], ['Ăn uống', 3_000_000]].sort());

      // editing next month leaves this month alone; removing a limit removes the bar
      await app.put(`/budgets/${ym(1)}/${food.id}`, { limit: 4_000_000 });
      await app.delete(`/budgets/${ym(1)}/${fun.id}`);
      const n2 = (await app.get(`/budgets?month=${ym(1)}`)).body.budgets;
      expect(n2.map((b: any) => [b.name, b.limit])).toEqual([['Ăn uống', 4_000_000]]);
      const cur = (await app.get(`/budgets?month=${ym(0)}`)).body.budgets;
      expect(cur.find((b: any) => b.name === 'Ăn uống').limit).toBe(3_000_000);
      expect(cur).toHaveLength(2);

      // past months cannot be edited
      expect((await app.put(`/budgets/${ym(-1)}/${food.id}`, { limit: 1 })).status).toBe(400);
      expect((await app.delete(`/budgets/${ym(-1)}/${food.id}`)).status).toBe(400);
    });
  });
});
