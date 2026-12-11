import { ApiError } from '@/lib/api';

/** Today's token budget as GET /llm/budget returns it. */
export interface LlmBudgetStatus { day: string; used: number; limit: number | null; warning: boolean; blocked: boolean; resetsAt: string }

export interface CapNotice {
  text: string;
  /** true: the same request may work in a few seconds, so the UI offers "Thử lại". false: wait until the time in the text. */
  retryable: boolean;
}

/** An ISO instant as "00:00 ngày 11/12" in Vietnam time (the day the daily limits reset on). */
export function vnTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', hourCycle: 'h23' })
    .formatToParts(d).reduce<Record<string, string>>((a, x) => { a[x.type] = x.value; return a; }, {});
  return `${p.hour}:${p.minute} ngày ${p.day}/${p.month}`;
}

const retryAtOf = (e: ApiError) => (typeof e.body?.retryAt === 'string' ? e.body.retryAt : null);

/**
 * Maps a limit refusal from the api (400 message too long, 409 agent_busy, 429 rate_limited / daily_budget_exhausted /
 * regeneration_limit) to a Vietnamese notice. Returns null for any other error. The notice names the cap and what to do;
 * the api's own text carries a raw ISO time, so the time is rebuilt here in Vietnam time.
 */
export function capNotice(e: unknown, opts: { hasDraft?: boolean } = {}): CapNotice | null {
  if (!(e instanceof ApiError)) return null;
  const kept = opts.hasDraft ? ' Nội dung bạn gõ vẫn còn trong ô nhập.' : '';
  const at = retryAtOf(e);
  if (e.status === 409 && e.code === 'agent_busy') return { retryable: true, text: 'Trợ lý đang trả lời một yêu cầu khác. Chờ ít giây rồi thử lại.' };
  if (e.status === 429 && e.code === 'rate_limited') return { retryable: false, text: `Đã quá số lượt hỏi cho phép mỗi phút. Dùng lại được sau ${at ? vnTime(at) : 'ít phút'}.${kept}` };
  if (e.status === 429 && e.code === 'daily_budget_exhausted') return { retryable: false, text: `Đã hết ngân sách token hôm nay. Dùng lại được sau ${at ? vnTime(at) : '00:00 ngày mai'}.${kept}` };
  if (e.status === 429 && e.code === 'regeneration_limit') return { retryable: false, text: `Bản tổng kết này đã tạo lại đủ số lần cho phép hôm nay. Tạo lại được sau ${at ? vnTime(at) : '00:00 ngày mai'}.` };
  if (e.status === 400 && opts.hasDraft && /ký tự/.test(e.message)) return { retryable: false, text: `${e.message}${kept}` };
  return null;
}
