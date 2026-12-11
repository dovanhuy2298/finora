import { Module } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { AccountsController, CategoriesController, TransactionsController, TransfersController, HoldingChangesController, PortfolioController } from './ledger.controller';
import { PriceModule } from '../price/price.module';
import { LedgerService } from './ledger.service';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

@Module({
  imports: [PriceModule],
  controllers: [AccountsController, CategoriesController, TransactionsController, TransfersController, HoldingChangesController, PortfolioController, ReportsController],
  providers: [PrismaService, LedgerService, ReportsService],
  exports: [LedgerService, ReportsService],
})
export class LedgerModule {}
