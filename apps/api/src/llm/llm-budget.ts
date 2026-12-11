import { Controller, Get, HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import { CLOCK, Clock } from '../clock';
import { LIMIT_CODES } from '../common/error-codes';
import { envNumber, VN_OFFSET_MS } from '../common/format';
import { LlmUsage } from '../ports';
import { PrismaService } from '../prisma.service';

const DAY_MS = 86_400_000;
const WARNING_RATIO = 0.8;

/** The Vietnam calendar day (UTC+7, no DST) of an instant, as YYYY-MM-DD. */
export const vnDay = (d: Date) => new Date(d.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10);

/** The next 00:00 Vietnam time after `d`, as an ISO instant: when a daily limit resets. */
export const nextVnMidnight = (d: Date) => new Date(Math.floor((d.getTime() + VN_OFFSET_MS) / DAY_MS) * DAY_MS + DAY_MS - VN_OFFSET_MS).toISOString();

export interface BudgetStatus {
  day: string;
  used: number;
  /** null when LLM_DAILY_TOKEN_LIMIT is not set (the budget is off). */
  limit: number | null;
  /** Used 80% or more of the limit (and the budget is on). */
  warning: boolean;
  /** Used 100% or more: new LLM turns are refused until `resetsAt`. */
  blocked: boolean;
  resetsAt: string;
}

/**
 * Daily token budget shared by chat, Digest and Import. Every LLM call that reports usage is logged in "LlmUsage";
 * the day is the Vietnam calendar day. The limit comes from LLM_DAILY_TOKEN_LIMIT (unset or not a positive integer = off).
 */
@Injectable()
export class LlmBudget {
  constructor(private readonly prisma: PrismaService, @Inject(CLOCK) private readonly clock: Clock) {}

  private limit(): number | null {
    const n = envNumber('LLM_DAILY_TOKEN_LIMIT', 0, { integer: true, positive: true });
    return n > 0 ? n : null;
  }

  async status(): Promise<BudgetStatus> {
    const now = this.clock.now();
    const day = vnDay(now);
    const rows = await this.prisma.$queryRaw<{ total: bigint | null }[]>`
      SELECT SUM("inputTokens" + "outputTokens") AS total FROM "LlmUsage" WHERE "day" = ${day}`;
    const used = Number(rows[0]?.total ?? 0);
    const limit = this.limit();
    return {
      day,
      used,
      limit,
      warning: limit !== null && used >= limit * WARNING_RATIO,
      blocked: limit !== null && used >= limit,
      resetsAt: nextVnMidnight(now),
    };
  }

  /** Throws 429 when the day's budget is used up. Call before taking the gate, so a refused turn uses no rate slot. */
  async assertAvailable(): Promise<void> {
    const s = await this.status();
    if (!s.blocked) return;
    throw new HttpException(
      {
        statusCode: 429,
        code: LIMIT_CODES.budgetExhausted,
        message: `Đã hết ngân sách token hôm nay (${s.used}/${s.limit}). Dùng lại được sau ${s.resetsAt} (00:00 giờ Việt Nam).`,
        retryAt: s.resetsAt,
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }

  /** Logs the tokens of one LLM call. A call without reported usage adds nothing. */
  async record(source: 'chat' | 'digest' | 'import', usage: LlmUsage | undefined, model?: string | null): Promise<void> {
    if (!usage) return;
    const day = vnDay(this.clock.now());
    await this.prisma.$executeRaw`
      INSERT INTO "LlmUsage" ("day", "source", "model", "inputTokens", "outputTokens")
      VALUES (${day}, ${source}, ${model ?? null}, ${Math.round(usage.input)}, ${Math.round(usage.output)})`;
  }
}

@Controller('llm')
export class LlmBudgetController {
  constructor(private readonly budget: LlmBudget) {}

  /** Token budget of today (Vietnam time): used, limit, 80% warning, 100% blocked. */
  @Get('budget') status() { return this.budget.status(); }
}
