import { Module } from '@nestjs/common';
import { LLM_PROVIDER, LlmProvider } from '../ports';
import { LlmConfig, parseLlmConfig } from './config';
import { PrismaService } from '../prisma.service';
import { LlmBudget, LlmBudgetController } from './llm-budget';
import { LlmGate } from './llm-gate';
import { PiLlmProvider } from './pi-provider';

export const LLM_CONFIG = Symbol('LLM_CONFIG');

const unconfiguredLlm: LlmProvider = {
  // eslint-disable-next-line require-yield
  async *stream() {
    throw new Error('LLM provider is not configured (set LLM_AGENT_MODELS and LLM_EXTRACT_MODEL)');
  },
};

/** The only module that talks to an LLM library (pi-ai today; swappable behind LLM_PROVIDER). */
@Module({
  controllers: [LlmBudgetController],
  providers: [
    LlmGate,
    LlmBudget,
    PrismaService,
    // Validated when the module is built, so a wrong role config stops the api from starting.
    { provide: LLM_CONFIG, useFactory: (): LlmConfig | null => parseLlmConfig(process.env) },
    {
      provide: LLM_PROVIDER,
      inject: [LLM_CONFIG],
      useFactory: (config: LlmConfig | null): LlmProvider =>
        config ? new PiLlmProvider(config) : unconfiguredLlm,
    },
  ],
  exports: [LLM_PROVIDER, LLM_CONFIG, LlmGate, LlmBudget],
})
export class LlmModule {}
