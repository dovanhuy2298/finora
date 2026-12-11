'use client';
import { useState } from 'react';
import { api, useApi } from '@/lib/api';
import { dmyHm } from '@/lib/format';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Card, ConfirmDelete, Muted, SubTitle } from '@/components/ui';

interface TurnRow {
  id: number;
  kind: 'chat' | 'digest';
  question: string;
  answer: string | null;
  outcome: 'answered' | 'unverified' | 'refused' | 'error';
  error: string | null;
  model: string | null;
  inputTokens: number;
  outputTokens: number;
  createdAt: string;
  toolCalls: { name: string; args: Record<string, unknown>; ok: boolean; resultChars: number }[];
  verification: { status?: string; regenerations?: number; newsRejectionList?: { query: string; reason: string }[] } | null;
}
interface TurnPage { items: TurnRow[]; total: number; limit: number; offset: number; retentionDays: number }

const PAGE = 50;
const KIND: Record<string, string> = { chat: 'Trò chuyện', digest: 'Bản tổng kết' };
const OUTCOME: Record<string, { label: string; variant: 'secondary' | 'outline' | 'destructive' }> = {
  answered: { label: 'Đã trả lời', variant: 'secondary' },
  unverified: { label: 'Chưa đối chiếu được số', variant: 'outline' },
  refused: { label: 'Từ chối', variant: 'outline' },
  error: { label: 'Lỗi', variant: 'destructive' },
};
const outcomeLabel = (o: string) => OUTCOME[o]?.label ?? o;
const kindLabel = (k: string) => KIND[k] ?? k;
const tokens = (r: TurnRow) => (r.inputTokens || r.outputTokens ? `${r.inputTokens} / ${r.outputTokens}` : '—');

