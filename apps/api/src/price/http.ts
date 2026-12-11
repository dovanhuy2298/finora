export type FetchLike = typeof fetch;

/** GET with a timeout. Throws on network error or timeout; returns the status so callers decide what a non-2xx means. */
export async function httpGet(fetchFn: FetchLike, url: string, timeoutMs: number): Promise<{ status: number; text: string }> {
  const res = await fetchFn(url, { signal: AbortSignal.timeout(timeoutMs), headers: { 'user-agent': 'finora/0.1 (personal finance app)' } });
  return { status: res.status, text: await res.text() };
}
