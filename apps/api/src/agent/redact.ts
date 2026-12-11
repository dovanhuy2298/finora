// Redaction: account and card numbers are masked to their last 4 digits before anything reaches the LLM.
//
// One rule, used for every path to the LLM (chat user text, history, profile, tool results, import tables, digest):
//   1. A plain run of 9 to 19 digits is an account or card number and becomes ****NNNN (last 4 digits) ...
//      ... unless it is a VND amount: directly followed by a currency unit (đ, ₫, VND, VNĐ, đồng, tỷ, tr, triệu, k, nghìn).
//   2. A card written in groups of 4 ("4111 1111 1111 1111", "4111-1111-1111-1111") is masked.
//   3. A dash-grouped account number of 3-4 digit groups with at least 9 digits in total ("012-3456-789") is masked.
//   4. Text is first normalised (NFKC: full-width digits become ASCII; zero-width characters are dropped).
//   5. Digits grouped by dots, slashes, spaces or one letter between them ("0123.456.789", "0123/4567/89",
//      "0 1 2 3 4 5 6 7 8 9", "01234a56789") with at least 9 digits are masked, unless they read as a thousands-grouped
//      amount (1-3 digits, then groups of exactly 3: "1.500.000.000"). Space-grouped digits are masked only when every
//      group is one digit or the number starts with 0 (so "2024 2025 2026" survives).
//   6. A run starting with 0 is masked even when followed by a currency unit (amounts do not start with 0).
// Amounts written with separators (5.000.000, 1,500,000, 2 500 000) are never masked: the separators are not digits,
// so no run reaches 9 digits, and space-grouped threes are not treated as cards.
// Trade-off: a bare amount of 9+ digits typed without separators or unit ("1500000000") is masked; amounts are numbers
// (not strings) in tool results, so those are unaffected.

const mask = (digits: string) => `****${digits.replace(/\D/g, '').slice(-4)}`;
const UNIT = '(?:đ|₫|vnd|vnđ|đồng|tỷ|tỉ|tr|triệu|k|nghìn|ngàn)';

const PLAIN = new RegExp(String.raw`(?<![\d.,])\d{9,19}(?![\d]|[.,]\d)(?!\s?${UNIT}(?!\p{L}))`, 'giu');
const CARD = /\b\d{4}(?:[ -]\d{4}){2,4}\b/g;
const DASHED = /\b\d{3,4}(?:-\d{3,4}){2,4}\b/g;

const ZERO_WIDTH = /[​-‍⁠﻿]/g;
const GROUPED = /(?<![\d.,/])\d+(?:[ ./]\d+){2,}(?![\d]|[./]\d)/g;
const LETTERED = /(?<!\d)\d+(?:\p{L}\d+)+(?!\d)/gu;
const LEADING_ZERO = /(?<![\d.,])0\d{8,18}(?![\d]|[.,]\d)/g;

const digitCount = (m: string) => m.replace(/\D/g, '').length;

function maskGrouped(m: string): string {
  if (digitCount(m) < 9 || digitCount(m) > 19) return m;
  const groups = m.split(/[ ./]/);
  const thousands = groups[0].length <= 3 && groups.slice(1).every((g) => g.length === 3);
  if (thousands && !m.startsWith('0')) return m;
  if (m.includes(' ') && !(groups.every((g) => g.length === 1) || m.startsWith('0'))) return m;
  return mask(m);
}

export function redactText(raw: string): string {
  const text = raw.normalize('NFKC').replace(ZERO_WIDTH, '');
  return text
    .replace(GROUPED, maskGrouped)
    .replace(LETTERED, (m) => (digitCount(m) >= 9 && digitCount(m) <= 19 ? mask(m) : m))
    .replace(LEADING_ZERO, mask)
    .replace(CARD, mask)
    .replace(DASHED, (m) => (m.replace(/\D/g, '').length >= 9 ? mask(m) : m))
    .replace(PLAIN, mask);
}

/** Redacts every string inside a JSON value. */
export function redactDeep<T>(value: T): T {
  if (typeof value === 'string') return redactText(value) as unknown as T;
  if (Array.isArray(value)) return value.map(redactDeep) as unknown as T;
  if (value && typeof value === 'object') {
    // A `url` is a link the user may open: its path can hold long article ids that are not account numbers.
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, k === 'url' ? v : redactDeep(v)])) as T;
  }
  return value;
}
