import { HttpException, HttpStatus, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Digest } from '@prisma/client';
import { CLOCK, Clock } from '../clock';
import { AgentService } from '../agent/agent.service';
import { AgentTools } from '../agent/tools';
import { checkAnswer } from '../agent/guard';
import { AdviceJudge, JudgeUnavailableError, JudgeVerdict } from '../agent/judge';
import { turnLimits } from '../agent/limits';
import { flattenFacts } from '../agent/numbers';
import { digestSystemPrompt, judgeCorrection, sentenceCorrection, wrapToolData } from '../agent/prompt';
import { redactDeep } from '../agent/redact';
import { LIMIT_CODES } from '../common/error-codes';
import { todayDates, ymd } from '../common/format';
import { LedgerService } from '../ledger/ledger.service';
import { ReportsService } from '../ledger/reports.service';
import { LlmBudget, nextVnMidnight, vnDay } from '../llm/llm-budget';
import { isGateError, LlmGate } from '../llm/llm-gate';
import { LLM_PROVIDER, LlmMessage, LlmProvider } from '../ports';
import { PrismaService } from '../prisma.service';
import { DigestKind, lastFinishedMonth, lastFinishedWeek, Period, periodLabel, previousPeriod } from './periods';

const MAX_REGENERATIONS = 2;
const MAX_MANUAL_REGENERATIONS_PER_DAY = 3;
const NEWS_MAX = 3;
const NEWS_HOLDINGS = 5;
const NEWS_QUERY: Record<string, (asset: string) => string> = {
  STOCK: (a) => `cổ phiếu ${a}`,
  GOLD: (a) => `giá vàng ${a}`,
  FOREIGN_CURRENCY: (a) => `tỷ giá ${a}`,
};

/** 'unchecked': the Advice judge could not run, so only the number block is kept and the next app open tries again. */
export type NarrativeStatus = 'ok' | 'unverified' | 'refused' | 'error' | 'unchecked';

const sentences = (t: string) => t.split(/(?<=[.!?])\s+/).filter((s) => /\p{L}|\d/u.test(s)).length;

