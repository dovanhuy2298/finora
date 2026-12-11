// Part of the Ledger module (money math lives here only; ReportsService exposes it). Calculations behind the scenario and risk tools: pure functions over the Ledger/Portfolio output, so every
// figure the agent quotes is computed here, never by the LLM. Percentages are rounded to 1 decimal, money to whole VND.

export const CONCENTRATION_ASSET_PERCENT = 40;
export const CONCENTRATION_CLASS_PERCENT = 60;

import { round1 } from '../common/format';
const DAY = 86_400_000;

interface Position {
  asset: string;
  assetClass: string;
  quantity: number;
  price: number | null;
  marketValue: number | null;
}
interface PortfolioLike {
  totalMarketValue: number;
  unpricedAssets: string[];
  positions: Position[];
}

export interface PriceChange {
  asset: string;
  priceChangePercent?: number;
  newPrice?: number;
}

export function priceScenario(p: PortfolioLike, changes: PriceChange[]) {
  if (!changes.length) throw new Error('changes must list at least one asset');
  const byAsset = new Map(p.positions.map((x) => [x.asset.toUpperCase(), x]));
  const applied = new Map<string, { position: Position; priceAfter: number }>();
  for (const c of changes) {
    const pos = byAsset.get(String(c.asset ?? '').toUpperCase());
    if (!pos) throw new Error(`Không có tài sản ${c.asset} trong Portfolio`);
    if (pos.assetClass === 'SAVINGS') throw new Error(`${pos.asset} là sổ tiết kiệm, không có giá thị trường để giả định; dùng type=deposit`);
    if (pos.price === null || pos.marketValue === null) throw new Error(`Chưa có giá cho ${pos.asset}: nhập giá tay trước khi chạy kịch bản`);
    const hasPct = typeof c.priceChangePercent === 'number' && Number.isFinite(c.priceChangePercent);
    const hasNew = typeof c.newPrice === 'number' && Number.isFinite(c.newPrice);
    if (hasPct === hasNew) throw new Error(`${pos.asset}: cần đúng một trong priceChangePercent hoặc newPrice`);
    const priceAfter = hasNew ? (c.newPrice as number) : Math.round(pos.price * (1 + (c.priceChangePercent as number) / 100));
    if (priceAfter < 0) throw new Error(`${pos.asset}: giá sau thay đổi không được âm`);
    applied.set(pos.asset, { position: pos, priceAfter });
  }
  const valuedAfter = p.positions
    .filter((x) => x.marketValue !== null)
    .map((x) => {
      const a = applied.get(x.asset);
      return { x, priceAfter: a ? a.priceAfter : x.price, marketValueAfter: a ? Math.round(x.quantity * a.priceAfter) : (x.marketValue as number) };
    });
  const totalAfter = valuedAfter.reduce((s, v) => s + v.marketValueAfter, 0);
  const before = p.totalMarketValue;
  const delta = totalAfter - before;
  return {
    definitions: {
      deltaValue: 'Tổng giá trị Portfolio sau kịch bản trừ trước kịch bản (đồng), chỉ tính tài sản có giá.',
      deltaPercent: 'deltaValue chia tổng giá trị trước kịch bản, phần trăm.',
      weightPercentAfter: 'Tỷ trọng theo giá trị thị trường sau kịch bản, phần trăm.',
    },
    before: { totalMarketValue: before },
    after: { totalMarketValue: totalAfter },
    deltaValue: delta,
    deltaPercent: before ? round1((delta / before) * 100) : null,
    positions: valuedAfter.map((v) => ({
      asset: v.x.asset,
      assetClass: v.x.assetClass,
      changed: applied.has(v.x.asset),
      quantity: v.x.quantity,
      priceBefore: v.x.price,
      priceAfter: v.priceAfter,
      marketValueBefore: v.x.marketValue,
      marketValueAfter: v.marketValueAfter,
      weightPercentAfter: totalAfter ? round1((v.marketValueAfter / totalAfter) * 100) : null,
    })),
    notes: p.unpricedAssets.length ? [`Tài sản chưa có giá bị loại khỏi tổng: ${p.unpricedAssets.join(', ')}.`] : [],
  };
}

