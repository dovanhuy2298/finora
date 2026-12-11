// LLM role configuration from env. Pure: parses and validates, no I/O.
// Format: LLM_AGENT_MODELS="provider:model,provider:model" (first = default),
// LLM_EXTRACT_MODEL="provider:model", optional LLM_JUDGE_MODEL="provider:model" (Advice classifier). Providers: anthropic, openai, gemini, openai-compatible.

export type ProviderName = 'anthropic' | 'openai' | 'gemini' | 'openai-compatible';

export interface ModelSpec {
  /** Canonical "provider:model" string, as listed in the env and sent by the client. */
  spec: string;
  provider: ProviderName;
  model: string;
  apiKey?: string;
  baseUrl?: string;
  tools: boolean;
  vision: boolean;
}

export interface LlmConfig {
  agentModels: ModelSpec[];
  extractModel: ModelSpec;
  /** LLM_JUDGE_MODEL; null = the judge uses the agent model of the turn. */
  judgeModel: ModelSpec | null;
}

const KEY_ENV: Record<ProviderName, string> = {
  anthropic: 'ANTHROPIC_API_KEY',
  openai: 'OPENAI_API_KEY',
  gemini: 'GEMINI_API_KEY',
  'openai-compatible': 'OPENAI_COMPATIBLE_API_KEY',
};

type Env = Record<string, string | undefined>;

const isTrue = (v: string | undefined) => v?.trim().toLowerCase() === 'true';

function parseSpec(raw: string, role: string, env: Env): ModelSpec {
  const spec = raw.trim();
  const idx = spec.indexOf(':');
  const provider = spec.slice(0, idx) as ProviderName;
  const model = spec.slice(idx + 1);
  if (idx <= 0 || !model) throw new Error(`${role}: "${spec}" must look like provider:model`);
  if (!(provider in KEY_ENV)) {
    throw new Error(`${role}: unknown provider "${provider}" in "${spec}"`);
  }
  if (provider === 'openai-compatible') {
    const baseUrl = env.OPENAI_COMPATIBLE_BASE_URL?.trim();
    if (!baseUrl) throw new Error(`${role}: ${spec} needs OPENAI_COMPATIBLE_BASE_URL`);
    return {
      spec,
      provider,
      model,
      baseUrl,
      apiKey: env.OPENAI_COMPATIBLE_API_KEY?.trim() || undefined,
      tools: isTrue(env.OPENAI_COMPATIBLE_TOOLS),
      vision: isTrue(env.OPENAI_COMPATIBLE_VISION),
    };
  }
  const apiKey = env[KEY_ENV[provider]]?.trim();
  if (!apiKey) throw new Error(`${role}: ${spec} needs ${KEY_ENV[provider]}`);
  return { spec, provider, model, apiKey, tools: true, vision: true };
}

/** Returns null when neither role is configured (the agent is then unavailable). Throws on any wrong config. */
export function parseLlmConfig(env: Env): LlmConfig | null {
  const agentRaw = env.LLM_AGENT_MODELS?.trim();
  const extractRaw = env.LLM_EXTRACT_MODEL?.trim();
  if (!agentRaw && !extractRaw) return null;
  if (!agentRaw) throw new Error('LLM_AGENT_MODELS is required when LLM_EXTRACT_MODEL is set');
  if (!extractRaw) throw new Error('LLM_EXTRACT_MODEL is required when LLM_AGENT_MODELS is set');

  const agentModels = agentRaw
    .split(',')
    .filter((s) => s.trim())
    .map((s) => parseSpec(s, 'LLM_AGENT_MODELS', env));
  if (agentModels.length === 0) throw new Error('LLM_AGENT_MODELS lists no model');
  for (const m of agentModels) {
    if (!m.tools) throw new Error(`LLM_AGENT_MODELS: ${m.spec} lacks the tools capability`);
  }
  const extractModel = parseSpec(extractRaw, 'LLM_EXTRACT_MODEL', env);
  if (!extractModel.vision) {
    throw new Error(`LLM_EXTRACT_MODEL: ${extractModel.spec} lacks the vision capability`);
  }
  const judgeRaw = env.LLM_JUDGE_MODEL?.trim();
  const judgeModel = judgeRaw ? parseSpec(judgeRaw, 'LLM_JUDGE_MODEL', env) : null; // no tools or vision needed
  return { agentModels, extractModel, judgeModel };
}