/** Digest: lazily generated, fixed weekly and monthly summary. Numbers come from the Ledger/Reports code path, the narrative through the agent's guards. */
@Injectable()
export class DigestService {
  private readonly inflight = new Map<string, Promise<Digest>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly reports: ReportsService,
    private readonly agent: AgentService,
    private readonly tools: AgentTools,
    @Inject(LLM_PROVIDER) private readonly llm: LlmProvider,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly gate: LlmGate,
    private readonly budget: LlmBudget,
    private readonly judge: AdviceJudge,
  ) {}

  private today() {
    return ymd(this.clock.now());
  }

  // ---- reading --------------------------------------------------------------

  view(d: Digest) {
    return {
      id: d.id,
      kind: d.kind as DigestKind,
      periodStart: d.periodStart,
      periodEnd: d.periodEnd,
      label: periodLabel({ kind: d.kind as DigestKind, start: d.periodStart, end: d.periodEnd }),
      generatedAt: d.generatedAt.toISOString(),
      numbers: d.numbers,
      narrative: d.narrative,
      narrativeStatus: d.narrativeStatus as NarrativeStatus,
      news: d.news,
      model: d.model,
    };
  }

  async list(kind?: string) {
    const rows = await this.prisma.digest.findMany({ where: kind === 'week' || kind === 'month' ? { kind } : {}, orderBy: [{ periodStart: 'desc' }, { id: 'desc' }] });
    return rows.map((d) => ({ id: d.id, kind: d.kind, periodStart: d.periodStart, periodEnd: d.periodEnd, label: this.view(d).label, generatedAt: d.generatedAt.toISOString(), narrativeStatus: d.narrativeStatus }));
  }

  async get(id: number) {
    const d = await this.prisma.digest.findUnique({ where: { id } });
    if (!d) throw new NotFoundException('digest not found');
    return this.view(d);
  }

  // ---- lazy generation ------------------------------------------------------

  /**
   * Called when the app opens: generates the digest of the last finished week and of the last finished month
   * when they do not exist yet. Older missed periods are never filled in, and a period that has a digest is not touched.
   */
  async ensure() {
    const today = this.today();
    const first = await this.ledger.firstActivityDate();
    const generated: DigestKind[] = [];
    const skipped: Partial<Record<DigestKind, string>> = {};
    const out: Record<DigestKind, ReturnType<DigestService['view']> | null> = { week: null, month: null };
    // One LLM turn at a time system-wide, so week then month. A busy or rate-limited gate is not an error here:
    // the digest stays missing and the next app open tries again.
    for (const period of [lastFinishedWeek(today), lastFinishedMonth(today)]) {
      const existing = await this.prisma.digest.findUnique({ where: { kind_periodStart: { kind: period.kind, periodStart: period.start } } });
      // A digest whose Advice check could not run ("unchecked") keeps its number block and is tried again here.
      // This retry is automatic generation: it goes through the same budget and rate gate as any turn, and it does not
      // count against the 3 manual "Sinh lại" a day (ticket 08 limits the button, not the lazy retry).
      if (existing && existing.narrativeStatus !== 'unchecked') { out[period.kind] = this.view(existing); continue; }
      if (!existing && (!first || first > period.end)) { skipped[period.kind] = first ? 'ledger has no data up to the end of this period' : 'ledger is empty'; continue; }
      try {
        out[period.kind] = this.view(await this.generate(period, 'ensure'));
        generated.push(period.kind);
      } catch (err) {
        if (!isGateError(err)) throw err;
        skipped[period.kind] = 'LLM busy or rate limited';
        if (existing) out[period.kind] = this.view(existing);
      }
    }
    generated.sort((x, y) => (x === 'week' ? -1 : 1) - (y === 'week' ? -1 : 1));
    return { ...out, generated, skipped };
  }

  /** "Sinh lại": recomputes the same period from the current Ledger and replaces the stored digest. */
  async regenerate(id: number) {
    const d = await this.prisma.digest.findUnique({ where: { id } });
    if (!d) throw new NotFoundException('digest not found');
    const now = this.clock.now();
    const day = vnDay(now);
    const key = `digest-regenerations:${id}`;
    const stored = (await this.prisma.appSetting.findUnique({ where: { key } }))?.value.split(':');
    const count = stored?.[0] === day ? Number(stored[1]) : 0;
    if (count >= MAX_MANUAL_REGENERATIONS_PER_DAY) {
      const retryAt = nextVnMidnight(now);
      throw new HttpException(
        { statusCode: 429, code: LIMIT_CODES.regenerationLimit, message: `Bản tổng kết này đã sinh lại ${MAX_MANUAL_REGENERATIONS_PER_DAY} lần hôm nay. Thử lại sau ${retryAt} (00:00 giờ Việt Nam).`, retryAt },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    // Counted only once the turn really starts (a busy or rate-limited gate does not use up a regeneration).
    const counted = () => this.prisma.appSetting.upsert({ where: { key }, create: { key, value: `${day}:${count + 1}` }, update: { value: `${day}:${count + 1}` } });
    return this.view(await this.generate({ kind: d.kind as DigestKind, start: d.periodStart, end: d.periodEnd }, 'regenerate', counted));
  }

  private async generate(period: Period, trigger: 'ensure' | 'regenerate', onStart?: () => Promise<unknown>): Promise<Digest> {
    const key = `${period.kind}|${period.start}`;
    const running = this.inflight.get(key);
    if (running) return running;
    await this.budget.assertAvailable(); // 429: the day's token budget is used up (ensure() treats it as silent)
    const release = this.gate.acquire();
    try {
      await onStart?.();
    } catch (err) {
      release(true);
      throw err;
    }
    const p = this.build(period, trigger).finally(() => { release(); this.inflight.delete(key); });
    this.inflight.set(key, p);
    return p;
  }

  private async build(period: Period, trigger: string): Promise<Digest> {
    const started = Date.now();
    const { numbers, positions } = await this.numbers(period);
    const news = await this.news(positions);
    const narrative = await this.narrate(period, numbers);
    const logger = new Logger('Digest');
    logger.log(`generate kind=${period.kind} period=${period.start}..${period.end} trigger=${trigger} narrative=${narrative.status} regenerations=${narrative.regenerations} checker=${narrative.regenerations > 0} ${Date.now() - started}ms`);
    const data = {
      kind: period.kind, periodStart: period.start, periodEnd: period.end,
      numbers: numbers as any, news: news as any,
      narrative: narrative.text, narrativeStatus: narrative.status, model: narrative.model, generatedAt: this.clock.now(),
    };
    return this.prisma.digest.upsert({
      where: { kind_periodStart: { kind: period.kind, periodStart: period.start } },
      create: data,
      update: data,
    });
  }

  // ---- the number block: only code computes these ---------------------------

  private async numbers(period: Period) {
    const prev = previousPeriod(period);
    const [cashflow, current, previous] = await Promise.all([
      this.reports.periodSummary({ from: period.start, to: period.end }),
      this.ledger.portfolio({ asOf: period.end }),
      this.ledger.portfolio({ asOf: prev.end }),
    ]);
    const numbers: Record<string, unknown> = {
      period: { kind: period.kind, start: period.start, end: period.end },
      cashflow,
      portfolio: this.portfolioBlock(period, prev, current, previous),
    };
    if (period.kind === 'month') {
      const [budget, emergencyFund, investableCash] = await Promise.all([
        this.reports.getBudgets({ month: period.start.slice(0, 7) }),
        this.reports.emergencyFund({ asOf: period.end }),
        this.reports.investableCash({ asOf: period.end }),
      ]);
      Object.assign(numbers, { budget, emergencyFund, investableCash });
    }
    return { numbers, positions: current.positions as any[] };
  }

  private portfolioBlock(period: Period, prev: Period, cur: any, before: any) {
    const unpriced: string[] = cur.unpricedAssets;
    const stale = cur.positions.filter((x: any) => x.priceStatus === 'stale').map((x: any) => x.asset);
    const manual = cur.positions.filter((x: any) => x.priceManual && x.priceStatus !== 'none').map((x: any) => x.asset);
    const hasHoldings = cur.positions.length > 0;
    const status = !hasHoldings ? 'no_holdings' : unpriced.length === cur.positions.length ? 'no_price' : unpriced.length ? 'partial' : 'ok';
    const comparable = hasHoldings && before.positions.length > 0 && !unpriced.length && !before.unpricedAssets.length;
    let comparisonNote: string | null = null;
    if (!comparable) {
      comparisonNote = !hasHoldings ? null : before.positions.length === 0
        ? 'Kỳ trước chưa có Holding nên không có so sánh.'
        : 'Thiếu giá ở một trong hai kỳ nên không có so sánh.';
    }
    const notes: string[] = [];
    if (unpriced.length) notes.push(`chưa có giá: ${unpriced.join(', ')}`);
    if (stale.length) notes.push(`giá cũ: ${stale.join(', ')}`);
    return {
      asOf: period.end,
      status,
      totalMarketValue: hasHoldings && status !== 'no_price' ? cur.totalMarketValue : null,
      totalCost: cur.totalCost,
      unpricedAssets: unpriced,
      staleAssets: stale,
      manualAssets: manual, // price labels are built by code, never by the LLM
      note: status === 'no_price' ? 'chưa có giá' : notes.join('; ') || null,
      positions: cur.positions.map((x: any) => ({
        asset: x.asset, assetClass: x.assetClass, marketValue: x.marketValue, priceStatus: x.priceStatus,
        priceLabel: x.priceLabel, priceManual: !!x.priceManual, priceAsOf: x.priceAsOf, note: x.priceStatus === 'none' ? 'chưa có giá' : null,
      })),
      previous: hasHoldings && before.positions.length > 0 ? { asOf: prev.end, totalMarketValue: before.unpricedAssets.length ? null : before.totalMarketValue, unpricedAssets: before.unpricedAssets } : null,
      change: comparable ? this.reports.valueChange(before.totalMarketValue, cur.totalMarketValue) : null,
      comparisonNote,
      definition: 'Giá trị Portfolio cuối kỳ theo giá đã lưu đến hết ngày cuối kỳ (không gọi giá trực tiếp); change = giá trị cuối kỳ trừ giá trị cuối kỳ trước, gồm cả phần mua/bán thêm; chỉ so sánh khi cả hai kỳ đều có đủ giá.',
    };
  }

  // ---- news: the agent's news path, so allowlist, window and URL rules are the same ----

  private async news(positions: any[]) {
    const held = positions
      .filter((x) => NEWS_QUERY[x.assetClass])
      .sort((a, b) => b.cost - a.cost)
      .slice(0, NEWS_HOLDINGS);
    const seen = new Set<string>();
    const found: { asset: string; title: string; url: string; publishedDate: string; ageDays: number | null }[] = [];
    for (const h of held) {
      const r = await this.tools.execute('search_news', { query: NEWS_QUERY[h.assetClass](h.asset) });
      if (!r.ok || !Array.isArray(r.result.articles)) continue;
      for (const a of r.result.articles as any[]) {
        if (!a.url || !a.publishedDate || seen.has(a.url)) continue; // a news item must carry its URL and date
        seen.add(a.url);
        found.push({ asset: h.asset, title: a.title, url: a.url, publishedDate: a.publishedDate, ageDays: a.ageDays });
      }
    }
    return found.sort((a, b) => b.publishedDate.localeCompare(a.publishedDate)).slice(0, NEWS_MAX);
  }

  // ---- the narrative: 3 to 5 sentences through the number check ---------------

  private async narrate(period: Period, numbers: Record<string, unknown>) {
    const allowed = flattenFacts('digest', numbers).map((f) => f.value);
    const system = digestSystemPrompt({ today: this.today(), kind: period.kind });
    const messages: LlmMessage[] = [{ role: 'user', content: `Viết phần diễn giải cho ${periodLabel(period)}.\n${wrapToolData(JSON.stringify(redactDeep(numbers)))}` }];
    const attempts: { attempt: number; unmatched: string[]; boundary: string[]; claims: string[]; sentences: number; judge?: JudgeVerdict | { error: string } }[] = [];
    let model: string | null = this.agent.models().default;
    const deadlineAt = Date.now() + turnLimits().turnTimeoutMs; // one overall deadline: the Advice judge shares it, it does not get a fresh one
    const question = `Digest ${period.kind === 'week' ? 'tuần' : 'tháng'} ${period.start} đến ${period.end}`;
    const tokens = { inputTokens: 0, outputTokens: 0 };
    const log = (answer: string | null, outcome: string, verification: unknown, error?: string) =>
      this.agent.logTurn(null, question, [{ name: 'digest_numbers', ok: true, result: numbers }], answer, verification, model, outcome, error, 'digest', tokens);
    try {
      let text = '';
      let failure: 'unverified' | 'refused' | null = null;
      for (let attempt = 0; attempt <= MAX_REGENERATIONS; attempt++) {
        text = '';
        for await (const ev of this.llm.stream({ system, messages, role: 'agent' })) {
          if (ev.type === 'text') text += ev.text;
          else if (ev.type === 'done') {
            if (ev.model) model = ev.model;
            tokens.inputTokens += ev.usage?.input ?? 0;
            tokens.outputTokens += ev.usage?.output ?? 0;
            await this.budget.record('digest', ev.usage, ev.model);
          }
        }
        text = text.trim();
        const check = checkAnswer(text, allowed, { sources: [numbers], today: todayDates(this.clock.now()) });
        const n = sentences(text);
        attempts.push({ attempt: attempt + 1, unmatched: check.unmatched, boundary: check.boundary, claims: [...check.claims.urls, ...check.claims.dates, ...check.claims.images], sentences: n });
        const badLength = !check.failure && (n < 3 || n > 5);
        failure = check.failure;
        let correction = check.correction ?? sentenceCorrection(n);
        if (!check.failure && !badLength) {
          // Second layer of the Advice boundary, no exceptions for the Digest. If it cannot be done the narrative is dropped
          // (number block only, no red error) and the next app open tries again.
          const limits = turnLimits();
          let verdict: JudgeVerdict;
          try {
            verdict = await this.judge.classify(text, { source: 'digest', timing: { deadlineAt, idleMs: limits.idleTimeoutMs, turnMs: limits.turnTimeoutMs } });
          } catch (err) {
            if (!(err instanceof JudgeUnavailableError)) throw err;
            attempts[attempts.length - 1].judge = { error: err.reason };
            await log(null, 'unchecked', { status: 'unchecked', regenerations: attempts.length - 1, attempts });
            return { text: null, status: 'unchecked' as NarrativeStatus, model, regenerations: attempts.length - 1 };
          }
          attempts[attempts.length - 1].judge = verdict;
          if (!verdict.violation) break;
          failure = 'refused';
          correction = judgeCorrection(verdict);
        } else if (badLength) failure = 'unverified';
        messages.push({ role: 'assistant', content: text });
        messages.push({ role: 'user', content: correction });
      }
      const verification = { status: failure ?? 'passed', regenerations: attempts.length - 1, attempts };
      // On failure the digest keeps only its number block.
      await log(failure ? null : text, failure ?? 'answered', verification);
      return { text: failure ? null : text, status: (failure ?? 'ok') as NarrativeStatus, model, regenerations: attempts.length - 1 };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await log(null, 'error', { status: 'error', attempts }, message);
      return { text: null, status: 'error' as NarrativeStatus, model, regenerations: Math.max(attempts.length - 1, 0) };
    }
  }
}
