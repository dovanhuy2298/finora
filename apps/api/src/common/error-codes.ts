/** Machine codes of the limit errors the api returns in `{ code }` (the web maps them to Vietnamese notices). */
export const LIMIT_CODES = {
  busy: 'agent_busy',
  rateLimited: 'rate_limited',
  budgetExhausted: 'daily_budget_exhausted',
  regenerationLimit: 'regeneration_limit',
} as const;
export type LimitCode = (typeof LIMIT_CODES)[keyof typeof LIMIT_CODES];
