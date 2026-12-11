import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Put, Query } from '@nestjs/common';
import { ReportsService } from './reports.service';

@Controller()
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}
  @Get('reports/monthly') monthly(@Query() q: Record<string, string>) { return this.reports.monthly(q); }
  @Get('reports/spending-by-category') spending(@Query() q: Record<string, string>) { return this.reports.spendingByCategory(q); }
  @Get('reports/period') period(@Query() q: Record<string, string>) { return this.reports.periodSummary(q); }
  @Get('reports/month-comparison') comparison(@Query() q: Record<string, string>) { return this.reports.monthComparison(q); }
  @Get('reports/savings-rate') savingsRate(@Query() q: Record<string, string>) { return this.reports.savingsRate(q); }
  @Get('reports/overview') overview(@Query() q: Record<string, string>) { return this.reports.overview(q); }
  @Get('metrics/emergency-fund') emergencyFund(@Query() q: Record<string, string>) { return this.reports.emergencyFund(q); }
  @Get('metrics/investable-cash') investableCash(@Query() q: Record<string, string>) { return this.reports.investableCash(q); }
  @Get('settings/emergency-fund-target') target() { return this.reports.getTargetMonths().then((months) => ({ months })); }
  @Put('settings/emergency-fund-target') setTarget(@Body() body: any) { return this.reports.setTargetMonths(body ?? {}); }
  @Get('budgets') budgets(@Query() q: Record<string, string>) { return this.reports.getBudgets(q); }
  @Put('budgets/:month/:categoryId') set(@Param('month') month: string, @Param('categoryId', ParseIntPipe) id: number, @Body() body: any) { return this.reports.setBudget(month, id, body ?? {}); }
  @Delete('budgets/:month/:categoryId') @HttpCode(200) remove(@Param('month') month: string, @Param('categoryId', ParseIntPipe) id: number) { return this.reports.removeBudget(month, id); }
}
