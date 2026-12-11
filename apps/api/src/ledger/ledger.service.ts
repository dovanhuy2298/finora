import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { CLOCK, Clock } from '../clock';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { ymd } from '../common/format';
import { PriceService, ResolvedPrice } from '../price/price.service';

// Stocks are paused: SECURITIES accounts and STOCK holdings can no longer be entered. Existing rows still read fine,
// so INVESTMENT_KINDS keeps SECURITIES for grouping legacy accounts.
const ACCOUNT_KINDS = ['CASH', 'BANK', 'EWALLET', 'GOLD'] as const;
const INVESTMENT_KINDS = ['SECURITIES', 'GOLD'];
const CATEGORY_KINDS = ['INCOME', 'EXPENSE'] as const;

const SEED_EXPENSE = ['Ăn uống', 'Đi lại', 'Nhà ở và hóa đơn', 'Mua sắm', 'Sức khỏe', 'Giáo dục', 'Giải trí', 'Gia đình', 'Khác'];
const SEED_INCOME = ['Lương', 'Thưởng', 'Thu nhập khác'];

const ASSET_CLASSES = ['GOLD', 'FOREIGN_CURRENCY', 'SAVINGS'] as const;
const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);

type Body = Record<string, any>;

/** The single module through which all money figures are produced. VND is an integer Decimal. */
@Injectable()
export class LedgerService {
  constructor(private readonly prisma: PrismaService, private readonly prices: PriceService, @Inject(CLOCK) private readonly clock: Clock) {}

  // ---- validation helpers -------------------------------------------------

  private str(v: unknown, field: string): string {
    if (typeof v !== 'string' || !v.trim()) throw new BadRequestException(`${field} is required`);
    return v.trim();
  }

  private int(v: unknown, field: string, opts: { positive?: boolean } = {}): Prisma.Decimal {
    if (typeof v !== 'number' || !Number.isSafeInteger(v)) throw new BadRequestException(`${field} must be an integer VND amount`);
    if (opts.positive && v <= 0) throw new BadRequestException(`${field} must be greater than 0`);
    return new Prisma.Decimal(v);
  }

  private date(v: unknown, field = 'date'): Date {
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new BadRequestException(`${field} must be YYYY-MM-DD`);
    const d = new Date(`${v}T00:00:00.000Z`);
    if (Number.isNaN(d.getTime()) || ymd(d) !== v) throw new BadRequestException(`${field} is not a valid date`);
    return d;
  }

  private note(v: unknown): string | null {
    if (v === undefined || v === null || v === '') return null;
    if (typeof v !== 'string') throw new BadRequestException('note must be a string');
    return v;
  }

  private id(v: unknown, field: string): number {
    if (typeof v !== 'number' || !Number.isInteger(v)) throw new BadRequestException(`${field} is required`);
    return v;
  }

  // ---- accounts -----------------------------------------------------------

  /** Balances from the full history, or, with `asOf` (a Date), only what is dated on or before it. */
  private async balances(ids?: number[], asOf?: Date): Promise<Map<number, Prisma.Decimal>> {
    const upTo = asOf ? { date: { lte: asOf } } : {};
    const where = { ...(ids ? { accountId: { in: ids } } : {}), ...upTo };
    const [accounts, txns, outs, ins, hcs] = await Promise.all([
      this.prisma.account.findMany({ where: ids ? { id: { in: ids } } : {} }),
      this.prisma.transaction.groupBy({ by: ['accountId', 'type'], where, _sum: { amount: true } }),
      this.prisma.transfer.groupBy({ by: ['fromAccountId'], where: { ...(ids ? { fromAccountId: { in: ids } } : {}), ...upTo }, _sum: { amount: true } }),
      this.prisma.transfer.groupBy({ by: ['toAccountId'], where: { ...(ids ? { toAccountId: { in: ids } } : {}), ...upTo }, _sum: { amount: true } }),
      this.prisma.holdingChange.groupBy({ by: ['cashAccountId', 'type'], where: { ...(ids ? { cashAccountId: { in: ids } } : {}), ...upTo }, _sum: { cashAmount: true } }),
    ]);
    const result = new Map<number, Prisma.Decimal>();
    for (const a of accounts) result.set(a.id, a.openingBalance);
    const add = (id: number, delta: Prisma.Decimal | null) => result.set(id, (result.get(id) ?? new Prisma.Decimal(0)).plus(delta ?? 0));
    for (const t of txns) add(t.accountId, t.type === 'INCOME' ? t._sum.amount : (t._sum.amount ?? new Prisma.Decimal(0)).neg());
    for (const t of outs) add(t.fromAccountId, (t._sum.amount ?? new Prisma.Decimal(0)).neg());
    for (const t of ins) add(t.toAccountId, t._sum.amount);
    for (const h of hcs) add(h.cashAccountId, h.type === 'SELL' ? h._sum.cashAmount : (h._sum.cashAmount ?? D(0)).neg());
    return result;
  }

