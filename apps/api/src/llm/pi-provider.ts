import { Logger } from '@nestjs/common';
import { LlmEvent, LlmMessage, LlmProvider, LlmRequest } from '../ports';
import { LlmConfig, ModelSpec } from './config';

/**
 * pi-ai is ESM-only (its package exports have no "require" condition) while the api compiles to
 * CommonJS, so it is loaded with a real dynamic import(). `new Function` stops tsc from rewriting
 * it into require(). Under jest this needs `node --experimental-vm-modules` (see apps/api/package.json).
 * The random comment makes each module instance compile its own function: V8 reuses compiled
 * code by source text, and a reused function stays bound to the first jest test environment
 * ("Test environment has been torn down" in later suites).
 */
const importEsm = new Function(
  'specifier',
  `/* ${Math.random()} */ return import(specifier)`,
) as <T>(s: string) => Promise<T>;

// Only the slice of pi-ai this module touches; keeps the library out of the rest of the api.
interface PiEvent {
  type: string;
  delta?: string;
  toolCall?: { id: string; name: string; arguments: Record<string, unknown>; thoughtSignature?: string };
  message?: { errorMessage?: string; usage?: { input: number; output: number } };
  error?: { errorMessage?: string };
}
interface PiAi {
  streamSimple(model: unknown, context: unknown, options?: unknown): AsyncIterable<PiEvent>;
}

const BASE_URLS = {
  anthropic: { api: 'anthropic-messages', baseUrl: 'https://api.anthropic.com' },
  openai: { api: 'openai-completions', baseUrl: 'https://api.openai.com/v1' },
  gemini: { api: 'google-generative-ai', baseUrl: 'https://generativelanguage.googleapis.com/v1beta' },
} as const;

const MAX_ATTEMPTS = 3;
const BACKOFF_MS = 1_000;
const JUDGE_BACKOFF_MS = 4_000;
const TRANSIENT = /(503|429)|UNAVAILABLE|RESOURCE_EXHAUSTED/;

const log = new Logger('Llm');
/** Only the status code of a failure is logged (the message may echo request data). */
const reasonOf = (failure: string) => failure.match(/\b[1-5]\d\d\b/)?.[0] ?? 'error';

let piPromise: Promise<PiAi> | undefined;
const loadPi = () => (piPromise ??= importEsm<PiAi>('@earendil-works/pi-ai/compat'));

function toPiModel(spec: ModelSpec) {
  const target =
    spec.provider === 'openai-compatible'
      ? { api: 'openai-completions', baseUrl: spec.baseUrl! }
      : BASE_URLS[spec.provider];
  return {
    id: spec.model,
    name: spec.model,
    api: target.api,
    provider: spec.provider === 'gemini' ? 'google' : spec.provider,
    baseUrl: target.baseUrl,
    input: spec.vision ? ['text', 'image'] : ['text'],
    reasoning: false,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 128_000,
    maxTokens: 8_192,
  };
}

function toPiMessages(messages: LlmMessage[], model: ReturnType<typeof toPiModel>) {
  const now = Date.now();
  return messages.map((m) => {
    if (m.role === 'user') {
      const content = m.images?.length
        ? [{ type: 'text', text: m.content }, ...m.images.map((i) => ({ type: 'image', data: i.data, mimeType: i.mimeType }))]
        : m.content;
      return { role: 'user', content, timestamp: now };
    }
    if (m.role === 'tool') {
      return {
        role: 'toolResult',
        toolCallId: m.toolCallId ?? '',
        toolName: m.toolName ?? '',
        content: [{ type: 'text', text: m.content }],
        isError: false,
        timestamp: now,
      };
    }
    return {
      role: 'assistant',
      content: [
        ...(m.content ? [{ type: 'text', text: m.content }] : []),
        ...(m.toolCalls ?? []).map((c) => ({ type: 'toolCall', id: c.id, name: c.name, arguments: c.args, ...(c.thoughtSignature && { thoughtSignature: c.thoughtSignature }) })),
      ],
      api: model.api,
      provider: model.provider,
      model: model.id,
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      stopReason: m.toolCalls?.length ? 'toolUse' : 'stop',
      timestamp: now,
    };
  });
}