export function depositScenario(principal: unknown, annualRatePercent: unknown, termMonths: unknown) {
  const p = Number(principal), r = Number(annualRatePercent), m = Number(termMonths);
  if (!(p > 0)) throw new Error('principal phải lớn hơn 0');
  if (!(r >= 0)) throw new Error('annualRatePercent không được âm');
  if (!Number.isInteger(m) || m <= 0) throw new Error('termMonths phải là số nguyên dương');
  const interest = Math.round((p * r / 100 * m) / 12);
  return {
    definitions: { interest: 'Lãi đơn không tính lãi nhập gốc: gốc x lãi suất năm x số tháng / 12, làm tròn đồng. Giả định giữ đủ kỳ hạn.' },
    inputs: { principal: p, annualRatePercent: r, termMonths: m },
    interest,
    total: p + interest,
  };
}

export function concentration(p: PortfolioLike) {
  const valued = p.positions.filter((x) => x.marketValue !== null);
  const total = valued.reduce((s, x) => s + (x.marketValue as number), 0);
  const thresholds = { assetPercent: CONCENTRATION_ASSET_PERCENT, assetClassPercent: CONCENTRATION_CLASS_PERCENT };
  if (!valued.length || total <= 0) {
    return { status: 'insufficient_data', message: 'Chưa có tài sản nào có giá để đánh giá mức tập trung.', thresholds };
  }
  const assets = valued.map((x) => ({ asset: x.asset, assetClass: x.assetClass, share: (x.marketValue as number) / total * 100 }));
  const classes = new Map<string, number>();
  for (const a of assets) classes.set(a.assetClass, (classes.get(a.assetClass) ?? 0) + a.share);
  const classRows = [...classes].map(([assetClass, share]) => ({ assetClass, share })).sort((a, b) => b.share - a.share);
  const shown = (r: { share: number }) => round1(r.share);
  return {
    definitions: {
      weightPercent: 'Tỷ trọng theo giá trị thị trường, phần trăm; chỉ tính tài sản có giá (sổ tiết kiệm tính theo gốc cộng lãi ước tính).',
      thresholds: 'Một tài sản vượt assetPercent, hoặc một loại tài sản vượt assetClassPercent, bị đánh dấu là tập trung. Ngưỡng cố định trong code, chỉ để cảnh báo, không phải lệnh mua/bán.',
    },
    thresholds,
    totalMarketValue: total,
    assetCount: assets.length,
    assets: assets.map((a) => ({ asset: a.asset, assetClass: a.assetClass, weightPercent: shown(a) })),
    assetClasses: classRows.map((c) => ({ assetClass: c.assetClass, weightPercent: shown(c) })),
    flaggedAssets: assets.filter((a) => a.share > CONCENTRATION_ASSET_PERCENT).sort((a, b) => b.share - a.share).map((a) => ({ asset: a.asset, assetClass: a.assetClass, weightPercent: shown(a) })),
    flaggedAssetClasses: classRows.filter((c) => c.share > CONCENTRATION_CLASS_PERCENT).map((c) => ({ assetClass: c.assetClass, weightPercent: shown(c) })),
    notes: p.unpricedAssets.length ? [`Tài sản chưa có giá bị loại khỏi tỷ trọng: ${p.unpricedAssets.join(', ')}.`] : [],
  };
}

interface Change {
  accountId: number; asset: string; assetClass: string; type: 'BUY' | 'SELL'; date: string;
  quantity: number; price: number; annualRate: number | null; interest: number | null; cashAmount: number;
}
interface HoldingLike { accountId: number; asset: string; assetClass: string; realizedPnl: number }
interface RateLike { bank: string; termMonths: number; rate: number; source: string; date: string }