  private accountView(a: { id: number; name: string; kind: string; openingBalance: Prisma.Decimal }, balance: Prisma.Decimal) {
    return {
      id: a.id,
      name: a.name,
      kind: a.kind,
      group: INVESTMENT_KINDS.includes(a.kind) ? 'INVESTMENT' : 'MONEY',
      openingBalance: a.openingBalance.toNumber(),
      balance: balance.toNumber(),
    };
  }

  async createAccount(body: Body) {
    const name = this.str(body.name, 'name');
    if (!ACCOUNT_KINDS.includes(body.kind)) throw new BadRequestException(`kind must be one of ${ACCOUNT_KINDS.join(', ')}`);
    const openingBalance = body.openingBalance === undefined ? new Prisma.Decimal(0) : this.int(body.openingBalance, 'openingBalance');
    const a = await this.prisma.account.create({ data: { name, kind: body.kind, openingBalance } });
    return this.accountView(a, a.openingBalance);
  }

  async listAccounts() {
    const [accounts, balances] = await Promise.all([this.prisma.account.findMany({ orderBy: { id: 'asc' } }), this.balances()]);
    return accounts.map((a) => this.accountView(a, balances.get(a.id)!));
  }

  async getAccount(id: number) {
    const a = await this.prisma.account.findUnique({ where: { id } });
    if (!a) throw new NotFoundException('account not found');
    return this.accountView(a, (await this.balances([id])).get(id)!);
  }

  async adjustBalance(accountId: number, body: Body) {
    const actual = this.int(body.actualBalance, 'actualBalance');
    const date = this.date(body.date);
    const note = this.note(body.note);
    const account = await this.getAccount(accountId);
    const delta = actual.minus(account.balance);
    if (delta.isZero()) throw new BadRequestException('balance already matches; nothing to adjust');
    const category = await this.systemCategory('BALANCE_ADJUSTMENT');
    const t = await this.prisma.transaction.create({
      data: { accountId, categoryId: category.id, type: delta.gt(0) ? 'INCOME' : 'EXPENSE', amount: delta.abs(), date, note },
    });
    return this.txnView(t);
  }

  // ---- categories ---------------------------------------------------------

  private async ensureSeeded() {
    if ((await this.prisma.category.count()) > 0) return;
    await this.prisma.category.createMany({
      skipDuplicates: true,
      data: [
        ...SEED_EXPENSE.map((name) => ({ name, kind: 'EXPENSE' as const })),
        ...SEED_INCOME.map((name) => ({ name, kind: 'INCOME' as const })),
        { name: 'Thu nhập đầu tư', kind: 'INCOME' as const, system: 'INVESTMENT_INCOME' as const },
        { name: 'Điều chỉnh số dư', kind: 'EXPENSE' as const, system: 'BALANCE_ADJUSTMENT' as const },
      ],
    });
  }

  private async systemCategory(system: 'INVESTMENT_INCOME' | 'BALANCE_ADJUSTMENT') {
    await this.ensureSeeded();
    return this.prisma.category.findUniqueOrThrow({ where: { system } });
  }

  private categoryView(c: { id: number; name: string; kind: string; system: string | null; archived: boolean }) {
    return { id: c.id, name: c.name, kind: c.kind, system: c.system, archived: c.archived };
  }

  async listCategories() {
    await this.ensureSeeded();
    return (await this.prisma.category.findMany({ orderBy: { id: 'asc' } })).map((c) => this.categoryView(c));
  }

  async createCategory(body: Body) {
    await this.ensureSeeded();
    const name = this.str(body.name, 'name');
    if (!CATEGORY_KINDS.includes(body.kind)) throw new BadRequestException('kind must be INCOME or EXPENSE');
    try {
      return this.categoryView(await this.prisma.category.create({ data: { name, kind: body.kind } }));
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('category already exists');
      throw e;
    }
  }

  private async findCategory(id: number) {
    await this.ensureSeeded();
    const c = await this.prisma.category.findUnique({ where: { id } });
    if (!c) throw new NotFoundException('category not found');
    return c;
  }

