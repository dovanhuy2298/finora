import { startApp } from './harness/app';

const keys = { ANTHROPIC_API_KEY: 'k-a', GEMINI_API_KEY: 'k-g', OPENAI_API_KEY: 'k-o' };

describe('LLM role configuration at startup', () => {
  it('boots with a valid agent list and vision extract model', async () => {
    const app = await startApp({
      llmEnv: {
        ...keys,
        LLM_AGENT_MODELS: 'anthropic:claude-sonnet-4-5,openai:gpt-4.1',
        LLM_EXTRACT_MODEL: 'gemini:gemini-2.5-flash',
      },
    });
    await app.close();
  });

  it('boots when no LLM role is configured (agent is simply unavailable)', async () => {
    const app = await startApp({ llmEnv: {} });
    await app.close();
  });

  it('refuses to boot when an agent model lacks the tools capability', async () => {
    await expect(
      startApp({
        llmEnv: {
          LLM_AGENT_MODELS: 'openai-compatible:my-model',
          LLM_EXTRACT_MODEL: 'openai-compatible:my-model',
          OPENAI_COMPATIBLE_BASE_URL: 'http://localhost:1/v1',
          OPENAI_COMPATIBLE_VISION: 'true',
        },
      }),
    ).rejects.toThrow(/LLM_AGENT_MODELS.*openai-compatible:my-model.*tools/);
  });

  it('refuses to boot when the extract model lacks the vision capability', async () => {
    await expect(
      startApp({
        llmEnv: {
          LLM_AGENT_MODELS: 'openai-compatible:my-model',
          LLM_EXTRACT_MODEL: 'openai-compatible:my-model',
          OPENAI_COMPATIBLE_BASE_URL: 'http://localhost:1/v1',
          OPENAI_COMPATIBLE_TOOLS: 'true',
        },
      }),
    ).rejects.toThrow(/LLM_EXTRACT_MODEL.*vision/);
  });

  it('refuses to boot when the provider key or base URL is missing', async () => {
    await expect(
      startApp({ llmEnv: { LLM_AGENT_MODELS: 'anthropic:claude-sonnet-4-5', LLM_EXTRACT_MODEL: 'anthropic:claude-sonnet-4-5' } }),
    ).rejects.toThrow(/ANTHROPIC_API_KEY/);
    await expect(
      startApp({
        llmEnv: {
          LLM_AGENT_MODELS: 'openai-compatible:m',
          LLM_EXTRACT_MODEL: 'openai-compatible:m',
          OPENAI_COMPATIBLE_TOOLS: 'true',
          OPENAI_COMPATIBLE_VISION: 'true',
        },
      }),
    ).rejects.toThrow(/OPENAI_COMPATIBLE_BASE_URL/);
  });

  it('refuses to boot on an unknown provider or a half-configured pair of roles', async () => {
    await expect(
      startApp({ llmEnv: { ...keys, LLM_AGENT_MODELS: 'bogus:x', LLM_EXTRACT_MODEL: 'anthropic:y' } }),
    ).rejects.toThrow(/unknown provider "bogus"/);
    await expect(
      startApp({ llmEnv: { ...keys, LLM_AGENT_MODELS: 'anthropic:y' } }),
    ).rejects.toThrow(/LLM_EXTRACT_MODEL/);
  });
});
