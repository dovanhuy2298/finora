import { MiddlewareConsumer, Module, NestModule, RequestMethod } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { HttpLoggingMiddleware, LoggingExceptionFilter } from './logging/http-logging';
import { LedgerModule } from './ledger/ledger.module';
import { HealthController } from './health.controller';
import { PrismaService } from './prisma.service';
import { PriceModule } from './price/price.module';
import { PriceSnapshotModule } from './price/price-snapshot.module';
import { LlmModule } from './llm/llm.module';
import { ImportModule } from './import/import.module';
import { AgentModule } from './agent/agent.module';
import { ClockModule } from './clock';
import { DigestModule } from './digest/digest.module';

@Module({
  imports: [ClockModule, LedgerModule, PriceModule, PriceSnapshotModule, LlmModule, ImportModule, AgentModule, DigestModule],
  controllers: [HealthController],
  providers: [PrismaService, { provide: APP_FILTER, useClass: LoggingExceptionFilter }],
  exports: [PrismaService, PriceModule, LlmModule],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(HttpLoggingMiddleware).forRoutes({ path: '*splat', method: RequestMethod.ALL });
  }
}
