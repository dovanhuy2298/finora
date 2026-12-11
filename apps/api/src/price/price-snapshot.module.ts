import { Controller, Injectable, Module, Post } from '@nestjs/common';
import { Cron, ScheduleModule } from '@nestjs/schedule';
import { LedgerModule } from '../ledger/ledger.module';
import { LedgerService } from '../ledger/ledger.service';
import { PriceModule } from './price.module';
import { PriceService } from './price.service';

/** Stores a price snapshot for every open Holding's asset (scheduled, or on demand via POST /prices/snapshot). */
@Injectable()
export class PriceSnapshotService {
  constructor(private readonly ledger: LedgerService, private readonly prices: PriceService) {}

  async run() {
    const assets = (await this.ledger.openAssets()).filter((a) => a.assetClass !== 'SAVINGS');
    return { assets: assets.length, recorded: await this.prices.snapshot(assets) };
  }

  @Cron('*/15 * * * *')
  async scheduled() {
    try {
      await this.run();
    } catch {
      // a failed snapshot must not crash the scheduler; the next tick retries
    }
  }
}

@Controller('prices')
export class PriceSnapshotController {
  constructor(private readonly snapshots: PriceSnapshotService) {}
  @Post('snapshot') snapshot() { return this.snapshots.run(); }
}

@Module({
  imports: [ScheduleModule.forRoot(), LedgerModule, PriceModule],
  controllers: [PriceSnapshotController],
  providers: [PriceSnapshotService],
})
export class PriceSnapshotModule {}
