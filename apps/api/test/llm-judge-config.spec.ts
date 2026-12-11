import { LlmConfig } from '../src/llm/config';
import { PiLlmProvider } from '../src/llm/pi-provider';
import { LlmEvent, LlmRequest } from '../src/ports';
import { startApp } from './harness/app';

const keys = { ANTHROPIC_API_KEY: 'k-a', GEMINI_API_KEY: 'k-g', OPENAI_API_KEY: 'k-o' };
const base = { ...keys, LLM_AGENT_MODELS: 'anthropic:claude-sonnet-4-5', LLM_EXTRACT_MODEL: 'gemini:gemini-2.5-flash' };

describe('LLM_JUDGE_MODEL role configuration', () => {
  it('boots with a judge model that needs neither tools nor vision', async () => {
    const app = await startApp({
      llmEnv: { ...base, LLM_JUDGE_MODEL: 'openai-compatible:small', OPENAI_COMPATIBLE_BASE_URL: 'http://localhost:1/v1' },
    });
    await app.close();
  });

  it('boots without it (the judge then uses the agent model)', async () => {
    const app = await startApp({ llmEnv: base });
    await app.close();
  });

  it('refuses to boot on a wrong judge model', async () => {
    await expect(startApp({ llmEnv: { ...base, LLM_JUDGE_MODEL: 'bogus:x' } })).rejects.toThrow(/LLM_JUDGE_MODEL.*unknown provider "bogus"/);
    await expect(startApp({ llmEnv: { ...base, OPENAI_API_KEY: '', LLM_JUDGE_MODEL: 'openai:gpt-4.1-mini' } })).rejects.toThrow(/LLM_JUDGE_MODEL.*OPENAI_API_KEY/);
  });
});

const spec = (model: string) => ({ spec: `gemini:${model}`, provider: 'gemini', model, apiKey: 'k' });

function recordingPi() {
  const calls: { model: any; options: any }[] = [];
  return {
    calls,
    pi: {
      async *streamSimple(model: any, _context: unknown, options: any) {
        calls.push({ model, options });
        yield { type: 'text_delta', delta: '{}' };
        yield { type: 'done' };
      },
    },
  };
}

async function run(provider: PiLlmProvider, request: LlmRequest): Promise<LlmEvent[]> {
  const out: LlmEvent[] = [];
  for await (const e of provider.stream(request)) out.push(e);
  return out;
}

describe('PiLlmProvider judge role', () => {
  const config = (judge: unknown) => ({ agentModels: [spec('agent-1'), spec('agent-2')], extractModel: spec('extract'), judgeModel: judge }) as unknown as LlmConfig;

  it('uses LLM_JUDGE_MODEL when set and passes the temperature on', async () => {
    const f = recordingPi();
    await run(new PiLlmProvider(config(spec('judge')), async () => f.pi), { role: 'judge', model: 'gemini:agent-2', temperature: 0, messages: [{ role: 'user', content: 'x' }] });
    expect(f.calls[0].model.id).toBe('judge');
    expect(f.calls[0].options.temperature).toBe(0);
  });

  it('falls back to the agent model the turn uses when no judge model is set', async () => {
    const f = recordingPi();
    const provider = new PiLlmProvider(config(null), async () => f.pi);
    await run(provider, { role: 'judge', model: 'gemini:agent-2', messages: [{ role: 'user', content: 'x' }] });
    await run(provider, { role: 'judge', messages: [{ role: 'user', content: 'x' }] });
    expect(f.calls.map((c) => c.model.id)).toEqual(['agent-2', 'agent-1']);
  });
});
