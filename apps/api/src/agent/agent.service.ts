import { BadRequestException, Logger, ConflictException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { CLOCK, Clock } from '../clock';
import { LLM_CONFIG } from '../llm/llm.module';
import { LlmConfig } from '../llm/config';
import { PrismaService } from '../prisma.service';
import { LlmBudget } from '../llm/llm-budget';
import { LLM_PROVIDER, LlmMessage, LlmProvider, LlmToolCall } from '../ports';
import { envNumber, todayDates, ymd } from '../common/format';
import { checkAnswer } from './guard';
import { AdviceJudge, JudgeUnavailableError, JudgeVerdict } from './judge';
import { LimitError, maxMessageChars, maxToolResultChars, truncateRows, turnLimits, withTimeouts } from './limits';
import { checkProfile, checkSuggestion, MAX_PENDING_SUGGESTIONS, MAX_PROFILE_CHARS, MAX_SUGGESTIONS_PER_TURN } from './memory';
import { extractFigures, flattenFacts, NumberFact } from './numbers';
import { judgeCorrection, REFUSED_NOTICE, systemPrompt, UNVERIFIED_NOTICE, wrapToolData } from './prompt';
import { redactText } from './redact';
import { AgentTools, Citation } from './tools';
import { TurnLogService } from './turn-log.service';

export type AgentEvent = Record<string, unknown> & { type: string };
type Emit = (event: AgentEvent) => void;

const PROFILE_KEY = 'agent-investment-profile';
const MAX_REGENERATIONS = 2;
/** Cap of thinking text streamed to the UI per turn. */
const MAX_THINKING_CHARS = 4_000;
const SUGGESTION = /<memory_suggestion>([\s\S]*?)<\/memory_suggestion>/g;

const stripSuggestions = (text: string) => text.replace(SUGGESTION, '').trim();

interface ToolRecord {
  id: string;
  name: string;
  args: Record<string, unknown>;
  thoughtSignature?: string;
  ok: boolean;
  result: Record<string, unknown>;
}

/** A second rejected `search_news` query in one turn ends news searching for that turn. */
const MAX_NEWS_REJECTIONS = 2;

@Injectable()
export class AgentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tools: AgentTools,
    @Inject(LLM_PROVIDER) private readonly llm: LlmProvider,
    @Optional() @Inject(LLM_CONFIG) private readonly config: LlmConfig | null,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly budget: LlmBudget,
    private readonly judge: AdviceJudge,
    private readonly turnLogs: TurnLogService,
  ) {}

  // ---- models, profile ----------------------------------------------------

  models() {
    const specs = this.config?.agentModels.map((m) => m.spec) ?? [];
    return { models: specs, default: specs[0] ?? null };
  }

  private historyTurns(): number {
    return envNumber('AGENT_HISTORY_TURNS', 10, { integer: true, positive: true });
  }

  async getProfile() {
    const row = await this.prisma.appSetting.findUnique({ where: { key: PROFILE_KEY } });
    const text = row?.value ?? '';
    // Lines that fail the content rules stay visible here with the reason, but are not sent to the agent.
    return { text, rejected: checkProfile(text).rejected };
  }

  async setProfile(body: Record<string, any>) {
    if (typeof body.text !== 'string') throw new BadRequestException('text must be a string');
    if (body.text.length > MAX_PROFILE_CHARS) throw new BadRequestException(`Hồ sơ đầu tư tối đa ${MAX_PROFILE_CHARS} ký tự (hiện ${body.text.length}); hãy rút gọn.`);
    await this.prisma.appSetting.upsert({ where: { key: PROFILE_KEY }, create: { key: PROFILE_KEY, value: body.text }, update: { value: body.text } });
    return { text: body.text };
  }

  // ---- memory suggestions (agent proposes, the user's confirmation writes) --

  /** Each suggestion carries its source: the user's original question (the message `messageId` points to). */
  async listSuggestions(status = 'pending') {
    const rows = await this.prisma.agentMemorySuggestion.findMany({ where: { status }, orderBy: { id: 'asc' } });
    const ids = rows.map((r) => r.messageId).filter((x): x is number => x !== null);
    const msgs = ids.length ? await this.prisma.agentMessage.findMany({ where: { id: { in: ids } }, select: { id: true, content: true } }) : [];
    const question = new Map(msgs.map((m) => [m.id, m.content]));
    return rows.map((r) => ({ ...r, question: r.messageId === null ? null : question.get(r.messageId) ?? null }));
  }

  private async pendingSuggestion(id: number) {
    const s = await this.prisma.agentMemorySuggestion.findUnique({ where: { id } });
    if (!s) throw new NotFoundException('suggestion not found');
    if (s.status !== 'pending') throw new ConflictException(`suggestion already ${s.status}`);
    return s;
  }

  async confirmSuggestion(id: number) {
    const s = await this.pendingSuggestion(id);
    const current = (await this.getProfile()).text;
    await this.setProfile({ text: current.trim() ? `${current.trim()}\n${s.text}` : s.text }); // 400 over the cap: the suggestion stays pending
    await this.prisma.agentMemorySuggestion.update({ where: { id }, data: { status: 'confirmed' } });
    return this.getProfile();
  }

  async dismissSuggestion(id: number) {
    await this.pendingSuggestion(id);
    await this.prisma.agentMemorySuggestion.update({ where: { id }, data: { status: 'dismissed' } });
    return { id, status: 'dismissed' };
  }

  // ---- conversations --------------------------------------------------------

  createConversation() {
    return this.prisma.agentConversation.create({ data: {} });
  }

  listConversations() {
    return this.prisma.agentConversation.findMany({ orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }] });
  }

  private async requireConversation(id: number) {
    const c = await this.prisma.agentConversation.findUnique({ where: { id } });
    if (!c) throw new NotFoundException('conversation not found');
    return c;
  }

  async messages(id: number) {
    await this.requireConversation(id);
    return this.prisma.agentMessage.findMany({ where: { conversationId: id }, orderBy: { id: 'asc' } });
  }

  async deleteConversation(id: number) {
    await this.requireConversation(id);
    await this.prisma.agentConversation.delete({ where: { id } });
  }


  private checkModel(model: unknown): string | undefined {
    if (model === undefined || model === null || model === '') return undefined;
    if (typeof model !== 'string') throw new BadRequestException('model must be a string');
    if (this.config && !this.config.agentModels.some((m) => m.spec === model)) {
      throw new BadRequestException(`model must be one of ${this.config.agentModels.map((m) => m.spec).join(', ')}`);
    }
    return model;
  }

  /** Validates a new message and stores it; the turn itself runs in `runTurn`. */
  async accept(conversationId: number, body: Record<string, any>) {
    await this.requireConversation(conversationId);
    if (typeof body.content !== 'string' || !body.content.trim()) throw new BadRequestException('content is required');
    const maxChars = maxMessageChars();
    if (body.content.length > maxChars) {
      throw new BadRequestException(`Tin nhắn dài quá ${maxChars.toLocaleString('vi-VN')} ký tự. Hãy rút gọn hoặc chia thành nhiều tin.`);
    }
    const model = this.checkModel(body.model);
    const last = await this.prisma.agentMessage.findFirst({ where: { conversationId }, orderBy: { id: 'desc' } });
    if (last && last.role === 'user') throw new ConflictException('the last message has no answer yet; retry it instead');
    if (last && last.status === 'error') throw new ConflictException('the last answer failed; retry it instead');
    const message = await this.prisma.agentMessage.create({ data: { conversationId, role: 'user', content: body.content } });
    await this.prisma.agentConversation.update({
      where: { id: conversationId },
      data: { updatedAt: this.clock.now(), ...(await this.needsTitle(conversationId) ? { title: body.content.trim().slice(0, 60) } : {}) },
    });
    return { message, model };
  }

  private async needsTitle(id: number) {
    return !(await this.prisma.agentConversation.findUnique({ where: { id } }))?.title;
  }

  /** Finds the unanswered user message (after an LLM failure) and clears the failed placeholder. */
  async acceptRetry(conversationId: number, body: Record<string, any>) {
    await this.requireConversation(conversationId);
    const model = this.checkModel(body.model);
    const last = await this.prisma.agentMessage.findFirst({ where: { conversationId }, orderBy: { id: 'desc' } });
    if (!last) throw new ConflictException('nothing to retry');
    let user = last;
    if (last.role === 'assistant') {
      if (last.status !== 'error') throw new ConflictException('the last answer did not fail');
      await this.prisma.agentMessage.delete({ where: { id: last.id } });
      const prev = await this.prisma.agentMessage.findFirst({ where: { conversationId }, orderBy: { id: 'desc' } });
      if (!prev || prev.role !== 'user') throw new ConflictException('nothing to retry');
      user = prev;
    }
    return { message: user, model };
  }

  // ---- the turn -------------------------------------------------------------

  private async history(conversationId: number, beforeId: number): Promise<LlmMessage[]> {
    const rows = await this.prisma.agentMessage.findMany({ where: { conversationId, id: { lt: beforeId } }, orderBy: { id: 'asc' } });
    const pairs: LlmMessage[][] = [];
    for (let i = 0; i < rows.length - 1; i++) {
      const [u, a] = [rows[i], rows[i + 1]];
      if (u.role === 'user' && a.role === 'assistant' && a.status === 'complete') {
        pairs.push([{ role: 'user', content: redactText(u.content) }, { role: 'assistant', content: redactText(a.content) }]);
        i++;
      }
    }
    return pairs.slice(-this.historyTurns()).flat();
  }

  async runTurn(conversationId: number, user: { id: number; content: string }, requestedModel: string | undefined, emit: Emit): Promise<void> {
    const log = new Logger('Agent');
    const started = Date.now();
    let rounds = 0;
    const limits = turnLimits();
    const deadlineAt = started + limits.turnTimeoutMs;
    const records: ToolRecord[] = [];
    const citations = new Map<string, Citation>();
    let advice = false;
    let newsRejections = 0;
    const newsRejectionList: { query: unknown; reason: unknown }[] = [];
    const tokens = { inputTokens: 0, outputTokens: 0 };
    const attempts: { attempt: number; unmatched: string[]; boundary: string[]; claims?: string[]; judge?: JudgeVerdict | { error: string } }[] = [];
    let partial = '';
    let thinkingSent = 0;
    let model: string | null = requestedModel ?? this.config?.agentModels[0]?.spec ?? null;

    log.log(`turn start conv=${conversationId} msgLen=${user.content.length}`);
    emit({ type: 'start', conversationId, messageId: user.id, model });
    try {
      const profile = (await this.getProfile()).text;
      const messages: LlmMessage[] = [
        ...(await this.history(conversationId, user.id)),
        { role: 'user', content: redactText(user.content) },
      ];
      const system = systemPrompt({ profile: redactText(checkProfile(profile).kept.join('\n')), today: ymd(this.clock.now()), historyTurns: this.historyTurns() });
      const questionValues = extractFigures(user.content).flatMap((f) => f.values);

      let text = '';
      let failure: 'unverified' | 'refused' | null = null;
      let lastUnmatched: string[] = [];
      for (let attempt = 0; attempt <= MAX_REGENERATIONS; attempt++) {
        text = '';
        // One pass of the tool loop: stream, run requested tools, feed results back, until the model answers in text.
        for (;;) {
          if (rounds >= limits.maxLlmCalls) throw new LimitError(`Lượt trả lời đã chạm trần ${limits.maxLlmCalls} lần gọi mô hình. Bạn có thể thử lại hoặc hỏi ngắn gọn hơn.`);
          let roundText = '';
          rounds++;
          const calls: LlmToolCall[] = [];
          const stream = withTimeouts(this.llm.stream({ system, messages, tools: this.tools.definitions(), role: 'agent', model: requestedModel, thinking: true }), deadlineAt, limits.idleTimeoutMs, limits.turnTimeoutMs);
          for await (const ev of stream) {
            if (ev.type === 'text') { roundText += ev.text; partial = roundText; }
            else if (ev.type === 'thinking') { if (thinkingSent < MAX_THINKING_CHARS) { thinkingSent += ev.text.length; emit({ type: 'thinking', text: ev.text }); } } // live only: never stored, logged or fed back
            else if (ev.type === 'tool_call') calls.push({ id: ev.id ?? `call_${records.length + calls.length + 1}`, name: ev.name, args: ev.args ?? {}, ...(ev.thoughtSignature && { thoughtSignature: ev.thoughtSignature }) });
            else if (ev.type === 'done') {
              if (ev.model) model = ev.model;
              tokens.inputTokens += ev.usage?.input ?? 0;
              tokens.outputTokens += ev.usage?.output ?? 0;
              await this.budget.record('chat', ev.usage, ev.model);
            }
          }
          if (!calls.length) { text = roundText; break; }
          calls.splice(limits.maxToolsPerRound); // commands past the per-round cap are dropped, not run
          messages.push({ role: 'assistant', content: roundText, toolCalls: calls });
          for (const call of calls) {
            emit({ type: 'tool_call', id: call.id, name: call.name, args: call.args });
            const toolStart = Date.now();
            const newsStopped = call.name === 'search_news' && newsRejections >= MAX_NEWS_REJECTIONS;
            const executed = newsStopped ? this.tools.newsStopped() : await this.tools.execute(call.name, call.args);
            if (executed.newsRejected && !newsStopped) newsRejections++;
            if (executed.newsRejected) newsRejectionList.push({ query: call.args.query, reason: (executed.result as any).reason ?? 'news_stopped' });
            // The LLM, the number check and the UI all work from the same (possibly cut) result.
            const r = { ...executed, result: truncateRows(executed.result, maxToolResultChars()) };
            log.log(`tool conv=${conversationId} name=${call.name} ok=${r.ok} ${Date.now() - toolStart}ms`);
            records.push({ id: call.id, name: call.name, args: call.args, thoughtSignature: call.thoughtSignature, ok: r.ok, result: r.result });
            if (r.ok) {
              for (const c of r.citations) citations.set(JSON.stringify(c), c);
              advice = advice || r.advice;
            }
            emit({ type: 'tool_result', id: call.id, name: call.name, ok: r.ok, result: r.result });
            messages.push({ role: 'tool', content: wrapToolData(JSON.stringify(r.result)), toolCallId: call.id, toolName: call.name });
          }
        }

        const allowed = [...records.flatMap((r) => flattenFacts(r.name, r.result).map((f) => f.value)), ...questionValues];
        // Suggestions are not part of the answer the user reads; `checkSuggestion` vets them separately.
        const check = checkAnswer(text.replace(SUGGESTION, '').trim(), allowed, { sources: records.filter((r) => r.ok).map((r) => r.result), question: user.content, today: todayDates(this.clock.now()) });
        const { unmatched, boundary } = check;
        attempts.push({ attempt: attempt + 1, unmatched, boundary, claims: [...check.claims.urls, ...check.claims.dates, ...check.claims.images] });
        let verdict: JudgeVerdict | null = null;
        if (!check.failure) {
          // Second layer of the Advice boundary: classify the answer (and only it) before anything is shown.
          if (rounds >= limits.maxLlmCalls) throw new JudgeUnavailableError('no LLM call left for the classification');
          rounds++;
          try {
            verdict = await this.judge.classify(stripSuggestions(text), { source: 'chat', model: requestedModel, timing: { deadlineAt, idleMs: limits.idleTimeoutMs, turnMs: limits.turnTimeoutMs } });
          } catch (err) {
            attempts[attempts.length - 1].judge = { error: err instanceof JudgeUnavailableError ? err.reason : String(err) };
            throw err;
          }
          attempts[attempts.length - 1].judge = verdict;
          if (!verdict.violation) { log.log(`check conv=${conversationId} attempt=${attempt + 1} pass`); failure = null; break; }
        }
        log.warn(`check conv=${conversationId} attempt=${attempt + 1} reject unmatched=${unmatched.length} boundary=${boundary.length}${verdict ? ` judge=${verdict.kind || "violation"}` : ""}`);
        failure = verdict ? 'refused' : check.failure;
        const correction = verdict ? judgeCorrection(verdict) : (check.correction as string);
        lastUnmatched = unmatched;
        // Keep `reservedCalls` LLM calls free for the classification call: near the cap, stop regenerating.
        if (attempt < MAX_REGENERATIONS && rounds + 1 + limits.reservedCalls > limits.maxLlmCalls) break;
        if (attempt < MAX_REGENERATIONS) {
          emit({ type: 'regenerating', attempt: attempt + 1, unmatched, boundary });
          messages.push({ role: 'assistant', content: text });
          messages.push({ role: 'user', content: correction });
        }
      }

      const verification = { status: failure ?? 'passed', attempts, regenerations: attempts.length - 1, newsRejections, newsRejectionList };
      const toolsLog = records.map((r) => ({ id: r.id, name: r.name, args: r.args, thoughtSignature: r.thoughtSignature, ok: r.ok, result: r.result }));
      if (failure) {
        const facts: NumberFact[] = records.flatMap((r) => flattenFacts(r.name, r.result));
        const message = failure === 'refused' ? REFUSED_NOTICE : UNVERIFIED_NOTICE;
        void lastUnmatched;
        emit({ type: 'fallback', reason: failure, message, numbers: facts });
        const saved = await this.prisma.agentMessage.create({
          data: {
            conversationId, role: 'assistant', content: message, status: failure === 'refused' ? 'refused' : 'unverified', model,
            advice, citations: [...citations.values()] as any, numbers: facts as any,
          },
        });
        await this.logTurn(conversationId, user.content, toolsLog, null, verification, model, failure, undefined, 'chat', tokens);
        log.log(`turn end conv=${conversationId} outcome=${failure} rounds=${rounds} tools=${records.length} attempts=${attempts.length} ${Date.now() - started}ms`);
        emit({ type: 'done', messageId: saved.id, model, advice, citations: [...citations.values()], verification });
        return;
      }

      const suggestions = [...text.matchAll(SUGGESTION)].map((m) => m[1].trim()).filter(Boolean);
      const visible = stripSuggestions(text);
      for (let i = 0; i < visible.length; i += 80) emit({ type: 'text', text: visible.slice(i, i + 80) });
      const dropped: { text: string; reason: string }[] = [];
      const usedNews = records.some((r) => r.name === 'search_news');
      const usedExternal = records.some((r) => r.ok && r.name === 'read_ledger' && ['transactions', 'transfers', 'holding_changes'].includes(String(r.args.kind)));
      let pending = await this.prisma.agentMemorySuggestion.count({ where: { status: 'pending' } });
      let accepted = 0;
      for (const s of suggestions) {
        const reason = usedNews
          ? 'lượt có tin tức bên ngoài'
          : checkSuggestion(s) ?? (accepted >= MAX_SUGGESTIONS_PER_TURN ? 'quá số đề xuất tối đa mỗi lượt' : pending >= MAX_PENDING_SUGGESTIONS ? 'đã đủ đề xuất đang chờ' : null);
        if (reason) { dropped.push({ text: s, reason }); continue; }
        const row = await this.prisma.agentMemorySuggestion.create({ data: { conversationId, text: s, messageId: user.id, usedExternal } });
        accepted++; pending++;
        emit({ type: 'memory_suggestion', id: row.id, text: s, messageId: user.id, usedExternal });
      }
      const saved = await this.prisma.agentMessage.create({
        data: { conversationId, role: 'assistant', content: visible, status: 'complete', model, advice, citations: [...citations.values()] as any },
      });
      await this.logTurn(conversationId, user.content, toolsLog, visible, dropped.length ? { ...verification, droppedSuggestions: dropped } : verification, model, 'answered', undefined, 'chat', tokens);
      log.log(`turn end conv=${conversationId} outcome=answered rounds=${rounds} tools=${records.length} attempts=${attempts.length} ${Date.now() - started}ms`);
      emit({ type: 'done', messageId: saved.id, model, advice, citations: [...citations.values()], verification });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // The user's message stays; the failed answer is kept as a placeholder (with any partial text) so "Thử lại" can redo it.
      const saved = await this.prisma.agentMessage.create({
        data: { conversationId, role: 'assistant', content: err instanceof LimitError ? '' : partial, status: 'error', error: message, model },
      });
      await this.logTurn(conversationId, user.content, records, null, { status: 'error', attempts, newsRejections, newsRejectionList }, model, 'error', message, 'chat', tokens);
      log.error(`turn end conv=${conversationId} outcome=error rounds=${rounds} tools=${records.length} attempts=${attempts.length} ${Date.now() - started}ms`);
      emit({ type: 'error', message, retryable: true, messageId: saved.id, userMessageId: user.id });
    }
  }

  /** One row in the agent log; `kind: 'digest'` rows (conversationId null) record a Digest generation as one turn. */
  logTurn(conversationId: number | null, question: string, toolCalls: unknown, answer: string | null, verification: unknown, model: string | null, outcome: string, error?: string, kind: 'chat' | 'digest' = 'chat', tokens?: { inputTokens: number; outputTokens: number }) {
    return this.turnLogs.write({ kind, conversationId, question, toolCalls, answer, verification, model, outcome, error, ...tokens });
  }
}