/** "Nhật ký trợ lý" in Cài đặt: the local turn log (ticket 14): list, detail, delete. */
export function TurnLog() {
  const [kind, setKind] = useState<'all' | 'chat' | 'digest'>('all');
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<TurnRow | null>(null);
  const q = `limit=${PAGE}&offset=${offset}${kind === 'all' ? '' : `&kind=${kind}`}`;
  const { data, error, loading, reload } = useApi<TurnPage>(`/agent/turn-log?${q}`);

  const pick = (k: string) => { setKind(k as typeof kind); setOffset(0); };
  const removeOne = async (id: number) => { await api.del(`/agent/turn-log/${id}`); reload(); };
  const removeAll = async () => { await api.del(`/agent/turn-log${kind === 'all' ? '' : `?kind=${kind}`}`); setOffset(0); reload(); };
  const days = data?.retentionDays;

  return (
    <Card
      title="Nhật ký trợ lý"
      right={data && data.total > 0 ? <ConfirmDelete what={kind === 'all' ? 'tất cả nhật ký' : `nhật ký ${KIND[kind].toLowerCase()}`} label="Xóa tất cả" onConfirm={removeAll} /> : undefined}
    >
      <p className="m-0 mb-3 text-sm">
        Nhật ký lưu câu hỏi, câu trả lời, kết quả đối chiếu số và token của từng lượt, kèm tên công cụ đã gọi (không lưu kết quả công cụ). Chỉ lưu trên máy này, {days ? `tự xóa sau ${days} ngày` : 'không tự xóa'}, không gửi đi đâu.
      </p>
      <Tabs value={kind} onValueChange={pick}>
        <TabsList><TabsTrigger value="all">Tất cả</TabsTrigger><TabsTrigger value="chat">Trò chuyện</TabsTrigger><TabsTrigger value="digest">Bản tổng kết</TabsTrigger></TabsList>
      </Tabs>
      <div className="mt-3">
        {error && (
          <div className="flex items-center gap-3 text-sm text-destructive" role="alert">
            Không tải được dữ liệu: {error}
            <Button variant="outline" size="sm" onClick={reload}>Thử lại</Button>
          </div>
        )}
        {!error && loading && !data && <div className="grid gap-2" aria-label="Đang tải…"><Skeleton className="h-8 w-full" /><Skeleton className="h-8 w-full" /><Skeleton className="h-8 w-full" /></div>}
        {!error && data && data.total === 0 && <Muted>Chưa có lượt nào trong nhật ký. Nhật ký chỉ ghi lại khi bạn hỏi trợ lý hoặc khi bản tổng kết được tạo, nên không có thao tác nào để thêm thủ công.</Muted>}
        {!error && data && data.total > 0 && (
          <>
            <Table aria-label="Nhật ký trợ lý">
              <TableHeader>
                <TableRow>
                  <TableHead>Giờ</TableHead><TableHead>Loại</TableHead><TableHead>Kết quả</TableHead><TableHead>Mô hình</TableHead>
                  <TableHead className="text-right">Token (vào / ra)</TableHead><TableHead className="text-right"><span className="sr-only">Thao tác</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="whitespace-nowrap">{dmyHm(r.createdAt)}</TableCell>
                    <TableCell>{kindLabel(r.kind)}</TableCell>
                    <TableCell><Badge variant={OUTCOME[r.outcome]?.variant ?? 'outline'}>{outcomeLabel(r.outcome)}</Badge></TableCell>
                    <TableCell className="text-muted-foreground">{r.model ?? '—'}</TableCell>
                    <TableCell className="text-right">{tokens(r)}</TableCell>
                    <TableCell className="whitespace-nowrap text-right">
                      <Button variant="ghost" size="sm" onClick={() => setSelected(r)} aria-label={`Xem lượt ${r.id}`}>Xem</Button>
                      <ConfirmDelete what="lượt này" onConfirm={() => removeOne(r.id)} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <div className="mt-3 flex items-center justify-between gap-3">
              <Muted>{offset + 1}–{Math.min(offset + PAGE, data.total)} / {data.total} lượt, mới nhất trước</Muted>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>Trước</Button>
                <Button variant="outline" size="sm" disabled={offset + PAGE >= data.total} onClick={() => setOffset(offset + PAGE)}>Sau</Button>
              </div>
            </div>
          </>
        )}
      </div>
      <Dialog open={selected !== null} onOpenChange={(o) => { if (!o) setSelected(null); }}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          {selected && <Detail row={selected} />}
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function Detail({ row }: { row: TurnRow }) {
  const rejections = row.verification?.newsRejectionList ?? [];
  return (
    <>
      <DialogHeader>
        <DialogTitle>Chi tiết lượt</DialogTitle>
        <DialogDescription>{dmyHm(row.createdAt)} · {kindLabel(row.kind)} · {outcomeLabel(row.outcome)} · {row.model ?? '—'} · token {tokens(row)}</DialogDescription>
      </DialogHeader>
      <div className="grid gap-1 text-sm">
        <SubTitle className="mt-0">Câu hỏi</SubTitle>
        <p className="m-0 whitespace-pre-wrap">{row.question}</p>
        <SubTitle>Câu trả lời</SubTitle>
        <p className="m-0 whitespace-pre-wrap">{row.answer ?? '—'}</p>
        {row.error && <><SubTitle>Lỗi</SubTitle><p className="m-0 whitespace-pre-wrap text-destructive">{row.error}</p></>}
        <SubTitle>Đối chiếu số</SubTitle>
        <p className="m-0">Trạng thái: {row.verification?.status ?? '—'}; số lần viết lại: {row.verification?.regenerations ?? 0}</p>
        <SubTitle>Công cụ đã gọi</SubTitle>
        {row.toolCalls.length === 0 ? <Muted>Không gọi công cụ nào.</Muted> : (
          <ul className="m-0 list-disc space-y-1 pl-[18px]">
            {row.toolCalls.map((t, i) => (
              <li key={i}>{t.name}({JSON.stringify(t.args)}): {t.ok ? 'thành công' : 'lỗi'}, kết quả {t.resultChars} ký tự</li>
            ))}
          </ul>
        )}
        {rejections.length > 0 && (
          <>
            <SubTitle>Truy vấn tin tức bị từ chối</SubTitle>
            <ul className="m-0 list-disc space-y-1 pl-[18px]">{rejections.map((r, i) => <li key={i}>{r.query}: {r.reason}</li>)}</ul>
          </>
        )}
      </div>
    </>
  );
}
