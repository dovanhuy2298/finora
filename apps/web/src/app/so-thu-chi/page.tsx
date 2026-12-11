'use client';
import { useEffect, useState } from 'react';
import { api, useApi } from '@/lib/api';
import { currentMonth, dmy, parseVnd, short, today, vnd } from '@/lib/format';
import type { Account, AccountKind, Budgets, Category, Page, Transaction, Transfer } from '@/lib/types';
import { Card, ConfirmDelete, Field, Form, Loading, Muted, PageTitle, SubTitle } from '@/components/ui';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';

const PAGE_SIZE = 20;
const KIND: Record<AccountKind, string> = { CASH: 'Tiền mặt', BANK: 'Ngân hàng', EWALLET: 'Ví điện tử', SECURITIES: 'Chứng khoán', GOLD: 'Vàng cất giữ' };

function need(n: number | null, label: string): number {
  if (n === null) throw new Error(`${label} phải là số nguyên VND`);
  return n;
}

export default function Ledger() {
  const accounts = useApi<Account[]>('/accounts');
  const categories = useApi<Category[]>('/categories');
  const [f, setF] = useState({ accountId: '', categoryId: '', from: '', to: '' });
  const [page, setPage] = useState(1);
  const filterSet = (k: keyof typeof f) => (e: { target: { value: string } }) => { setF((p) => ({ ...p, [k]: e.target.value })); setPage(1); };
  const hasFilter = Object.values(f).some(Boolean);
  const txnQuery = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
  for (const [k, v] of Object.entries(f)) if (v) txnQuery.set(k, v);
  const txns = useApi<Page<Transaction>>(`/transactions?${txnQuery}`);
  const lastPage = txns.data?.totalPages;
  useEffect(() => { if (lastPage && page > lastPage) setPage(lastPage); }, [lastPage, page]); // e.g. after deleting the last row of the last page
  const transfers = useApi<Transfer[]>('/transfers');
  const cm = currentMonth();
  const budgets = useApi<Budgets>(`/budgets?month=${cm}`);

  const accs = accounts.data ?? [];
  const cats = (categories.data ?? []).filter((c) => !c.archived && c.system !== 'BALANCE_ADJUSTMENT');
  const accName = (id: number) => accs.find((a) => a.id === id)?.name ?? `#${id}`;
  const cat = (id: number) => categories.data?.find((c) => c.id === id);
  const refresh = () => { accounts.reload(); txns.reload(); transfers.reload(); budgets.reload(); };

  // form state
  const [tx, setTx] = useState({ accountId: '', categoryId: '', amount: '', date: today(), note: '' });
  const [tf, setTf] = useState({ fromAccountId: '', toAccountId: '', amount: '', date: today(), note: '' });
  const [ac, setAc] = useState({ name: '', kind: 'BANK', openingBalance: '0' });
  const [adj, setAdj] = useState({ accountId: '', actualBalance: '', date: today() });
  const [bd, setBd] = useState({ categoryId: '', limit: '' });
  const set = <T,>(s: (f: (p: T) => T) => void) => (k: keyof T) => (e: { target: { value: string } }) => s((p) => ({ ...p, [k]: e.target.value }));

  const txSet = set(setTx), tfSet = set(setTf), acSet = set(setAc), adjSet = set(setAdj), bdSet = set(setBd);
  const accOptions = <><option value="">Chọn…</option>{accs.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</>;
  const del = (path: string, after: () => void) => async () => { await api.del(path); after(); };

  return (
    <>
      <PageTitle title="Sổ thu chi" sub="Số dư tài khoản luôn được tính từ lịch sử, không nhập tay" />
      <Loading error={accounts.error ?? categories.error} loading={accounts.loading} />

      <Card title="Tài khoản">
        <Table aria-label="Tài khoản">
          <TableHeader><TableRow><TableHead>Tên</TableHead><TableHead>Loại</TableHead><TableHead className="text-right">Số dư</TableHead></TableRow></TableHeader>
          <TableBody>
            {accs.map((a) => <TableRow key={a.id}><TableCell>{a.name}</TableCell><TableCell className="text-xs text-muted-foreground">{KIND[a.kind]}</TableCell><TableCell className="text-right">{vnd(a.balance)}</TableCell></TableRow>)}
            {accs.length === 0 && <TableRow><TableCell colSpan={3} className="text-xs text-muted-foreground">Chưa có tài khoản. Tạo tài khoản đầu tiên bên dưới.</TableCell></TableRow>}
          </TableBody>
        </Table>
        <SubTitle>Tạo tài khoản</SubTitle>
        <Form submit="Tạo tài khoản" done="Đã thêm tài khoản." onSubmit={async () => {
          await api.post('/accounts', { name: ac.name, kind: ac.kind, openingBalance: need(parseVnd(ac.openingBalance), 'Số dư ban đầu') });
          setAc({ name: '', kind: 'BANK', openingBalance: '0' }); refresh();
        }}>
          <Field label="Tên"><Input name="account-name" value={ac.name} onChange={acSet('name')} required /></Field>
          <Field label="Loại"><NativeSelect name="account-kind" value={ac.kind} onChange={acSet('kind')}>{Object.entries(KIND).filter(([k]) => k !== 'SECURITIES').map(([k, v]) => <option key={k} value={k}>{v}</option>)}</NativeSelect></Field>
          <Field label="Số dư ban đầu (₫)"><Input name="account-opening" inputMode="numeric" value={ac.openingBalance} onChange={acSet('openingBalance')} /></Field>
        </Form>
        <SubTitle>Chỉnh số dư theo thực tế</SubTitle>
        <Form submit="Điều chỉnh" done="Đã cập nhật số dư." onSubmit={async () => {
          await api.post(`/accounts/${adj.accountId}/balance-adjustments`, { actualBalance: need(parseVnd(adj.actualBalance), 'Số dư thực tế'), date: adj.date });
          setAdj({ accountId: '', actualBalance: '', date: today() }); refresh();
        }}>
          <Field label="Tài khoản"><NativeSelect name="adj-account" value={adj.accountId} onChange={adjSet('accountId')} required>{accOptions}</NativeSelect></Field>
          <Field label="Số dư thực tế (₫)"><Input name="adj-balance" inputMode="numeric" value={adj.actualBalance} onChange={adjSet('actualBalance')} required /></Field>
          <Field label="Ngày"><Input name="adj-date" type="date" value={adj.date} onChange={adjSet('date')} required /></Field>
        </Form>
      </Card>

      <div className="flex flex-wrap gap-3">
        <div className="min-w-[280px] flex-1"><Card title="Ghi thu / chi" className="h-full">
          <Form submit="Ghi giao dịch" done="Đã thêm giao dịch." onSubmit={async () => {
            await api.post('/transactions', { accountId: Number(tx.accountId), categoryId: Number(tx.categoryId), amount: need(parseVnd(tx.amount), 'Số tiền'), date: tx.date, note: tx.note || undefined });
            setTx({ ...tx, amount: '', note: '' }); refresh();
          }}>
            <Field label="Tài khoản"><NativeSelect name="tx-account" value={tx.accountId} onChange={txSet('accountId')} required>{accOptions}</NativeSelect></Field>
            <Field label="Hạng mục"><NativeSelect name="tx-category" value={tx.categoryId} onChange={txSet('categoryId')} required><option value="">Chọn…</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.kind === 'INCOME' ? 'Thu' : 'Chi'} · {c.name}</option>)}</NativeSelect></Field>
            <Field label="Số tiền (₫)"><Input name="tx-amount" inputMode="numeric" value={tx.amount} onChange={txSet('amount')} required /></Field>
            <Field label="Ngày"><Input name="tx-date" type="date" value={tx.date} onChange={txSet('date')} required /></Field>
            <Field label="Ghi chú"><Input name="tx-note" value={tx.note} onChange={txSet('note')} /></Field>
          </Form>
        </Card></div>
        <div className="min-w-[280px] flex-1"><Card title="Chuyển tiền giữa các tài khoản" className="h-full">
          <Form submit="Chuyển" done="Đã thêm lần chuyển tiền." onSubmit={async () => {
            await api.post('/transfers', { fromAccountId: Number(tf.fromAccountId), toAccountId: Number(tf.toAccountId), amount: need(parseVnd(tf.amount), 'Số tiền'), date: tf.date, note: tf.note || undefined });
            setTf({ ...tf, amount: '', note: '' }); refresh();
          }}>
            <Field label="Từ"><NativeSelect name="tf-from" value={tf.fromAccountId} onChange={tfSet('fromAccountId')} required>{accOptions}</NativeSelect></Field>
            <Field label="Đến"><NativeSelect name="tf-to" value={tf.toAccountId} onChange={tfSet('toAccountId')} required>{accOptions}</NativeSelect></Field>
            <Field label="Số tiền (₫)"><Input name="tf-amount" inputMode="numeric" value={tf.amount} onChange={tfSet('amount')} required /></Field>
            <Field label="Ngày"><Input name="tf-date" type="date" value={tf.date} onChange={tfSet('date')} required /></Field>
            <Field label="Ghi chú"><Input name="tf-note" value={tf.note} onChange={tfSet('note')} /></Field>
          </Form>
        </Card></div>
      </div>

      <Card title="Giao dịch">
        <div className="mb-3 flex flex-wrap items-end gap-3">
          <Field label="Từ ngày"><Input name="f-from" type="date" value={f.from} max={f.to || undefined} onChange={filterSet('from')} /></Field>
          <Field label="Đến ngày"><Input name="f-to" type="date" value={f.to} min={f.from || undefined} onChange={filterSet('to')} /></Field>
          <Field label="Hạng mục"><NativeSelect name="f-category" value={f.categoryId} onChange={filterSet('categoryId')}><option value="">Mọi hạng mục</option>{(categories.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</NativeSelect></Field>
          <Field label="Tài khoản"><NativeSelect name="f-account" value={f.accountId} onChange={filterSet('accountId')}><option value="">Mọi tài khoản</option>{accs.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</NativeSelect></Field>
          {hasFilter && <Button variant="ghost" size="sm" onClick={() => { setF({ accountId: '', categoryId: '', from: '', to: '' }); setPage(1); }}>Xóa lọc</Button>}
        </div>
        <Loading error={txns.error} loading={txns.loading} />
        <Table aria-label="Giao dịch">
          <TableHeader><TableRow><TableHead>Ngày</TableHead><TableHead>Ghi chú</TableHead><TableHead>Hạng mục</TableHead><TableHead>Tài khoản</TableHead><TableHead className="text-right">Số tiền</TableHead><TableHead /></TableRow></TableHeader>
          <TableBody>
            {(txns.data?.items ?? []).map((t) => (
              <TableRow key={t.id}>
                <TableCell className="text-xs text-muted-foreground">{dmy(t.date)}</TableCell><TableCell>{t.note}</TableCell><TableCell className="text-xs text-muted-foreground">{cat(t.categoryId)?.name}</TableCell><TableCell className="text-xs text-muted-foreground">{accName(t.accountId)}</TableCell>
                <TableCell className={cn('text-right', t.type === 'INCOME' && 'text-pos')}>{t.type === 'INCOME' ? '+' : '−'}{vnd(t.amount)}</TableCell>
                <TableCell className="text-right"><ConfirmDelete what="Giao dịch" onConfirm={del(`/transactions/${t.id}`, refresh)} /></TableCell>
              </TableRow>
            ))}
            {txns.data?.total === 0 && <TableRow><TableCell colSpan={6} className="text-xs text-muted-foreground">{hasFilter ? 'Không có giao dịch nào khớp bộ lọc.' : 'Chưa có giao dịch.'}</TableCell></TableRow>}
          </TableBody>
        </Table>
        {txns.data && txns.data.total > 0 && (
          <div className="mt-3 flex items-center justify-between gap-3 text-xs text-muted-foreground">
            <span>{(txns.data.page - 1) * txns.data.pageSize + 1}–{(txns.data.page - 1) * txns.data.pageSize + txns.data.items.length} / {txns.data.total} giao dịch</span>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Trước</Button>
              <span>Trang {txns.data.page} / {txns.data.totalPages}</span>
              <Button variant="outline" size="sm" disabled={page >= txns.data.totalPages} onClick={() => setPage(page + 1)}>Sau</Button>
            </div>
          </div>
        )}
      </Card>

      <Card title="Lần chuyển tiền gần đây">
        <Table aria-label="Lần chuyển tiền">
          <TableBody>
            {(transfers.data ?? []).slice(0, 20).map((t) => (
              <TableRow key={t.id}><TableCell className="text-xs text-muted-foreground">{dmy(t.date)}</TableCell><TableCell>{accName(t.fromAccountId)} → {accName(t.toAccountId)}</TableCell><TableCell className="text-right">{vnd(t.amount)}</TableCell><TableCell className="text-right"><ConfirmDelete what="Lần chuyển tiền" onConfirm={del(`/transfers/${t.id}`, refresh)} /></TableCell></TableRow>
            ))}
            {transfers.data?.length === 0 && <TableRow><TableCell className="text-xs text-muted-foreground">Chưa có lần chuyển tiền.</TableCell></TableRow>}
          </TableBody>
        </Table>
      </Card>

      <Card title={`Ngân sách tháng ${cm}`}>
        {budgets.data?.copiedFrom && <Muted>Đang dùng bản sao ngân sách tháng {budgets.data.copiedFrom}; sửa lần đầu sẽ tạo ngân sách riêng cho tháng này.</Muted>}
        {(budgets.data?.budgets ?? []).map((b) => (
          <div key={b.categoryId} className="my-1.5 flex items-center justify-between gap-3">
            <span>{b.name}: dùng {short(b.spent)} / {short(b.limit)} {b.over && <Badge variant="outline" className="border-warn text-warn">vượt</Badge>}</span>
            <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={async () => { try { await api.del(`/budgets/${cm}/${b.categoryId}`); budgets.reload(); toast.success('Đã bỏ hạn mức.'); } catch (e) { toast.error(`Không lưu được: ${(e as Error).message}`); } }}>Bỏ hạn mức</Button>
          </div>
        ))}
        <div className="mt-3" />
        <Form submit="Đặt hạn mức" done="Đã cập nhật hạn mức." onSubmit={async () => {
          await api.put(`/budgets/${cm}/${bd.categoryId}`, { limit: need(parseVnd(bd.limit), 'Hạn mức') });
          setBd({ categoryId: '', limit: '' }); budgets.reload();
        }}>
          <Field label="Hạng mục chi"><NativeSelect name="bd-category" value={bd.categoryId} onChange={bdSet('categoryId')} required><option value="">Chọn…</option>{cats.filter((c) => c.kind === 'EXPENSE').map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</NativeSelect></Field>
          <Field label="Hạn mức tháng (₫)"><Input name="bd-limit" inputMode="numeric" value={bd.limit} onChange={bdSet('limit')} required /></Field>
        </Form>
        <Muted className="mt-2">Ngân sách chỉ để theo dõi, không chặn việc ghi giao dịch.</Muted>
      </Card>
    </>
  );
}
