'use client';
import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { api, useApi } from '@/lib/api';
import { dmy, pct, vnd } from '@/lib/format';
import { Markdown } from '@/components/markdown';
import { BudgetBanner } from '@/components/budget-banner';
import { capNotice, vnTime, type LlmBudgetStatus } from '@/lib/cap-notice';
import type { Digest,DigestEnsure, DigestListItem } from '@/lib/types';
import { Card } from '@/components/ui';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';

const SKIP_VI: Record<string, string> = {
  'ledger is empty': 'sổ thu chi còn trống',
  'ledger has no data up to the end of this period': 'sổ thu chi chưa có dữ liệu đến hết kỳ này',
  'LLM busy or rate limited': 'trợ lý đang bận hoặc quá số lượt mỗi phút, sẽ thử lại khi bạn mở lại ứng dụng',
};
/** Skip reasons come from the api in English; show Vietnamese, with a generic fallback for unknown ones. */
const skipReason = (r: string) => SKIP_VI[r.trim().replace(/\.$/, '')] ?? 'chưa đủ dữ liệu trong kỳ vừa kết thúc';
const BUDGET_OUT = 'chưa tạo bản tổng kết, hết ngân sách hôm nay';

/** Featured Digest at the top of the dashboard: latest finished week/month, past periods, regenerate. */
export function DigestCard() {
  const [kind, setKind] = useState<'week' | 'month'>('week');
  const [digest, setDigest] = useState<Digest | null>(null);
  const [ensured, setEnsured] = useState<DigestEnsure | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const list = useApi<DigestListItem[]>(`/digests?kind=${kind}`);
  const llmBudget = useApi<LlmBudgetStatus>('/llm/budget');

  // Lazy generation: opening the app asks the api to make the last finished week and month if missing.
  useEffect(() => {
    let live = true;
    api.post<DigestEnsure>('/digests/ensure', {}).then(
      (r) => { if (!live) return; setEnsured(r); setKind(r.week ? 'week' : 'month'); setDigest(r.week ?? r.month); setState('ready'); list.reload(); },
      (e: Error) => { if (live) { setErr(e.message); setState('error'); } },
    );
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const open = useCallback(async (id: number) => {
    setErr(null);
    try { setDigest(await api.get<Digest>(`/digests/${id}`)); } catch (e) { setErr((e as Error).message); }
  }, []);

  function pickKind(k: 'week' | 'month') {
    setKind(k);
    const fresh = k === 'week' ? ensured?.week : ensured?.month;
    if (fresh) setDigest(fresh);
  }
  async function regenerate() {
    if (!digest) return;
    setBusy(true); setErr(null);
    try {
      const d = await api.post<Digest>(`/digests/${digest.id}/regenerate`, {});
      setDigest(d); list.reload();
      setEnsured((e) => e && { ...e, week: e.week?.id === d.id ? d : e.week, month: e.month?.id === d.id ? d : e.month });
    } catch (e) { setErr(capNotice(e)?.text ?? (e as Error).message); } finally { setBusy(false); llmBudget.reload(); }
  }

  const shown = digest && digest.kind === kind ? digest : null;
  const items = list.data ?? [];
  const cf = shown?.numbers.cashflow;
  const pf = shown?.numbers.portfolio;
  const ef = shown?.numbers.emergencyFund;
  const ic = shown?.numbers.investableCash;
  const budget = shown?.numbers.budget;

  return (
    <Card
      title={`Bản tổng kết · ${shown ? shown.label : kind === 'week' ? 'tuần' : 'tháng'}`}
      right={
        <Tabs value={kind} onValueChange={(v) => pickKind(v as 'week' | 'month')}>
          <TabsList><TabsTrigger value="week">Tuần</TabsTrigger><TabsTrigger value="month">Tháng</TabsTrigger></TabsList>
        </Tabs>
      }
    >
      <BudgetBanner budget={llmBudget.data} className="mb-3" />
      {state === 'loading' &&<div className="text-xs text-muted-foreground">Đang chuẩn bị bản tổng kết…</div>}
      {state === 'error' && <div className="text-sm text-destructive" role="alert">Không tạo được bản tổng kết: {err}</div>}
      {state === 'ready' && !shown && <div className="text-xs text-muted-foreground">{ensured?.skipped[kind] && llmBudget.data?.blocked
        ? <span data-testid="digest-budget-out">{kind === 'week' ? 'Tuần' : 'Tháng'}: {BUDGET_OUT}. Sẽ tự tạo khi bạn mở lại ứng dụng sau {vnTime(llmBudget.data.resetsAt)}.</span>
        : <>Chưa có bản tổng kết {kind === 'week' ? 'tuần' : 'tháng'}{ensured?.skipped[kind] ? `: ${skipReason(ensured.skipped[kind])}` : ' (chưa có dữ liệu trong kỳ vừa kết thúc)'}.</>}{items.length > 0 ? ' Chọn một kỳ cũ bên dưới.' : ''}</div>}

      {shown && cf && pf && (
        <>
          <div className="grid gap-x-6 gap-y-4 md:grid-cols-[1.3fr_1fr]">
            <div className="md:border-r md:pr-6">
              <div className="text-xs text-muted-foreground">Danh mục đầu tư cuối kỳ</div>
              <div className="text-[26px] font-semibold">{pf.totalMarketValue !== null ? vnd(pf.totalMarketValue) : '—'}</div>
              {pf.change && <div className={cn('text-xs', pf.change.value >= 0 ? 'text-pos' : 'text-neg')}>{vnd(pf.change.value)}{pf.change.percent !== null ? ` (${pct(pf.change.percent)})` : ''} so với kỳ trước</div>}
              {!pf.change && pf.comparisonNote && <div className="text-xs text-muted-foreground">{pf.comparisonNote}</div>}
              {pf.note && <div className="mt-0.5 text-xs text-warn">{pf.note}</div>}
              {((pf.manualAssets?.length ?? 0) > 0 || (pf.staleAssets?.length ?? 0) > 0) && (
                <div className="mt-1 flex flex-wrap gap-1.5" aria-label="Nhãn giá">
                  {pf.positions.filter((x) => x.priceManual || x.priceStatus === 'stale').map((x) => (
                    <Badge key={x.asset} variant="outline" className={cn(x.priceStatus === 'stale' && 'border-warn text-warn')}>{x.asset}{x.priceStatus === 'stale' ? ' · giá cũ' : ''}{x.priceManual ? ' · nhập tay' : ''}</Badge>
                  ))}
                </div>
              )}
            </div>
            <div className="flex flex-col justify-between gap-2">
              <div className="flex items-baseline justify-between"><span className="text-xs text-muted-foreground">Thu</span><span className="text-lg font-semibold">{vnd(cf.income)}</span></div>
              <div className="flex items-baseline justify-between"><span className="text-xs text-muted-foreground">Chi</span><span className="text-lg font-semibold">{vnd(cf.expense)}</span></div>
              <div className="flex items-baseline justify-between"><span className="text-xs text-muted-foreground">Thu − Chi</span><span className={cn('text-lg font-semibold', cf.net >= 0 ? 'text-pos' : 'text-neg')}>{vnd(cf.net)}</span></div>
              {ef?.status === 'ok' && <div className="flex items-baseline justify-between"><span className="text-xs text-muted-foreground">Quỹ khẩn cấp</span><span className="text-lg font-semibold">{ef.months} tháng</span></div>}
              {ic?.status === 'ok' && <div className="flex items-baseline justify-between"><span className="text-xs text-muted-foreground">Tiền có thể đầu tư</span><span className="text-lg font-semibold">{vnd(ic.investableCash)}</span></div>}
            </div>
          </div>
          <div className="mt-3.5 rounded-lg bg-primary/[0.07] p-3">
            <div className="mb-1 flex items-center justify-between gap-3">
              <span className="text-xs font-medium">{shown.narrative ? 'Nhận xét của Trợ lý thông minh' : 'Chưa có nhận xét'}</span>
              <Button variant="ghost" size="sm" className="-my-1 -mr-1.5 h-7 gap-1.5 whitespace-nowrap px-2 text-xs text-primary hover:text-primary" disabled={busy} onClick={regenerate}>
                <RefreshCw className={cn('size-3.5', busy && 'animate-spin')} aria-hidden />{busy ? 'Đang tạo lại…' : 'Tạo lại bản tổng hợp'}
              </Button>
            </div>
            {shown.narrative
              ? <Markdown className="text-sm leading-relaxed text-muted-foreground">{shown.narrative}</Markdown>
              : <div className="text-xs text-muted-foreground">Chưa diễn giải được một cách đáng tin cho kỳ này ({shown.narrativeStatus}); chỉ hiện số liệu được tính từ sổ thu chi và nguồn giá.</div>}
          </div>
          {budget && (
            <div className="mt-2.5" aria-label="Ngân sách tháng">
              <div className="text-xs text-muted-foreground">Ngân sách tháng {budget.month.slice(5, 7)}/{budget.month.slice(0, 4)}</div>
              {budget.budgets.length === 0 && <div className="text-xs text-muted-foreground">Chưa đặt ngân sách cho tháng này.</div>}
              {budget.budgets.map((b) => {
                const p = b.percentUsed ?? 0;
                const hot = b.over || p >= 90;
                return (
                  <div key={b.categoryId} className="my-1.5">
                    <div className="flex items-center justify-between"><span>{b.name}</span><span className={cn('text-xs', hot ? 'text-warn' : 'text-muted-foreground')}>{vnd(b.spent)} / {vnd(b.limit)} ({Math.round(p)}%){b.over ? ' · vượt' : ''}</span></div>
                    <Progress value={Math.min(p, 100)} aria-label={`Đã dùng ${b.name}`} className={cn('mt-1 h-2', hot && '[&>div]:bg-warn')} />
                  </div>
                );
              })}
            </div>
          )}
          {cf.topCategories.length > 0 && <div className="mt-2 text-xs text-muted-foreground">Chi nhiều nhất: {cf.topCategories.map((c) => `${c.name} ${vnd(c.amount)}`).join(' · ')}</div>}
          {shown.news.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {shown.news.map((n) => <Badge key={n.url} variant="outline" asChild><a href={n.url} target="_blank" rel="noreferrer noopener" title={n.title}>{n.asset}: {n.title.slice(0, 48)}{n.publishedDate ? ` · ${dmy(n.publishedDate.slice(0, 10))}` : ''}</a></Badge>)}
            </div>
          )}
          <div className="mt-3.5 border-t pt-3">
            <span className="text-xs text-muted-foreground">Bản ghi cố định của kỳ này, tạo lúc {shown.generatedAt.slice(0, 16).replace('T', ' ')}{shown.model ? ' · Trợ lý thông minh' : ''}. Không tự cập nhật khi sổ thu chi đổi.</span>
          </div>
        </>
      )}
      {err && state === 'ready' && <div className="text-sm text-destructive" role="alert">{err}</div>}

      {items.length > 0 && (
        <details className="mt-2.5">
          <summary className="cursor-pointer text-xs text-muted-foreground">Kỳ cũ ({items.length})</summary>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {items.map((d) => <Button key={d.id} size="sm" variant={shown?.id === d.id ? 'default' : 'outline'} className="rounded-full" onClick={() => open(d.id)}>{d.label}</Button>)}
          </div>
        </details>
      )}
    </Card>
  );
}
