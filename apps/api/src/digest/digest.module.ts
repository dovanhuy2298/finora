import { Module } from '@nestjs/common';
import { AgentModule } from '../agent/agent.module';
import { LedgerModule } from '../ledger/ledger.module';
import { LlmModule } from '../llm/llm.module';
import { PrismaService } from '../prisma.service';
import { DigestController } from './digest.controller';
import { DigestService } from './digest.service';

@Module({
  imports: [LedgerModule, AgentModule, LlmModule],
  controllers: [DigestController],
  providers: [PrismaService, DigestService],
})
export class DigestModule {}
