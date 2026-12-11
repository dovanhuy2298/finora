'use client';
import { vnTime, type LlmBudgetStatus } from '@/lib/cap-notice';
import { cn } from '@/lib/utils';

/** Daily token budget notice shared by the chat panel and the Digest card: shown from 80% used, nothing while the budget is off or low. */
export function BudgetBanner({ budget, className }: { budget: LlmBudgetStatus | null; className?: string }) {
  if (!budget || (!budget.warning && !budget.blocked)) return null;
  const pct = budget.limit ? Math.min(100, Math.floor((budget.used / budget.limit) * 100)) : null;
  return (
    <div role="status" data-testid="budget-banner" className={cn('rounded-xl border border-warn bg-card p-4 text-xs text-warn', className)}>
      {budget.blocked
        ? `Đã hết ngân sách token hôm nay. Trợ lý dùng lại được sau ${vnTime(budget.resetsAt)}.`
        : `Đã dùng ${pct}% ngân sách token hôm nay. Khi hết, trợ lý tạm dừng đến ${vnTime(budget.resetsAt)}.`}
    </div>
  );
}
