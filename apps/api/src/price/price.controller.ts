import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { PriceService } from './price.service';

@Controller('prices')
export class PricesController {
  constructor(private readonly prices: PriceService) {}
  @Post() record(@Body() body: any) { return this.prices.recordManual(body ?? {}); }
  @Get(':asset') latest(@Param('asset') asset: string, @Query('assetClass') assetClass?: string) { return this.prices.latest(asset, assetClass); }
  @Get(':asset/history') history(@Param('asset') asset: string) { return this.prices.history(asset); }
}

@Controller('interest-rates')
export class InterestRatesController {
  constructor(private readonly prices: PriceService) {}
  @Post() add(@Body() body: any) { return this.prices.addRate(body ?? {}); }
  @Get() list(@Query() q: Record<string, string>) { return this.prices.listRates(q); }
}
