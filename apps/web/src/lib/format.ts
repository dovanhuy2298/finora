const nf = new Intl.NumberFormat('vi-VN');

/** 1234567 -> "1.234.567 ₫" */
export function vnd(n: number): string {
  return `${nf.format(Math.round(n))} ₫`;
}

/** Compact amount for charts and cards: 842000000 -> "842 tr", 1500000000 -> "1,5 tỷ". */
export function short(n: number): string {
  const a = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  const f = (v: number) => nf.format(Math.round(v * 10) / 10);
  if (a >= 1e9) return `${sign}${f(a / 1e9)} tỷ`;
  if (a >= 1e6) return `${sign}${f(a / 1e6)} tr`;
  if (a >= 1e3) return `${sign}${f(a / 1e3)} k`;
  return `${sign}${nf.format(a)}`;
}

export function qty(n: number): string {
  return new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 8 }).format(n);
}

export function pct(n: number, digits = 1): string {
  return `${n > 0 ? '+' : ''}${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: digits }).format(n)}%`;
}

/** "2026-12-02" -> "02/12/2026" */
export function dmy(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

/** "2026-12" -> "T12" */
export function monthLabel(ym: string): string {
  return `T${Number(ym.slice(5, 7))}`;
}

export function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** "2026-12-02T08:05:00Z" -> "02/12/2026 15:05" (local time) */
export function dmyHm(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function currentMonth(): string {
  return today().slice(0, 7);
}

export function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}

/** Parse a user-typed VND amount ("1.500.000", "1500000") into an integer, or null. */
export function parseVnd(s: string): number | null {
  const t = s.replace(/[.\s,₫đ]/g, '');
  return /^-?\d+$/.test(t) ? Number(t) : null;
}

/** Parse a decimal quantity typed as "0,5" or "0.5". */
export function parseDecimal(s: string): number | null {
  const t = s.trim().replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  return Number(t);
}

export function daysAgoIso(n: number): string {
  const d = new Date(`${today()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}
