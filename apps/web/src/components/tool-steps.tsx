'use client';
import { useEffect, useState } from 'react';
import { Check, ChevronRight, Loader2, X } from 'lucide-react';
import { cn } from '@/lib/utils';

/** One tool call of a turn. `size` = characters of the result (the result itself is never kept or shown). */
export interface ToolStep { kind: 'tool'; id: string; name: string; args: unknown; status: 'running' | 'ok' | 'fail'; ms?: number; size?: number; t0: number }
/** One run of thinking text between other steps. `ms` is set once the run ended. */
export interface ThinkStep { kind: 'think'; id: string; text: string; ms?: number; t0: number }
export type Step = ToolStep | ThinkStep;

export const TOOL_LABEL: Record<string, string> = {
  read_ledger: 'Đọc sổ thu chi', get_report: 'Lấy báo cáo', get_portfolio: 'Đọc danh mục đầu tư', get_price: 'Tra giá',
  search_news: 'Tìm tin', run_scenario: 'Chạy kịch bản', analyze_portfolio: 'Phân tích danh mục đầu tư',
};

/** Ends the thinking run that is still open (if any), and marks tools that never got a result as failed when `final`. */
export function closeSteps(steps: Step[], now: number, final = false): Step[] {
  return steps.map((s) => s.kind === 'think'
    ? (s.ms === undefined ? { ...s, ms: now - s.t0 } : s)
    : final && s.status === 'running' ? { ...s, status: 'fail' as const } : s);
}

/** One-line, cut summary of the tool arguments (names and values only; never tool output). */
export function argsText(args: unknown, max = 80): string {
  if (!args || typeof args !== 'object') return '';
  const s = Object.entries(args as Record<string, unknown>).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`).join(', ');
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

const dur = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`);

/** "Lấy báo cáo ×2, Tra giá · Suy nghĩ" — what the turn did, by kind. */
function summary(steps: Step[]): string {
  const counts = new Map<string, number>();
  for (const s of steps) {
    const label = s.kind === 'think' ? 'Suy nghĩ' : TOOL_LABEL[s.name] ?? s.name;
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts].map(([l, n]) => (n > 1 ? `${l} ×${n}` : l)).join(', ');
}

function current(steps: Step[]): string {
  const last = steps[steps.length - 1];
  if (!last) return 'Đang suy nghĩ…';
  if (last.kind === 'think') return last.ms === undefined ? 'Đang suy nghĩ…' : 'Đang soạn câu trả lời…';
  return last.status === 'running' ? `Đang ${(TOOL_LABEL[last.name] ?? last.name).toLowerCase()}…` : 'Đang soạn câu trả lời…';
}

function Mark({ s }: { s: Step }) {
  if (s.kind === 'think') return s.ms === undefined ? <Loader2 className="size-3.5 flex-none animate-spin" aria-label="Đang chạy" /> : <Check className="size-3.5 flex-none" aria-label="Xong" />;
  return s.status === 'running' ? <Loader2 className="size-3.5 flex-none animate-spin" aria-label="Đang chạy" />
    : s.status === 'ok' ? <Check className="size-3.5 flex-none text-pos" aria-label="Xong" />
    : <X className="size-3.5 flex-none text-destructive" aria-label="Lỗi" />;
}

const ROW = 'flex cursor-pointer list-none items-center gap-2 text-xs text-muted-foreground [&::-webkit-details-marker]:hidden';

function Row({ s }: { s: Step }) {
  if (s.kind === 'think') {
    return (
      <li data-kind="think">
        <details className="group">
          <summary className={ROW}>
            <Mark s={s} />
            <span className="font-medium text-foreground">Suy nghĩ</span>
            <span className="rounded-full border px-1.5 text-[11px]">bản nháp, chưa kiểm duyệt</span>
            {s.ms !== undefined && <span className="ml-auto flex-none tabular-nums">{dur(s.ms)}</span>}
            <ChevronRight className="size-3.5 flex-none transition-transform group-open:rotate-90" aria-hidden />
          </summary>
          <div className="mt-1 ml-5 max-h-40 overflow-y-auto whitespace-pre-wrap text-xs text-muted-foreground">{s.text}</div>
        </details>
      </li>
    );
  }
  const full = argsText(s.args, 400);
  return (
    <li data-kind="tool" data-status={s.status}>
      <details className="group">
        <summary className={ROW}>
          <Mark s={s} />
          <span className="font-medium text-foreground">{TOOL_LABEL[s.name] ?? s.name}</span>
          {full && <span className="min-w-0 flex-1 truncate" title={full}>{argsText(s.args, 60)}</span>}
          {s.ms !== undefined && <span className="ml-auto flex-none tabular-nums">{dur(s.ms)}</span>}
          <ChevronRight className="size-3.5 flex-none transition-transform group-open:rotate-90" aria-hidden />
        </summary>
        <dl className="mt-1 ml-5 grid gap-0.5 text-xs text-muted-foreground">
          <div><dt className="inline">Công cụ: </dt><dd className="inline">{s.name}</dd></div>
          <div><dt className="inline">Tham số: </dt><dd className="inline break-words">{full || '—'}</dd></div>
          <div><dt className="inline">Kết quả: </dt><dd className="inline">{s.status === 'running' ? 'đang chạy' : s.status === 'fail' ? 'lỗi' : s.size === undefined ? '—' : `${s.size.toLocaleString('vi-VN')} ký tự`}</dd></div>
        </dl>
      </details>
    </li>
  );
}

/**
 * Timeline of one turn, like a coding agent: thinking runs and tool calls in order. Open while the turn runs (header shows
 * the current action), collapsed to a one-line summary afterwards. Each row opens for its details.
 */
export function AgentSteps({ steps, live = false, className }: { steps: Step[]; live?: boolean; className?: string }) {
  const [open, setOpen] = useState(live);
  useEffect(() => { setOpen(live); }, [live]);
  if (!steps.length && !live) return null;
  const total = steps.length ? Math.max(...steps.map((s) => s.t0 + (s.ms ?? 0))) - Math.min(...steps.map((s) => s.t0)) : 0;
  return (
    <details open={open} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)} className={cn('group/all rounded-md border bg-card px-2.5 py-1.5', className)} data-testid="agent-steps">
      <summary className="flex cursor-pointer list-none items-center gap-2 text-xs text-muted-foreground [&::-webkit-details-marker]:hidden">
        {live ? <Loader2 className="size-3.5 flex-none animate-spin" aria-hidden /> : <Check className="size-3.5 flex-none text-pos" aria-hidden />}
        <span className="min-w-0 flex-1 truncate">{live ? current(steps) : `${summary(steps)} · ${dur(total)}`}</span>
        <ChevronRight className="size-3.5 flex-none transition-transform group-open/all:rotate-90" aria-hidden />
      </summary>
      {steps.length > 0 && <ul className="mt-1.5 grid gap-1.5" aria-label="Các bước trợ lý đã chạy">{steps.map((s) => <Row key={s.id} s={s} />)}</ul>}
    </details>
  );
}
