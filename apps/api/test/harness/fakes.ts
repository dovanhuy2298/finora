import { NewsHit, NewsSearch, NewsSearchQuery } from '../../src/agent/news';
import { Clock } from '../../src/clock';
import { LlmEvent, LlmProvider, LlmRequest, LlmUsage, PriceQuote, PriceSource } from '../../src/ports';

export type PriceMode = 'fresh' | 'stale' | 'error';

/** Price Source adapter fake: fixed prices, switchable between fresh, stale and failing. */
export class FakePriceSource implements PriceSource {
  mode: PriceMode = 'fresh';
  prices: Record<string, number> = {};
  staleAgeMs = 24 * 60 * 60 * 1000;
  calls = 0;

  /** Quotes are stamped with the injected clock, so they age with it. */
  constructor(private readonly clock: Clock = { now: () => new Date() }) {}

  setPrice(asset: string, price: number) {
    this.prices[asset] = price;
  }

  async getQuote(asset: string): Promise<PriceQuote | null> {
    this.calls++;
    if (this.mode === 'error') throw new Error('fake price source failure');
    const price = this.prices[asset];
    if (price === undefined) return null;
    const age = this.mode === 'stale' ? this.staleAgeMs : 0;
    return {
      asset,
      price,
      currency: 'VND',
      source: 'fake',
      asOf: new Date(this.clock.now().getTime() - age).toISOString(),
    };
  }
}

/** What the fake Advice judge answers: the reply text, a failure, a call that never ends, or text plus reported tokens. */
export type JudgeReply = string | Error | 'hang' | { text: string; usage: LlmUsage };

export const JUDGE_PASS = '{"violation":false,"kind":"none","quote":""}';
export const judgeViolation = (quote: string, kind = 'recommendation') => JSON.stringify({ violation: true, kind, quote });

/**
 * LLM fake: each stream() call plays the next scripted turn, deterministically.
 * Calls with `role: 'judge'` (the Advice classification) are kept apart: they play `judge(...)` replies and, when none is
 * scripted, answer "no violation", so specs that are not about the judge need no extra scripting.
 */
export class FakeLlmProvider implements LlmProvider {
  private turns: LlmEvent[][] = [];
  calls = 0;
  /** Every request the api sent, in order (lets tests assert what reached the LLM). */
  requests: LlmRequest[] = [];
  private judgeReplies: JudgeReply[] = [];
  /** Judge requests, in order (not in `requests`, not counted in `calls`). */
  judgeRequests: LlmRequest[] = [];

  script(...turns: LlmEvent[][]) {
    this.turns = turns;
    this.calls = 0;
    this.requests = [];
    this.judgeReplies = [];
    this.judgeRequests = [];
  }

  /** Scripts the judge's replies, one per classification call. */
  judge(...replies: JudgeReply[]) {
    this.judgeReplies = replies;
    this.judgeRequests = [];
  }

  private async *judgeStream(request: LlmRequest): AsyncIterable<LlmEvent> {
    this.judgeRequests.push(request);
    const reply = this.judgeReplies.shift() ?? JUDGE_PASS;
    if (reply === 'hang') await new Promise(() => undefined);
    if (reply instanceof Error) throw reply;
    const { text, usage } = typeof reply === 'string' ? { text: reply, usage: undefined } : (reply as { text: string; usage: LlmUsage });
    yield { type: 'text', text };
    yield { type: 'done', ...(usage && { usage }) };
  }

  private hold: Promise<void> | null = null;
  /** Makes the next stream() wait until the returned function is called (to keep a turn "in flight"). */
  holdNext(): () => void {
    let release!: () => void;
    this.hold = new Promise<void>((r) => { release = r; });
    return release;
  }

  async *stream(request?: LlmRequest): AsyncIterable<LlmEvent> {
    if (request?.role === 'judge') { yield* this.judgeStream(request); return; }
    if (request) this.requests.push(request);
    const hold = this.hold;
    this.hold = null;
    if (hold) await hold;
    const turn = this.turns[this.calls++];
    if (!turn) throw new Error('FakeLlmProvider: no scripted turn left');
    for (const event of turn) yield event;
  }
}

/** News search adapter fake: returns whatever articles the test set (the api does the allowlist, date and count filtering). */
export class FakeNewsSearch implements NewsSearch {
  articles: NewsHit[] = [];
  mode: 'ok' | 'error' = 'ok';
  calls: NewsSearchQuery[] = [];

  reset() {
    this.articles = [];
    this.mode = 'ok';
    this.calls = [];
  }

  async search(query: NewsSearchQuery): Promise<NewsHit[]> {
    this.calls.push(query);
    if (this.mode === 'error') throw new Error('fake news source failure');
    return this.articles;
  }
}

/** Settable clock for period tests (digests are generated for the last finished week or month). */
export class FakeClock implements Clock {
  private current: Date | null = null;
  /** Pins "now" to an ISO timestamp; `null` goes back to the real time. */
  set(iso: string | null) {
    this.current = iso === null ? null : new Date(iso);
  }
  now() {
    return this.current ? new Date(this.current) : new Date();
  }
}
