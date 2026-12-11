import { TestApp } from './harness/app';

/** POSTs a chat message and reads the SSE reply (the harness `sse` helper is GET-only). */
export async function chat(app: TestApp, conversationId: number, body: Record<string, unknown>) {
  return readSse(await fetch(`${app.baseUrl}/agent/conversations/${conversationId}/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
    body: JSON.stringify(body),
  }));
}

export async function retry(app: TestApp, conversationId: number, body: Record<string, unknown> = {}) {
  return readSse(await fetch(`${app.baseUrl}/agent/conversations/${conversationId}/retry`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
    body: JSON.stringify(body),
  }));
}

async function readSse(res: Response) {
  const text = await res.text();
  const events = text
    .split('\n\n')
    .map((chunk) => chunk.split('\n').find((l) => l.startsWith('data:')))
    .filter((l): l is string => !!l)
    .map((l) => JSON.parse(l.slice(5).trim()));
  return { status: res.status, events, answer: events.filter((e) => e.type === 'text').map((e) => e.text).join(''), done: events.find((e) => e.type === 'done') };
}
