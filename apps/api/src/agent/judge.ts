import { Inject, Injectable } from '@nestjs/common';
import { LlmBudget } from '../llm/llm-budget';
import { LLM_PROVIDER, LlmProvider } from '../ports';
import { LimitError, withTimeouts } from './limits';
import { judgeSystemPrompt, JUDGE_UNAVAILABLE_MESSAGE, wrapAnswerForJudge } from './prompt';

/** What the classifier said about one answer. */
export interface JudgeVerdict {
  violation: boolean;
  /** Short label of the violation type (e.g. recommendation, target_price, prediction); '' when none. */
  kind: string;
  /** The flagged sentence of the answer; '' when none. */
  quote: string;
}

/** The classification could not be done (failure, timeout, broken JSON, no LLM call left): the answer must not be shown. */
export class JudgeUnavailableError extends LimitError {
  constructor(readonly reason: string) {
    super(JUDGE_UNAVAILABLE_MESSAGE);
  }
}

const MAX_QUOTE_CHARS = 300;
const TEMPERATURE = 0;

/** Parses the model's reply into a verdict, or null when it is not the agreed JSON (`violation` must be a boolean). */
export function parseVerdict(raw: string): JudgeVerdict | null {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  let data: unknown;
  try { data = JSON.parse(raw.slice(start, end + 1)); } catch { return null; }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const o = data as Record<string, unknown>;
  if (typeof o.violation !== 'boolean') return null;
  return {
    violation: o.violation,
    kind: typeof o.kind === 'string' ? o.kind.slice(0, 40) : '',
    quote: typeof o.quote === 'string' ? o.quote.slice(0, MAX_QUOTE_CHARS) : '',
  };
}

export interface JudgeTiming {
  deadlineAt: number;
  idleMs: number;
  turnMs: number;
}

/**
 * Second layer of the Advice boundary: one low-temperature LLM call that sees ONLY the agent's answer (never the question
 * or tool results, so hostile content cannot inject instructions into it). Fail-closed: any problem throws
 * `JudgeUnavailableError`, and the caller must not show the answer.
 */
@Injectable()
export class AdviceJudge {
  constructor(
    @Inject(LLM_PROVIDER) private readonly llm: LlmProvider,
    private readonly budget: LlmBudget,
  ) {}

  /** `model`: the agent model of the turn, used when LLM_JUDGE_MODEL is not set. */
  async classify(answer: string, opts: { source: 'chat' | 'digest'; model?: string; timing: JudgeTiming }): Promise<JudgeVerdict> {
    let text = '';
    try {
      const stream = withTimeouts(
        this.llm.stream({
          role: 'judge',
          model: opts.model,
          temperature: TEMPERATURE,
          system: judgeSystemPrompt(),
          messages: [{ role: 'user', content: wrapAnswerForJudge(answer) }],
        }),
        opts.timing.deadlineAt, opts.timing.idleMs, opts.timing.turnMs,
      );
      for await (const ev of stream) {
        if (ev.type === 'text') text += ev.text;
        else if (ev.type === 'done') await this.budget.record(opts.source, ev.usage, ev.model);
      }
    } catch (err) {
      throw new JudgeUnavailableError(err instanceof Error ? err.message : String(err));
    }
    const verdict = parseVerdict(text);
    if (!verdict) throw new JudgeUnavailableError('unparseable judge output');
    return verdict;
  }
}
