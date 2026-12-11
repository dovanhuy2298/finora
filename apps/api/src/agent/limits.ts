import { envNumber } from '../common/format';
import { LlmEvent } from '../ports';

// Per-turn and size caps of the chat agent (spec: finora-agent-guardrails, grilling 05). Every number is a default, overridable in `.env`.

export interface TurnLimits {
  maxLlmCalls: number;
  maxToolsPerRound: number;
  turnTimeoutMs: number;
  idleTimeoutMs: number;
  /** LLM calls kept free for the classification (judge) call when regenerating. */
  reservedCalls: number;
}

/** Read per turn so tests (and a restart-free `.env` change in dev) see the current values. */
export function turnLimits(): TurnLimits {
  const n = (key: string, fallback: number) => envNumber(key, fallback, { integer: true, positive: true });
  return {
    maxLlmCalls: n('AGENT_MAX_LLM_CALLS', 8),
    maxToolsPerRound: n('AGENT_MAX_TOOLS_PER_ROUND', 4),
    turnTimeoutMs: n('AGENT_TURN_TIMEOUT_MS', 90_000),
    idleTimeoutMs: n('AGENT_IDLE_TIMEOUT_MS', 60_000),
    reservedCalls: envNumber('AGENT_JUDGE_RESERVED_CALLS', 1, { integer: true }),
  };
}

export const maxMessageChars = () => envNumber('AGENT_MAX_MESSAGE_CHARS', 4000, { integer: true, positive: true });
export const maxToolResultChars = () => envNumber('AGENT_TOOL_RESULT_MAX_CHARS', 20_000, { integer: true, positive: true });

/** A cap was hit: the turn ends with a retryable error that names the cap (message is shown to the user). */
export class LimitError extends Error {}

const TRUNCATED_NOTE = 'Kết quả quá dài nên đã bị cắt bớt hàng ở cuối. Nói rõ với người dùng là chỉ thấy một phần dữ liệu; không dùng số nào không có trong phần này.';

type Holder = { arr: unknown[]; set: (a: unknown[]) => void };

function arrays(node: unknown, out: Holder[] = []): Holder[] {
  if (Array.isArray(node)) {
    node.forEach((x) => arrays(x, out));
  } else if (node && typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    for (const [k, v] of Object.entries(obj)) {
      if (Array.isArray(v)) out.push({ arr: v, set: (a) => { obj[k] = a; } });
      arrays(v, out);
    }
  }
  return out;
}

/**
 * Keeps a tool result within `max` serialised characters by dropping rows from the end of its lists (largest list first).
 * The returned value is what the LLM sees, what the number check allows and what the UI shows; `truncated: true` marks the cut.
 * A result without lists is returned unchanged.
 */
export function truncateRows(result: Record<string, unknown>, max: number): Record<string, unknown> {
  const size = (r: unknown) => JSON.stringify(r).length;
  if (size(result) <= max) return result;
  const copy = JSON.parse(JSON.stringify(result)) as Record<string, unknown>;
  copy.truncated = true;
  copy.truncatedNote = TRUNCATED_NOTE;
  const holders = arrays(copy).filter((h) => h.arr.length > 0);
  // Reserve room for the markers added above, then shrink the biggest list until the whole result fits.
  while (size(copy) > max) {
    const biggest = holders.reduce<Holder | null>((best, h) => (h.arr.length > 0 && (!best || size(h.arr) > size(best.arr)) ? h : best), null);
    if (!biggest) break;
    let lo = 0;
    let hi = biggest.arr.length - 1;
    const original = biggest.arr;
    // Largest prefix length for which the result fits (0 when even an empty list does not).
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      biggest.set(original.slice(0, mid));
      if (size(copy) <= max) lo = mid; else hi = mid - 1;
    }
    biggest.set(original.slice(0, lo));
    biggest.arr = original.slice(0, lo);
  }
  return copy;
}

const seconds = (ms: number) => Math.max(1, Math.round(ms / 1000));

/** Streams `source` but throws a LimitError when the turn deadline passes or no event arrives within `idleMs`. */
export async function* withTimeouts(source: AsyncIterable<LlmEvent>, deadlineAt: number, idleMs: number, turnMs: number): AsyncGenerator<LlmEvent> {
  const it = source[Symbol.asyncIterator]();
  for (;;) {
    const remaining = deadlineAt - Date.now();
    const kind = idleMs <= remaining ? 'idle' : 'turn';
    if (remaining <= 0) throw new LimitError(`Lượt trả lời quá ${seconds(turnMs)} giây nên đã bị dừng. Bạn có thể thử lại.`);
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<'timeout'>((resolve) => { timer = setTimeout(() => resolve('timeout'), Math.min(idleMs, remaining)); });
    const next = await Promise.race([it.next(), timeout]).finally(() => clearTimeout(timer));
    if (next === 'timeout') {
      void Promise.resolve(it.return?.()).catch(() => undefined);
      throw new LimitError(kind === 'idle'
        ? `Mô hình không trả lời thêm trong ${seconds(idleMs)} giây nên lượt đã bị dừng. Bạn có thể thử lại.`
        : `Lượt trả lời quá ${seconds(turnMs)} giây nên đã bị dừng. Bạn có thể thử lại.`);
    }
    if (next.done) return;
    yield next.value;
  }
}
