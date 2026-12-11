import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import { LedgerService } from './ledger.service';

@Controller('accounts')
export class AccountsController {
  constructor(private readonly ledger: LedgerService) {}
  @Post() create(@Body() body: any) { return this.ledger.createAccount(body ?? {}); }
  @Get() list() { return this.ledger.listAccounts(); }
  @Get(':id') get(@Param('id', ParseIntPipe) id: number) { return this.ledger.getAccount(id); }
  @Post(':id/balance-adjustments')
  adjust(@Param('id', ParseIntPipe) id: number, @Body() body: any) { return this.ledger.adjustBalance(id, body ?? {}); }
}

@Controller('categories')
export class CategoriesController {
  constructor(private readonly ledger: LedgerService) {}
  @Get() list() { return this.ledger.listCategories(); }
  @Post() create(@Body() body: any) { return this.ledger.createCategory(body ?? {}); }
  @Patch(':id') update(@Param('id', ParseIntPipe) id: number, @Body() body: any) { return this.ledger.updateCategory(id, body ?? {}); }
  @Delete(':id') @HttpCode(200) remove(@Param('id', ParseIntPipe) id: number) { return this.ledger.deleteCategory(id); }
}

@Controller('transactions')
export class TransactionsController {
  constructor(private readonly ledger: LedgerService) {}
  @Post() create(@Body() body: any) { return this.ledger.createTransaction(body ?? {}); }
  /** Without `page`/`pageSize`: every match as an array. With either: `{ items, total, page, pageSize, totalPages }`. */
  @Get() list(@Query() q: Record<string, string>) {
    return q.page !== undefined || q.pageSize !== undefined ? this.ledger.listTransactionsPage(q) : this.ledger.listTransactions(q);
  }
  @Get(':id') get(@Param('id', ParseIntPipe) id: number) { return this.ledger.getTransaction(id); }
  @Patch(':id') update(@Param('id', ParseIntPipe) id: number, @Body() body: any) { return this.ledger.updateTransaction(id, body ?? {}); }
  @Delete(':id') @HttpCode(200) remove(@Param('id', ParseIntPipe) id: number) { return this.ledger.deleteTransaction(id); }
}

@Controller('transfers')
export class TransfersController {
  constructor(private readonly ledger: LedgerService) {}
  @Post() create(@Body() body: any) { return this.ledger.createTransfer(body ?? {}); }
  @Get() list() { return this.ledger.listTransfers(); }
  @Get(':id') get(@Param('id', ParseIntPipe) id: number) { return this.ledger.getTransfer(id); }
  @Patch(':id') update(@Param('id', ParseIntPipe) id: number, @Body() body: any) { return this.ledger.updateTransfer(id, body ?? {}); }
  @Delete(':id') @HttpCode(200) remove(@Param('id', ParseIntPipe) id: number) { return this.ledger.deleteTransfer(id); }
}

@Controller('holding-changes')
export class HoldingChangesController {
  constructor(private readonly ledger: LedgerService) {}
  @Post() create(@Body() body: any) { return this.ledger.createHoldingChange(body ?? {}); }
  @Get() list(@Query() q: Record<string, string>) { return this.ledger.listHoldingChanges(q); }
  @Get(':id') get(@Param('id', ParseIntPipe) id: number) { return this.ledger.getHoldingChange(id); }
  @Patch(':id') update(@Param('id', ParseIntPipe) id: number, @Body() body: any) { return this.ledger.updateHoldingChange(id, body ?? {}); }
  @Delete(':id') @HttpCode(200) remove(@Param('id', ParseIntPipe) id: number) { return this.ledger.deleteHoldingChange(id); }
}

@Controller()
export class PortfolioController {
  constructor(private readonly ledger: LedgerService) {}
  @Get('holdings') holdings(@Query() q: Record<string, string>) { return this.ledger.listHoldings(q); }
  @Get('portfolio') portfolio(@Query() q: Record<string, string>) { return this.ledger.portfolio(q); }
  @Get('portfolio/history') portfolioHistory(@Query() q: Record<string, string>) { return this.ledger.portfolioHistory(q); }
}
