import { envNumber } from '../common/format';

/** Read on every call so thresholds can be tuned in `.env` (and tests) without rebuilding. */
export function priceConfig() {
  const num = (key: string, fallback: number) => envNumber(key, fallback);
  return {
    cacheMs: num('PRICE_CACHE_SECONDS', 30) * 1000,
    /** A price older than this is "cũ" (stale). Defaults: 15 min gold and FX, 60 min stocks. */
    freshMs: {
      GOLD: num('PRICE_FRESH_MINUTES_GOLD', 15) * 60_000,
      FOREIGN_CURRENCY: num('PRICE_FRESH_MINUTES_FX', 15) * 60_000,
      STOCK: num('PRICE_FRESH_MINUTES_STOCK', 60) * 60_000,
    } as Record<string, number>,
  };
}
