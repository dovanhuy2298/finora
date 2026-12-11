'use client';
import { useState } from 'react';
import { api, ApiError, useApi } from '@/lib/api';
import { dmy, vnd } from '@/lib/format';
import type { Account, Category, ColumnMapping, ImportRow, ImportView } from '@/lib/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { Card, Field, Loading, PageTitle } from '@/components/ui';

const ACCEPT = '.csv,.xlsx,.pdf,.png,.jpg,.jpeg,.webp';

function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(new Error('Không đọc được file'));
    r.readAsDataURL(file);
  });
}

export default function ImportPage() {
  const accounts = useApi<Account[]>('/accounts');
  const [accountId, setAccountId] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [password, setPassword] = useState('');
  const [needPassword, setNeedPassword] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [imp, setImp] = useState<ImportView | null>(null);

  const money = (accounts.data ?? []).filter((a) => a.group === 'MONEY');
  const acct = accountId || (money[0] ? String(money[0].id) : '');

  async function upload() {
    if (!file || !acct) return;
    setBusy(true); setErr(null);
    try {
      const body: Record<string, unknown> = { accountId: Number(acct), filename: file.name, contentBase64: await toBase64(file) };
      if (password) body.password = password;
      setImp(await api.post<ImportView>('/imports', body));
      setNeedPassword(null);
    } catch (e) {
      if (e instanceof ApiError && (e.code === 'password_required' || e.code === 'password_invalid')) {
        setNeedPassword(e.code === 'password_invalid' ? 'Mật khẩu chưa đúng, nhập lại.' : 'File PDF này có mật khẩu. Nhập mật khẩu để đọc (chỉ dùng trong bộ nhớ, không được lưu).');
        setPassword('');
      } else setErr((e as Error).message);
    } finally { setBusy(false); }
  }
  function reset() { setImp(null); setFile(null); setPassword(''); setNeedPassword(null); setErr(null); }

  return (
    <>
      <PageTitle title="Nhập dữ liệu" sub="Đưa ảnh hóa đơn hoặc file sao kê vào sổ thu chi sau khi bạn xác nhận phần trợ lý trích xuất" />
      <div className="rounded-xl border border-warn px-4 py-3 text-xs text-warn" role="note">
        Ảnh hóa đơn và nội dung sao kê (đã che số tài khoản/thẻ) được gửi tới LLM trên đám mây để đọc. Chưa có đăng nhập: chỉ chạy trên máy của bạn.
      </div>
      <Loading error={accounts.error} loading={accounts.loading} />
      {!imp && (
        <Card title="1. Chọn file">
          <div className="grid items-end gap-3 [grid-template-columns:repeat(auto-fill,minmax(160px,1fr))]">
            <Field label="Tài khoản nhận giao dịch">
              <NativeSelect value={acct} onChange={(e) => setAccountId(e.target.value)}>{money.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</NativeSelect>
            </Field>
            <Field label="File (ảnh, CSV, Excel, PDF)">
              <Input type="file" accept={ACCEPT} aria-label="File" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setNeedPassword(null); setPassword(''); }} />
            </Field>
            {needPassword && (
              <Field label="Mật khẩu PDF"><Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off" aria-label="Mật khẩu PDF" /></Field>
            )}
          </div>
          {needPassword && <div className="my-2 text-sm text-warn" role="alert">{needPassword}</div>}
          <div className="mt-3 flex items-center gap-3">
            <Button disabled={busy || !file || !acct} onClick={upload}>{busy ? 'Đang đọc file…' : needPassword ? 'Mở file' : 'Đọc file'}</Button>
            {err && <span className="text-sm text-destructive" role="alert">{err}</span>}
          </div>
        </Card>
      )}
      {imp?.status === 'needs_mapping' && <MappingStep imp={imp} onDone={setImp} onCancel={reset} />}
      {imp?.status === 'review' && <ReviewStep imp={imp} onChange={setImp} onCancel={reset} />}
      {imp?.status === 'confirmed' && (
        <Card title="Đã nhập">
          <div role="status">Đã ghi {imp.created ?? imp.rows.filter((r) => !r.skip).length} giao dịch vào sổ thu chi.</div>
          <Button className="mt-3" onClick={reset}>Nhập file khác</Button>
        </Card>
      )}
    </>
  );
}

