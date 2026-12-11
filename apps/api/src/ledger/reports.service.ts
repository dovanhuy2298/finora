import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { CLOCK, Clock } from '../clock';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { LedgerService } from './ledger.service';
import { concentration, depositScenario, PriceChange, priceScenario, savingsVsYield } from './analysis';
import { percentChange, ratioToPercent, sharePercent, ymd } from '../common/format';

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const INSUFFICIENT = { status: 'insufficient_data', message: 'chưa đủ dữ liệu' } as const;
const TARGET_KEY = 'emergencyFundTargetMonths';
const DEFAULT_TARGET = 6;
const MAX_AVG_MONTHS = 3;

const DEFINITIONS = {
  income: 'Tổng Transaction thu trong tháng, gồm thu nhập đầu tư; không tính Transfer, dòng tiền mua/bán và điều chỉnh số dư.',
  investmentIncome: 'Phần thu thuộc Category "Thu nhập đầu tư" (cổ tức, lãi nhận về), đã nằm trong thu.',
  expense: 'Tổng Transaction chi trong tháng; không tính Transfer, dòng tiền mua/bán và điều chỉnh số dư.',
  net: 'Dòng tiền ròng = thu - chi.',
  savingsRate: 'Tỷ lệ tiết kiệm = dòng tiền ròng / thu, tính bằng phần trăm; không có khi tháng không có thu.',
};

type Row = Prisma.TransactionGetPayload<{ include: { category: true } }>;
type Rows = Row[];