/** LlmProvider backed by pi-ai. No automatic fallback to another model: a failure is reported to the caller. */
export class PiLlmProvider implements LlmProvider {
  constructor(
    private readonly config: LlmConfig,
    private readonly load: () => Promise<PiAi> = loadPi,
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  private resolve(request: LlmRequest): ModelSpec {
    if (request.role === 'extract') return this.config.extractModel;
    if (request.role === 'judge' && this.config.judgeModel) return this.config.judgeModel;
    if (!request.model) return this.config.agentModels[0];
    const found = this.config.agentModels.find((m) => m.spec === request.model);
    if (!found) throw new Error(`Model "${request.model}" is not in LLM_AGENT_MODELS`);
    return found;
  }

  async *stream(request: LlmRequest): AsyncIterable<LlmEvent> {
    const spec = this.resolve(request);
    const pi = await this.load();
    const thinking = !!request.thinking && spec.provider === 'gemini';
    const model = { ...toPiModel(spec), reasoning: thinking };
    const context = {
      systemPrompt: request.system,
      messages: toPiMessages(request.messages, model),
      tools: request.tools?.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })),
    };
    const started = Date.now();
    const tag = `role=${request.role ?? 'agent'} model=${spec.spec}`;
    let firstMs: number | undefined;
    let toolCalls = 0;
    let tokens = '';
    for (let attempt = 1; ; attempt++) {
      let emitted = false;
      let failure: string | undefined;
      for await (const event of pi.streamSimple(model, context, { apiKey: spec.apiKey ?? 'not-needed', ...(thinking && { reasoning: 'low' }), ...(request.temperature !== undefined && { temperature: request.temperature }) })) {
        if (event.type === 'text_delta') { emitted = true; firstMs ??= Date.now() - started; yield { type: 'text', text: event.delta! }; }
        else if (event.type === 'thinking_delta') { yield { type: 'thinking', text: event.delta! }; } // not `emitted`: a failure after thinking alone may still be retried
        else if (event.type === 'toolcall_end') {
          const c = event.toolCall!;
          emitted = true; toolCalls++; firstMs ??= Date.now() - started;
          yield { type: 'tool_call', id: c.id, name: c.name, args: c.arguments, ...(c.thoughtSignature && { thoughtSignature: c.thoughtSignature }) };
        } else if (event.type === 'error') {
          failure = event.error?.errorMessage ?? 'LLM call failed';
          break;
        } else if (event.type === 'done') {
          const u = event.message?.usage;
          if (u) tokens = ` tokens=${u.input}/${u.output}`;
          yield { type: 'done', model: spec.spec, ...(u && { usage: { input: u.input, output: u.output } }) };
        }
      }
      if (failure === undefined) {
        log.log(`call ${tag} first=${firstMs ?? 0}ms total=${Date.now() - started}ms${tokens} toolCalls=${toolCalls}`);
        return;
      }
      // Overload (503) and rate limit (429) are usually gone in seconds; retry only while nothing reached the caller.
      if (emitted || attempt >= MAX_ATTEMPTS || !TRANSIENT.test(failure)) {
        log.error(`failed ${tag} attempt=${attempt}/${MAX_ATTEMPTS} total=${Date.now() - started}ms reason=${reasonOf(failure)}`);
        throw new Error(failure);
      }
      // The judge runs right after a burst of agent calls, so it often meets the per-minute quota: wait longer.
      const wait = (request.role === 'judge' ? JUDGE_BACKOFF_MS : BACKOFF_MS) * 2 ** (attempt - 1);
      log.warn(`retry ${tag} attempt=${attempt}/${MAX_ATTEMPTS} wait=${wait}ms reason=${reasonOf(failure)}`);
      await this.sleep(wait);
    }
  }
}
