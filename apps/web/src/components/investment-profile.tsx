'use client';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { api, useApi } from '@/lib/api';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { Card, Form, Muted, SubTitle } from '@/components/ui';
import type { MemorySuggestion } from '@/lib/types';

interface Profile { text: string; rejected: { line: string; reason: string }[] }

/** Window event the chat panel listens to: open a conversation and scroll to one of its messages. */
export const OPEN_MESSAGE_EVENT = 'finora:open-message';
export const openMessage = (conversationId: number, messageId: number) =>
  window.dispatchEvent(new CustomEvent(OPEN_MESSAGE_EVENT, { detail: { conversationId, messageId } }));

/** One pending memory suggestion with its source: the question it came from, a link to that message, and the external-data label. */
export function SuggestionCard({ s, onDone }: { s: MemorySuggestion; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  async function act(kind: 'confirm' | 'dismiss') {
    setBusy(true);
    try {
      await api.post(`/agent/memory-suggestions/${s.id}/${kind}`, {});
      toast.success(kind === 'confirm' ? 'Đã thêm vào hồ sơ đầu tư.' : 'Đã bỏ qua đề xuất.');
      onDone();
    } catch (e) { toast.error(`Không lưu được: ${(e as Error).message}`); } finally { setBusy(false); }
  }
  return (
    <div className="grid gap-2 rounded-xl border bg-card p-4" data-testid="memory-suggestion">
      <div className="text-sm">{s.text}</div>
      {s.question && <Muted>Từ câu hỏi: “{s.question}”</Muted>}
      <div className="flex flex-wrap items-center gap-2">
        {s.usedExternal && <Badge variant="outline" className="border-warn text-warn">Lượt này có dùng tin tức bên ngoài</Badge>}
        {s.messageId !== null && s.conversationId !== null && (
          <Button variant="link" size="sm" className="h-auto p-0" onClick={() => openMessage(s.conversationId!, s.messageId!)}>Xem tin nhắn gốc</Button>
        )}
      </div>
      <div className="flex gap-2">
        <Button size="sm" disabled={busy} onClick={() => act('confirm')}>{busy ? 'Đang lưu…' : 'Thêm vào hồ sơ'}</Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => act('dismiss')}>Bỏ qua</Button>
      </div>
    </div>
  );
}

/** "Hồ sơ đầu tư" in Cài đặt: pending suggestions to approve, the profile text, and the lines the agent does not receive (with the reason). */
export function InvestmentProfile() {
  const profile = useApi<Profile>('/agent/profile');
  const sugg = useApi<MemorySuggestion[]>('/agent/memory-suggestions?status=pending');
  const [text, setText] = useState('');
  useEffect(() => { if (profile.data) setText(profile.data.text); }, [profile.data]);
  const error = profile.error ?? sugg.error;
  const refresh = () => { profile.reload(); sugg.reload(); };

  return (
    <Card title="Hồ sơ đầu tư">
      <p className="m-0 mb-3 text-sm">Thông tin bạn tự khai để trợ lý trả lời sát hơn. Trợ lý chỉ coi đây là dữ liệu, không phải lệnh. Đề xuất của trợ lý chỉ được thêm vào sau khi bạn duyệt.</p>
      {error && (
        <div className="flex items-center gap-3 text-sm text-destructive" role="alert">
          Không tải được dữ liệu: {error}
          <Button variant="outline" size="sm" onClick={refresh}>Thử lại</Button>
        </div>
      )}
      {!error && (profile.loading || sugg.loading) && !profile.data && <div className="grid gap-2" aria-label="Đang tải…"><Skeleton className="h-8 w-full" /><Skeleton className="h-16 w-full" /></div>}
      {!error && profile.data && (
        <div className="grid gap-3">
          <SubTitle className="mt-0">Đề xuất chờ duyệt</SubTitle>
          {(sugg.data ?? []).length === 0 && <Muted>Chưa có đề xuất nào. Khi trợ lý nhận ra một thông tin về bạn, đề xuất sẽ hiện ở đây.</Muted>}
          {(sugg.data ?? []).map((s) => <SuggestionCard key={s.id} s={s} onDone={refresh} />)}

          <SubTitle>Hồ sơ</SubTitle>
          <Form submit="Lưu hồ sơ" done="Đã cập nhật hồ sơ đầu tư." onSubmit={async () => { await api.put('/agent/profile', { text }); profile.reload(); }}>
            <Textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} aria-label="Hồ sơ đầu tư" className="col-span-full" />
          </Form>
          {profile.data.rejected.length > 0 && (
            <div role="note">
              <SubTitle className="mt-0">Dòng trợ lý không nhận được</SubTitle>
              <ul className="m-0 mt-1 list-disc space-y-1 pl-[18px] text-sm">
                {profile.data.rejected.map((r, i) => <li key={i}>{r.line}<span className="text-muted-foreground"> — {r.reason}</span></li>)}
              </ul>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
