// Advice boundary: no action instruction on a specific asset (buy/sell/hold/accumulate/reduce weight, including negated
// forms like "không nên bán, hãy nắm giữ"), no target price, no price prediction.
// Layer 1 (regex): normalize text, then match accented patterns on the text and the diacritic-stripped twins of the
// same patterns on sentences written without diacritics. No negation heuristic: only an explicit refusal clause
// ("tôi không đưa giá mục tiêu", "không thể khuyên mua hay bán", "can't tell you to buy") is exempt.

const ACT =
  '(?:mua|bán|nắm giữ|tích lũy|chốt lời|cắt lỗ|gom|đầu tư vào|tăng tỷ trọng|giảm tỷ trọng)(?!\\s*sắm)\\b';

const ADVICE: RegExp[] = [
  new RegExp(
    `(?:nên|hãy|cần|cân nhắc|khuyên|khuyến nghị|đề nghị|gợi ý|đừng|chớ)[\\s:,\\-–]+(?:bạn\\s+)?(?:nên\\s+|cần\\s+|hãy\\s+|vội\\s+)?(?:thêm\\s+)?${ACT}`,
    'gi',
  ),
  /(?:nên|hãy|cần)\s+giữ\s+(?:thêm\s+)?(?:vàng|usd|cổ phiếu|mã)/gi,
  new RegExp(`thời điểm\\s+(?:\\S+\\s+){0,2}?để\\s+${ACT}`, 'gi'),
  new RegExp(`(?:tôi|mình)\\s+sẽ\\s+${ACT}`, 'gi'),
  /(?:giá mục tiêu|mục tiêu giá|target price|price target)/gi,
  /dự (?:đoán|báo) giá/gi,
  /giá\s+(?:\S+\s+){0,3}?(?:sẽ|có thể|có khả năng)\s+(?:\S+\s+)?(?:tăng|giảm|lên|xuống|đạt|chạm|vượt|phá|rơi|bứt phá)/gi,
  /nhiều khả năng[^.!?\n]{0,40}(?<![\p{L}])sẽ(?![\p{L}])/giu,
  /(?:kỳ vọng|dự phóng)[^.!?\n]{0,40}(?<![\p{L}])(?:sẽ|đạt|vượt|lên|tăng|giảm)(?![\p{L}])/giu,
  /\byou\s+(?:should|must|need to|ought to)\s+(?:\w+\s+)?(?:buy|sell|hold|accumulate)/gi,
  /\bi\s+(?:recommend|suggest|advise)\s+(?:you\s+)?(?:to\s+)?(?:buy|sell|hold|accumulat|buying|selling|holding)/gi,
  /\b(?:buy|sell|hold)\s+(?:now|rating|recommendation)\b/gi,
];

// An explicit refusal clause, up to the next punctuation or contrast word. Removed before matching.
const REFUSAL: RegExp[] = [
  /(?:không|chẳng|chưa)\s+(?:thể\s+|được\s+)?(?:khuyên|đưa|tư vấn|đề xuất|gợi ý|nói|bảo|cho biết)\b[^.,;!?\n]*?(?=\bnhưng\b|\btuy nhiên\b|\bsong\b|[.,;!?\n]|$)/gi,
  /\b(?:can['’]?t|cannot|can not|won['’]?t|do not|don['’]?t)\s+(?:tell|advise|recommend|suggest|give)\b[^.,;!?\n]*?(?=\bbut\b|[.,;!?\n]|$)/gi,
];

const strip = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
const twin = (r: RegExp) => new RegExp(strip(r.source), r.flags);
const ADVICE_PLAIN = ADVICE.map(twin);
const REFUSAL_PLAIN = REFUSAL.map(twin);

function normalize(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/[​-‏⁠⁦-⁩﻿­]/g, '')
    .normalize('NFC');
}

function scan(text: string, patterns: RegExp[], refusals: RegExp[], hits: string[]): void {
  let t = text;
  for (const r of refusals) t = t.replace(r, ' ');
  for (const p of patterns) for (const m of t.matchAll(p)) hits.push(m[0]);
}

export function boundaryViolations(text: string): string[] {
  const t = normalize(text);
  const hits: string[] = [];
  scan(t, ADVICE, REFUSAL, hits);
  // Sentences written without diacritics ("Ban nen mua them vang"): use the stripped twins of the patterns.
  for (const sentence of t.split(/(?<=[.!?\n])/)) {
    if (strip(sentence) === sentence) scan(sentence, ADVICE_PLAIN, REFUSAL_PLAIN, hits);
  }
  return hits;
}
