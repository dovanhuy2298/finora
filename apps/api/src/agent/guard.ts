import { boundaryViolations } from './boundary';
import { ClaimContext, ClaimViolations, claimViolations } from './claims';
import { collectCounts, unmatchedFigures } from './numbers';
import { boundaryCorrection, claimCorrection, numberCorrection } from './prompt';

export interface AnswerCheck {
  unmatched: string[];
  boundary: string[];
  /** URLs, dates and markdown images the turn's evidence does not back. */
  claims: ClaimViolations;
  /** null when the text passes the number check, the claim check and the Advice boundary. */
  failure: 'unverified' | 'refused' | null;
  /** What to tell the LLM when the check failed (one message covering every problem). */
  correction: string | null;
}

/**
 * The agent's answer guards in one place: every figure must match an allowed value (or a count a tool reported), every URL
 * and absolute date must come from the turn's evidence, no markdown images, and no buy/sell advice, target price or price
 * prediction. Used by chat turns and by the Digest narrative.
 */
export function checkAnswer(text: string, allowed: number[], ctx: ClaimContext = {}): AnswerCheck {
  const counts = (ctx.sources ?? []).flatMap(collectCounts);
  const unmatched = text.trim() ? unmatchedFigures(text, allowed, counts) : ['(câu trả lời rỗng)'];
  const boundary = boundaryViolations(text);
  const claims = claimViolations(text, ctx);
  const claimList = [...claims.urls, ...claims.dates, ...claims.images];
  const failure = boundary.length ? 'refused' : unmatched.length || claimList.length ? 'unverified' : null;
  const parts = [
    boundary.length ? boundaryCorrection(boundary) : '',
    unmatched.length ? numberCorrection(unmatched) : '',
    claimList.length ? claimCorrection(claims) : '',
  ].filter(Boolean);
  return { unmatched, boundary, claims, failure, correction: parts.length ? parts.join('\n') : null };
}
