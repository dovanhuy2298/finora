// URL, image and date check: what an answer links to or dates must come from this turn's tool results,
// the user's question, or (for dates) be today. Relative dates ("hôm qua") are not checked.

import { normalizeText } from './numbers';

export interface ClaimContext {
  /** Tool results of the turn (any JSON). */
  sources?: unknown[];
  question?: string;
  /** Dates that count as today (YYYY-MM-DD). */
  today?: string | string[];
}

export interface ClaimViolations {
  urls: string[];
  dates: string[];
  images: string[];
}

const URL_RE = /https?:\/\/[^\s<>"'`)\]]+/giu;
const IMAGE_RE = /!\[[^\]]*\]\s*[([][^)\]]*[)\]]|<img\b/giu;

function strings(v: unknown, out: string[] = []): string[] {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => strings(x, out));
  return out;
}

/** Scheme and host lower-cased, no fragment, no trailing slash or sentence punctuation. */
function normalizeUrl(url: string): string {
  const u = url.replace(/[.,;:!?*_]+$/, '').replace(/#.*$/, '').replace(/\/+$/, '');
  const m = /^(https?):\/\/([^/?#]+)(.*)$/i.exec(u);
  return m ? `${m[1].toLowerCase()}://${m[2].toLowerCase()}${m[3]}` : u;
}

const urlsIn = (text: string) => [...normalizeText(text).matchAll(URL_RE)].map((m) => m[0].replace(/[.,;:!?*_]+$/, ''));

interface ParsedDate {
  raw: string;
  /** YYYY-MM-DD, null when the text gives no year. */
  full: string | null;
  /** MM-DD */
  md: string;
}

const DATE_PATTERNS: { re: RegExp; read: (m: RegExpExecArray) => [number, number, number | null] }[] = [
  { re: /(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/g, read: (m) => [+m[3], +m[2], +m[1]] },
  { re: /(?<![\d/])(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})(?![\d/])/g, read: (m) => [+m[1], +m[2], m[3].length === 2 ? 2000 + +m[3] : +m[3]] },
  { re: /(?<![\p{L}\d])(\d{1,2})\s+tháng\s+(\d{1,2})(?:\s*(?:,|năm)\s*(\d{4}))?(?!\d)/giu, read: (m) => [+m[1], +m[2], m[3] ? +m[3] : null] },
];

const pad = (n: number) => String(n).padStart(2, '0');

export function datesIn(text: string): ParsedDate[] {
  const s = normalizeText(text).replace(URL_RE, ' ');
  const out: ParsedDate[] = [];
  for (const { re, read } of DATE_PATTERNS) {
    for (const m of s.matchAll(new RegExp(re.source, re.flags))) {
      const [d, mo, y] = read(m as RegExpExecArray);
      if (mo < 1 || mo > 12 || d < 1 || d > 31) continue;
      out.push({ raw: m[0], full: y === null ? null : `${y}-${pad(mo)}-${pad(d)}`, md: `${pad(mo)}-${pad(d)}` });
    }
  }
  return out;
}

export function claimViolations(text: string, ctx: ClaimContext = {}): ClaimViolations {
  const evidence = strings(ctx.sources ?? []);
  const known = new Set(evidence.flatMap(urlsIn).map(normalizeUrl));
  const urls = [...new Set(urlsIn(text))].filter((u) => !known.has(normalizeUrl(u)));

  const today = [ctx.today ?? []].flat();
  const evidenceDates = [...evidence, ctx.question ?? '', ...today].flatMap((t) => datesIn(t));
  const fullDates = new Set(evidenceDates.flatMap((d) => (d.full ? [d.full] : [])));
  const monthDays = new Set(evidenceDates.map((d) => d.md));
  const dates = datesIn(text)
    .filter((d) => (d.full ? !fullDates.has(d.full) : !monthDays.has(d.md)))
    .map((d) => d.raw);

  const images = [...normalizeText(text).matchAll(IMAGE_RE)].map((m) => m[0]);
  return { urls, dates: [...new Set(dates)], images };
}
