// Small shared helpers. One meaning per name.

/** Rounds a number to 1 decimal place (the value is already in the unit it is shown in, e.g. already a percent). */
export const round1 = (n: number): number => Math.round(n * 10) / 10;

/** Turns a ratio (0.256) into a percent rounded to 1 decimal (25.6). */
export const ratioToPercent = (ratio: number): number => Math.round(ratio * 1000) / 10;

/** Percent change from `before` to `after`, 1 decimal; null when `before` is not positive. */
export const percentChange = (before: number, after: number): number | null => (before > 0 ? round1(((after - before) / before) * 100) : null);

/** Share of `part` in `whole` as a percent, 1 decimal; null when `whole` is 0. */
export const sharePercent = (part: number, whole: number): number | null => (whole ? round1((part / whole) * 100) : null);

/** YYYY-MM-DD (UTC) of a Date or of epoch milliseconds. */
export const ymd = (d: Date | number): string => new Date(d).toISOString().slice(0, 10);

/** Vietnam time is UTC+7 all year (no DST): the one place this offset and zone name live. */
export const VN_OFFSET_MS = 7 * 3_600_000;
export const VN_TIMEZONE = 'Asia/Ho_Chi_Minh';

/** The dates that count as "today" for an answer check: the date in Vietnam (UTC+7) and the UTC date the system prompt states. */
export const todayDates = (now: Date): string[] => [...new Set([ymd(now.getTime() + VN_OFFSET_MS), ymd(now)])];

/**
 * Reads a numeric setting from the environment at call time. Blank, non-numeric, negative (unless allowed)
 * or, with `integer`, non-integer values fall back to `fallback`.
 */
export function envNumber(
  key: string,
  fallback: number,
  opts: { env?: Record<string, string | undefined>; integer?: boolean; positive?: boolean } = {},
): number {
  const raw = (opts.env ?? process.env)[key];
  const v = Number(raw);
  if (raw === undefined || raw === '' || !Number.isFinite(v)) return fallback;
  if (opts.integer && !Number.isInteger(v)) return fallback;
  if (opts.positive ? v <= 0 : v < 0) return fallback;
  return v;
}
