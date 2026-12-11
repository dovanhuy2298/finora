// Pure parsing for Import: tabular sources, amounts, dates, redaction. No LLM, no database.
// Money and dates are always read here, by code, never by the LLM.
import { BadRequestException, UnprocessableEntityException } from '@nestjs/common';
import { ymd } from '../common/format';

export type Table = string[][];

export interface ColumnMapping {
  date: number;
  description?: number;
  /** Signed amount column: negative is an expense, positive an income. */
  amount?: number;
  debit?: number;
  credit?: number;
  dateFormat?: 'DMY' | 'MDY' | 'YMD';
  /** Index of the header row; rows before it are ignored. Default 0. */
  headerRow?: number;
}

// exceljs and unpdf are ESM-friendly/ESM-only; same dynamic-import trick as the LLM module.
const importEsm = new Function(
  'specifier',
  `/* ${Math.random()} */ return import(specifier)`,
) as <T>(s: string) => Promise<T>;

export const MAX_PDF_PAGES = 50;
export const MAX_ROWS = 2000;
export const MAX_IMAGE_PIXELS = 8_000_000;
export const SAMPLE_MAX_ROWS = 20;
export const SAMPLE_MAX_CHARS = 20_000;

/** Width and height read from a png/jpeg/webp header (no decoding); null when the header is unrecognised. */
export function imageSize(d: Buffer): { width: number; height: number } | null {
  if (d.length >= 24 && d.readUInt32BE(0) === 0x89504e47) return { width: d.readUInt32BE(16), height: d.readUInt32BE(20) };
  if (d.length >= 30 && d.toString('latin1', 0, 4) === 'RIFF' && d.toString('latin1', 8, 12) === 'WEBP') {
    const fmt = d.toString('latin1', 12, 16);
    if (fmt === 'VP8X') return { width: 1 + d.readUIntLE(24, 3), height: 1 + d.readUIntLE(27, 3) };
    if (fmt === 'VP8 ') return { width: d.readUInt16LE(26) & 0x3fff, height: d.readUInt16LE(28) & 0x3fff };
    if (fmt === 'VP8L') {
      const b = d.readUInt32LE(21);
      return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 };
    }
    return null;
  }
  if (d.length > 4 && d[0] === 0xff && d[1] === 0xd8) {
    let i = 2;
    while (i + 9 < d.length) {
      if (d[i] !== 0xff) { i++; continue; }
      const marker = d[i + 1];
      if (marker === 0xff) { i++; continue; }
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: d.readUInt16BE(i + 5), width: d.readUInt16BE(i + 7) };
      }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
      i += 2 + d.readUInt16BE(i + 2);
    }
  }
  return null;
}

/** The first rows of a table for the LLM: at most 20 rows and 20.000 characters of JSON, the first row always kept. */
export function sampleForLlm(table: Table, redact: (s: string) => string): Table {
  const out: Table = [];
  let chars = 2;
  for (const row of table.slice(0, SAMPLE_MAX_ROWS)) {
    const cells = row.map((c) => redact(c).slice(0, 200));
    const len = JSON.stringify(cells).length + 1;
    if (out.length && chars + len > SAMPLE_MAX_CHARS) break;
    out.push(cells);
    chars += len;
  }
  return out;
}

export function parseCsv(text: string): Table {
  text = text.replace(/^﻿/, '');
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const delim = [',', ';', '\t']
    .map((d) => [d, firstLine.split(d).length] as const)
    .sort((a, b) => b[1] - a[1])[0][0];
  const rows: Table = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === delim) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      rows.push(row);
      row = [];
    } else cell += c;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some((c) => c !== ''));
}

export async function parseXlsx(data: Buffer): Promise<Table> {
  const mod = await importEsm<any>('exceljs');
  const ExcelJS = mod.default ?? mod;
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(data);
  } catch {
    throw new BadRequestException('cannot read the Excel file');
  }
  const sheet = wb.worksheets[0];
  if (!sheet) throw new BadRequestException('the Excel file has no sheet');
  const table: Table = [];
  sheet.eachRow({ includeEmpty: false }, (row: any) => {
    const cells: string[] = [];
    for (let c = 1; c <= row.cellCount; c++) {
      let v = row.getCell(c).value;
      if (v && typeof v === 'object' && !(v instanceof Date)) v = (v as any).result ?? (v as any).text ?? '';
      cells.push(v instanceof Date ? ymd(v) : v === null || v === undefined ? '' : String(v).trim());
    }
    if (cells.some((c) => c !== '')) table.push(cells);
  });
  return table;
}

