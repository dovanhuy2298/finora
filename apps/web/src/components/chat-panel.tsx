'use client';
import { useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { GripVertical } from 'lucide-react';
import { api, ApiError, useApi } from '@/lib/api';
import { postSse } from '@/lib/sse';
import { dmy } from '@/lib/format';
import { Markdown } from '@/components/markdown';
import { ConfirmDelete } from '@/components/ui';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { NativeSelect } from '@/components/ui/native-select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { OPEN_MESSAGE_EVENT } from '@/components/investment-profile';
import { BudgetBanner } from '@/components/budget-banner';
import { AgentSteps, closeSteps, type Step } from '@/components/tool-steps';
import { capNotice, type CapNotice, type LlmBudgetStatus } from '@/lib/cap-notice';
import type { AgentEvent, AgentModels, ChatMessage, Citation, Conversation, FigureRow } from '@/lib/types';

const SUGGESTED = [
  'Tháng này tôi chi nhiều nhất vào đâu?',
  'Danh mục đầu tư của tôi đang tập trung vào tài sản nào?',
  'Quỹ khẩn cấp của tôi đủ chưa?',
  'Nếu giá vàng giảm 5% thì danh mục đầu tư giảm bao nhiêu?',
];

const W_DEFAULT = 500;
const W_MIN = 300;
const W_KEY = 'finora.chatWidth';
/** Upper bound: half of the screen. */
const wMax = () => Math.max(W_MIN, Math.round(window.innerWidth / 2));
const clampW = (w: number) => Math.round(Math.min(wMax(), Math.max(W_MIN, w)));

const SCROLL = 'flex min-h-0 flex-1 flex-col gap-3 overflow-auto pr-0.5';

interface Live { text: string; steps: Step[]; note: string | null }

function Pill({ c }: { c: Citation }) {
  if (c.type === 'ledger') return <Badge variant="outline" title={`Tính từ ${c.tool}`}>{c.label} · {c.asOf.slice(0, 10)}</Badge>;
  if (c.type === 'price') {
    return <Badge variant="outline" className={cn(c.stale && 'border-warn text-warn')}>{c.label}{c.asOf ? ` · ${c.asOf.slice(0, 16).replace('T', ' ')}` : ''}{c.stale ? ' · giá cũ' : ''}{c.manual ? ' · nhập tay' : ''}</Badge>;
  }
  return <Badge variant="outline" asChild><a href={c.url} target="_blank" rel="noreferrer noopener" title={c.title}>{c.label}</a></Badge>;
}

function Figures({ rows }: { rows: FigureRow[] }) {
  if (!rows.length) return null;
  return (
    <Table className="mt-1.5 text-xs" aria-label="Bảng số liệu">
      <TableHeader><TableRow><TableHead>Số liệu</TableHead><TableHead className="text-right">Giá trị</TableHead></TableRow></TableHeader>
      <TableBody>{rows.map((r, i) => <TableRow key={i}><TableCell title={r.definition ?? undefined}>{r.tool} · {r.path}</TableCell><TableCell className="text-right">{typeof r.value === 'number' ? r.value.toLocaleString('vi-VN') : r.value}</TableCell></TableRow>)}</TableBody>
    </Table>
  );
}

export function ChatPanel({ open = false, onClose }: { open?: boolean; onClose?: () => void }) {
  const models = useApi<AgentModels>('/agent/models');
  const convs = useApi<Conversation[]>('/agent/conversations');
  const budget = useApi<LlmBudgetStatus>('/llm/budget');
  const [notice, setNotice] = useState<(CapNotice & { draft?: string }) | null>(null);

  const [convId, setConvId] = useState<number | null>(null);
  const [msgs, setMsgs] = useState<ChatMessage[]>([]);
  const [live, setLive] = useState<Live | null>(null);
  const [partial, setPartial] = useState('');
  /** Tool steps of the last turn run in this view (not stored server-side), shown above that turn's answer. */
  const [stepsOf, setStepsOf] = useState<{ messageId: number; steps: Step[] } | null>(null);
  const [cut, setCut] = useState(false);
  const [sending, setSending] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [model, setModel] = useState('');
  const [panel, setPanel] = useState<'chat' | 'history'>('chat');
  const bottom = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(W_DEFAULT);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    try { const v = Number(localStorage.getItem(W_KEY)); if (v) setWidth(clampW(v)); } catch { /* storage unavailable: keep default */ }
    const onResize = () => setWidth((w) => clampW(w));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const saveWidth = (w: number) => { try { localStorage.setItem(W_KEY, String(w)); } catch { /* ignore */ } };
  function onDragMove(e: ReactPointerEvent<HTMLDivElement>) { if (dragging) setWidth(clampW(window.innerWidth - e.clientX)); }
  function onDragEnd(e: ReactPointerEvent<HTMLDivElement>) {
    if (!dragging) return;
    setDragging(false); e.currentTarget.releasePointerCapture(e.pointerId); saveWidth(clampW(window.innerWidth - e.clientX));
  }
  function onHandleKey(e: ReactKeyboardEvent<HTMLDivElement>) {
    const d = e.key === 'ArrowLeft' ? 24 : e.key === 'ArrowRight' ? -24 : 0;
    if (!d) return;
    e.preventDefault();
    const w = clampW(width + d); setWidth(w); saveWidth(w);
  }

  useEffect(() => { if (!model && models.data?.default) setModel(models.data.default); }, [models.data, model]);
  const focusMsg = useRef<number | null>(null); // a message to scroll to once its conversation is loaded
  useEffect(() => {
    const target = focusMsg.current === null ? null : document.getElementById(`msg-${focusMsg.current}`);
    if (target) { target.scrollIntoView({ block: 'center' }); focusMsg.current = null; return; }
    bottom.current?.scrollIntoView({ block: 'end' });
  }, [msgs, live, partial]);

  const loadMessages = useCallback(async (id: number) => {
    const list = await api.get<ChatMessage[]>(`/agent/conversations/${id}/messages`);
    setMsgs(list);
    return list;
  }, []);

  async function openConversation(id: number) {
    setConvId(id); setLive(null); setStepsOf(null); setPartial(''); setErr(null); setCut(false); setPanel('chat');
    try { await loadMessages(id); } catch (e) { setErr((e as Error).message); }
  }
  useEffect(() => {
    const onOpen = (e: Event) => {
      const { conversationId, messageId } = (e as CustomEvent<{ conversationId: number; messageId: number }>).detail;
      focusMsg.current = messageId;
      void openConversation(conversationId);
    };
    window.addEventListener(OPEN_MESSAGE_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_MESSAGE_EVENT, onOpen);
  });
  function newConversation() { setCut(false); setConvId(null); setMsgs([]); setLive(null); setStepsOf(null); setPartial(''); setErr(null); setPanel('chat'); }
  async function removeConversation(id: number) {
    await api.del(`/agent/conversations/${id}`);
    if (id === convId) newConversation();
    convs.reload();
  }

  /** Runs one streamed turn (send or retry) and keeps whatever text arrived if it fails. */
  async function run(id: number, path: string, body: Record<string, unknown>, draft?: string): Promise<boolean> {
    let refused = false; // a limit refused the turn before it started
    setSending(true); setErr(null); setPartial(''); setNotice(null); setStepsOf(null);
    let text = '';
    let steps: Step[] = [];
    let failed = false;
    let ended = false; // a `done`, `fallback` or `error` event arrived: the server closed the turn properly
    setLive({ text: '', steps: [], note: null });
    const setSteps = (next: Step[]) => { steps = next; setLive((l) => l && { ...l, steps }); };
    const on = (e: AgentEvent) => {
      const now = Date.now();
      if (e.type === 'thinking') {
        const last = steps[steps.length - 1];
        if (last?.kind === 'think' && last.ms === undefined) setSteps(steps.map((s, i) => i === steps.length - 1 && s.kind === 'think' ? { ...s, text: s.text + e.text } : s));
        else setSteps([...steps, { kind: 'think', id: `think-${steps.length}`, text: e.text, t0: now }]);
      } else if (e.type === 'tool_call') {
        setSteps([...closeSteps(steps, now), { kind: 'tool', id: e.id, name: e.name, args: e.args, status: 'running', t0: now }]);
      } else if (e.type === 'tool_result') {
        const size = e.result === undefined ? undefined : (JSON.stringify(e.result) ?? '').length;
        setSteps(steps.map((s) => s.kind === 'tool' && s.id === e.id ? { ...s, status: e.ok ? 'ok' : 'fail', ms: now - s.t0, size } : s));
      }
      else if (e.type === 'regenerating') setLive((l) => l && { ...l, note: 'Đang kiểm tra lại số liệu…' });
      else if (e.type === 'text') { text += e.text; setLive((l) => l && { ...l, text, note: null }); }
      else if (e.type === 'done' || e.type === 'fallback') ended = true;
      else if (e.type === 'error') { failed = true; ended = true; setErr(e.message); }
    };
    try {
      await postSse(path, body, on);
    } catch (e) {
      const n = capNotice(e, { hasDraft: !!draft });
      if (n) { // refused before the turn started: a notice, never an assistant message in the Conversation
        setNotice({ ...n, draft }); failed = false; ended = true; refused = true;
      } else {
        failed = true;
        setErr(e instanceof Error ? e.message : 'Có lỗi xảy ra');
        if (e instanceof ApiError && e.status === 409) { failed = false; ended = true; } // conversation state, not a stream failure
      }
    }
    // The stream closed with no done/fallback/error event: it was cut. Keep the partial text and offer "Thử lại".
    if (!ended && !failed) { failed = true; setErr('Kết nối bị ngắt trước khi có câu trả lời đầy đủ.'); setCut(true); }
    else setCut(false);
    if (failed) setPartial(text);
    try {
      const list = await loadMessages(id);
      const last = [...list].reverse().find((m) => m.role === 'assistant');
      setStepsOf(last && steps.length ? { messageId: last.id, steps: closeSteps(steps, Date.now(), true) } : null);
    } catch { /* keep what is shown */ }
    setLive(null); setSending(false); convs.reload(); budget.reload();
    return refused;
  }

  async function send(question: string) {
    const q = question.trim();
    if (!q || sending) return;
    let id = convId;
    try {
      if (id === null) { id = (await api.post<Conversation>('/agent/conversations', {})).id; setConvId(id); }
    } catch (e) { setErr((e as Error).message); return; }
    setInput('');
    const tempId = -Date.now();
    setMsgs((m) => [...m, { id: tempId, role: 'user', content: q, status: 'complete', model: null, advice: false, citations: null, numbers: null, error: null }]);
    const refused = await run(id, `/agent/conversations/${id}/messages`, { content: q, ...(model ? { model } : {}) }, q);
    if (refused) { setInput(q); setMsgs((m) => m.filter((x) => x.id !== tempId)); } // the turn never started: give the text back
  }
  async function retry() {
    if (convId === null || sending) return;
    await run(convId, `/agent/conversations/${convId}/retry`, model ? { model } : {});
  }

  const noModel = !!models.data && models.data.models.length === 0;
  const lastAssistant = [...msgs].reverse().find((m) => m.role === 'assistant');
  const showAdvice = !!lastAssistant?.advice;
  const lastIsError = msgs[msgs.length - 1]?.status === 'error';
  const visible = sending ? msgs.filter((m, i) => !(m.status === 'error' && i === msgs.length - 1)) : msgs;

  return (
    <aside
      aria-label="Trợ lý"
      style={{ '--chat-w': `${width}px` } as CSSProperties}
      className={cn(
        'sticky top-0 flex h-screen w-[360px] min-[1201px]:w-[var(--chat-w)] flex-none flex-col gap-2.5 border-l bg-background p-4',
        open ? 'max-[1200px]:fixed max-[1200px]:top-0 max-[1200px]:right-0 max-[1200px]:z-40 max-[1200px]:w-[min(380px,100vw)] max-[1200px]:shadow-xl' : 'max-[1200px]:hidden',
      )}
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Kéo để đổi độ rộng trợ lý"
        aria-valuemin={W_MIN}
        aria-valuenow={width}
        tabIndex={0}
        title="Kéo để đổi độ rộng (nhấp đúp để đặt lại)"
        className={cn('absolute top-0 -left-1 z-10 h-full w-2 cursor-col-resize touch-none transition-colors hover:bg-primary/30 focus-visible:bg-primary/30 focus-visible:outline-none max-[1200px]:hidden', dragging && 'bg-primary/40')}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setDragging(true); }}
        onPointerMove={onDragMove}
        onPointerUp={onDragEnd}
        onPointerCancel={onDragEnd}
        onKeyDown={onHandleKey}
        onDoubleClick={() => { setWidth(W_DEFAULT); saveWidth(W_DEFAULT); }}
      >
        <span aria-hidden className={cn('absolute top-1/2 left-1/2 flex h-10 w-4 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border bg-card text-muted-foreground shadow-xs', dragging && 'border-primary text-primary')}><GripVertical className="size-3.5" /></span>
      </div>
      <div className="flex items-center justify-between">
        <h2 className="text-base font-semibold">Trợ lý</h2>
        <div className="flex gap-0.5">
          {onClose && <Button variant="ghost" size="sm" className="min-[1201px]:hidden" aria-label="Đóng trợ lý" onClick={onClose}>Đóng</Button>}
          <Button variant="ghost" size="sm" className={cn(panel === 'chat' && convId === null && 'text-primary')} onClick={newConversation}>Cuộc trò chuyện mới</Button>
          <Button variant="ghost" size="sm" className={cn(panel === 'history' && 'text-primary')} onClick={() => setPanel(panel === 'history' ? 'chat' : 'history')}>Lịch sử</Button>
        </div>
      </div>

      {panel === 'history' && (
        <div className={SCROLL} aria-label="Lịch sử trò chuyện">
          {(convs.data ?? []).length === 0 && <div className="text-xs text-muted-foreground">Chưa có cuộc trò chuyện nào.</div>}
          {(convs.data ?? []).map((c) => (
            <div key={c.id} className="flex items-center justify-between border-b">
              <Button variant="ghost" size="sm" className="min-w-0 flex-1 justify-start overflow-hidden text-ellipsis whitespace-nowrap" onClick={() => openConversation(c.id)}>
                {c.title ?? `Cuộc trò chuyện ${c.id}`}<span className="text-xs text-muted-foreground"> · {dmy(c.updatedAt.slice(0, 10))}</span>
              </Button>
              <ConfirmDelete what="cuộc trò chuyện" onConfirm={() => removeConversation(c.id)} />
            </div>
          ))}
          <div className="text-xs text-muted-foreground">Lịch sử chỉ là ngữ cảnh cho lượt hỏi nối tiếp; con số trong đó không phải sự thật hiện tại.</div>
        </div>
      )}

      {panel === 'chat' && (
        <div className={SCROLL} role="log" aria-live="polite">
          {visible.length === 0 && !live && <div className="text-xs text-muted-foreground">Chào bạn. Hỏi mình về dòng tiền, danh mục đầu tư hoặc giá thị trường. Con số được tính từ sổ thu chi và nguồn giá.</div>}
          {visible.map((m, i) => m.role === 'user' ? (
            <div key={m.id} id={`msg-${m.id}`} className="max-w-[85%] self-end whitespace-pre-wrap rounded-2xl bg-muted px-3 py-[7px]">{m.content}</div>
          ) : (
            <div key={m.id} className="grid grid-cols-[minmax(0,1fr)] gap-1.5" data-status={m.status}>
              {stepsOf?.messageId === m.id && <AgentSteps steps={stepsOf.steps} />}
              {m.status === 'error' ? (
                <>
                  {(partial || m.content) && <Markdown className="text-sm leading-relaxed">{partial || m.content}</Markdown>}
                  <div className="text-sm text-destructive" role="alert">{m.error ?? err ?? 'Trợ lý gặp lỗi.'}</div>
                  {i === visible.length - 1 && <Button variant="outline" disabled={sending} onClick={retry}>Thử lại</Button>}
                </>
              ) : (
                <>
                  <Markdown className="text-sm leading-relaxed">{m.content}</Markdown>
                  {(m.status === 'unverified' || m.status === 'refused') && <Figures rows={m.numbers ?? []} />}
                  {(m.citations ?? []).length > 0 && <div className="mt-1.5 flex flex-wrap gap-1.5">{m.citations!.map((c, k) => <Pill key={k} c={c} />)}</div>}
                  {m.model && <div className="mt-1 text-xs text-muted-foreground">{m.model}</div>}
                </>
              )}
            </div>
          ))}
          {live && (
            <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5" aria-busy="true">
              <AgentSteps steps={live.steps} live />
              {live.note && <div className="text-xs text-muted-foreground">{live.note}</div>}
              {live.text && <Markdown className="text-sm leading-relaxed">{live.text}</Markdown>}
            </div>
          )}
          {cut && !live && !lastIsError && msgs[msgs.length - 1]?.role !== 'assistant' && (
            <div className="grid gap-1.5" data-status="cut">
              {partial && <Markdown className="text-sm leading-relaxed">{partial}</Markdown>}
              <div className="text-sm text-destructive" role="alert">{err}</div>
              <Button variant="outline" disabled={sending} onClick={retry}>Thử lại</Button>
            </div>
          )}
          {notice && !live && (
            <div className="grid gap-1.5" data-testid="cap-notice" data-retryable={notice.retryable}>
              <div className="text-sm text-warn" role="alert">{notice.text}</div>
              {notice.retryable && <Button variant="outline" disabled={sending} onClick={() => (notice.draft ? send(notice.draft) : retry())}>Thử lại</Button>}
            </div>
          )}
          {err && !live && !lastIsError && !cut && <div className="text-sm text-destructive" role="alert">{err}</div>}
          <div ref={bottom} />
        </div>
      )}

      {panel === 'chat' && msgs.length === 0 && !live && (
        <div className="flex flex-wrap gap-1.5">
          {SUGGESTED.map((s) => <Button key={s} variant="outline" size="sm" className="h-auto rounded-full px-2.5 py-1 text-[11px] font-normal text-muted-foreground" disabled={sending || noModel} onClick={() => send(s)}>{s}</Button>)}
        </div>
      )}

      <BudgetBanner budget={budget.data} />
      <form onSubmit={(e: FormEvent) => { e.preventDefault(); send(input); }} className="rounded-xl border bg-card px-3 py-2.5 focus-within:ring-2 focus-within:ring-ring/50">
        <Textarea
          rows={2} value={input} onChange={(e) => setInput(e.target.value)} aria-label="Câu hỏi"
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(input); } }}
          placeholder={noModel ? 'Chưa cấu hình LLM (LLM_AGENT_MODELS)' : 'Hỏi Finora về tiền của bạn…'} disabled={noModel}
          className="max-h-[40vh] min-h-0 resize-none overflow-y-auto border-0 bg-transparent p-0 shadow-none focus-visible:ring-0 dark:bg-transparent"
        />
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span data-testid="advice-note">{showAdvice ? 'Không phải lời khuyên đầu tư' : 'Hỏi nối tiếp được, Enter để gửi'}</span>
          <div className="flex items-center gap-1.5">
            {(models.data?.models.length ?? 0) > 0 && (
              <NativeSelect size="sm" className="max-w-[140px] text-[11px]" value={model} onChange={(e) => setModel(e.target.value)} aria-label="Model">
                {models.data!.models.map((m) => <option key={m} value={m}>{m}</option>)}
              </NativeSelect>
            )}
            <Button type="submit" disabled={sending || !input.trim() || noModel} aria-label="Gửi">Gửi</Button>
          </div>
        </div>
      </form>
      <div className="text-[11px] text-muted-foreground">Câu hỏi và số liệu liên quan được gửi tới LLM trên đám mây. Chưa có đăng nhập.</div>
    </aside>
  );
}
