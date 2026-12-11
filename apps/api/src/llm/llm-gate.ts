import { HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import { CLOCK, Clock } from '../clock';
import { LIMIT_CODES } from '../common/error-codes';
import { envNumber } from '../common/format';

export interface LlmGateRelease {
  /** Ends the LLM turn. `refund` gives back the rate slot when no LLM call was made. */
  (refund?: boolean): void;
}

const WINDOW_MS = 60_000;

/**
 * Shared limits for every LLM turn (chat, Digest generate/regenerate, Import): one turn at a time system-wide
 * (409) and at most LLM_MAX_TURNS_PER_MINUTE turns per rolling minute (429 with the retry time). Read from env once at start.
 */
@Injectable()
export class LlmGate {
  private busy = false;
  private starts: number[] = [];
  private readonly perMinute: number;

  constructor(@Inject(CLOCK) private readonly clock: Clock) {
    this.perMinute = envNumber('LLM_MAX_TURNS_PER_MINUTE', 10, { integer: true, positive: true });
  }

  acquire(): LlmGateRelease {
    if (this.busy) {
      throw new HttpException(
        { statusCode: 409, code: LIMIT_CODES.busy, message: 'Agent đang trả lời một yêu cầu khác. Thử lại sau ít giây.' },
        HttpStatus.CONFLICT,
      );
    }
    const now = this.clock.now().getTime();
    this.starts = this.starts.filter((t) => t > now - WINDOW_MS);
    if (this.starts.length >= this.perMinute) {
      const retryAt = new Date(this.starts[0] + WINDOW_MS).toISOString();
      throw new HttpException(
        { statusCode: 429, code: LIMIT_CODES.rateLimited, message: `Đã quá ${this.perMinute} lượt mỗi phút. Thử lại sau ${retryAt}.`, retryAt },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    this.busy = true;
    this.starts.push(now);
    let released = false;
    return (refund = false) => {
      if (released) return;
      released = true;
      this.busy = false;
      if (refund) this.starts = this.starts.filter((t) => t !== now);
    };
  }
}

/** True for the gate's 409/429 and the daily budget's 429 (so callers like Digest ensure() can stay silent). */
export function isGateError(err: unknown): boolean {
  return err instanceof HttpException && [409, 429].includes(err.getStatus()) && ([LIMIT_CODES.busy, LIMIT_CODES.rateLimited, LIMIT_CODES.budgetExhausted] as string[]).includes((err.getResponse() as any)?.code);
}
