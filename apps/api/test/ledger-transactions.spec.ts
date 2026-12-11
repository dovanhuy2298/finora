import { startApp, TestApp } from './harness/app';

describe('Ledger: categories, transactions, transfers', () => {
  let app: TestApp;
  beforeAll(async () => {
    app = await startApp();
  });
  afterAll(() => app.close());
  beforeEach(() => app.reset());

  const account = async (name: string, openingBalance = 0, kind = 'BANK') =>
    (await app.post('/accounts', { name, kind, openingBalance })).body;
  const category = async (name: string) => {
    const all = (await app.get('/categories')).body as any[];
    return all.find((c) => c.name === name);
  };
  const balance = async (id: number) => (await app.get(`/accounts/${id}`)).body.balance;

  describe('categories', () => {
    it('ships seeded income/expense categories plus two system categories', async () => {
      const res = await app.get('/categories');
      expect(res.status).toBe(200);
      const byKind = (k: string) => res.body.filter((c: any) => c.kind === k && !c.system).map((c: any) => c.name);
      expect(byKind('EXPENSE')).toEqual([
        'Ăn uống', 'Đi lại', 'Nhà ở và hóa đơn', 'Mua sắm', 'Sức khỏe', 'Giáo dục', 'Giải trí', 'Gia đình', 'Khác',
      ]);
      expect(byKind('INCOME')).toEqual(['Lương', 'Thưởng', 'Thu nhập khác']);
      const system = res.body.filter((c: any) => c.system).map((c: any) => c.system).sort();
      expect(system).toEqual(['BALANCE_ADJUSTMENT', 'INVESTMENT_INCOME']);
    });

    it('adds, renames and archives categories; system ones are protected', async () => {
      const created = await app.post('/categories', { name: 'Thú cưng', kind: 'EXPENSE' });
      expect(created.status).toBe(201);
      expect((await app.post('/categories', { name: 'Thú cưng', kind: 'EXPENSE' })).status).toBe(409);
      const renamed = await app.patch(`/categories/${created.body.id}`, { name: 'Vật nuôi' });
      expect(renamed.body.name).toBe('Vật nuôi');
      const archived = await app.patch(`/categories/${created.body.id}`, { archived: true });
      expect(archived.body.archived).toBe(true);

      const sys = (await app.get('/categories')).body.find((c: any) => c.system === 'INVESTMENT_INCOME');
      expect((await app.patch(`/categories/${sys.id}`, { name: 'x' })).status).toBe(400);
      expect((await app.patch(`/categories/${sys.id}`, { archived: true })).status).toBe(400);
      expect((await app.delete(`/categories/${sys.id}`)).status).toBe(400);
    });

    it('deletes an unused category but only archives one that has transactions', async () => {
      const acc = await account('Bank');
      const unused = (await app.post('/categories', { name: 'Tạm', kind: 'EXPENSE' })).body;
      expect((await app.delete(`/categories/${unused.id}`)).status).toBe(200);
      expect((await app.get('/categories')).body.find((c: any) => c.id === unused.id)).toBeUndefined();

      const food = await category('Ăn uống');
      await app.post('/transactions', { accountId: acc.id, categoryId: food.id, amount: 50000, date: '2026-12-01' });
      const del = await app.delete(`/categories/${food.id}`);
      expect(del.status).toBe(409);
      expect((await app.patch(`/categories/${food.id}`, { archived: true })).body.archived).toBe(true);
      // archived categories take no new transactions
      const again = await app.post('/transactions', { accountId: acc.id, categoryId: food.id, amount: 1000, date: '2026-12-02' });
      expect(again.status).toBe(400);
    });
  });

  describe('transactions', () => {
    it('balance follows a chain of create, edit and delete', async () => {
      const acc = await account('Bank', 1000000);
      const food = await category('Ăn uống');
      const salary = await category('Lương');

      const income = await app.post('/transactions', { accountId: acc.id, categoryId: salary.id, amount: 20200000, date: '2026-12-01', note: 'Lương T12' });
      expect(income.status).toBe(201);
      expect(income.body).toMatchObject({ type: 'INCOME', amount: 20200000, note: 'Lương T12', date: '2026-12-01' });
      expect(await balance(acc.id)).toBe(21200000);

      const spend = await app.post('/transactions', { accountId: acc.id, categoryId: food.id, amount: 300000, date: '2026-12-02' });
      expect(spend.body.type).toBe('EXPENSE');
      expect(await balance(acc.id)).toBe(20900000);

      await app.patch(`/transactions/${spend.body.id}`, { amount: 450000 });
      expect(await balance(acc.id)).toBe(20750000);

      // edit may switch to an income category: direction follows the category
      await app.patch(`/transactions/${spend.body.id}`, { categoryId: salary.id });
      expect(await balance(acc.id)).toBe(21650000);

      // and move to another account
      const other = await account('Cash', 0, 'CASH');
      await app.patch(`/transactions/${spend.body.id}`, { accountId: other.id });
      expect(await balance(acc.id)).toBe(21200000);
      expect(await balance(other.id)).toBe(450000);

      expect((await app.delete(`/transactions/${income.body.id}`)).status).toBe(200);
      expect(await balance(acc.id)).toBe(1000000);
      expect((await app.get(`/transactions/${income.body.id}`)).status).toBe(404);
    });

    it('validates input', async () => {
      const acc = await account('Bank');
      const food = await category('Ăn uống');
      const ok = { accountId: acc.id, categoryId: food.id, amount: 1000, date: '2026-12-01' };
      expect((await app.post('/transactions', { ...ok, amount: 0 })).status).toBe(400);
      expect((await app.post('/transactions', { ...ok, amount: -5 })).status).toBe(400);
      expect((await app.post('/transactions', { ...ok, amount: 10.5 })).status).toBe(400);
      expect((await app.post('/transactions', { ...ok, date: 'tomorrow' })).status).toBe(400);
      expect((await app.post('/transactions', { ...ok, accountId: 999 })).status).toBe(404);
      expect((await app.post('/transactions', { ...ok, categoryId: 999 })).status).toBe(404);
      const adj = (await app.get('/categories')).body.find((c: any) => c.system === 'BALANCE_ADJUSTMENT');
      expect((await app.post('/transactions', { ...ok, categoryId: adj.id })).status).toBe(400);
    });

    it('filters by account, category and date range (inclusive)', async () => {
      const a = await account('A');
      const b = await account('B');
      const food = await category('Ăn uống');
      const travel = await category('Đi lại');
      const mk = (acc: any, cat: any, date: string, amount = 1000) =>
        app.post('/transactions', { accountId: acc.id, categoryId: cat.id, amount, date });
      await mk(a, food, '2026-11-30');
      await mk(a, travel, '2026-12-01');
      await mk(b, food, '2026-12-15');
      await mk(b, travel, '2026-12-31');

      const q = async (qs: string) => (await app.get(`/transactions${qs}`)).body.map((t: any) => t.date);
      expect(await q('')).toEqual(['2026-12-31', '2026-12-15', '2026-12-01', '2026-11-30']);
      expect(await q(`?accountId=${b.id}`)).toEqual(['2026-12-31', '2026-12-15']);
      expect(await q(`?categoryId=${food.id}`)).toEqual(['2026-12-15', '2026-11-30']);
      expect(await q('?from=2026-12-01&to=2026-12-15')).toEqual(['2026-12-15', '2026-12-01']);
      expect(await q(`?accountId=${a.id}&categoryId=${travel.id}`)).toEqual(['2026-12-01']);
    });

    it('pages results newest first, with totals that respect the filters', async () => {
      const a = await account('A');
      const food = await category('Ăn uống');
      const travel = await category('Đi lại');
      for (let d = 1; d <= 5; d++) {
        await app.post('/transactions', { accountId: a.id, categoryId: d % 2 ? food.id : travel.id, amount: 1000, date: `2026-12-0${d}` });
      }
      const p1 = (await app.get('/transactions?page=1&pageSize=2')).body;
      expect(p1.items.map((t: any) => t.date)).toEqual(['2026-12-05', '2026-12-04']);
      expect(p1).toMatchObject({ total: 5, page: 1, pageSize: 2, totalPages: 3 });
      const p3 = (await app.get('/transactions?page=3&pageSize=2')).body;
      expect(p3.items.map((t: any) => t.date)).toEqual(['2026-12-01']);
      expect((await app.get('/transactions?page=9&pageSize=2')).body.items).toEqual([]);

      const filtered = (await app.get(`/transactions?page=1&pageSize=2&categoryId=${food.id}&from=2026-12-02`)).body;
      expect(filtered.items.map((t: any) => t.date)).toEqual(['2026-12-05', '2026-12-03']);
      expect(filtered).toMatchObject({ total: 2, totalPages: 1 });
      expect((await app.get('/transactions?page=1')).body.pageSize).toBe(20);
    });

    it('rejects bad paging and an inverted date range', async () => {
      expect((await app.get('/transactions?page=0')).status).toBe(400);
      expect((await app.get('/transactions?pageSize=101')).status).toBe(400);
      expect((await app.get('/transactions?page=x')).status).toBe(400);
      expect((await app.get('/transactions?from=2026-12-10&to=2026-12-01')).status).toBe(400);
    });
  });

  describe('transfers', () => {
    it('moves money between accounts and is neither income nor expense', async () => {
      const bank = await account('Bank', 5000000);
      const stock = await account('SSI', 0, 'GOLD');
      const res = await app.post('/transfers', { fromAccountId: bank.id, toAccountId: stock.id, amount: 2000000, date: '2026-12-03', note: 'Nạp' });
      expect(res.status).toBe(201);
      expect(await balance(bank.id)).toBe(3000000);
      expect(await balance(stock.id)).toBe(2000000);
      expect((await app.get('/transactions')).body).toEqual([]);

      await app.patch(`/transfers/${res.body.id}`, { amount: 1500000 });
      expect(await balance(bank.id)).toBe(3500000);
      expect(await balance(stock.id)).toBe(1500000);

      expect((await app.get('/transfers')).body).toHaveLength(1);
      expect((await app.delete(`/transfers/${res.body.id}`)).status).toBe(200);
      expect(await balance(bank.id)).toBe(5000000);
      expect(await balance(stock.id)).toBe(0);
    });

    it('rejects same-account, unknown-account and non-positive transfers', async () => {
      const a = await account('A');
      const b = await account('B');
      const ok = { fromAccountId: a.id, toAccountId: b.id, amount: 1000, date: '2026-12-01' };
      expect((await app.post('/transfers', { ...ok, toAccountId: a.id })).status).toBe(400);
      expect((await app.post('/transfers', { ...ok, toAccountId: 999 })).status).toBe(404);
      expect((await app.post('/transfers', { ...ok, amount: 0 })).status).toBe(400);
    });
  });

  describe('balance adjustment', () => {
    it('creates an adjustment transaction so the account matches the statement', async () => {
      const acc = await account('Bank', 1000000);
      const down = await app.post(`/accounts/${acc.id}/balance-adjustments`, { actualBalance: 900000, date: '2026-12-05' });
      expect(down.status).toBe(201);
      expect(down.body).toMatchObject({ type: 'EXPENSE', amount: 100000 });
      expect(await balance(acc.id)).toBe(900000);

      const up = await app.post(`/accounts/${acc.id}/balance-adjustments`, { actualBalance: 1250000, date: '2026-12-06' });
      expect(up.body).toMatchObject({ type: 'INCOME', amount: 350000 });
      expect(await balance(acc.id)).toBe(1250000);

      const adjustmentCat = (await app.get('/categories')).body.find((c: any) => c.system === 'BALANCE_ADJUSTMENT');
      expect(up.body.categoryId).toBe(adjustmentCat.id);
      expect((await app.post(`/accounts/${acc.id}/balance-adjustments`, { actualBalance: 1250000, date: '2026-12-07' })).status).toBe(400);

      await app.delete(`/transactions/${down.body.id}`);
      expect(await balance(acc.id)).toBe(1350000);
    });
  });
});
