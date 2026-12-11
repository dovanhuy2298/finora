import { PriceQuote, PriceSource } from '../ports';
import { FetchLike, httpGet } from './http';

export interface FxOptions {
  url: string;
  fetch?: FetchLike;
  timeoutMs?: number;
}

/** "12/4/2026 10:54:24 AM" (en-US, Vietnam local time, UTC+7) -> ISO string. Null when unreadable. */
function parseVcbTime(raw: string): string | null {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2}):(\d{2})\s*(AM|PM)$/i.exec(raw.trim());
  if (!m) return null;
  const [month, day, year, h12, min, sec] = m.slice(1, 7).map(Number);
  if (month < 1 || month > 12 || day < 1 || day > 31 || h12 < 1 || h12 > 12) return null;
  const hour = (h12 % 12) + (m[7].toUpperCase() === 'PM' ? 12 : 0);
  return new Date(Date.UTC(year, month - 1, day, hour - 7, min, sec)).toISOString();
}

/**
 * Foreign currency vs VND from the Vietcombank public XML. Quote price is the transfer ("chuyển khoản") rate,
 * defined for every listed currency (the cash buy rate is "-" for many). Reference only, per the bank.
 * Currency not listed: null ("no price"). Network error, bad status or changed format: throws ("source failure").
 */
export class VietcombankFxSource implements PriceSource {
  constructor(private readonly opts: FxOptions) {}

  async getQuote(asset: string): Promise<PriceQuote | null> {
    const code = asset.trim().toUpperCase().replace(/\/VND$/, '');
    const { status, text } = await httpGet(this.opts.fetch ?? fetch, this.opts.url, this.opts.timeoutMs ?? 8000);
    if (status < 200 || status >= 300) throw new Error(`Vietcombank answered HTTP ${status}`);
    if (!/<ExrateList[\s>]/.test(text)) throw new Error('Vietcombank response is not the expected XML');
    const stamp = /<DateTime>([^<]*)<\/DateTime>/.exec(text);
    const asOf = stamp ? parseVcbTime(stamp[1]) : null;
    if (!asOf) throw new Error('Vietcombank response has no readable DateTime');
    for (const tag of text.match(/<Exrate\b[^>]*>/g) ?? []) {
      const attr = (name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1]?.trim();
      if (attr('CurrencyCode')?.toUpperCase() !== code) continue;
      const price = Number((attr('Transfer') ?? '').replace(/,/g, ''));
      if (!Number.isFinite(price) || price <= 0) return null; // listed but no usable rate
      return { asset, price, currency: 'VND', source: 'vietcombank', asOf };
    }
    return null;
  }
}
