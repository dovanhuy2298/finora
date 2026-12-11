// Digest periods. Dates are UTC calendar dates, like the rest of the Ledger. A week runs Monday to Sunday;
// a month is a calendar month. Only the most recently finished period of each kind is ever generated.

import { ymd } from '../common/format';

export type DigestKind = 'week' | 'month';

export interface Period {
  kind: DigestKind;
  start: string;
  end: string;
}

const DAY = 86_400_000;
const ms = (d: string) => Date.parse(`${d}T00:00:00.000Z`);

/** The last finished week: the Monday-to-Sunday span whose Sunday is before `today`. */
export function lastFinishedWeek(today: string): Period {
  const dow = new Date(ms(today)).getUTCDay(); // 0 = Sunday
  const end = ms(today) - (dow === 0 ? 7 : dow) * DAY;
  return { kind: 'week', start: ymd(end - 6 * DAY), end: ymd(end) };
}

/** The last finished calendar month: the month before the one `today` is in. */
export function lastFinishedMonth(today: string): Period {
  const [y, m] = today.split('-').map(Number);
  return { kind: 'month', start: ymd(Date.UTC(y, m - 2, 1)), end: ymd(Date.UTC(y, m - 1, 1) - DAY) };
}

/** The period of the same kind right before `p`. */
export function previousPeriod(p: Period): Period {
  if (p.kind === 'week') return { kind: 'week', start: ymd(ms(p.start) - 7 * DAY), end: ymd(ms(p.start) - DAY) };
  const [y, m] = p.start.split('-').map(Number);
  return { kind: 'month', start: ymd(Date.UTC(y, m - 2, 1)), end: ymd(ms(p.start) - DAY) };
}

const dm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

export function periodLabel(p: Period): string {
  return p.kind === 'week' ? `Tuần ${dm(p.start)} - ${dm(p.end)}/${p.end.slice(0, 4)}` : `Tháng ${p.start.slice(5, 7)}/${p.start.slice(0, 4)}`;
}
