import { PriceQuote, PriceSource } from '../ports';
import { FetchLike, httpGet } from './http';

/** Asset names users type -> vang.today product code. Anything else is passed to vang.today as is. */
const ALIASES: Record<string, string> = { SJC: 'SJL1L10' };

export const GOLD_ALIAS_NAMES = Object.keys(ALIASES);

export interface GoldOptions {
  baseUrl: string;
  fetch?: FetchLike;
  timeoutMs?: number;
}

/**
 * Gold in VND per luong from vang.today (dev source; undocumented terms, see research notes).
 * Quote price is the buy price (what a shop pays you), the figure that values a holding.
 * Unknown product: null ("no price"). Network error, bad status or an unreadable body: throws ("source failure").
 */
export class GoldPriceSource implements PriceSource {
  constructor(private readonly opts: GoldOptions) {}

  async getQuote(asset: string): Promise<PriceQuote | null> {
    const code = ALIASES[asset.toUpperCase()] ?? asset.toUpperCase();
    const url = `${this.opts.baseUrl}?type=${encodeURIComponent(code)}`;
    const { status, text } = await httpGet(this.opts.fetch ?? fetch, url, this.opts.timeoutMs ?? 8000);
    let body: any;
    try {
      body = JSON.parse(text);
    } catch {
      throw new Error('vang.today returned a non-JSON body');
    }
    // An unknown product is HTTP 404 {success:false,error:"Type not found"}: "no price", not an outage.
    if (status === 404 && body?.error === 'Type not found') return null;
    if (status < 200 || status >= 300 || body?.success !== true) throw new Error(`vang.today failed (HTTP ${status})`);
    const price = Number(body.buy);
    const seconds = Number(body.timestamp);
    if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(seconds) || seconds <= 0) throw new Error('vang.today response missing buy/timestamp');
    return { asset, price, currency: 'VND', source: 'vang.today', asOf: new Date(seconds * 1000).toISOString() };
  }
}