  async updateCategory(id: number, body: Body) {
    const c = await this.findCategory(id);
    if (c.system) throw new BadRequestException('system categories cannot be changed');
    const data: Prisma.CategoryUpdateInput = {};
    if (body.name !== undefined) data.name = this.str(body.name, 'name');
    if (body.archived !== undefined) {
      if (typeof body.archived !== 'boolean') throw new BadRequestException('archived must be boolean');
      data.archived = body.archived;
    }
    try {
      return this.categoryView(await this.prisma.category.update({ where: { id }, data }));
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('category already exists');
      throw e;
    }
  }

  async deleteCategory(id: number) {
    const c = await this.findCategory(id);
    if (c.system) throw new BadRequestException('system categories cannot be deleted');
    if ((await this.prisma.transaction.count({ where: { categoryId: id } })) > 0)
      throw new ConflictException('category has transactions; archive it instead');
    await this.prisma.category.delete({ where: { id } });
    return { deleted: true };
  }

  // ---- transactions -------------------------------------------------------

  private txnView(t: { id: number; accountId: number; categoryId: number; type: string; amount: Prisma.Decimal; date: Date; note: string | null; sourceAccountId: number | null; sourceAsset: string | null }) {
    return {
      id: t.id, accountId: t.accountId, categoryId: t.categoryId, type: t.type, amount: t.amount.toNumber(), date: ymd(t.date), note: t.note,
      sourceHolding: t.sourceAccountId !== null && t.sourceAsset !== null ? { accountId: t.sourceAccountId, asset: t.sourceAsset } : null,
    };
  }

  private async requireAccount(id: number) {
    if (!(await this.prisma.account.findUnique({ where: { id } }))) throw new NotFoundException('account not found');
  }

  /** Validates a Transaction body into row data (nothing is written). */
  private async prepareTransaction(body: Body) {
    const accountId = this.id(body.accountId, 'accountId');
    const categoryId = this.id(body.categoryId, 'categoryId');
    const amount = this.int(body.amount, 'amount', { positive: true });
    const date = this.date(body.date);
    const note = this.note(body.note);
    await this.requireAccount(accountId);
    const category = await this.findCategory(categoryId);
    if (category.system === 'BALANCE_ADJUSTMENT') throw new BadRequestException('use the balance-adjustments endpoint');
    if (category.archived) throw new BadRequestException('category is archived');
    const source = await this.parseSource(body.sourceHolding, category.system);
    return { accountId, categoryId, type: category.kind, amount, date, note, sourceAccountId: source?.accountId ?? null, sourceAsset: source?.asset ?? null };
  }

  async createTransaction(body: Body) {
    return this.txnView(await this.prisma.transaction.create({ data: await this.prepareTransaction(body) }));
  }

  /**
   * Writes many Transactions all-or-nothing in one database transaction: every body is validated first, and if
   * anything fails nothing is written. `inSameTransaction` runs inside that transaction (the Import module uses it
   * to mark the import confirmed atomically with the rows).
   */
  async createTransactions(bodies: Body[], inSameTransaction?: (tx: Prisma.TransactionClient) => Promise<void>) {
    const data: Awaited<ReturnType<LedgerService['prepareTransaction']>>[] = [];
    for (const b of bodies) data.push(await this.prepareTransaction(b));
    return this.prisma.$transaction(async (tx) => {
      if (inSameTransaction) await inSameTransaction(tx);
      const out = [];
      for (const d of data) out.push(this.txnView(await tx.transaction.create({ data: d })));
      return out;
    });
  }

  private posInt(v: string, field: string, max?: number) {
    if (!/^\d+$/.test(v)) throw new BadRequestException(`${field} must be an integer`);
    const n = Number(v);
    if (max !== undefined && (n < 1 || n > max)) throw new BadRequestException(`${field} must be between 1 and ${max}`);
    return n;
  }

