import { Controller, Get, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { DigestService } from './digest.service';

@Controller('digests')
export class DigestController {
  constructor(private readonly digests: DigestService) {}

  /** Called when the app opens: generates the digest of the last finished week and month if missing. */
  @Post('ensure') ensure() { return this.digests.ensure(); }
  @Get() list(@Query('kind') kind?: string) { return this.digests.list(kind); }
  @Get(':id') get(@Param('id', ParseIntPipe) id: number) { return this.digests.get(id); }
  @Post(':id/regenerate') regenerate(@Param('id', ParseIntPipe) id: number) { return this.digests.regenerate(id); }
}
