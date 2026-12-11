import { startApp, TestApp } from './harness/app';

describe('Ledger: accounts and balances', () => {
  let app: TestApp;
  beforeAll(async () => {
    app = await startApp();
  });
  afterAll(() => app.close());
  beforeEach(() => app.reset());

  it('rejects new securities accounts while stocks are paused', async () => {
    const res = await app.post('/accounts', { name: 'SSI', kind: 'SECURITIES' });
    expect(res.status).toBe(400);
  });

  it('creates money and investment accounts; balance starts at the opening balance', async () => {
    const cash = await app.post('/accounts', { name: 'Tiền mặt', kind: 'CASH', openingBalance: 500000 });
    expect(cash.status).toBe(201);
    expect(cash.body).toMatchObject({ name: 'Tiền mặt', kind: 'CASH', group: 'MONEY', balance: 500000 });
    const stock = await app.post('/accounts', { name: 'SSI', kind: 'GOLD' });
    expect(stock.body).toMatchObject({ group: 'INVESTMENT', balance: 0 });

    const list = await app.get('/accounts');
    expect(list.status).toBe(200);
    expect(list.body.map((a: any) => [a.name, a.balance])).toEqual([
      ['Tiền mặt', 500000],
      ['SSI', 0],
    ]);
  });

  it('rejects invalid accounts and ignores a hand-set balance field', async () => {
    expect((await app.post('/accounts', { name: '', kind: 'CASH' })).status).toBe(400);
    expect((await app.post('/accounts', { name: 'X', kind: 'NOPE' })).status).toBe(400);
    expect((await app.post('/accounts', { name: 'X', kind: 'CASH', openingBalance: 1.5 })).status).toBe(400);
    const a = await app.post('/accounts', { name: 'X', kind: 'BANK', balance: 999 });
    expect(a.body.balance).toBe(0);
    expect((await app.get('/accounts/9999')).status).toBe(404);
  });
});
