// Number check: every figure in an answer must appear verbatim (up to formatting) in a tool result
// of this turn or in the user's own question. The LLM adds, subtracts and rounds nothing.

const EPS = 1e-9;

/** Text that carries digits but is not a figure: dates, URLs. */
const NOT_FIGURES = [
  /https?:\/\/\S+/g,
  /\b\d{4}-\d{2}-\d{2}(?:T[\d:.]+Z?)?\b/g,
  /\b\d{4}-\d{2}\b/g,
  /\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g,
  /\b(?:tháng|năm|quý|ngày|lúc)\s+\d{1,4}\b/gi,
  /^\s*\d{1,2}[.)]\s/gm,
];

/**
 * NFKC, then every Unicode decimal digit (\p{Nd}: full-width, Arabic-Indic, ...) becomes its ASCII digit, and a currency
 * code glued to digits ("VND85000000") is split off so the figure is seen.
 */
export function normalizeText(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/\p{Nd}/gu, (ch) => {
      const cp = ch.codePointAt(0) as number;
      let start = cp;
      while (/\p{Nd}/u.test(String.fromCodePoint(start - 1))) start--;
      return String((cp - start) % 10);
    })
    .replace(/(?<![\p{L}])(?:VND|VNĐ|USD)(?=\d)/giu, ' ');
}

function strip(text: string): string {
  let out = text;
  for (const p of NOT_FIGURES) out = out.replace(p, ' ');
  return out;
}

/** All readings of a digit token, covering both Vietnamese (1.000,5) and English (1,000.5) formatting. */
function readings(token: string): number[] {
  const t = token.replace(/[.,]+$/, '');
  if (!/\d/.test(t)) return [];
  const dots = (t.match(/\./g) ?? []).length;
  const commas = (t.match(/,/g) ?? []).length;
  const out: number[] = [];
  const push = (s: string) => {
    const n = Number(s);
    if (Number.isFinite(n)) out.push(n);
  };
  if (!dots && !commas) push(t);
  else if (dots && commas) {
    const dec = t.lastIndexOf('.') > t.lastIndexOf(',') ? '.' : ',';
    const grp = dec === '.' ? ',' : '.';
    push(t.split(grp).join('').replace(dec, '.'));
  } else {
    const sep = dots ? '.' : ',';
    const count = dots || commas;
    const parts = t.split(sep);
    const grouped = parts.slice(1).every((p) => p.length === 3);
    if (count === 1) {
      push(`${parts[0]}.${parts[1]}`); // decimal reading
      if (grouped) push(parts.join('')); // thousands reading
    } else if (grouped) push(parts.join(''));
  }
  return out;
}

export interface Figure {
  raw: string;
  values: number[];
}

const UNIT_MULTIPLIER: Record<string, number> = { nghìn: 1e3, ngàn: 1e3, triệu: 1e6, tỷ: 1e9, tỉ: 1e9 };
const UNIT_AFTER_FIGURE = /^\s*(nghìn|ngàn|triệu|tỷ|tỉ)(?![\p{L}])(\s*rưỡi(?![\p{L}]))?/iu;

const DIGIT_WORDS: Record<string, number> = { không: 0, một: 1, hai: 2, ba: 3, bốn: 4, năm: 5, sáu: 6, bảy: 7, tám: 8, chín: 9, tư: 4, lăm: 5, mốt: 1 };
const NUMBER_WORDS = [...Object.keys(DIGIT_WORDS), 'mười', 'mươi', 'trăm', 'linh', 'lẻ', 'rưỡi', ...Object.keys(UNIT_MULTIPLIER)];
const WORD_RUN = new RegExp(`(?<![\\p{L}])(?:(?:${NUMBER_WORDS.join('|')})(?![\\p{L}])\\s*)+`, 'giu');

/** Vietnamese spelled-out amount ("hai mươi triệu", "một tỷ rưỡi"). Null when it is not an amount or cannot be parsed. */
function parseWords(run: string): number | null {
  let total = 0;
  let cur = 0;
  let digit: number | null = null;
  let lastMult = 0;
  for (const tok of run.trim().toLowerCase().split(/\s+/)) {
    if (tok in DIGIT_WORDS) {
      if (digit !== null) return null;
      digit = DIGIT_WORDS[tok];
    } else if (tok === 'mười') {
      if (digit !== null) return null;
      cur += 10;
    } else if (tok === 'mươi' || tok === 'trăm') {
      if (digit === null) return null;
      cur += digit * (tok === 'mươi' ? 10 : 100);
      digit = null;
    } else if (tok in UNIT_MULTIPLIER) {
      const group = cur + (digit ?? 0);
      if (group > 0) total += group * UNIT_MULTIPLIER[tok];
      else if (total > 0 && lastMult === 0) return null;
      else if (total > 0) total *= UNIT_MULTIPLIER[tok]; // "hai nghìn tỷ"
      else return null;
      cur = 0;
      digit = null;
      lastMult = UNIT_MULTIPLIER[tok];
    } else if (tok === 'rưỡi') {
      if (!lastMult || cur || digit !== null) return null;
      total += lastMult / 2;
    }
    // linh, lẻ: no value.
  }
  if (!lastMult) return null;
  return total + cur; // a trailing lone digit word ("... triệu năm") is more likely a word than an amount: dropped
}

