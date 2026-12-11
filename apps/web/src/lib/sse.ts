import { ApiError } from '@/lib/api';
import type { AgentEvent } from '@/lib/types';

/** Splits an SSE buffer into complete `data: <json>` events and the unfinished rest. Pure. */
export function parseSse(buffer: string): { events: AgentEvent[]; rest: string } {
  const frames = buffer.split('\n\n');
  const rest = frames.pop() ?? '';
  const events: AgentEvent[] = [];
  for (const frame of frames) {
    const data = frame.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
    if (!data) continue;
    try { events.push(JSON.parse(data) as AgentEvent); } catch { /* ignore a malformed frame */ }
  }
  return { events, rest };
}

/** POST that answers with text/event-stream. Plain-JSON errors before the stream starts (400/404/409) become ApiError. */
export async function postSse(path: string, body: unknown, onEvent: (e: AgentEvent) => void, signal?: AbortSignal): Promise<void> {
  const res = await fetch(`/api${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal });
  if (!res.ok || !res.body) {
    let data: any = null;
    try { data = await res.json(); } catch { /* not JSON */ }
    const m = data?.message;
    throw new ApiError(Array.isArray(m) ? m.join(', ') : (typeof m === 'string' ? m : `Lỗi ${res.status}`), res.status, data);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const { events, rest } = parseSse(buf);
    buf = rest;
    events.forEach(onEvent);
  }
  buf += dec.decode();
  parseSse(buf + '\n\n').events.forEach(onEvent);
}
