import { Module } from '@nestjs/common';
import { LedgerModule } from '../ledger/ledger.module';
import { LlmModule } from '../llm/llm.module';
import { PrismaService } from '../prisma.service';
import { ImportController } from './import.controller';
import { ImportService } from './import.service';

@Module({
  imports: [LedgerModule, LlmModule],
  controllers: [ImportController],
  providers: [PrismaService, ImportService],
})
export class ImportModule {}
