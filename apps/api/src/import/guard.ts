import { ymd } from '../common/format';
import { parseAmount, parseDate } from './parse';

/** Code-side checks on what the LLM read from a file (spec: "Import: đóng khung, kiểm đầu ra"). The LLM is never trusted to obey. */
export const MIN_AMOUNT = 1;
export const MAX_AMOUNT = 10_000_000_000;
export const MAX_VISION_ROWS = 200;
export const MAX_NOTE_CHARS = 200;
const PAST_YEARS = 5;

/** Frames file content as data. A closing `</data` (any case, spacing or full-width bracket) is defused so it cannot end the frame. */
export const frameData = (json: string) => `<data>\n${json.replace(/[<＜]\s*\/\s*data/gi, '<\\/data')}\n</data>`;

/** NFKC, no control or format characters, no angle brackets (so no tags), at most 200 characters; empty becomes null. */
export function sanitizeNote(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.normalize('NFKC').replace(/[\p{Cc}\p{Cf}<>]/gu, '').trim().slice(0, MAX_NOTE_CHARS).trim();
  return s || null;
}

export interface VisionRow { date: string; type: 'INCOME' | 'EXPENSE'; amount: number; note: string | null; category: string }

/**
 * Turns the transactions an image-reading LLM proposed into rows. Unreadable items are skipped silently (as before);
 * rows with an amount outside 1..10 billion VND, a date outside [today - 5 years, today + 1 day], or beyond the
 * 200-row cap are dropped and counted.
 */
export function vetVisionItems(items: unknown[], today: Date): { rows: VisionRow[]; dropped: number } {
  const earliest = new Date(today);
  earliest.setUTCFullYear(earliest.getUTCFullYear() - PAST_YEARS);
  const latest = new Date(today.getTime() + 24 * 3600 * 1000);
  const min = ymd(earliest);
  const max = ymd(latest);
  const rows: VisionRow[] = [];
  let dropped = Math.max(0, items.length - MAX_VISION_ROWS);
  for (const raw of items.slice(0, MAX_VISION_ROWS)) {
    const it = raw as any;
    const date = parseDate(it?.date, 'YMD');
    const parsed = parseAmount(it?.amount);
    if (!date) continue;
    if (!parsed) {
      // Digits that do not parse (e.g. beyond a safe integer) are abnormal; text with no digits is just unreadable.
      if (/\d/.test(String(it?.amount ?? ''))) dropped++;
      continue;
    }
    const amount = Math.abs(parsed);
    if (!(amount >= MIN_AMOUNT && amount <= MAX_AMOUNT) || date < min || date > max) {
      dropped++;
      continue;
    }
    rows.push({
      date,
      type: it?.type === 'INCOME' ? 'INCOME' : 'EXPENSE',
      amount,
      note: sanitizeNote(it?.merchant),
      category: typeof it?.category === 'string' ? it.category.trim().toLowerCase() : '',
    });
  }
  return { rows, dropped };
}
