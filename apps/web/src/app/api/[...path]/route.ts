// Streaming proxy to the api service. Replaces next.config rewrites(), whose proxy cuts a request off
// after ~30s ("socket hang up") — too short for /digests/ensure and long SSE chat answers.
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const API_URL = () => process.env.API_URL ?? 'http://api:4000';

// Connection-level headers that must not be copied between the two hops.
const HOP_BY_HOP = ['connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'te', 'trailer', 'proxy-authorization', 'proxy-authenticate', 'host', 'content-length'];

function clean(headers: Headers) {
  const out = new Headers(headers);
  for (const h of HOP_BY_HOP) out.delete(h);
  return out;
}

async function proxy(req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const url = new URL(req.url);
  const target = `${API_URL()}/${path.join('/')}${url.search}`;
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  try {
    const upstream = await fetch(target, {
      method: req.method,
      headers: clean(req.headers),
      body: hasBody ? req.body : undefined,
      // Node's fetch needs this to stream a request body.
      ...(hasBody ? { duplex: 'half' } : {}),
      redirect: 'manual',
      signal: req.signal,
    } as RequestInit);
    // The body is passed through as a stream: no buffering, so SSE events reach the browser as they are written.
    const headers = clean(upstream.headers);
    headers.delete('content-encoding');
    headers.set('cache-control', 'no-cache, no-transform');
    return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers });
  } catch (err) {
    if (req.signal.aborted) return new Response(null, { status: 499 });
    return Response.json({ message: `api unreachable: ${err instanceof Error ? err.message : String(err)}` }, { status: 502 });
  }
}

export { proxy as GET, proxy as POST, proxy as PUT, proxy as PATCH, proxy as DELETE, proxy as HEAD, proxy as OPTIONS };
