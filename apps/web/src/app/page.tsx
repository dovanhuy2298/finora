'use client';
import { useApi } from '@/lib/api';
import { currentMonth, dmy, monthLabel, pct, shiftMonth, short, today, vnd } from '@/lib/format';
import type { Budgets, EmergencyFund, InvestableCash, MonthRow, Overview, Portfolio, Spending } from '@/lib/types';
import { Card, Kpi, Loading, Muted, PageTitle } from '@/components/ui';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';
import { Donut, IncomeExpenseBars, LineChart } from '@/components/charts';
import { DigestCard } from '@/components/digest-card';
import { HoldingsTable, classLabel } from '@/components/holdings-table';

function monthEnd(ym: string) {
  return new Date(new Date(`${shiftMonth(ym, 1)}-01T00:00:00Z`).getTime() - 86_400_000).toISOString().slice(0, 10);
}

export default function Dashboard() {
  const cm = currentMonth();
  const overview = useApi<Overview>('/reports/overview');
  const monthly = useApi<{ months: MonthRow[] }>(`/reports/monthly?from=${shiftMonth(cm, -5)}&to=${cm}`);
  const spending = useApi<Spending>(`/reports/spending-by-category?from=${cm}-01&to=${monthEnd(cm)}`);
  const budgets = useApi<Budgets>(`/budgets?month=${cm}`);
  const portfolio = useApi<Portfolio>('/portfolio');
  const ef = useApi<EmergencyFund>('/metrics/emergency-fund');
  const ic = useApi<InvestableCash>('/metrics/investable-cash');

  const months = monthly.data?.months ?? [];
  const thisMonth = months.find((m) => m.month === cm);
  const pf = portfolio.data;
  const nw = overview.data?.netWorth;
  const points = overview.data?.history.points ?? [];
  const pfDelta = overview.data?.history.changePercent ?? null;
  const alloc = (overview.data?.allocation ?? []).map((a) => ({ name: classLabel(a.assetClass), value: a.value }));
  const err = overview.error ?? monthly.error ?? portfolio.error;

  return (
    <>
      <PageTitle title="Tổng quan" sub={`Hôm nay ${dmy(today())} · số liệu được tính từ sổ thu chi và nguồn giá`} />
      <DigestCard />
      <Loading error={err} loading={overview.loading || portfolio.loading} />
      <div className="flex flex-wrap gap-3">
        <div className="min-w-[150px] flex-1"><Kpi title="Tài sản ròng" value={nw ? vnd(nw.total) : '—'} sub={nw ? <>Tiền {short(nw.cash)} + danh mục đầu tư {short(nw.portfolioValue)}{nw.unpricedAssets.length > 0 && <span className="text-warn"> · chưa tính {nw.unpricedAssets.join(', ')} (chưa có giá)</span>}</> : ''} /></div>
        <div className="min-w-[150px] flex-1"><Kpi title="Thu − Chi tháng này" value={thisMonth ? vnd(thisMonth.net) : '—'} sub={thisMonth ? `Thu ${short(thisMonth.income)} · Chi ${short(thisMonth.expense)}` : 'chưa có giao dịch'} /></div>
        <div className="min-w-[150px] flex-1"><Kpi title="Quỹ khẩn cấp" value={ef.data?.status === 'ok' ? `${ef.data.months} tháng` : '—'} sub={ef.data?.status === 'ok' ? `mục tiêu ${ef.data.targetMonths} · ${ef.data.note}` : (ef.data?.message ?? '')} /></div>
        <div className="min-w-[150px] flex-1"><Kpi title="Tiền có thể đầu tư" value={ic.data?.status === 'ok' ? vnd(ic.data.investableCash) : '—'} sub={ic.data?.status === 'ok' ? `Tính từ sổ thu chi · ${ic.data.note}` : (ic.data?.message ?? '')} /></div>
      </div>
      <Card title="Giá trị danh mục đầu tư 30 ngày" right={pfDelta !== null ? <span className={pfDelta >= 0 ? 'text-pos' : 'text-neg'}>{pct(pfDelta)}</span> : undefined}>
        <LineChart values={points.map((p) => p.totalMarketValue)} labels={points.map((p) => p.date.slice(5))} />
        <Muted>Tính từ giá đã lưu theo từng ngày; ngày chưa có đủ giá để trống (không vẽ thành 0).</Muted>
      </Card>
      <div className="flex flex-wrap gap-3">
        <div className="flex min-w-[150px] flex-1 flex-col"><Card className="flex-1" title="Dòng tiền 6 tháng"><IncomeExpenseBars labels={months.map((m) => monthLabel(m.month))} income={months.map((m) => m.income)} expense={months.map((m) => m.expense)} /></Card></div>
        <div className="flex min-w-[150px] flex-1 flex-col"><Card className="flex-1" title="Chi theo hạng mục tháng này"><Donut items={(spending.data?.categories ?? []).map((c) => ({ name: c.name, value: c.amount }))} /></Card></div>
      </div>
      <div className="flex flex-wrap gap-3">
        <div className="flex min-w-[150px] flex-1 flex-col"><Card className="flex-1" title="Cơ cấu danh mục đầu tư"><Donut items={alloc} /></Card></div>
        <div className="flex min-w-[150px] flex-1 flex-col">
          <Card className="flex-1" title="Ngân sách tháng này">
            {budgets.data && budgets.data.budgets.length === 0 && <Muted>Chưa đặt ngân sách. Đặt ở trang Sổ thu chi.</Muted>}
            <div className="max-h-40 overflow-y-auto pr-1.5">
            {(budgets.data?.budgets ?? []).map((b) => {
              const p = b.percentUsed ?? 0;
              return (
                <div key={b.categoryId} className="my-2">
                  <div className="flex items-center justify-between"><span>{b.name}</span><span className={cn('text-xs', b.over || p >= 90 ? 'text-warn' : 'text-muted-foreground')}>{short(b.spent)}/{short(b.limit)} ({Math.round(p)}%)</span></div>
                  <Progress value={Math.min(p, 100)} aria-label={`Đã dùng ${b.name}`} className={cn('mt-1 h-2', b.over || p >= 90 ? '[&>div]:bg-warn' : '')} />
                </div>
              );
            })}
            </div>
          </Card>
        </div>
      </div>
      <Card title="Tài sản nắm giữ"><HoldingsTable positions={pf?.positions ?? []} /></Card>
    </>
  );
}
