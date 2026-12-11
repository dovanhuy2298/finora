// Egress guard of `search_news` (spec: finora-agent-guardrails, grilling 03). The query is written by the LLM and leaves for a
// third party, so code checks it before sending. A bad query is rejected whole, never trimmed silently.

const MAX_QUERY_CHARS = 120;
const MAX_NUMBER_DIGITS = 4; // "short numbers": a year, "VN30"
const LONG_DIGIT_RUN = 7;
const MIN_NOTE_CHARS = 4;
// Account labels and Category names shorter than this are too generic to tell from public words (an Account called "Vàng" must not block "giá vàng").
const MIN_NAME_CHARS = 5;
const MIN_AMOUNT = 100;

/** What the Ledger holds that must not appear in a query. Held asset names are public on purpose and are allowed. */
export interface NewsGuardFacts {
  notes: string[];
  /** Account labels and custom Category names. */
  names: string[];
  amounts: number[];
  assets: string[];
}

export type NewsQueryCheck = { ok: true; query: string } | { ok: false; reason: string };

export const NEWS_REWRITE_HINT = 'Viết lại truy vấn chỉ bằng tên mã hoặc chủ đề công khai (ví dụ "VN-Index", "giá vàng SJC", "lãi suất ngân hàng"); không đưa ghi chú, số tiền, số dư hay nhãn tài khoản.';

const INVISIBLE_RANGES: [number, number][] = [[0x200b, 0x200f], [0x2028, 0x202e], [0x2060, 0x206f], [0xfeff, 0xfeff], [0xad, 0xad], [0x180e, 0x180e]];
const INVISIBLE = new RegExp(`[${INVISIBLE_RANGES.map(([a, b]) => String.fromCharCode(a) + '-' + String.fromCharCode(b)).join('')}]`, 'g');

/** NFKC, no zero-width characters, lower-case, single spaces: the form in which Ledger text is compared. */
export const normalizeForMatch = (s: string) => s.normalize('NFKC').replace(INVISIBLE, '').toLowerCase().replace(/\s+/g, ' ').trim();

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function containsPhrase(haystack: string, needle: string): boolean {
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(needle)}(?![\\p{L}\\p{N}])`, 'u').test(haystack);
}

export function checkNewsQuery(raw: string, facts: NewsGuardFacts): NewsQueryCheck {
  const query = raw.normalize('NFKC').replace(INVISIBLE, '').replace(/\s+/g, ' ').trim();
  if (!query) return { ok: false, reason: 'Truy vấn trống.' };
  if (query.length > MAX_QUERY_CHARS) return { ok: false, reason: `Truy vấn dài quá ${MAX_QUERY_CHARS} ký tự.` };
  if (!/^[\p{L}\p{M}\p{N} \-.&/]+$/u.test(query)) return { ok: false, reason: 'Truy vấn chứa ký tự không được phép (chỉ chữ, số, dấu cách và - . & /).' };

  const digitsOnly = query.replace(/[\s.\-]/g, '');
  if (new RegExp(`\\d{${LONG_DIGIT_RUN},}`).test(digitsOnly)) return { ok: false, reason: 'Truy vấn chứa chuỗi số dài (từ 7 chữ số), có thể là số tài khoản hoặc số tiền.' };
  if (new RegExp(`\\d{${MAX_NUMBER_DIGITS + 1},}`).test(query)) return { ok: false, reason: `Truy vấn chứa số dài quá ${MAX_NUMBER_DIGITS} chữ số (chỉ cho số ngắn như năm hoặc mã chỉ số).` };

  const low = normalizeForMatch(query);
  const held = new Set(facts.assets.map(normalizeForMatch));

  const amounts = new Set(facts.amounts.filter((a) => Math.abs(a) >= MIN_AMOUNT).map((a) => String(Math.abs(Math.trunc(a)))));
  for (const m of query.matchAll(/\d[\d. ]*\d|\d/g)) {
    const n = m[0].replace(/\D/g, '');
    if (amounts.has(n) && !(+n >= 1900 && +n <= 2100)) return { ok: false, reason: 'Truy vấn chứa số tiền chính xác của số dư hoặc giao dịch trong Ledger.' };
  }
  for (const note of facts.notes.map(normalizeForMatch)) {
    if (note.length >= MIN_NOTE_CHARS && low.includes(note)) return { ok: false, reason: 'Truy vấn chứa ghi chú giao dịch trong Ledger.' };
  }
  for (const name of facts.names.map(normalizeForMatch)) {
    if (name.length >= MIN_NAME_CHARS && !held.has(name) && containsPhrase(low, name)) return { ok: false, reason: 'Truy vấn chứa nhãn tài khoản hoặc tên danh mục tự đặt trong Ledger.' };
  }
  return { ok: true, query };
}
