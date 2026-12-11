'use client';
import { useState } from 'react';
import { api, useApi } from '@/lib/api';
import { daysAgoIso, dmy, parseDecimal, parseVnd, qty, short, today, vnd } from '@/lib/format';
import type { Account, AssetClass, HoldingChange, Portfolio, PortfolioPoint } from '@/lib/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { Card, ConfirmDelete, Field, Form, Kpi, Loading, PageTitle } from '@/components/ui';
import { LineChart } from '@/components/charts';
import { HoldingsTable, classLabel } from '@/components/holdings-table';

const CLASSES: AssetClass[] = ['GOLD', 'FOREIGN_CURRENCY', 'SAVINGS']; // cổ phiếu tạm ngừng nhập liệu

export default function PortfolioPage() {
  const accounts = useApi<Account[]>('/accounts');
  const portfolio = useApi<Portfolio>('/portfolio');
  const changes = useApi<HoldingChange[]>('/holding-changes');
  const holdings = useApi<{ accountId: number; accountName: string; asset: string; assetClass: string; quantity: number; cost: number; realizedPnl: number; income: number; estimatedInterest: number | null }[]>('/holdings');
  const history = useApi<PortfolioPoint[]>(`/portfolio/history?from=${daysAgoIso(89)}&to=${today()}`);
  const refresh = () => { accounts.reload(); portfolio.reload(); changes.reload(); holdings.reload(); history.reload(); };

  const accs = accounts.data ?? [];
  const accName = (id: number) => accs.find((a) => a.id === id)?.name ?? `#${id}`;
  const [hc, setHc] = useState({ type: 'BUY', assetClass: 'GOLD', asset: '', accountId: '', cashAccountId: '', date: today(), quantity: '', price: '', fee: '', tax: '', annualRate: '', interest: '' });
  const [mp, setMp] = useState({ asset: '', assetClass: 'GOLD', price: '' });
  const f = (k: keyof typeof hc) => (e: { target: { value: string } }) => setHc((p) => ({ ...p, [k]: e.target.value }));
  const m = (k: keyof typeof mp) => (e: { target: { value: string } }) => setMp((p) => ({ ...p, [k]: e.target.value }));
  const savings = hc.assetClass === 'SAVINGS';
  const pf = portfolio.data;
  const num = (s: string, label: string) => { const n = parseVnd(s); if (n === null) throw new Error(`${label} phải là số nguyên VND`); return n; };
  const opt = (s: string, label: string) => (s.trim() === '' ? undefined : num(s, label));
  const accOptions = <><option value="">Chọn…</option>{accs.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</>;

  return (
    <>
      <PageTitle title="Danh mục đầu tư" sub="Tài sản nắm giữ suy ra từ các lần mua/bán; giá lấy từ nguồn giá hoặc do bạn nhập tay" />
      <Loading error={portfolio.error ?? accounts.error} loading={portfolio.loading} />
      <div className="flex flex-wrap gap-3">
        <div className="min-w-[150px] flex-1"><Kpi title="Giá trị thị trường" value={vnd(pf?.totalMarketValue ?? 0)} sub={pf && pf.unpricedAssets.length > 0 ? <span className="text-warn">Chưa tính {pf.unpricedAssets.join(', ')} (chưa có giá)</span> : 'theo giá hiện có'} /></div>
        <div className="min-w-[150px] flex-1"><Kpi title="Giá vốn" value={vnd(pf?.totalCost ?? 0)} /></div>
        <div className="min-w-[150px] flex-1"><Kpi title="Lãi/lỗ chưa chốt" value={<span className={(pf?.totalUnrealizedPnl ?? 0) >= 0 ? 'text-pos' : 'text-neg'}>{vnd(pf?.totalUnrealizedPnl ?? 0)}</span>} sub="chỉ tính tài sản đã có giá" /></div>
      </div>
      <Card title="Giá trị 90 ngày"><LineChart values={(history.data ?? []).map((p) => p.totalMarketValue)} labels={(history.data ?? []).map((p) => p.date.slice(5))} /></Card>
      <Card title="Tài sản nắm giữ (gộp qua tài khoản)"><HoldingsTable positions={pf?.positions ?? []} /></Card>

      <Card title="Tài sản nắm giữ theo tài khoản">
        <Table>
          <TableHeader><TableRow><TableHead>Tài khoản</TableHead><TableHead>Tài sản</TableHead><TableHead className="text-right">Số lượng</TableHead><TableHead className="text-right">Giá vốn</TableHead><TableHead className="text-right">Lãi đã chốt</TableHead><TableHead className="text-right">Thu nhập</TableHead></TableRow></TableHeader>
          <TableBody>
            {(holdings.data ?? []).map((h) => (
              <TableRow key={`${h.accountId}|${h.asset}`}>
                <TableCell>{h.accountName}</TableCell><TableCell>{h.asset} <span className="text-xs text-muted-foreground">{classLabel(h.assetClass)}</span></TableCell>
                <TableCell className="text-right">{qty(h.quantity)}</TableCell><TableCell className="text-right">{short(h.cost)}</TableCell><TableCell className={cn('text-right', h.realizedPnl < 0 && 'text-neg')}>{short(h.realizedPnl)}</TableCell><TableCell className="text-right">{short(h.income)}{h.estimatedInterest !== null && <span className="text-xs text-muted-foreground"> · lãi ước tính {short(h.estimatedInterest)}</span>}</TableCell>
              </TableRow>
            ))}
            {holdings.data?.length === 0 && <TableRow><TableCell colSpan={6} className="text-xs text-muted-foreground">Chưa có tài sản nắm giữ.</TableCell></TableRow>}
          </TableBody>
        </Table>
      </Card>

      <div className="flex flex-wrap gap-3">
        <div className="min-w-[280px] flex-1"><Card title="Ghi mua / bán">
          <Form submit="Ghi lần mua/bán" done="Đã thêm lần mua/bán." onSubmit={async () => {
            const q = savings ? 1 : parseDecimal(hc.quantity);
            if (q === null) throw new Error('Số lượng không hợp lệ');
            const body: Record<string, unknown> = {
              type: hc.type, assetClass: hc.assetClass, asset: hc.asset.trim(), accountId: Number(hc.accountId), date: hc.date, quantity: q,
              price: num(hc.price, savings ? 'Gốc' : 'Giá'), fee: opt(hc.fee, 'Phí'), tax: hc.type === 'SELL' ? opt(hc.tax, 'Thuế') : undefined,
            };
            if (hc.cashAccountId) body.cashAccountId = Number(hc.cashAccountId);
            if (savings && hc.type === 'BUY' && hc.annualRate) { const r = parseDecimal(hc.annualRate); if (r === null) throw new Error('Lãi suất không hợp lệ'); body.annualRate = r; }
            if (savings && hc.type === 'SELL') body.interest = opt(hc.interest, 'Lãi nhận');
            await api.post('/holding-changes', body);
            setHc({ ...hc, asset: '', quantity: '', price: '', fee: '', tax: '', annualRate: '', interest: '' }); refresh();
          }}>
            <Field label="Loại"><NativeSelect name="hc-type" value={hc.type} onChange={f('type')}><option value="BUY">Mua</option><option value="SELL">Bán</option></NativeSelect></Field>
            <Field label="Nhóm tài sản"><NativeSelect name="hc-class" value={hc.assetClass} onChange={f('assetClass')}>{CLASSES.map((c) => <option key={c} value={c}>{classLabel(c)}</option>)}</NativeSelect></Field>
            <Field label={savings ? 'Tên sổ' : 'Mã (VD SJC, USD)'}><Input name="hc-asset" value={hc.asset} onChange={f('asset')} required /></Field>
            <Field label="Tài khoản đầu tư"><NativeSelect name="hc-account" value={hc.accountId} onChange={f('accountId')} required>{accOptions}</NativeSelect></Field>
            <Field label="Tài khoản tiền (mặc định như trên)"><NativeSelect name="hc-cash" value={hc.cashAccountId} onChange={f('cashAccountId')}>{accOptions}</NativeSelect></Field>
            <Field label="Ngày"><Input name="hc-date" type="date" value={hc.date} onChange={f('date')} required /></Field>
            {!savings && <Field label="Số lượng"><Input name="hc-qty" inputMode="decimal" value={hc.quantity} onChange={f('quantity')} required /></Field>}
            <Field label={savings ? 'Gốc (₫)' : 'Giá mỗi đơn vị (₫)'}><Input name="hc-price" inputMode="numeric" value={hc.price} onChange={f('price')} required /></Field>
            <Field label="Phí (₫)"><Input name="hc-fee" inputMode="numeric" value={hc.fee} onChange={f('fee')} /></Field>
            {hc.type === 'SELL' && <Field label="Thuế (₫)"><Input name="hc-tax" inputMode="numeric" value={hc.tax} onChange={f('tax')} /></Field>}
            {savings && hc.type === 'BUY' && <Field label="Lãi suất %/năm"><Input name="hc-rate" inputMode="decimal" value={hc.annualRate} onChange={f('annualRate')} /></Field>}
            {savings && hc.type === 'SELL' && <Field label="Lãi thực nhận (₫)"><Input name="hc-interest" inputMode="numeric" value={hc.interest} onChange={f('interest')} /></Field>}
          </Form>
          <div className="mt-1.5 text-xs text-muted-foreground">Mở sổ tiết kiệm: chọn Tiết kiệm, Mua. Tất toán: Tiết kiệm, Bán, cùng tên sổ.</div>
        </Card></div>
        <div className="min-w-[280px] flex-1"><Card title="Nhập giá tay">
          <Form submit="Lưu giá" done="Đã lưu giá." onSubmit={async () => {
            const price = parseDecimal(mp.price.replace(/\./g, ''));
            if (price === null) throw new Error('Giá không hợp lệ');
            await api.post('/prices', { asset: mp.asset.trim(), assetClass: mp.assetClass, price });
            setMp({ ...mp, price: '' }); refresh();
          }}>
            <Field label="Mã"><Input name="mp-asset" value={mp.asset} onChange={m('asset')} required /></Field>
            <Field label="Nhóm"><NativeSelect name="mp-class" value={mp.assetClass} onChange={m('assetClass')}>{CLASSES.filter((c) => c !== 'SAVINGS').map((c) => <option key={c} value={c}>{classLabel(c)}</option>)}</NativeSelect></Field>
            <Field label="Giá (₫ mỗi đơn vị)"><Input name="mp-price" inputMode="numeric" value={mp.price} onChange={m('price')} required /></Field>
          </Form>
          <div className="mt-1.5 text-xs text-muted-foreground">Giá nhập tay được gắn nhãn “do bạn nhập tay” và báo cũ khi quá hạn.</div>
        </Card></div>
      </div>

      <Card title="Lịch sử mua / bán">
        <Table>
          <TableHeader><TableRow><TableHead className="text-right">Ngày</TableHead><TableHead>Loại</TableHead><TableHead>Tài sản</TableHead><TableHead>Tài khoản</TableHead><TableHead className="text-right">SL</TableHead><TableHead className="text-right">Giá</TableHead><TableHead className="text-right">Dòng tiền</TableHead><TableHead /></TableRow></TableHeader>
          <TableBody>
            {(changes.data ?? []).slice(0, 100).map((c) => (
              <TableRow key={c.id}>
                <TableCell className="text-xs text-muted-foreground">{dmy(c.date)}</TableCell><TableCell>{c.type === 'BUY' ? 'Mua' : 'Bán'}</TableCell><TableCell>{c.asset}</TableCell><TableCell className="text-xs text-muted-foreground">{accName(c.accountId)}</TableCell>
                <TableCell className="text-right">{qty(c.quantity)}</TableCell><TableCell className="text-right">{short(c.price)}</TableCell><TableCell className="text-right">{c.type === 'BUY' ? '−' : '+'}{short(c.cashAmount)}</TableCell>
                <TableCell className="text-right"><ConfirmDelete what="Lần mua/bán" onConfirm={async () => { await api.del(`/holding-changes/${c.id}`); refresh(); }} /></TableCell>
              </TableRow>
            ))}
            {changes.data?.length === 0 && <TableRow><TableCell colSpan={8} className="text-xs text-muted-foreground">Chưa có lần mua/bán.</TableCell></TableRow>}
          </TableBody>
        </Table>
      </Card>
    </>
  );
}
