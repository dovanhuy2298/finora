'use client';
import { useCallback, useEffect, useState } from 'react';

export class ApiError extends Error {
  constructor(message: string, readonly status = 0, readonly body: Record<string, unknown> | null = null) { super(message); }
  /** Machine code some api errors carry (e.g. password_required). */
  get code(): string | undefined { return typeof this.body?.code === 'string' ? this.body.code : undefined; }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* non-JSON error page */ }
  if (!res.ok) {
    const m = data?.message;
    throw new ApiError(Array.isArray(m) ? m.join(', ') : (typeof m === 'string' ? m : `Lỗi ${res.status}`), res.status, data);
  }
  return data as T;
}

export const api = {
  get: <T,>(path: string) => call<T>('GET', path),
  post: <T,>(path: string, body: unknown) => call<T>('POST', path, body),
  put: <T,>(path: string, body: unknown) => call<T>('PUT', path, body),
  patch: <T,>(path: string, body: unknown) => call<T>('PATCH', path, body),
  del: <T,>(path: string) => call<T>('DELETE', path),
};

/** Load a GET endpoint; `reload` refetches. `path` null skips loading. */
export function useApi<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(path !== null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (path === null) return;
    let live = true;
    setLoading(true);
    api.get<T>(path).then(
      (d) => { if (live) { setData(d); setError(null); setLoading(false); } },
      (e: Error) => { if (live) { setError(e.message); setLoading(false); } },
    );
    return () => { live = false; };
  }, [path, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, error, loading, reload };
}