export function extractFigures(text: string): Figure[] {
  const out: Figure[] = [];
  const s = strip(normalizeText(text));
  // "5 000 000" is one figure; otherwise a digit run with . and , separators.
  for (const m of s.matchAll(/(?<![\p{L}\d_])(?:\d{1,3}(?:[   ]\d{3})+(?!\d)|\d[\d.,]*)/gu)) {
    let values = readings(m[0].replace(/[   ]/g, ''));
    let raw = m[0].replace(/[.,]+$/, '');
    const unit = UNIT_AFTER_FIGURE.exec(s.slice((m.index as number) + m[0].length));
    if (unit && values.length) {
      const mult = UNIT_MULTIPLIER[unit[1].toLowerCase()];
      values = values.map((v) => v * mult + (unit[2] ? mult / 2 : 0));
      raw = `${raw} ${unit[1]}${unit[2] ? ' rưỡi' : ''}`;
    }
    if (values.length) out.push({ raw, values });
  }
  for (const m of s.matchAll(WORD_RUN)) {
    const value = parseWords(m[0]);
    if (value !== null) out.push({ raw: m[0].trim(), values: [value] });
  }
  return out;
}

const COUNT_KEYS = new Set(['rowCount', 'count', 'assetCount']);

/** Counts a tool reports under `rowCount`, `count` or `assetCount`: valid in an answer, but never part of the general allowed set. */
export function collectCounts(data: unknown): number[] {
  const out: number[] = [];
  const walk = (v: unknown, key: string) => {
    if (typeof v === 'number' && Number.isFinite(v)) { if (COUNT_KEYS.has(key)) out.push(v); }
    else if (Array.isArray(v)) v.forEach((x) => walk(x, key));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, k);
  };
  walk(data, '');
  return out;
}

export interface NumberFact {
  tool: string;
  path: string;
  value: number;
  definition: string | null;
}

/**
 * Numeric keys that are not figures: row ids, counts and pagination. They never enter the allowlist (so a hallucinated
 * number that happens to equal an id is rejected) nor the fallback table.
 */
const NOT_VALUE_KEYS = new Set(['id', 'ids', 'rowCount', 'assetCount', 'count', 'page', 'limit', 'offset', 'position']);
export const isValueKey = (key: string) => !NOT_VALUE_KEYS.has(key) && !/Ids?$/.test(key);

/** Every figure (numeric leaf that is a value, see isValueKey) of a tool result, with its path and the definition the tool shipped for it. */
export function flattenFacts(tool: string, data: unknown): NumberFact[] {
  const facts: NumberFact[] = [];
  const rootDefinition = (data as any)?.data?.definition ?? (data as any)?.definition ?? null;
  const definitions: Record<string, string> = (data as any)?.data?.definitions ?? (data as any)?.definitions ?? {};
  const walk = (v: unknown, path: string, key: string) => {
    if (typeof v === 'number' && Number.isFinite(v)) {
      if (!isValueKey(key)) return;
      facts.push({ tool, path, value: v, definition: definitions[key] ?? (typeof rootDefinition === 'string' ? rootDefinition : null) });
    } else if (typeof v === 'string') {
      for (const f of extractFigures(v)) for (const value of f.values) facts.push({ tool, path, value, definition: null });
    } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`, key));
    else if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) walk(x, path ? `${path}.${k}` : k, k);
    }
  };
  walk(data, '', '');
  return facts;
}

const same = (a: number, b: number) => Math.abs(a - b) <= EPS * Math.max(1, Math.abs(a), Math.abs(b));

/** Returns the figures in `text` that match no allowed value. The sign is ignored ("chi 5.000.000" vs -5000000). */
export function unmatchedFigures(text: string, allowed: number[], counts: number[] = []): string[] {
  const pool = allowed.map(Math.abs);
  return extractFigures(text)
    .filter((f) => !f.values.some((v) => pool.some((a) => same(a, v)) || counts.some((c) => same(c, v))))
    .map((f) => f.raw);
}
