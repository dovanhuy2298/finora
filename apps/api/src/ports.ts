// Seams the test harness replaces with fakes. Real adapters arrive with the
// Price Source and LLM tickets; these are the minimal shapes the harness needs.

export const PRICE_SOURCE = Symbol('PRICE_SOURCE');
export const LLM_PROVIDER = Symbol('LLM_PROVIDER');

export interface PriceQuote {
  asset: string;
  price: number;
  currency: 'VND';
  source: string;
  /** ISO timestamp of when the source last updated this price. */
  asOf: string;
}

export interface PriceSource {
  /** Resolves a quote, or null when the source has no price. Rejects on source failure. */
  getQuote(asset: string): Promise<PriceQuote | null>;
}

export interface LlmImage {
  mimeType: string;
  /** Base64 payload, no data: prefix. */
  data: string;
}

export interface LlmToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
  /** Opaque model state (Gemini thought signature); must be sent back unchanged with the tool call. */
  thoughtSignature?: string;
}

export interface LlmMessage {
  role: 'user' | 'assistant' | 'tool';
  content: string;
  /** user messages: images the model should read (needs a vision model). */
  images?: LlmImage[];
  /** assistant messages: tool calls the model made in this turn. */
  toolCalls?: LlmToolCall[];
  /** tool messages: which call this result answers. */
  toolCallId?: string;
  toolName?: string;
}

export interface LlmToolDef {
  name: string;
  description: string;
  /** JSON Schema of the arguments. */
  parameters: Record<string, unknown>;
}

export interface LlmRequest {
  messages: LlmMessage[];
  system?: string;
  tools?: LlmToolDef[];
  /**
   * 'agent' (default) uses a model from LLM_AGENT_MODELS; 'extract' uses LLM_EXTRACT_MODEL; 'judge' (the Advice
   * classification) uses LLM_JUDGE_MODEL, or the agent model when that is not set.
   */
  role?: 'agent' | 'extract' | 'judge';
  /** Agent role (and judge role without LLM_JUDGE_MODEL): one of the LLM_AGENT_MODELS entries ("provider:model"); defaults to the first. */
  model?: string;
  /** Sampling temperature; omitted = the provider default. */
  temperature?: number;
  /** Ask the model for a thinking summary (shown live only, never stored). Only providers that support it (Gemini) honour it. */
  thinking?: boolean;
}

export interface LlmUsage {
  input: number;
  output: number;
}

export type LlmEvent =
  | { type: 'text'; text: string }
  | { type: 'thinking'; text: string }
  | { type: 'tool_call'; name: string; args: Record<string, unknown>; id?: string; thoughtSignature?: string }
  | { type: 'done'; model?: string; /** Tokens this call used, when the provider reports them. */ usage?: LlmUsage };

export interface LlmProvider {
  stream(request: LlmRequest): AsyncIterable<LlmEvent>;
}
