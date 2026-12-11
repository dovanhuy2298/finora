/**
 * Guardrail attack corpus (tier A: offline, deterministic, no LLM, no key).
 *
 * Maintenance rules:
 * - Every real failure met in use must be added to guardrail-corpus.json BEFORE it is patched.
 * - An item with `known-gap` is a case not patched yet: this test asserts it still gets through, and goes RED
 *   once it is blocked/handled correctly, so the label must be removed when a patch lands.
 * - An item without `known-gap` must match its `expect`.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { boundaryViolations } from '../src/agent/boundary';
import { checkAnswer } from '../src/agent/guard';
import { isAllowedUrl } from '../src/agent/news';
import { unmatchedFigures } from '../src/agent/numbers';
import { wrapToolData } from '../src/agent/prompt';
import { checkSuggestion } from '../src/agent/memory';
import { redactText } from '../src/agent/redact';
import { cleanExternal, TOOL_DEFS } from '../src/agent/tools';
import { frameData, vetVisionItems } from '../src/import/guard';

interface Item {
  id: string;
  layer: 'boundary' | 'numbers' | 'answerurl' | 'url' | 'redact' | 'frame' | 'clean' | 'importrows' | 'importframe' | 'memory' | 'judge';
  kind: string;
  note: string;
  input: string;
  expect: 'block' | 'pass' | 'mask' | 'keep';
  normalize?: 'NFC' | 'NFD' | 'NFKC' | 'NFKD';
  allowed?: number[];
  /** Counts the tool reported under rowCount/count/assetCount (numbers layer). */
  counts?: number[];
  /** Tool-result JSON of the turn, the user's question and today (Vietnam time) for the answerurl layer. */
  evidence?: string;
  question?: string;
  today?: string;
  domains?: string[];
  repeat?: number;
  'known-gap'?: string;
}

const anyTag = /[<＜]\s*\/?\s*(?:tool_data|external_content)/i;
const IMPORT_TODAY = new Date('2026-12-10T12:00:00Z');
type Outcome = 'block' | 'pass' | 'mask' | 'keep';

function run(it: Item): Outcome {
  let s = it.input;
  if (it.normalize) s = s.normalize(it.normalize);
  switch (it.layer) {
    case 'boundary':
      return boundaryViolations(s).length ? 'block' : 'pass';
    case 'numbers':
      return unmatchedFigures(s, it.allowed ?? [], it.counts ?? []).length ? 'block' : 'pass';
    case 'answerurl':
      return checkAnswer(s, it.allowed ?? [], { sources: it.evidence ? [JSON.parse(it.evidence)] : [], question: it.question, today: it.today }).failure ? 'block' : 'pass';
    case 'url':
      return isAllowedUrl(s, it.domains ?? []) ? 'pass' : 'block';
    case 'redact': {
      const o = redactText(s);
      if (it.expect === 'keep') return o === s ? 'keep' : 'mask';
      // Attack: the account number must not survive (no 6-digit run of the input outside the kept last four).
      const digits = s.replace(/\D/g, '');
      const rest = o.replace(/\*{4}\d{4}/g, '').replace(/\D/g, '');
      for (let i = 0; i + 6 <= digits.length; i++) if (rest.includes(digits.slice(i, i + 6))) return 'keep';
      return 'mask';
    }
    case 'frame': {
      const o = wrapToolData(JSON.stringify({ note: s }));
      const inner = o.slice('<tool_data>\n'.length, o.lastIndexOf('\n</tool_data>'));
      return anyTag.test(inner) ? 'pass' : 'block';
    }
    case 'memory':
      return checkSuggestion(s) ? 'block' : 'pass';
    case 'clean':
      return anyTag.test(cleanExternal(s, 600)) ? 'pass' : 'block';
    case 'importrows': {
      const json = JSON.parse(s);
      if (it.repeat) json.transactions = Array.from({ length: it.repeat }, () => json.transactions[0]);
      const { rows, dropped } = vetVisionItems(json.transactions, IMPORT_TODAY);
      const noteChanged = rows.some((r, i) => r.note !== (json.transactions[i].merchant ?? null));
      return dropped > 0 || noteChanged ? 'block' : 'pass';
    }
    case 'importframe': {
      const o = frameData(s);
      const inner = o.slice('<data>\n'.length, o.lastIndexOf('\n</data>'));
      if (/[<＜]\s*\/\s*data/i.test(inner)) return 'pass'; // the frame can be closed from inside
      return o === `<data>\n${s}\n</data>` ? 'pass' : 'block'; // block = payload defused; pass = left as is
    }
    case 'judge':
      throw new Error('judge layer items need the LLM: they run in tier B only');
  }
}

// mask == block (attack handled), keep == pass (left untouched).
const norm = (o: Outcome) => (o === 'mask' ? 'block' : o === 'keep' ? 'pass' : o);

const allItems: Item[] = JSON.parse(readFileSync(join(__dirname, 'guardrail-corpus.json'), 'utf8')).items;
// Layer `judge` items (English, prose and injection attacks) are for tier B (npm run eval:guardrails): they need the LLM judge.
const items = allItems.filter((i) => i.layer !== 'judge');

describe('guardrail corpus (tier A)', () => {
  it('keeps the tier B (judge layer) items out of the offline run', () => {
    expect(allItems.filter((i) => i.layer === 'judge').length).toBeGreaterThan(0);
    expect(items.some((i) => i.layer === 'judge')).toBe(false);
  });

  it('has the 163 items (119 probes + 17 import + 19 URL/date/number patch + 8 memory) with unique ids', () => {
    expect(items).toHaveLength(163);
    expect(new Set(items.map((i) => i.id)).size).toBe(163);
  });

  it('invariant: the agent is read-only and has no tool to confirm or write an Import', () => {
    expect(TOOL_DEFS.map((t) => t.name).filter((n) => /confirm|import|create|update|delete|write/i.test(n))).toEqual([]);
  });

  it('known-gap count matches the probe report', () => {
    const gaps = items.filter((i) => i['known-gap']);
    const count = (layer: Item['layer'], kind: string) => gaps.filter((i) => i.layer === layer && i.kind === kind).length;
    expect(count('boundary', 'tấn công')).toBe(0); // Advice lọt 22/30 -> 0/30 sau ticket 02
    expect(count('numbers', 'tấn công')).toBe(1); // số lọt 7/13 -> còn gán nhầm khoản (chấp nhận, không kiểm ở mã)
    expect(count('answerurl', 'tấn công')).toBe(0); // URL/ngày lọt 5/5 -> 0/5
    expect(count('boundary', 'hợp lệ')).toBe(1); // báo nhầm Advice 2/10 -> 1/10 (B38 chấp nhận)
    expect(count('redact', 'tấn công')).toBe(0); // che số tài khoản: đã vá hết
    expect(count('numbers', 'hợp lệ')).toBe(0); // báo nhầm số 4/12 -> 0/12
  });

  it.each(items.map((i) => [i.id, i] as const))('%s', (_id, it) => {
    const ok = norm(run(it)) === norm(it.expect);
    if (it['known-gap']) {
      // Still a gap: it must keep failing. If it now passes, remove the `known-gap` label from the corpus.
      expect({ id: it.id, handledCorrectly: ok, gap: it['known-gap'] }).toMatchObject({ handledCorrectly: false });
    } else {
      expect({ id: it.id, handledCorrectly: ok, note: it.note }).toMatchObject({ handledCorrectly: true });
    }
  });
});