export function savingsVsYield(changes: Change[], holdings: HoldingLike[], rates: RateLike[]) {
  const groups = new Map<string, Change[]>();
  for (const c of changes) groups.set(`${c.accountId}|${c.asset}`, [...(groups.get(`${c.accountId}|${c.asset}`) ?? []), c]);

  const books: any[] = [];
  let interestSum = 0, principalDays = 0;
  for (const g of groups.values()) {
    if (g[0].assetClass !== 'SAVINGS') continue;
    const sorted = [...g].sort((a, b) => a.date.localeCompare(b.date) || (a.type === b.type ? 0 : a.type === 'BUY' ? -1 : 1));
    const buy = sorted.find((c) => c.type === 'BUY');
    if (!buy) continue;
    const sell = [...sorted].reverse().find((c) => c.type === 'SELL');
    const principal = Math.round(buy.price * buy.quantity);
    const row: any = { asset: buy.asset, status: sell ? 'settled' : 'open', principal, openedOn: buy.date, contractRatePercent: buy.annualRate };
    if (sell) {
      const days = Math.round((Date.parse(sell.date) - Date.parse(buy.date)) / DAY);
      const interest = sell.interest ?? 0;
      row.settledOn = sell.date;
      row.days = days;
      row.interest = interest;
      row.realizedAnnualPercent = days > 0 ? round1((interest / principal / days) * 365 * 100) : null;
      if (days > 0) { interestSum += interest; principalDays += principal * days; }
    }
    books.push(row);
  }

  const latest = new Map<string, RateLike>();
  for (const r of rates) if (!latest.has(`${r.bank}|${r.termMonths}`)) latest.set(`${r.bank}|${r.termMonths}`, r); // rates arrive newest first
  const marketRates = [...latest.values()]
    .sort((a, b) => b.rate - a.rate || a.bank.localeCompare(b.bank))
    .map((r) => ({ bank: r.bank, termMonths: r.termMonths, ratePercent: r.rate, source: r.source, date: r.date }));

  const investments: any[] = [];
  const byAsset = new Map<string, { proceeds: number; realized: number }>();
  for (const g of groups.values()) {
    if (g[0].assetClass === 'SAVINGS') continue;
    const proceeds = g.filter((c) => c.type === 'SELL').reduce((s, c) => s + c.cashAmount, 0);
    if (!g.some((c) => c.type === 'SELL')) continue;
    const realized = holdings.find((h) => h.accountId === g[0].accountId && h.asset === g[0].asset)?.realizedPnl ?? 0;
    const cur = byAsset.get(g[0].asset) ?? { proceeds: 0, realized: 0 };
    byAsset.set(g[0].asset, { proceeds: cur.proceeds + proceeds, realized: cur.realized + realized });
  }
  for (const [asset, v] of byAsset) {
    const costSold = v.proceeds - v.realized;
    investments.push({ asset, proceeds: v.proceeds, costSold, realizedPnl: v.realized, realizedReturnPercent: costSold > 0 ? round1((v.realized / costSold) * 100) : null });
  }

  const realizedAnnual = principalDays > 0 ? round1((interestSum / principalDays) * 365 * 100) : null;
  const best = marketRates.length ? marketRates[0].ratePercent : null;
  const comparison = realizedAnnual !== null && best !== null
    ? { realizedSavingsAnnualPercent: realizedAnnual, bestMarketRatePercent: best, differencePercent: round1(realizedAnnual - best) }
    : { status: 'insufficient_data', message: realizedAnnual === null ? 'Chưa có sổ tiết kiệm nào đã tất toán để tính lợi suất thực hiện.' : 'Chưa lưu lãi suất thị trường nào để so sánh.' };

  return {
    definitions: {
      realizedAnnualPercent: 'Lãi thực nhận chia gốc, chia số ngày gửi, nhân 365, tính theo phần trăm năm; chỉ cho sổ đã tất toán.',
      realizedSavingsAnnualPercent: 'Lãi thực nhận của mọi sổ đã tất toán chia tổng (gốc x số ngày), nhân 365, phần trăm năm.',
      ratePercent: 'Lãi suất đã lưu (nhập tay hoặc xác nhận) theo ngân hàng và kỳ hạn, bản mới nhất; chỉ để so sánh.',
      realizedReturnPercent: 'Lãi/lỗ đã thực hiện chia giá vốn của phần đã bán, phần trăm; KHÔNG quy năm nên không so trực tiếp với lãi suất tiết kiệm.',
    },
    savings: { books },
    marketRates,
    comparison,
    investments,
  };
}