  /** Filters shared by the plain and the paged list: accountId, categoryId, from, to (inclusive, YYYY-MM-DD). */
  private transactionWhere(q: Record<string, string | undefined>): Prisma.TransactionWhereInput {
    const where: Prisma.TransactionWhereInput = {};
    if (q.accountId) where.accountId = this.posInt(q.accountId, 'accountId');
    if (q.categoryId) where.categoryId = this.posInt(q.categoryId, 'categoryId');
    const from = q.from ? this.date(q.from, 'from') : undefined;
    const to = q.to ? this.date(q.to, 'to') : undefined;
    if (from && to && from > to) throw new BadRequestException('from must not be after to');
    if (from || to) where.date = { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) };
    return where;
  }

  private static readonly TXN_ORDER = [{ date: 'desc' as const }, { id: 'desc' as const }];

  async listTransactions(q: Record<string, string | undefined>) {
    const rows = await this.prisma.transaction.findMany({ where: this.transactionWhere(q), orderBy: LedgerService.TXN_ORDER });
    return rows.map((t) => this.txnView(t));
  }

  /** One page of Transactions (newest first) with the total for the same filters. `page` is 1-based; `pageSize` defaults to 20, max 100. */
  async listTransactionsPage(q: Record<string, string | undefined>) {
    const where = this.transactionWhere(q);
    const pageSize = q.pageSize ? this.posInt(q.pageSize, 'pageSize', 100) : 20;
    const page = q.page ? this.posInt(q.page, 'page') : 1;
    if (page < 1) throw new BadRequestException('page must be at least 1');
    const [total, rows] = await Promise.all([
      this.prisma.transaction.count({ where }),
      this.prisma.transaction.findMany({ where, orderBy: LedgerService.TXN_ORDER, skip: (page - 1) * pageSize, take: pageSize }),
    ]);
    return { items: rows.map((t) => this.txnView(t)), total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
  }

  private async findTransaction(id: number) {
    const t = await this.prisma.transaction.findUnique({ where: { id }, include: { category: true } });
    if (!t) throw new NotFoundException('transaction not found');
    return t;
  }

  async getTransaction(id: number) {
    return this.txnView(await this.findTransaction(id));
  }

  async updateTransaction(id: number, body: Body) {
    const current = await this.findTransaction(id);
    const adjustment = current.category.system === 'BALANCE_ADJUSTMENT';
    const data: Prisma.TransactionUncheckedUpdateInput = {};
    if (body.amount !== undefined) data.amount = this.int(body.amount, 'amount', { positive: true });
    if (body.date !== undefined) data.date = this.date(body.date);
    if (body.note !== undefined) data.note = this.note(body.note);
    if (body.accountId !== undefined) {
      data.accountId = this.id(body.accountId, 'accountId');
      await this.requireAccount(data.accountId);
    }
    if (body.categoryId !== undefined && body.categoryId !== current.categoryId) {
      if (adjustment) throw new BadRequestException('balance adjustments keep their category');
      const category = await this.findCategory(this.id(body.categoryId, 'categoryId'));
      if (category.system === 'BALANCE_ADJUSTMENT') throw new BadRequestException('use the balance-adjustments endpoint');
      if (category.archived) throw new BadRequestException('category is archived');
      data.categoryId = category.id;
      data.type = category.kind;
    }
    const finalSystem = data.categoryId !== undefined ? (await this.findCategory(data.categoryId as number)).system : current.category.system;
    const sourceBody = body.sourceHolding !== undefined ? body.sourceHolding : current.sourceAccountId !== null ? { accountId: current.sourceAccountId, asset: current.sourceAsset } : null;
    const source = await this.parseSource(sourceBody, finalSystem);
    data.sourceAccountId = source?.accountId ?? null;
    data.sourceAsset = source?.asset ?? null;
    return this.txnView(await this.prisma.transaction.update({ where: { id }, data }));
  }

  async deleteTransaction(id: number) {
    await this.findTransaction(id);
    await this.prisma.transaction.delete({ where: { id } });
    return { deleted: true };
  }

  // ---- transfers ----------------------------------------------------------

  private transferView(t: { id: number; fromAccountId: number; toAccountId: number; amount: Prisma.Decimal; date: Date; note: string | null }) {
    return { id: t.id, fromAccountId: t.fromAccountId, toAccountId: t.toAccountId, amount: t.amount.toNumber(), date: ymd(t.date), note: t.note };
  }

  async createTransfer(body: Body) {
    const fromAccountId = this.id(body.fromAccountId, 'fromAccountId');
    const toAccountId = this.id(body.toAccountId, 'toAccountId');
    const amount = this.int(body.amount, 'amount', { positive: true });
    const date = this.date(body.date);
    const note = this.note(body.note);
    if (fromAccountId === toAccountId) throw new BadRequestException('transfer needs two different accounts');
    await this.requireAccount(fromAccountId);
    await this.requireAccount(toAccountId);
    return this.transferView(await this.prisma.transfer.create({ data: { fromAccountId, toAccountId, amount, date, note } }));
  }

  async listTransfers() {
    return (await this.prisma.transfer.findMany({ orderBy: [{ date: 'desc' }, { id: 'desc' }] })).map((t) => this.transferView(t));
  }

  private async findTransfer(id: number) {
    const t = await this.prisma.transfer.findUnique({ where: { id } });
    if (!t) throw new NotFoundException('transfer not found');
    return t;
  }

  async getTransfer(id: number) {
    return this.transferView(await this.findTransfer(id));
  }

  async updateTransfer(id: number, body: Body) {
    const current = await this.findTransfer(id);
    const data: Prisma.TransferUncheckedUpdateInput = {};
    if (body.amount !== undefined) data.amount = this.int(body.amount, 'amount', { positive: true });
    if (body.date !== undefined) data.date = this.date(body.date);
    if (body.note !== undefined) data.note = this.note(body.note);
    if (body.fromAccountId !== undefined) data.fromAccountId = this.id(body.fromAccountId, 'fromAccountId');
    if (body.toAccountId !== undefined) data.toAccountId = this.id(body.toAccountId, 'toAccountId');
    const from = (data.fromAccountId as number | undefined) ?? current.fromAccountId;
    const to = (data.toAccountId as number | undefined) ?? current.toAccountId;
    if (from === to) throw new BadRequestException('transfer needs two different accounts');
    await this.requireAccount(from);
    await this.requireAccount(to);
    return this.transferView(await this.prisma.transfer.update({ where: { id }, data }));
  }

  async deleteTransfer(id: number) {
    await this.findTransfer(id);
    await this.prisma.transfer.delete({ where: { id } });
    return { deleted: true };
  }

  // ---- holding changes and holdings ---------------------------------------

  private async parseSource(v: unknown, system: string | null) {
    if (v === undefined || v === null) return null;
    if (system !== 'INVESTMENT_INCOME') throw new BadRequestException('sourceHolding needs the investment income category');
    const o = v as Body;
    const accountId = this.id(o.accountId, 'sourceHolding.accountId');
    const asset = this.str(o.asset, 'sourceHolding.asset');
    if ((await this.prisma.holdingChange.count({ where: { accountId, asset } })) === 0) throw new NotFoundException('source holding not found');
    return { accountId, asset };
  }

  private hcView(h: any) {
    return {
      id: h.id, accountId: h.accountId, cashAccountId: h.cashAccountId, asset: h.asset, assetClass: h.assetClass, type: h.type, date: ymd(h.date),
      quantity: h.quantity.toNumber(), price: h.price.toNumber(), fee: h.fee.toNumber(), tax: h.tax.toNumber(),
      annualRate: h.annualRate?.toNumber() ?? null, interest: h.interest?.toNumber() ?? null, cashAmount: h.cashAmount.toNumber(), note: h.note,
    };
  }

  private nonNeg(v: unknown, field: string) {
    if (v === undefined || v === null) return D(0);
    const n = this.int(v, field);
    if (n.isNeg()) throw new BadRequestException(`${field} must not be negative`);
    return n;
  }

  /** Validate a full holding-change body (create, or current row merged with a patch) into row data. */
  private async parseChange(b: Body) {
    const accountId = this.id(b.accountId, 'accountId');
    const cashAccountId = b.cashAccountId === undefined || b.cashAccountId === null ? accountId : this.id(b.cashAccountId, 'cashAccountId');
    const asset = this.str(b.asset, 'asset');
    if (!ASSET_CLASSES.includes(b.assetClass)) throw new BadRequestException(`assetClass must be one of ${ASSET_CLASSES.join(', ')}`);
    if (b.type !== 'BUY' && b.type !== 'SELL') throw new BadRequestException('type must be BUY or SELL');
    const date = this.date(b.date);
    if (typeof b.quantity !== 'number' || !Number.isFinite(b.quantity) || b.quantity <= 0) throw new BadRequestException('quantity must be greater than 0');
    const quantity = D(String(b.quantity));
    if (quantity.decimalPlaces() > 8) throw new BadRequestException('quantity has at most 8 decimal places');
    const price = this.nonNeg(b.price, 'price');
    const fee = this.nonNeg(b.fee, 'fee');
    const tax = this.nonNeg(b.tax, 'tax');
    if (b.type === 'BUY' && !tax.isZero()) throw new BadRequestException('tax applies to sales only');
    const savings = b.assetClass === 'SAVINGS';
    if (savings && !quantity.eq(1)) throw new BadRequestException('a savings book is quantity 1; price is the principal');
    const interest = b.interest === undefined || b.interest === null ? null : this.nonNeg(b.interest, 'interest');
    if (interest && !(savings && b.type === 'SELL')) throw new BadRequestException('interest applies to settling a savings book');
    let annualRate: Prisma.Decimal | null = null;
    if (b.annualRate !== undefined && b.annualRate !== null) {
      if (!savings || b.type !== 'BUY') throw new BadRequestException('annualRate applies to opening a savings book');
      if (typeof b.annualRate !== 'number' || b.annualRate < 0) throw new BadRequestException('annualRate must be a non-negative percent');
      annualRate = D(String(b.annualRate));
    }
    await this.requireAccount(accountId);
    await this.requireAccount(cashAccountId);
    const gross = quantity.times(price).toDecimalPlaces(0);
    const cashAmount = b.type === 'BUY' ? gross.plus(fee) : gross.minus(fee).minus(tax).plus(interest ?? 0);
    if (cashAmount.isNeg()) throw new BadRequestException('fee and tax exceed proceeds');
    return { accountId, cashAccountId, asset, assetClass: b.assetClass, type: b.type, date, quantity, price, fee, tax, annualRate, interest, cashAmount, note: this.note(b.note) };
  }

  /** Replays one (account, asset) chain by date (buys before sells on the same day); rejects an oversell anywhere in it. */
  private replay(rows: any[]) {
    const sorted = [...rows].sort((a, b) => a.date.getTime() - b.date.getTime() || (a.type === b.type ? 0 : a.type === 'BUY' ? -1 : 1) || a.id - b.id);
    let qty = D(0), cost = D(0), realized = D(0);
    let rate: Prisma.Decimal | null = null;
    let openedOn: Date | null = null;
    for (const r of sorted) {
      if (r.assetClass !== sorted[0].assetClass) throw new BadRequestException('an asset keeps one assetClass within an account');
      if (r.type === 'BUY') {
        cost = cost.plus(r.quantity.times(r.price).toDecimalPlaces(0)).plus(r.fee);
        qty = qty.plus(r.quantity);
        if (r.assetClass === 'SAVINGS') { rate = r.annualRate; openedOn = r.date; }
      } else {
        if (r.quantity.gt(qty)) throw new BadRequestException(`cannot sell ${r.quantity} ${r.asset}; only ${qty} held on ${ymd(r.date)}`);
        const costOut = cost.times(r.quantity).div(qty);
        realized = realized.plus(r.cashAmount.minus(costOut).toDecimalPlaces(0));
        cost = cost.minus(costOut);
        qty = qty.minus(r.quantity);
        if (qty.isZero()) cost = D(0);
      }
    }
    return { qty, cost, realized, assetClass: sorted[0]?.assetClass as string | undefined, rate, openedOn };
  }

  private async chain(accountId: number, asset: string) {
    return this.prisma.holdingChange.findMany({ where: { accountId, asset } });
  }

  async createHoldingChange(body: Body) {
    const data = await this.parseChange(body);
    this.replay([...(await this.chain(data.accountId, data.asset)), { ...data, id: Number.MAX_SAFE_INTEGER }]);
    return this.hcView(await this.prisma.holdingChange.create({ data }));
  }

  private async findChange(id: number) {
    const h = await this.prisma.holdingChange.findUnique({ where: { id } });
    if (!h) throw new NotFoundException('holding change not found');
    return h;
  }

  async getHoldingChange(id: number) {
    return this.hcView(await this.findChange(id));
  }

  async listHoldingChanges(q: Record<string, string | undefined>) {
    const where: Prisma.HoldingChangeWhereInput = {};
    if (q.accountId) {
      if (!/^\d+$/.test(q.accountId)) throw new BadRequestException('accountId must be an integer');
      where.accountId = Number(q.accountId);
    }
    if (q.asset) where.asset = q.asset;
    return (await this.prisma.holdingChange.findMany({ where, orderBy: [{ date: 'desc' }, { id: 'desc' }] })).map((h) => this.hcView(h));
  }

  async updateHoldingChange(id: number, body: Body) {
    const cur = await this.findChange(id);
    const data = await this.parseChange({ ...this.hcView(cur), ...body });
    if (data.accountId !== cur.accountId || data.asset !== cur.asset) {
      this.replay((await this.chain(cur.accountId, cur.asset)).filter((r) => r.id !== id));
    }
    const others = (await this.chain(data.accountId, data.asset)).filter((r) => r.id !== id);
    this.replay([...others, { ...data, id }]);
    return this.hcView(await this.prisma.holdingChange.update({ where: { id }, data }));
  }

  async deleteHoldingChange(id: number) {
    const cur = await this.findChange(id);
    this.replay((await this.chain(cur.accountId, cur.asset)).filter((r) => r.id !== id));
    await this.prisma.holdingChange.delete({ where: { id } });
    return { deleted: true };
  }

  private today() {
    return ymd(this.clock.now());
  }

  /** Every Holding (one per account and asset) with quantity, weighted-average cost and realized P/L. */
  private async computeHoldings(asOf: string) {
    const [rows, accounts, income] = await Promise.all([
      this.prisma.holdingChange.findMany({ where: { date: { lte: this.date(asOf, 'asOf') } } }),
      this.prisma.account.findMany(),
      this.prisma.transaction.groupBy({ by: ['sourceAccountId', 'sourceAsset'], where: { sourceAccountId: { not: null } }, _sum: { amount: true } }),
    ]);
    const names = new Map(accounts.map((a) => [a.id, a.name]));
    const groups = new Map<string, any[]>();
    for (const r of rows) {
      const k = `${r.accountId}|${r.asset}`;
      groups.set(k, [...(groups.get(k) ?? []), r]);
    }
    const asOfDate = this.date(asOf, 'asOf');
    const views = [...groups.values()].map((g) => {
      const { qty, cost, realized, assetClass, rate, openedOn } = this.replay(g);
      const inc = income.find((i) => i.sourceAccountId === g[0].accountId && i.sourceAsset === g[0].asset);
      let estimatedInterest: number | null = null;
      if (assetClass === 'SAVINGS' && qty.gt(0) && rate && openedOn) {
        const days = Math.max(0, Math.round((asOfDate.getTime() - openedOn.getTime()) / 86_400_000));
        estimatedInterest = cost.times(rate).div(100).times(days).div(365).toDecimalPlaces(0).toNumber();
      }
      return {
        accountId: g[0].accountId as number,
        accountName: names.get(g[0].accountId) as string,
        asset: g[0].asset as string,
        assetClass: assetClass as string,
        quantity: qty.toNumber(),
        cost: cost.toDecimalPlaces(0).toNumber(),
        avgCost: qty.isZero() ? 0 : cost.div(qty).toDecimalPlaces(0).toNumber(),
        realizedPnl: realized.toNumber(),
        income: inc?._sum.amount?.toNumber() ?? 0,
        estimatedInterest,
      };
    });
    return views.sort((a, b) => a.accountId - b.accountId || a.asset.localeCompare(b.asset));
  }

  async listHoldings(q: Record<string, string | undefined> = {}) {
    return this.computeHoldings(q.asOf ?? this.today());
  }

  /** Distinct (asset, class) pairs currently held; feeds the price snapshot job. */
  async openAssets() {
    const open = (await this.computeHoldings(this.today())).filter((h) => h.quantity > 0);
    return [...new Map(open.map((h) => [h.asset, { asset: h.asset, assetClass: h.assetClass }])).values()];
  }

  /**
   * Portfolio: open Holdings merged across Accounts by asset, with cost weights and valuation from the Price Source.
   * Today and future dates use live prices (with stored fallback); past dates use stored prices as of that day.
   */
  async portfolio(q: Record<string, string | undefined> = {}) {
    const asOf = q.asOf ?? this.today();
    return this.valued(asOf, asOf >= this.today());
  }

  private async valued(asOf: string, live: boolean) {
    const open = (await this.computeHoldings(asOf)).filter((h) => h.quantity > 0);
    const merged = new Map<string, any>();
    for (const h of open) {
      const k = `${h.assetClass}|${h.asset}`;
      const m = merged.get(k) ?? { asset: h.asset, assetClass: h.assetClass, quantity: 0, cost: 0, realizedPnl: 0, income: 0, estimatedInterest: 0, holdings: [] };
      m.quantity += h.quantity;
      m.cost += h.cost;
      m.realizedPnl += h.realizedPnl;
      m.income += h.income;
      m.estimatedInterest += h.estimatedInterest ?? 0;
      m.holdings.push(h);
      merged.set(k, m);
    }
    const totalCost = [...merged.values()].reduce((s, m) => s + m.cost, 0);
    const none: ResolvedPrice = { asset: '', price: null, priceStatus: 'none', source: null, asOf: null, manual: false, label: null };
    const priced = await Promise.all([...merged.values()].map(async (m) => {
      if (m.assetClass === 'SAVINGS') return { m, p: null as ResolvedPrice | null };
      const p = live ? await this.prices.current(m.asset, m.assetClass) : await this.prices.atDate(m.asset, m.assetClass, asOf);
      return { m, p: p ?? none };
    }));
    const positions = priced.map(({ m, p }) => {
      const marketValue = p === null ? Math.round(m.cost + m.estimatedInterest) : p.price === null ? null : Math.round(m.quantity * p.price);
      return {
        ...m,
        avgCost: m.quantity ? Math.round(m.cost / m.quantity) : 0,
        costWeight: totalCost ? m.cost / totalCost : 0,
        price: p?.price ?? null,
        priceStatus: p === null ? 'notApplicable' : p.priceStatus,
        priceSource: p?.source ?? null,
        priceLabel: p?.label ?? null,
        priceAsOf: p?.asOf ?? null,
        priceManual: p?.manual ?? false,
        marketValue,
        unrealizedPnl: marketValue === null ? null : marketValue - Math.round(m.cost),
        weight: null as number | null,
      };
    });
    const valuedPositions = positions.filter((x) => x.marketValue !== null);
    const totalMarketValue = valuedPositions.reduce((s, x) => s + (x.marketValue as number), 0);
    for (const x of valuedPositions) x.weight = totalMarketValue ? (x.marketValue as number) / totalMarketValue : 0;
    return {
      totalCost,
      totalMarketValue,
      totalUnrealizedPnl: valuedPositions.reduce((s, x) => s + (x.unrealizedPnl as number), 0),
      unpricedAssets: positions.filter((x) => x.marketValue === null).map((x) => x.asset),
      positions,
    };
  }

  /**
   * Portfolio value over time, one point per day, valued with the prices stored as of each day.
   * A day on which a held asset has no stored price has `totalMarketValue: null` (an incomplete value is not a value).
   */
  async portfolioHistory(q: Record<string, string | undefined>) {
    const to = q.to ?? this.today();
    const toDate = this.date(to, 'to');
    const from = q.from ?? ymd(toDate.getTime() - 29 * 86_400_000);
    const fromDate = this.date(from, 'from');
    if (fromDate > toDate) throw new BadRequestException('from must not be after to');
    const days = Math.round((toDate.getTime() - fromDate.getTime()) / 86_400_000) + 1;
    if (days > 400) throw new BadRequestException('range is limited to 400 days');
    const out = [];
    for (let i = 0; i < days; i++) {
      const date = ymd(fromDate.getTime() + i * 86_400_000);
      const v = await this.valued(date, false);
      out.push({ date, totalCost: v.totalCost, totalMarketValue: v.unpricedAssets.length ? null : v.totalMarketValue, totalUnrealizedPnl: v.totalUnrealizedPnl, unpricedAssets: v.unpricedAssets });
    }
    return out;
  }

  /** Date (YYYY-MM-DD) of the oldest Transaction or Holding change, or null for an empty Ledger. */
  async firstActivityDate(): Promise<string | null> {
    const [t, h] = await Promise.all([
      this.prisma.transaction.findFirst({ orderBy: { date: 'asc' } }),
      this.prisma.holdingChange.findFirst({ orderBy: { date: 'asc' } }),
    ]);
    const dates = [t?.date, h?.date].filter((d): d is Date => !!d).map((d) => ymd(d));
    return dates.length ? dates.sort()[0] : null;
  }

  /** Money available for the Emergency fund: balances of cash/bank/e-wallet Accounts plus the principal of open savings books. */
  /** Sum of every Account balance (money and investment Accounts). */
  async totalCash(): Promise<number> {
    return [...(await this.balances()).values()].reduce((s, b) => s.plus(b), D(0)).toNumber();
  }

  async liquidPosition(asOf?: string) {
    const [accounts, balances, holdings] = await Promise.all([
      this.prisma.account.findMany(),
      this.balances(undefined, asOf ? this.date(asOf, 'asOf') : undefined),
      this.computeHoldings(asOf ?? this.today()),
    ]);
    const cashBalance = accounts
      .filter((a) => !INVESTMENT_KINDS.includes(a.kind))
      .reduce((s, a) => s.plus(balances.get(a.id) ?? 0), D(0));
    const savingsValue = holdings.filter((h) => h.assetClass === 'SAVINGS' && h.quantity > 0).reduce((s, h) => s + h.cost, 0);
    return { cashBalance: cashBalance.toNumber(), savingsValue };
  }
}
