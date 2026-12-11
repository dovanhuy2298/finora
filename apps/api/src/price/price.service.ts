import { BadRequestException, Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CLOCK, Clock } from '../clock';
import { PrismaService } from '../prisma.service';
import { PRICE_SOURCE, PriceQuote, PriceSource } from '../ports';
import { priceConfig } from './price.config';
import { ymd } from '../common/format';

export const PRICED_CLASSES = ['GOLD', 'FOREIGN_CURRENCY']; // stocks paused: no manual stock prices
export const MANUAL_LABEL = 'do bạn nhập tay';

export type PriceStatus = 'fresh' | 'stale' | 'none';

export interface ResolvedPrice {
  asset: string;
  price: number | null;
  priceStatus: PriceStatus;
  source: string | null;
  asOf: string | null;
  manual: boolean;
  label: string | null;
}

type Rec = { asset: string; assetClass: string; price: Prisma.Decimal; source: string; manual: boolean; asOf: Date };

const view = (r: Rec) => ({
  asset: r.asset,
  assetClass: r.assetClass,
  price: r.price.toNumber(),
  source: r.source,
  manual: r.manual,
  label: r.manual ? MANUAL_LABEL : r.source,
  asOf: r.asOf.toISOString(),
});

/** Price Source module: adapter + short cache + stored snapshots + manual records. Knows nothing about the Ledger. */
@Injectable()
export class PriceService {
  private readonly log = new Logger('Price');
  private cache = new Map<string, { at: number; quote: PriceQuote | null }>();