export type PdfContent = { kind: 'text'; table: Table } | { kind: 'scanned' };

/** Text-layer PDF to rows (one row per visual line, one cell per text run). The password lives in memory only. */
export async function parsePdf(data: Buffer, password?: string): Promise<PdfContent> {
  const { getDocumentProxy } = await importEsm<any>('unpdf');
  let doc: any;
  try {
    doc = await getDocumentProxy(new Uint8Array(data), password === undefined ? {} : { password });
  } catch (e: any) {
    if (e?.name === 'PasswordException') {
      throw new UnprocessableEntityException(
        e.code === 2
          ? { code: 'password_invalid', message: 'wrong PDF password' }
          : { code: 'password_required', message: 'the PDF needs a password' },
      );
    }
    throw new BadRequestException('cannot read the PDF');
  }
  if (doc.numPages > MAX_PDF_PAGES) {
    await doc.destroy?.();
    throw new UnprocessableEntityException({
      code: 'pdf_too_many_pages',
      message: `File PDF có ${doc.numPages} trang, vượt trần ${MAX_PDF_PAGES} trang. Hãy tách sao kê thành nhiều file nhỏ hơn rồi nhập lại.`,
    });
  }
  const table: Table = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const content = await (await doc.getPage(p)).getTextContent();
    const lines = new Map<number, { x: number; s: string }[]>();
    for (const it of content.items as any[]) {
      if (!it.str || !it.str.trim()) continue;
      const y = Math.round(it.transform[5] / 3);
      const key = [...lines.keys()].find((k) => Math.abs(k - y) <= 1) ?? y;
      lines.set(key, [...(lines.get(key) ?? []), { x: it.transform[4], s: it.str.trim() }]);
    }
    // Empty cells leave no text run, so cells are placed in column slots found by clustering x positions.
    const xs = [...lines.values()].flat().map((i) => i.x).sort((a, b) => a - b);
    const slots: number[] = [];
    for (const x of xs) if (!slots.length || x - slots[slots.length - 1] > 12) slots.push(x);
    const slotOf = (x: number) => slots.findIndex((sx) => Math.abs(sx - x) <= 12 || x < sx + 12);
    [...lines.entries()]
      .sort((a, b) => b[0] - a[0])
      .forEach(([, items]) => {
        const row: string[] = slots.map(() => '');
        for (const i of items.sort((a, b) => a.x - b.x)) {
          const k = slotOf(i.x);
          row[k] = row[k] ? `${row[k]} ${i.s}` : i.s;
        }
        table.push(row);
      });
  }
  await doc.destroy?.();
  return table.length ? { kind: 'text', table } : { kind: 'scanned' };
}

/** Parses "1.234.567", "1,234,567", "-45.000", "(45,000)", "45.000 VND"; null when not a number. VND is an integer. */
export function parseAmount(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  let s = String(raw).trim().replace(/\s|VND|VNĐ|đ|₫/gi, '');
  if (!s) return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) {
    neg = true;
    s = s.slice(1, -1);
  }
  if (s.startsWith('-')) {
    neg = !neg;
    s = s.slice(1);
  } else if (s.startsWith('+')) s = s.slice(1);
  if (!/^\d[\d.,]*$/.test(s)) return null;
  const last = Math.max(s.lastIndexOf('.'), s.lastIndexOf(','));
  let intPart = s;
  let frac = '';
  if (last >= 0) {
    const sep = s[last];
    const after = s.length - last - 1;
    const onlyThisSeparator = !s.slice(0, last).includes(sep === '.' ? ',' : '.');
    const once = s.split(sep).length === 2;
    // A lone separator followed by exactly 3 digits is a thousands separator; otherwise a decimal point.
    if (once && onlyThisSeparator && after !== 3) {
      intPart = s.slice(0, last);
      frac = s.slice(last + 1);
    } else if (!onlyThisSeparator && once) {
      intPart = s.slice(0, last);
      frac = s.slice(last + 1);
    }
  }
  const n = Number(intPart.replace(/[.,]/g, '')) + (frac ? Number(`0.${frac}`) : 0);
  if (!Number.isFinite(n) || n > Number.MAX_SAFE_INTEGER) return null;
  const r = Math.round(n);
  return neg ? -r : r;
}