/** Income/expense reports, Emergency fund, Investable cash and Budget. Part of the Ledger module: money math stays in one place. */
@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService, private readonly ledger: LedgerService, @Inject(CLOCK) private readonly clock: Clock) {}

  // ---- helpers ------------------------------------------------------------

  private month(v: unknown, field = 'month'): string {
    if (typeof v !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(v)) throw new BadRequestException(`${field} must be YYYY-MM`);
    return v;
  }

  private day(v: unknown, field: string): string {
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || ymd(new Date(`${v}T00:00:00.000Z`)) !== v) {
      throw new BadRequestException(`${field} must be YYYY-MM-DD`);
    }
    return v;
  }

  private currentMonth() {
    return this.clock.now().toISOString().slice(0, 7);
  }

  private shift(month: string, delta: number): string {
    const [y, m] = month.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1 + delta, 1)).toISOString().slice(0, 7);
  }

  private monthRange(from: string, to: string): string[] {
    const out: string[] = [];
    for (let m = from; m <= to; m = this.shift(m, 1)) out.push(m);
    return out;
  }

  private firstDay(month: string) { return new Date(`${month}-01T00:00:00.000Z`); }
  private lastDay(month: string) { return new Date(new Date(`${this.shift(month, 1)}-01T00:00:00.000Z`).getTime() - 86_400_000); }
  private pct(n: Prisma.Decimal, d: Prisma.Decimal) { return n.div(d).times(100).toDecimalPlaces(1).toNumber(); }

  /**
   * Income and expense in a date range: Transactions minus balance adjustments, plus the interest received when a
   * savings book settles (stories 21, 24), which counts as investment income on the settlement date. That interest is
   * already in the cash balance through the settlement's cashAmount, so it is only a reporting row here, never a Transaction.
   * Transfers and buy/sell cash flows are not income or expense.
   */
  private async rows(from: Date, to: Date): Promise<Row[]> {
    const [txns, settled, incomeCategory] = await Promise.all([
      this.prisma.transaction.findMany({ where: { date: { gte: from, lte: to } }, include: { category: true } }),
      this.prisma.holdingChange.findMany({ where: { type: 'SELL', assetClass: 'SAVINGS', interest: { gt: 0 }, date: { gte: from, lte: to } } }),
      this.prisma.category.findFirst({ where: { system: 'INVESTMENT_INCOME' } }),
    ]);
    const interest = settled.map((h) => ({
      id: -h.id, accountId: h.cashAccountId, categoryId: incomeCategory?.id ?? 0, type: 'INCOME', amount: h.interest!, date: h.date,
      note: `Lãi tất toán ${h.asset}`, sourceAccountId: h.accountId, sourceAsset: h.asset,
      category: incomeCategory ?? { id: 0, name: 'Thu nhập đầu tư', kind: 'INCOME', system: 'INVESTMENT_INCOME', archived: false },
    })) as unknown as Row[];
    return [...txns, ...interest].filter((r) => r.category.system !== 'BALANCE_ADJUSTMENT');
  }

  private summarize(rows: Rows) {
    let income = D(0), expense = D(0), investmentIncome = D(0);
    for (const r of rows) {
      if (r.type === 'INCOME') {
        income = income.plus(r.amount);
        if (r.category.system === 'INVESTMENT_INCOME') investmentIncome = investmentIncome.plus(r.amount);
      } else expense = expense.plus(r.amount);
    }
    const net = income.minus(expense);
    return { income, expense, investmentIncome, net, savingsRate: income.gt(0) ? this.pct(net, income) : null };
  }

  private monthView(month: string, rows: Rows) {
    const s = this.summarize(rows);
    return { month, income: s.income.toNumber(), investmentIncome: s.investmentIncome.toNumber(), expense: s.expense.toNumber(), net: s.net.toNumber(), savingsRate: s.savingsRate };
  }

  private async monthRows(month: string) {
    return this.rows(this.firstDay(month), this.lastDay(month));
  }

  // ---- reports ------------------------------------------------------------

  async monthly(q: Record<string, string | undefined>) {
    const from = this.month(q.from, 'from');
    const to = this.month(q.to, 'to');
    if (from > to) throw new BadRequestException('from must not be after to');
    const all = await this.rows(this.firstDay(from), this.lastDay(to));
    const months = this.monthRange(from, to).map((m) => this.monthView(m, all.filter((r) => r.date.toISOString().slice(0, 7) === m)));
    return { months, definitions: DEFINITIONS };
  }

  async savingsRate(q: Record<string, string | undefined>) {
    const month = this.month(q.month ?? this.currentMonth());
    const v = this.monthView(month, await this.monthRows(month));
    return { month, income: v.income, net: v.net, savingsRate: v.savingsRate, definition: DEFINITIONS.savingsRate };
  }

  async spendingByCategory(q: Record<string, string | undefined>) {
    const from = this.day(q.from, 'from');
    const to = this.day(q.to, 'to');
    if (from > to) throw new BadRequestException('from must not be after to');
    const rows = (await this.rows(new Date(`${from}T00:00:00.000Z`), new Date(`${to}T00:00:00.000Z`))).filter((r) => r.type === 'EXPENSE');
    const byCat = new Map<number, { categoryId: number; name: string; amount: Prisma.Decimal }>();
    for (const r of rows) {
      const e = byCat.get(r.categoryId) ?? { categoryId: r.categoryId, name: r.category.name, amount: D(0) };
      e.amount = e.amount.plus(r.amount);
      byCat.set(r.categoryId, e);
    }
    const total = [...byCat.values()].reduce((s, c) => s.plus(c.amount), D(0));
    const categories = [...byCat.values()]
      .sort((a, b) => b.amount.comparedTo(a.amount))
      .map((c) => ({ categoryId: c.categoryId, name: c.name, amount: c.amount.toNumber(), share: this.pct(c.amount, total) }));
    return { from, to, total: total.toNumber(), categories, definition: 'Chi theo Category trong khoảng ngày; không tính Transfer, dòng tiền mua/bán và điều chỉnh số dư.' };
  }

  /** Cash flow of a date range (inclusive): income, expense, net and the biggest expense Categories. Feeds the Digest. */
  async periodSummary(q: Record<string, string | undefined>) {
    const from = this.day(q.from, 'from');
    const to = this.day(q.to, 'to');
    if (from > to) throw new BadRequestException('from must not be after to');
    const rows = await this.rows(new Date(`${from}T00:00:00.000Z`), new Date(`${to}T00:00:00.000Z`));
    const s = this.summarize(rows);
    const spending = await this.spendingByCategory({ from, to });
    return {
      from, to,
      income: s.income.toNumber(),
      investmentIncome: s.investmentIncome.toNumber(),
      expense: s.expense.toNumber(),
      net: s.net.toNumber(),
      topCategories: spending.categories.slice(0, 3),
      definitions: { ...DEFINITIONS, topCategories: 'Ba Category chi nhiều nhất trong kỳ; share là phần trăm trên tổng chi.' },
    };
  }

  async monthComparison(q: Record<string, string | undefined>) {
    const month = this.month(q.month ?? this.currentMonth());
    const prev = this.shift(month, -1);
    const [cur, pre] = await Promise.all([this.monthRows(month), this.monthRows(prev)]);
    if (pre.length === 0) return { ...INSUFFICIENT, month, previousMonth: prev };
    const current = this.monthView(month, cur);
    const previous = this.monthView(prev, pre);
    const spend = (rows: Rows) => {
      const m = new Map<number, { name: string; amount: number }>();
      for (const r of rows.filter((x) => x.type === 'EXPENSE')) {
        const e = m.get(r.categoryId) ?? { name: r.category.name, amount: 0 };
        e.amount += r.amount.toNumber();
        m.set(r.categoryId, e);
      }
      return m;
    };
    const a = spend(cur), b = spend(pre);
    const categories = [...new Set([...a.keys(), ...b.keys()])].map((id) => {
      const c = a.get(id)?.amount ?? 0, p = b.get(id)?.amount ?? 0;
      return { categoryId: id, name: (a.get(id) ?? b.get(id))!.name, current: c, previous: p, change: c - p };
    }).sort((x, y) => Math.abs(y.change) - Math.abs(x.change));
    return {
      status: 'ok', current, previous,
      change: { income: current.income - previous.income, expense: current.expense - previous.expense, net: current.net - previous.net },
      categories, definitions: DEFINITIONS,
    };
  }

  // ---- Emergency fund and Investable cash -----------------------------------

  async getTargetMonths(): Promise<number> {
    const s = await this.prisma.appSetting.findUnique({ where: { key: TARGET_KEY } });
    return s ? Number(s.value) : DEFAULT_TARGET;
  }

  async setTargetMonths(body: Record<string, any>) {
    const m = body.months;
    if (typeof m !== 'number' || !Number.isInteger(m) || m < 1 || m > 120) throw new BadRequestException('months must be an integer between 1 and 120');
    await this.prisma.appSetting.upsert({ where: { key: TARGET_KEY }, create: { key: TARGET_KEY, value: String(m) }, update: { value: String(m) } });
    return { months: m };
  }

  /**
   * The month that is the last complete one at `asOf` (default: today): the month of `asOf` when it is that month's last day,
   * otherwise the month before.
   */
  private lastFullMonth(asOf: string | undefined): string {
    if (!asOf) return this.shift(this.currentMonth(), -1);
    const month = asOf.slice(0, 7);
    return ymd(this.lastDay(month)) === asOf ? month : this.shift(month, -1);
  }

  /** Averages over at most the 3 latest full calendar months at `asOf`, starting at the first month with data. */
  private async averages(asOf: string | undefined) {
    const end = this.lastFullMonth(asOf);
    const first = (await this.prisma.transaction.findMany({ orderBy: { date: 'asc' }, include: { category: true } })).find((t) => t.category.system !== 'BALANCE_ADJUSTMENT');
    if (!first) return null;
    const earliest = first.date.toISOString().slice(0, 7);
    let start = this.shift(end, -(MAX_AVG_MONTHS - 1));
    if (start < earliest) start = earliest;
    if (start > end) return null;
    const n = this.monthRange(start, end).length;
    const s = this.summarize(await this.rows(this.firstDay(start), this.lastDay(end)));
    return { n, avgExpense: s.expense.div(n), avgNet: s.net.div(n) };
  }

  private metricDate(q: Record<string, string | undefined>): string | undefined {
    return q.asOf === undefined ? undefined : this.day(q.asOf, 'asOf');
  }

  /** Emergency fund as of `asOf` (default: now). With `asOf` it uses only data dated on or before that day. */
  async emergencyFund(q: Record<string, string | undefined> = {}) {
    const asOf = this.metricDate(q);
    const avg = await this.averages(asOf);
    const target = await this.getTargetMonths();
    const stamp = asOf ?? ymd(this.clock.now());
    if (!avg || avg.avgExpense.lte(0)) return { ...INSUFFICIENT, asOf: stamp, targetMonths: target };
    const pos = await this.ledger.liquidPosition(asOf);
    const liquid = D(pos.cashBalance).plus(pos.savingsValue);
    return {
      status: 'ok',
      asOf: stamp,
      months: liquid.div(avg.avgExpense).toDecimalPlaces(1).toNumber(),
      targetMonths: target,
      cashBalance: pos.cashBalance,
      savingsValue: pos.savingsValue,
      avgMonthlyExpense: avg.avgExpense.toDecimalPlaces(0).toNumber(),
      basedOnMonths: avg.n,
      note: `dựa trên ${avg.n} tháng`,
      definition: 'Emergency fund = (số dư tài khoản tiền + gốc các sổ tiết kiệm đang mở) / chi tiêu trung bình tháng; không tính chứng khoán, cổ phiếu, vàng, USD.',
    };
  }

  async investableCash(q: Record<string, string | undefined> = {}) {
    const asOf = this.metricDate(q);
    const avg = await this.averages(asOf);
    const target = await this.getTargetMonths();
    const stamp = asOf ?? ymd(this.clock.now());
    if (!avg || avg.avgExpense.lte(0)) return { ...INSUFFICIENT, asOf: stamp, targetMonths: target };
    const pos = await this.ledger.liquidPosition(asOf);
    const liquid = D(pos.cashBalance).plus(pos.savingsValue);
    const required = avg.avgExpense.times(target);
    const surplus = Prisma.Decimal.max(liquid.minus(required), 0);
    const investable = Prisma.Decimal.max(avg.avgNet.plus(surplus), 0);
    return {
      status: 'ok',
      asOf: stamp,
      investableCash: investable.toDecimalPlaces(0).toNumber(),
      avgMonthlyNet: avg.avgNet.toDecimalPlaces(0).toNumber(),
      surplusOverTarget: surplus.toDecimalPlaces(0).toNumber(),
      requiredReserve: required.toDecimalPlaces(0).toNumber(),
      targetMonths: target,
      basedOnMonths: avg.n,
      note: `dựa trên ${avg.n} tháng`,
      definition: 'Investable cash = dòng tiền ròng trung bình tháng + phần tiền (tiền mặt + sổ tiết kiệm) vượt mục tiêu Emergency fund; không âm.',
    };
  }

  // ---- Budget ---------------------------------------------------------------

  /** Rows that apply to a month: its own, or else a virtual copy of the latest earlier month that has any. */
  private async effectiveBudget(month: string) {
    const own = await this.prisma.budget.findMany({ where: { month } });
    if (own.length) return { rows: own, copiedFrom: null as string | null };
    const prior = await this.prisma.budget.findFirst({ where: { month: { lt: month } }, orderBy: { month: 'desc' } });
    if (!prior) return { rows: [], copiedFrom: null };
    return { rows: await this.prisma.budget.findMany({ where: { month: prior.month } }), copiedFrom: prior.month };
  }

  async getBudgets(q: Record<string, string | undefined>) {
    const month = this.month(q.month ?? this.currentMonth());
    const { rows, copiedFrom } = await this.effectiveBudget(month);
    const limited = rows.filter((r) => r.limit !== null);
    const [cats, txns] = await Promise.all([
      this.prisma.category.findMany({ where: { id: { in: limited.map((r) => r.categoryId) } } }),
      this.monthRows(month),
    ]);
    const budgets = limited.map((r) => {
      const spent = txns.filter((t) => t.type === 'EXPENSE' && t.categoryId === r.categoryId).reduce((s, t) => s.plus(t.amount), D(0));
      const limit = r.limit!;
      return {
        categoryId: r.categoryId,
        name: cats.find((c) => c.id === r.categoryId)!.name,
        limit: limit.toNumber(),
        spent: spent.toNumber(),
        remaining: limit.minus(spent).toNumber(),
        percentUsed: limit.gt(0) ? this.pct(spent, limit) : null,
        over: spent.gt(limit),
      };
    }).sort((a, b) => a.categoryId - b.categoryId);
    return { month, copiedFrom, budgets, definition: 'Budget là hạn mức chi tháng của một Category chi, chỉ để theo dõi mức đã dùng, không chặn việc ghi Transaction.' };
  }

  private async writableBudget(monthRaw: string, categoryId: number) {
    const month = this.month(monthRaw);
    if (month < this.currentMonth()) throw new BadRequestException('Budget of a past month cannot be changed');
    const cat = await this.prisma.category.findUnique({ where: { id: categoryId } });
    if (!cat) throw new NotFoundException('category not found');
    if (cat.kind !== 'EXPENSE') throw new BadRequestException('Budget applies to expense categories only');
    // Materialize the copy so that editing this month never touches the month it was copied from.
    const { rows, copiedFrom } = await this.effectiveBudget(month);
    if (copiedFrom) {
      await this.prisma.budget.createMany({ data: rows.map((r) => ({ month, categoryId: r.categoryId, limit: r.limit })), skipDuplicates: true });
    }
    return month;
  }

  async setBudget(monthRaw: string, categoryId: number, body: Record<string, any>) {
    const limit = body.limit;
    if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit <= 0) throw new BadRequestException('limit must be a positive integer VND amount');
    const month = await this.writableBudget(monthRaw, categoryId);
    await this.prisma.budget.upsert({ where: { month_categoryId: { month, categoryId } }, create: { month, categoryId, limit: D(limit) }, update: { limit: D(limit) } });
    return this.getBudgets({ month });
  }

  async removeBudget(monthRaw: string, categoryId: number) {
    const month = await this.writableBudget(monthRaw, categoryId);
    await this.prisma.budget.upsert({ where: { month_categoryId: { month, categoryId } }, create: { month, categoryId, limit: null }, update: { limit: null } });
    return this.getBudgets({ month });
  }

  // ---- scenario, risk and percentage arithmetic (the agent and the Digest only call these) ----

  priceScenario(portfolio: Parameters<typeof priceScenario>[0], changes: PriceChange[]) {
    return priceScenario(portfolio, changes);
  }

  depositScenario(principal: unknown, annualRatePercent: unknown, termMonths: unknown) {
    return depositScenario(principal, annualRatePercent, termMonths);
  }

  concentration(portfolio: Parameters<typeof concentration>[0]) {
    return concentration(portfolio);
  }

  savingsVsYield(changes: Parameters<typeof savingsVsYield>[0], holdings: Parameters<typeof savingsVsYield>[1], rates: Parameters<typeof savingsVsYield>[2]) {
    return savingsVsYield(changes, holdings, rates);
  }

  /** Weight ratios (0..1) of a Portfolio position as percents with 1 decimal. */
  positionPercents(p: { weight: number | null; costWeight: number }) {
    return { weightPercent: p.weight === null ? null : ratioToPercent(p.weight), costWeightPercent: ratioToPercent(p.costWeight) };
  }

  /** Change of a total between two dates: the value and the percent of the earlier total (null when it was not positive). */
  valueChange(before: number, after: number) {
    return { value: after - before, percent: percentChange(before, after) };
  }

  // ---- dashboard overview: net worth, allocation, change (the web only renders these) ----

  /**
   * Net worth = every Account balance + Portfolio market value (priced assets only; unpriced ones are listed),
   * the Portfolio allocation by asset class, and the value series with its percent change over the window.
   */
  async overview(q: Record<string, string | undefined> = {}) {
    const to = q.to === undefined ? ymd(this.clock.now()) : this.day(q.to, 'to');
    const from = q.from === undefined ? ymd(new Date(`${to}T00:00:00.000Z`).getTime() - 29 * 86_400_000) : this.day(q.from, 'from');
    const [cash, portfolio] = await Promise.all([this.ledger.totalCash(), this.ledger.portfolio()]);
    const points = (await this.ledger.portfolioHistory({ from, to })).map((p) => ({ date: p.date, totalMarketValue: p.totalMarketValue }));
    const byClass = new Map<string, number>();
    for (const p of portfolio.positions) if (p.marketValue !== null) byClass.set(p.assetClass, (byClass.get(p.assetClass) ?? 0) + p.marketValue);
    const allocation = [...byClass].sort((a, b) => b[1] - a[1]).map(([assetClass, value]) => ({ assetClass, value, weightPercent: sharePercent(value, portfolio.totalMarketValue) }));
    const priced = points.filter((p): p is { date: string; totalMarketValue: number } => p.totalMarketValue !== null && p.totalMarketValue > 0);
    return {
      asOf: ymd(this.clock.now()),
      netWorth: { cash, portfolioValue: portfolio.totalMarketValue, total: cash + portfolio.totalMarketValue, unpricedAssets: portfolio.unpricedAssets },
      allocation,
      history: { from, to, points, changePercent: priced.length >= 2 ? percentChange(priced[0].totalMarketValue, priced[priced.length - 1].totalMarketValue) : null },
      definitions: {
        netWorth: 'Tài sản ròng = số dư mọi Account + giá trị thị trường Portfolio (chỉ tài sản có giá; tài sản chưa có giá được liệt kê riêng).',
        weightPercent: 'Tỷ trọng theo giá trị thị trường của loại tài sản trên tổng Portfolio có giá, phần trăm.',
        changePercent: 'Thay đổi phần trăm giữa ngày đầu và ngày cuối có đủ giá trong khoảng; null khi chưa có hai ngày như vậy.',
      },
    };
  }
}