function MappingStep({ imp, onDone, onCancel }: { imp: ImportView; onDone: (i: ImportView) => void; onCancel: () => void }) {
  const p = imp.proposedMapping;
  const [m, setM] = useState<Record<string, string>>({
    date: p ? String(p.date) : '', description: p?.description !== undefined ? String(p.description) : '', amount: p?.amount !== undefined ? String(p.amount) : '',
    debit: p?.debit !== undefined ? String(p.debit) : '', credit: p?.credit !== undefined ? String(p.credit) : '', dateFormat: p?.dateFormat ?? 'DMY', headerRow: String(p?.headerRow ?? 0),
  });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const preview = imp.preview ?? [];
  const width = Math.max(1, ...preview.map((r) => r.length));
  const cols = Array.from({ length: width }, (_, i) => i);
  const set = (k: string) => (e: { target: { value: string } }) => setM({ ...m, [k]: e.target.value });
  const colSelect = (k: string, label: string, optional: boolean) => (
    <Field label={label}>
      <NativeSelect value={m[k]} onChange={set(k)} aria-label={label}>
        <option value="">{optional ? '— không có —' : '— chọn cột —'}</option>
        {cols.map((c) => <option key={c} value={c}>Cột {c + 1}{preview[Number(m.headerRow)]?.[c] ? `: ${preview[Number(m.headerRow)][c]}` : ''}</option>)}
      </NativeSelect>
    </Field>
  );
  async function submit() {
    setBusy(true); setErr(null);
    const mapping: ColumnMapping = { date: Number(m.date), dateFormat: m.dateFormat as ColumnMapping['dateFormat'], headerRow: Number(m.headerRow) || 0 };
    if (m.description !== '') mapping.description = Number(m.description);
    if (m.amount !== '') mapping.amount = Number(m.amount);
    if (m.debit !== '') mapping.debit = Number(m.debit);
    if (m.credit !== '') mapping.credit = Number(m.credit);
    try { onDone(await api.post<ImportView>(`/imports/${imp.id}/mapping`, { mapping })); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Card title={`2. Xác nhận cột của ${imp.filename}`}>
      <div className="mb-2 text-xs text-muted-foreground">{p ? 'Trợ lý đã đoán cột như dưới đây; sửa nếu sai. Ngày và số tiền được đọc theo cột bạn chọn.' : 'Trợ lý chưa đoán được cột. Hãy chọn thủ công.'}</div>
      <Table className="text-xs" aria-label="Xem trước file">
          <TableHeader><TableRow>{cols.map((c) => <TableHead key={c}>Cột {c + 1}</TableHead>)}</TableRow></TableHeader>
          <TableBody>{preview.map((r, i) => <TableRow key={i}>{cols.map((c) => <TableCell key={c}>{r[c] ?? ''}</TableCell>)}</TableRow>)}</TableBody>
        </Table>
      <div className="grid items-end gap-3 [grid-template-columns:repeat(auto-fill,minmax(160px,1fr))] mt-3">
        {colSelect('date', 'Cột ngày', false)}
        {colSelect('description', 'Cột mô tả', true)}
        {colSelect('amount', 'Cột số tiền (có dấu)', true)}
        {colSelect('debit', 'Cột ghi nợ (chi)', true)}
        {colSelect('credit', 'Cột ghi có (thu)', true)}
        <Field label="Định dạng ngày"><NativeSelect value={m.dateFormat} onChange={set('dateFormat')}><option value="DMY">ngày/tháng/năm</option><option value="MDY">tháng/ngày/năm</option><option value="YMD">năm-tháng-ngày</option></NativeSelect></Field>
        <Field label="Dòng tiêu đề (từ 0)"><Input type="number" min={0} value={m.headerRow} onChange={set('headerRow')} /></Field>
      </div>
      <div className="mt-3 flex items-center gap-3">
        <Button disabled={busy || m.date === '' || (m.amount === '' && m.debit === '' && m.credit === '')} onClick={submit}>Xác nhận cột</Button>
        <Button variant="outline" onClick={onCancel}>Hủy</Button>
        {err && <span className="text-sm text-destructive" role="alert">{err}</span>}
      </div>
    </Card>
  );
}

function ReviewStep({ imp, onChange, onCancel }: { imp: ImportView; onChange: (i: ImportView) => void; onCancel: () => void }) {
  const cats = useApi<Category[]>('/categories');
  const [err, setErr] = useState<string | null>(null);
  const [dupIds, setDupIds] = useState<number[] | null>(null);
  const [busy, setBusy] = useState(false);
  const rows = imp.rows;
  const active = rows.filter((r) => !r.skip);
  const dups = active.filter((r) => r.duplicate);

  async function patch(row: ImportRow, data: Partial<Pick<ImportRow, 'date' | 'type' | 'amount' | 'note' | 'categoryId' | 'skip'>>) {
    setErr(null);
    try {
      await api.patch(`/imports/${imp.id}/rows/${row.id}`, data);
      onChange(await api.get<ImportView>(`/imports/${imp.id}`));
    } catch (e) { setErr((e as Error).message); }
  }
  async function confirm(includeDuplicates: boolean) {
    setBusy(true); setErr(null);
    try {
      onChange(await api.post<ImportView>(`/imports/${imp.id}/confirm`, includeDuplicates ? { includeDuplicates: true } : {}));
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && Array.isArray(e.body?.duplicateRowIds)) setDupIds(e.body.duplicateRowIds as number[]);
      setErr((e as Error).message);
    } finally { setBusy(false); }
  }
  const catsFor = (t: string) => (cats.data ?? []).filter((c) => c.kind === t && !c.archived && !c.system);

  return (
    <Card title={`${imp.kind === 'image' ? '2' : '3'}. Kiểm tra từng dòng (${active.length}/${rows.length} dòng sẽ được nhập)`}>
      <div className="mb-2 text-xs text-muted-foreground">Sửa hoặc bỏ qua dòng sai. Chỉ khi bạn bấm Xác nhận, các dòng mới được ghi vào sổ thu chi.</div>
      {imp.readFromImage && <div className="mb-2 text-sm text-warn" role="note">Đọc từ ảnh, hãy đối chiếu với ảnh gốc.</div>}
      {imp.droppedRows > 0 && <div className="mb-2 text-sm text-warn" role="note">Đã bỏ {imp.droppedRows} dòng bất thường.</div>}
      {rows.length === 0 && <div className="text-warn">Trợ lý không đọc được dòng nào. Thử file khác hoặc ảnh rõ hơn.</div>}
      <Table className="text-xs" aria-label="Các dòng trích xuất">
          <TableHeader><TableRow><TableHead>Bỏ qua</TableHead><TableHead>Ngày</TableHead><TableHead>Loại</TableHead><TableHead className="text-right">Số tiền</TableHead><TableHead>Ghi chú</TableHead><TableHead>Hạng mục</TableHead><TableHead>Trạng thái</TableHead></TableRow></TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id} className={cn(r.skip && 'opacity-45')} data-row={r.id}>
                <TableCell><input type="checkbox" className="size-4 accent-primary" checked={r.skip} aria-label={`Bỏ qua dòng ${r.id}`} onChange={(e) => patch(r, { skip: e.target.checked })} /></TableCell>
                <TableCell><Input type="date" defaultValue={r.date} key={`d${r.id}${r.date}`} onBlur={(e) => e.target.value && e.target.value !== r.date && patch(r, { date: e.target.value })} aria-label={`Ngày dòng ${r.id}`} /></TableCell>
                <TableCell><NativeSelect value={r.type} onChange={(e) => patch(r, { type: e.target.value as ImportRow['type'], categoryId: null })} aria-label={`Loại dòng ${r.id}`}><option value="EXPENSE">Chi</option><option value="INCOME">Thu</option></NativeSelect></TableCell>
                <TableCell className="text-right"><Input type="number" min={1} step={1} defaultValue={r.amount} key={`a${r.id}${r.amount}`} className="w-28 text-right" onBlur={(e) => Number(e.target.value) > 0 && Number(e.target.value) !== r.amount && patch(r, { amount: Math.round(Number(e.target.value)) })} aria-label={`Số tiền dòng ${r.id}`} /></TableCell>
                <TableCell><Input defaultValue={r.note ?? ''} key={`n${r.id}${r.note}`} onBlur={(e) => e.target.value !== (r.note ?? '') && patch(r, { note: e.target.value })} aria-label={`Ghi chú dòng ${r.id}`} /></TableCell>
                <TableCell><NativeSelect value={r.categoryId ?? ''} onChange={(e) => patch(r, { categoryId: e.target.value ? Number(e.target.value) : null })} aria-label={`Hạng mục dòng ${r.id}`}><option value="">(Khác, tự chọn)</option>{catsFor(r.type).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</NativeSelect></TableCell>
                <TableCell>{r.duplicate ? <Badge variant="outline" className="border-warn text-warn" title="Cùng tài khoản, ngày, loại và số tiền với một giao dịch đã có">Có thể trùng</Badge> : <span className="text-xs text-muted-foreground">{dmy(r.date)} · {vnd(r.amount)}</span>}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      <div className="mt-3 text-sm" role="status" aria-label="Tóm tắt">{imp.summary.count} dòng · tổng thu {vnd(imp.summary.income)} · tổng chi {vnd(imp.summary.expense)}</div>
      {dups.length > 0 && <div className="mt-2 text-sm text-warn" role="note">{dups.length} dòng có thể trùng giao dịch đã có. Bỏ qua chúng hoặc chọn nhập cả dòng trùng khi xác nhận.</div>}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button disabled={busy || active.length === 0 || dups.length > 0} onClick={() => confirm(false)}>Xác nhận nhập {active.length} dòng</Button>
        {dups.length > 0 && <>
          <Button variant="outline" disabled={busy} onClick={async () => { for (const r of dups) await patch(r, { skip: true }); }}>Bỏ qua {dups.length} dòng trùng</Button>
          <Button variant="outline" disabled={busy} onClick={() => confirm(true)}>Nhập cả dòng trùng</Button>
        </>}
        <Button variant="outline" onClick={onCancel}>Hủy</Button>
        {err && <span className="text-sm text-destructive" role="alert">{err}{dupIds ? ` (${dupIds.length} dòng trùng)` : ''}</span>}
      </div>
    </Card>
  );
}
