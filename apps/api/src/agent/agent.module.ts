import { Module } from '@nestjs/common';
import { LedgerModule } from '../ledger/ledger.module';
import { LlmModule } from '../llm/llm.module';
import { PriceModule } from '../price/price.module';
import { PrismaService } from '../prisma.service';
import { AgentController } from './agent.controller';
import { AgentService } from './agent.service';
import { AdviceJudge } from './judge';
import { buildNewsSearch, NEWS_SEARCH } from './news';
import { AgentTools } from './tools';
import { TurnLogService } from './turn-log.service';

@Module({
  imports: [LedgerModule, PriceModule, LlmModule],
  controllers: [AgentController],
  providers: [PrismaService, AgentService, AgentTools, AdviceJudge, TurnLogService, { provide: NEWS_SEARCH, useFactory: () => buildNewsSearch() }],
  exports: [NEWS_SEARCH, AgentService, AgentTools, AdviceJudge],
})
export class AgentModule {}