/** Parses a date cell to YYYY-MM-DD; null when it is not a date. */
export function parseDate(raw: unknown, format?: 'DMY' | 'MDY' | 'YMD'): string | null {
  const s = String(raw ?? '').trim();
  let y: number, m: number, d: number;
  let match = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(s);
  if (match) [y, m, d] = [+match[1], +match[2], +match[3]];
  else if ((match = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})/.exec(s))) {
    const [a, b] = [+match[1], +match[2]];
    y = +match[3] < 100 ? 2000 + +match[3] : +match[3];
    if (format === 'MDY') [m, d] = [a, b];
    else [d, m] = [a, b];
  } else return null;
  const iso = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const t = new Date(`${iso}T00:00:00.000Z`);
  return Number.isNaN(t.getTime()) || ymd(t) !== iso ? null : iso;
}

export function validateMapping(m: any, width: number): ColumnMapping {
  const bad = (msg: string) => new BadRequestException(`invalid mapping: ${msg}`);
  if (!m || typeof m !== 'object') throw bad('object expected');
  const col = (k: string, required: boolean) => {
    const v = m[k];
    if (v === undefined || v === null) {
      if (required) throw bad(`${k} is required`);
      return undefined;
    }
    if (!Number.isInteger(v) || v < 0 || v >= width) throw bad(`${k} must be a column index 0..${width - 1}`);
    return v as number;
  };
  const out: ColumnMapping = { date: col('date', true)! };
  out.description = col('description', false);
  out.amount = col('amount', false);
  out.debit = col('debit', false);
  out.credit = col('credit', false);
  if (out.amount === undefined && out.debit === undefined && out.credit === undefined) {
    throw bad('amount, or debit/credit, is required');
  }
  if (m.dateFormat !== undefined) {
    if (!['DMY', 'MDY', 'YMD'].includes(m.dateFormat)) throw bad('dateFormat must be DMY, MDY or YMD');
    out.dateFormat = m.dateFormat;
  }
  if (m.headerRow !== undefined) {
    if (!Number.isInteger(m.headerRow) || m.headerRow < 0) throw bad('headerRow must be a non-negative integer');
    out.headerRow = m.headerRow;
  }
  return out;
}

export interface ParsedRow {
  date: string;
  type: 'INCOME' | 'EXPENSE';
  amount: number;
  note: string | null;
}

/** Applies a mapping to the table. Rows without a valid date or amount (totals, blanks) are counted as ignored. */
export function applyMapping(table: Table, m: ColumnMapping): { rows: ParsedRow[]; ignored: number } {
  const rows: ParsedRow[] = [];
  let ignored = 0;
  for (const r of table.slice((m.headerRow ?? 0) + 1)) {
    const date = parseDate(r[m.date], m.dateFormat);
    let signed: number | null = null;
    if (m.amount !== undefined) signed = parseAmount(r[m.amount]);
    else {
      const debit = m.debit !== undefined ? parseAmount(r[m.debit]) : null;
      const credit = m.credit !== undefined ? parseAmount(r[m.credit]) : null;
      if (debit) signed = -Math.abs(debit);
      else if (credit) signed = Math.abs(credit);
    }
    if (!date || !signed) {
      ignored++;
      continue;
    }
    const note = m.description !== undefined ? (r[m.description] ?? '').trim() : '';
    rows.push({ date, type: signed < 0 ? 'EXPENSE' : 'INCOME', amount: Math.abs(signed), note: note || null });
  }
  return { rows, ignored };
}
