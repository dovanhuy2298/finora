// News search seam. The agent's `search_news` tool talks to this port; the real adapter (Tavily, the
// same service as its MCP server) is swappable, and tests plug in a fake. The api, not the adapter,
// enforces the domain allowlist, the 30-day window and the 5-article cap.

import { envNumber } from '../common/format';
export const NEWS_SEARCH = Symbol('NEWS_SEARCH');

export interface NewsHit {
  title: string;
  url: string;
  /** ISO date or timestamp, null when the source gives none. */
  publishedDate: string | null;
  content: string;
}

export interface NewsSearchQuery {
  query: string;
  includeDomains: string[];
  days: number;
  maxResults: number;
}

export interface NewsSearch {
  /** Rejects on source failure or when no source is configured. */
  search(query: NewsSearchQuery): Promise<NewsHit[]>;
}

/** Trusted sources (press and official). Override with NEWS_ALLOWED_DOMAINS (comma list). */
export const DEFAULT_NEWS_DOMAINS = [
  'cafef.vn', 'vnexpress.net', 'vietstock.vn', 'tinnhanhchungkhoan.vn', 'baochinhphu.vn',
  'sbv.gov.vn', 'hsx.vn', 'hnx.vn', 'ssc.gov.vn', 'reuters.com', 'bloomberg.com',
];

export function allowedNewsDomains(env: Record<string, string | undefined> = process.env): string[] {
  const list = (env.NEWS_ALLOWED_DOMAINS ?? '').split(',').map((d) => d.trim().toLowerCase()).filter(Boolean);
  return list.length ? list : DEFAULT_NEWS_DOMAINS;
}

/** True for http(s) URLs whose host is an allowed domain or a subdomain of one. */
export function isAllowedUrl(url: string, domains: string[]): boolean {
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
  const host = u.hostname.toLowerCase();
  return domains.some((d) => host === d || host.endsWith(`.${d}`));
}

class NoNewsSource implements NewsSearch {
  async search(): Promise<NewsHit[]> {
    throw new Error('no news source configured (set NEWS_SEARCH_SOURCE=tavily and TAVILY_API_KEY)');
  }
}

class TavilyNews implements NewsSearch {
  constructor(private readonly apiKey: string, private readonly url: string, private readonly timeoutMs: number, private readonly fetchFn: typeof fetch) {}

  async search(q: NewsSearchQuery): Promise<NewsHit[]> {
    const res = await this.fetchFn(this.url, {
      method: 'POST',
      signal: AbortSignal.timeout(this.timeoutMs),
      headers: { 'content-type': 'application/json', authorization: `Bearer ${this.apiKey}` },
      body: JSON.stringify({
        query: q.query, topic: 'news', days: q.days, max_results: q.maxResults,
        include_domains: q.includeDomains, include_published_date: true,
      }),
    });
    if (!res.ok) throw new Error(`news source answered ${res.status}`);
    const body = (await res.json()) as { results?: { title?: string; url?: string; content?: string; published_date?: string }[] };
    return (body.results ?? [])
      .filter((r) => r.url)
      .map((r) => ({ title: r.title ?? '', url: r.url as string, publishedDate: r.published_date ?? null, content: r.content ?? '' }));
  }
}

/** Builds the NEWS_SEARCH adapter from `.env`; an unknown source name stops startup. */
export function buildNewsSearch(env: Record<string, string | undefined> = process.env, fetchFn: typeof fetch = fetch): NewsSearch {
  const source = (env.NEWS_SEARCH_SOURCE ?? '').trim().toLowerCase();
  if (!source) return new NoNewsSource();
  if (source !== 'tavily') throw new Error(`NEWS_SEARCH_SOURCE="${env.NEWS_SEARCH_SOURCE}" is not supported; use tavily (or leave empty)`);
  const key = (env.TAVILY_API_KEY ?? '').trim();
  if (!key) throw new Error('NEWS_SEARCH_SOURCE=tavily needs TAVILY_API_KEY');
  const timeout = envNumber('NEWS_HTTP_TIMEOUT_MS', 10_000, { env, positive: true });
  return new TavilyNews(key, env.TAVILY_URL?.trim() || 'https://api.tavily.com/search', timeout, fetchFn);
}
