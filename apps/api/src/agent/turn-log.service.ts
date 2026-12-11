import { BadRequestException, Inject, Injectable, Logger, NotFoundException, OnApplicationBootstrap } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CLOCK, Clock } from '../clock';
import { envNumber, VN_TIMEZONE } from '../common/format';
import { PrismaService } from '../prisma.service';
import { redactDeep, redactText } from './redact';

// Nhật ký lượt (Agent turn log): a local diagnostic tool for one user, not an audit store (spec: finora-agent-guardrails, grilling 09).
// Written redacted and cut; tool results are never kept (only name, args, result size, ok); old rows are deleted automatically.

const DAY_MS = 86_400_000;
const log = new Logger('TurnLog');

/** Days a row is kept; 0 = never deleted automatically. */
export const turnLogRetentionDays = () => envNumber('AGENT_TURN_LOG_RETENTION_DAYS', 30, { integer: true });
const maxRows = () => envNumber('AGENT_TURN_LOG_MAX_ROWS', 2000, { integer: true, positive: true });
const maxFieldChars = () => envNumber('AGENT_TURN_LOG_FIELD_MAX_CHARS', 8000, { integer: true, positive: true });

const DEFAULT_PAGE = 50;
const MAX_PAGE = 200;

export interface TurnLogEntry {
  kind?: 'chat' | 'digest';
  conversationId: number | null;
  question: string;
  toolCalls: unknown;
  answer: string | null;
  verification: unknown;
  model: string | null;
  outcome: string;
  error?: string;
  inputTokens?: number;
  outputTokens?: number;
}

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);

/** What of a tool call is logged: name, arguments, size of the result and whether it failed. */
function toolSummary(toolCalls: unknown) {
  if (!Array.isArray(toolCalls)) return [];
  return toolCalls.map((c: any) => ({
    ...(c.id !== undefined && { id: c.id }),
    name: c.name,
    args: redactDeep(c.args ?? {}),
    ...(c.thoughtSignature && { thoughtSignature: c.thoughtSignature }),
    ok: c.ok !== false,
    resultChars: c.result === undefined ? 0 : JSON.stringify(c.result).length,
  }));
}

@Injectable()
export class TurnLogService implements OnApplicationBootstrap {
  constructor(private readonly prisma: PrismaService, @Inject(CLOCK) private readonly clock: Clock) {}

  async onApplicationBootstrap() {
    await this.purgeExpired();
  }

  /** Once a day at 00:00 Vietnam time. */
  @Cron('0 0 * * *', { timeZone: VN_TIMEZONE })
  async daily() {
    await this.purgeExpired();
  }

  async write(e: TurnLogEntry) {
    const max = maxFieldChars();
    const text = (t: string) => cut(redactText(t), max);
    const row = await this.prisma.agentTurnLog.create({
      data: {
        kind: e.kind ?? 'chat',
        conversationId: e.conversationId,
        question: text(e.question),
        toolCalls: toolSummary(e.toolCalls) as any,
        answer: e.answer === null ? null : text(e.answer),
        verification: redactDeep(e.verification ?? {}) as any,
        model: e.model,
        outcome: e.outcome,
        error: e.error === undefined ? undefined : text(e.error),
        inputTokens: Math.round(e.inputTokens ?? 0),
        outputTokens: Math.round(e.outputTokens ?? 0),
        createdAt: this.clock.now(),
      },
    });
    await this.enforceMaxRows();
    return row;
  }

  /** Deletes rows older than the retention period (also Digest rows). Returns how many went. */
  async purgeExpired(): Promise<number> {
    const days = turnLogRetentionDays();
    if (days <= 0) return 0;
    try {
      const { count } = await this.prisma.agentTurnLog.deleteMany({ where: { createdAt: { lt: new Date(this.clock.now().getTime() - days * DAY_MS) } } });
      if (count) log.log(`purged ${count} turn log rows older than ${days} days`);
      return count;
    } catch (err) {
      log.warn(`purge failed: ${err instanceof Error ? err.message : String(err)}`);
      return 0;
    }
  }

  /** Keeps at most `maxRows()` rows: the oldest go first. */
  private async enforceMaxRows() {
    const keep = maxRows();
    const edge = await this.prisma.agentTurnLog.findFirst({ orderBy: { id: 'desc' }, skip: keep, select: { id: true } });
    if (edge) await this.prisma.agentTurnLog.deleteMany({ where: { id: { lte: edge.id } } });
  }

  async list(q: { conversationId?: number; kind?: string; limit?: string; offset?: string }) {
    const kind = this.kind(q.kind);
    const limit = Math.min(MAX_PAGE, positiveInt(q.limit, DEFAULT_PAGE));
    const offset = nonNegativeInt(q.offset);
    const where = { ...(q.conversationId ? { conversationId: q.conversationId } : {}), ...(kind ? { kind } : {}) };
    const [items, total] = await Promise.all([
      this.prisma.agentTurnLog.findMany({ where, orderBy: { id: 'desc' }, take: limit, skip: offset }),
      this.prisma.agentTurnLog.count({ where }),
    ]);
    return { items, total, limit, offset, retentionDays: turnLogRetentionDays(), maxRows: maxRows() };
  }

  async remove(id: number) {
    const { count } = await this.prisma.agentTurnLog.deleteMany({ where: { id } });
    if (!count) throw new NotFoundException('turn log row not found');
  }

  async clear(kind?: string) {
    const k = this.kind(kind);
    const { count } = await this.prisma.agentTurnLog.deleteMany({ where: k ? { kind: k } : {} });
    return { deleted: count };
  }

  private kind(kind?: string) {
    if (kind === undefined || kind === '') return undefined;
    if (kind !== 'chat' && kind !== 'digest') throw new BadRequestException('kind must be chat or digest');
    return kind;
  }
}

function positiveInt(raw: string | undefined, fallback: number) {
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) throw new BadRequestException('limit must be a positive integer');
  return n;
}

function nonNegativeInt(raw: string | undefined) {
  if (raw === undefined || raw === '') return 0;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw new BadRequestException('offset must be a non-negative integer');
  return n;
}
