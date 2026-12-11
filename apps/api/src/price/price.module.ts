import { Module } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { PRICE_SOURCE } from '../ports';
import { buildPriceSource } from './price-source.factory';
import { InterestRatesController, PricesController } from './price.controller';
import { PriceService } from './price.service';


@Module({
  controllers: [PricesController, InterestRatesController],
  providers: [PrismaService, PriceService, { provide: PRICE_SOURCE, useFactory: () => buildPriceSource() }],
  exports: [PriceService, PRICE_SOURCE],
})
export class PriceModule {}