  constructor(
    private readonly prisma: PrismaService,
    @Inject(PRICE_SOURCE) private readonly source: PriceSource,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private async fetchQuote(asset: string, force: boolean): Promise<PriceQuote | null> {
    const ttl = priceConfig().cacheMs;
    const hit = this.cache.get(asset);
    if (!force && hit && this.clock.now().getTime() - hit.at < ttl) {
      this.log.log(`quote asset=${asset} cache=hit`);
      return hit.quote;
    }
    let quote: PriceQuote | null = null;
    const started = Date.now();
    let outcome = 'ok';
    try {
      quote = await this.source.getQuote(asset);
      if (!quote) outcome = 'none';
    } catch {
      quote = null; // a failing source falls through to stored records
      outcome = 'failed';
    }
    const line = `quote asset=${asset} adapter=${quote?.source ?? '-'} ${outcome} cache=miss ${Date.now() - started}ms`;
    if (outcome === 'failed') this.log.warn(line); else this.log.log(line);
    if (ttl > 0) this.cache.set(asset, { at: this.clock.now().getTime(), quote });
    return quote;
  }

  /** Stores an adapter quote as a snapshot; returns true when it was new. */
  private async store(assetClass: string, q: PriceQuote): Promise<boolean> {
    const asOf = new Date(q.asOf);
    if (Number.isNaN(asOf.getTime())) return false;
    const r = await this.prisma.priceRecord.createMany({
      data: [{ asset: q.asset, assetClass: assetClass as any, price: new Prisma.Decimal(q.price), source: q.source, manual: false, asOf }],
      skipDuplicates: true,
    });
    return r.count > 0;
  }

  private resolved(asset: string, assetClass: string, rec: Rec | null, at: number): ResolvedPrice {
    if (!rec) return { asset, price: null, priceStatus: 'none', source: null, asOf: null, manual: false, label: null };
    const limit = priceConfig().freshMs[assetClass] ?? priceConfig().freshMs.GOLD;
    return {
      asset,
      price: rec.price.toNumber(),
      priceStatus: at - rec.asOf.getTime() <= limit ? 'fresh' : 'stale',
      source: rec.source,
      asOf: rec.asOf.toISOString(),
      manual: rec.manual,
      label: rec.manual ? MANUAL_LABEL : rec.source,
    };
  }

  /** Current price: live adapter (cached) first, falling back to the newest stored record, manual ones included. */
  async current(asset: string, assetClass: string): Promise<ResolvedPrice> {
    const quote = await this.fetchQuote(asset, false);
    if (quote) await this.store(assetClass, quote);
    const rec = await this.prisma.priceRecord.findFirst({ where: { asset }, orderBy: [{ asOf: 'desc' }, { id: 'desc' }] });
    return this.resolved(asset, assetClass, rec, this.clock.now().getTime());
  }

  /** Price as stored at the end of a day (no live call); used for past dates and the value series. */
  async atDate(asset: string, assetClass: string, date: string): Promise<ResolvedPrice> {
    const end = new Date(`${date}T23:59:59.999Z`);
    const rec = await this.prisma.priceRecord.findFirst({ where: { asset, asOf: { lte: end } }, orderBy: [{ asOf: 'desc' }, { id: 'desc' }] });
    return this.resolved(asset, assetClass, rec, end.getTime());
  }

  async latest(asset: string, assetClass?: string) {
    const known = await this.prisma.priceRecord.findFirst({ where: { asset }, orderBy: { asOf: 'desc' } });
    const cls = assetClass ?? known?.assetClass ?? 'GOLD';
    return { ...(await this.current(asset, cls)), assetClass: cls };
  }

  /** Forces a fetch of each asset and stores new snapshots. Returns how many new records were stored. */
  async snapshot(assets: { asset: string; assetClass: string }[]): Promise<number> {
    let recorded = 0;
    for (const a of assets) {
      const q = await this.fetchQuote(a.asset, true);
      if (q && (await this.store(a.assetClass, q))) recorded++;
    }
    return recorded;
  }

  async recordManual(body: Record<string, any>) {
    if (typeof body.asset !== 'string' || !body.asset.trim()) throw new BadRequestException('asset is required');
    if (!PRICED_CLASSES.includes(body.assetClass)) throw new BadRequestException(`assetClass must be one of ${PRICED_CLASSES.join(', ')}`);
    if (typeof body.price !== 'number' || !Number.isFinite(body.price) || body.price <= 0) throw new BadRequestException('price must be a number greater than 0');
    let asOf = this.clock.now();
    if (body.asOf !== undefined) {
      asOf = new Date(body.asOf);
      if (typeof body.asOf !== 'string' || Number.isNaN(asOf.getTime())) throw new BadRequestException('asOf must be an ISO timestamp');
    }
    const asset = body.asset.trim();
    const rec = await this.prisma.priceRecord.upsert({
      where: { asset_source_asOf: { asset, source: 'manual', asOf } },
      create: { asset, assetClass: body.assetClass, price: new Prisma.Decimal(body.price), source: 'manual', manual: true, asOf },
      update: { price: new Prisma.Decimal(body.price) },
    });
    return view(rec);
  }

  async history(asset: string) {
    const rows = await this.prisma.priceRecord.findMany({ where: { asset }, orderBy: [{ asOf: 'desc' }, { id: 'desc' }], take: 1000 });
    return rows.map(view);
  }

  // ---- savings interest rates ---------------------------------------------

  async addRate(body: Record<string, any>) {
    if (typeof body.bank !== 'string' || !body.bank.trim()) throw new BadRequestException('bank is required');
    if (!Number.isInteger(body.termMonths) || body.termMonths <= 0) throw new BadRequestException('termMonths must be a positive integer');
    if (typeof body.rate !== 'number' || !Number.isFinite(body.rate) || body.rate < 0) throw new BadRequestException('rate must be a non-negative number (percent per year)');
    if (typeof body.source !== 'string' || !body.source.trim()) throw new BadRequestException('source is required');
    if (typeof body.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(body.date) || Number.isNaN(Date.parse(body.date))) throw new BadRequestException('date must be YYYY-MM-DD');
    return this.rateView(await this.prisma.interestRate.create({
      data: { bank: body.bank.trim(), termMonths: body.termMonths, rate: new Prisma.Decimal(body.rate), source: body.source.trim(), date: new Date(`${body.date}T00:00:00.000Z`) },
    }));
  }

  async listRates(q: Record<string, string | undefined>) {
    const where: Prisma.InterestRateWhereInput = {};
    if (q.termMonths) {
      if (!/^\d+$/.test(q.termMonths)) throw new BadRequestException('termMonths must be an integer');
      where.termMonths = Number(q.termMonths);
    }
    if (q.bank) where.bank = q.bank;
    return (await this.prisma.interestRate.findMany({ where, orderBy: [{ date: 'desc' }, { id: 'desc' }] })).map((r) => this.rateView(r));
  }

  private rateView(r: { id: number; bank: string; termMonths: number; rate: Prisma.Decimal; source: string; date: Date }) {
    return { id: r.id, bank: r.bank, termMonths: r.termMonths, rate: r.rate.toNumber(), source: r.source, date: ymd(r.date) };
  }
}
