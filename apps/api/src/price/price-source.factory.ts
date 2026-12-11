import { envNumber } from '../common/format';
import { PriceQuote, PriceSource } from '../ports';
import { FxOptions, VietcombankFxSource } from './fx.adapter';
import { GOLD_ALIAS_NAMES, GoldPriceSource } from './gold.adapter';
import { FetchLike } from './http';

export const DEFAULT_GOLD_URL = 'https://www.vang.today/api/prices';
export const DEFAULT_FX_URL = 'https://portal.vietcombank.com.vn/UserControls/TVPortal.TyGia/pXML.aspx';

type Env = Record<string, string | undefined>;

function choice(env: Env, key: string, allowed: string[]): string | null {
  const v = (env[key] ?? '').trim().toLowerCase();
  if (!v) return null;
  if (!allowed.includes(v)) throw new Error(`${key}="${env[key]}" is not supported; use one of: ${allowed.join(', ')} (or leave empty)`);
  return v;
}

/** Currencies on the Vietcombank board. Codes outside this set are never sent to the FX source. */
const FX_CODES = new Set(['AUD', 'CAD', 'CHF', 'CNY', 'DKK', 'EUR', 'GBP', 'HKD', 'INR', 'JPY', 'KRW', 'KWD', 'MYR', 'NOK', 'RUB', 'SAR', 'SEK', 'SGD', 'THB', 'USD']);

function route(asset: string): 'fx' | 'gold' | null {
  const a = asset.trim().toUpperCase();
  if (GOLD_ALIAS_NAMES.includes(a)) return 'gold';
  if (FX_CODES.has(a.replace(/\/VND$/, ''))) return 'fx';
  // Other 3-letter codes are stock tickers (VNM, FPT): no real adapter yet (ticket 25), so "no source".
  return /^[A-Z]{3}$/.test(a) ? null : 'gold';
}

/**
 * Builds the PRICE_SOURCE adapter from `.env`. An asset class with no configured source answers
 * null ("no source"); stocks have no real adapter yet (ticket 25) and stay on manual prices.
 * Throws on an unknown source name so a typo stops startup.
 */
export function buildPriceSource(env: Env = process.env, fetchFn?: FetchLike): PriceSource {
  const timeoutMs = envNumber('PRICE_HTTP_TIMEOUT_MS', 0, { env, positive: true }) || undefined;
  const gold = choice(env, 'PRICE_GOLD_SOURCE', ['vang.today'])
    ? new GoldPriceSource({ baseUrl: env.PRICE_GOLD_URL?.trim() || DEFAULT_GOLD_URL, fetch: fetchFn, timeoutMs })
    : null;
  const fxOpts: FxOptions = { url: env.PRICE_FX_URL?.trim() || DEFAULT_FX_URL, fetch: fetchFn, timeoutMs };
  const fx = choice(env, 'PRICE_FX_SOURCE', ['vietcombank']) ? new VietcombankFxSource(fxOpts) : null;

  return {
    async getQuote(asset: string): Promise<PriceQuote | null> {
      const where = route(asset);
      const target = where === 'fx' ? fx : where === 'gold' ? gold : null;
      return target ? target.getQuote(asset) : null;
    },
  };
}
