import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post } from '@nestjs/common';
import { ImportService } from './import.service';

@Controller('imports')
export class ImportController {
  constructor(private readonly imports: ImportService) {}
  @Post() create(@Body() body: any) { return this.imports.create(body ?? {}); }
  @Get(':id') get(@Param('id', ParseIntPipe) id: number) { return this.imports.get(id); }
  @Post(':id/mapping') mapping(@Param('id', ParseIntPipe) id: number, @Body() body: any) { return this.imports.applyMapping(id, body ?? {}); }
  @Patch(':id/rows/:rowId')
  row(@Param('id', ParseIntPipe) id: number, @Param('rowId', ParseIntPipe) rowId: number, @Body() body: any) {
    return this.imports.updateRow(id, rowId, body ?? {});
  }
  @Post(':id/confirm') confirm(@Param('id', ParseIntPipe) id: number, @Body() body: any) { return this.imports.confirm(id, body ?? {}); }
}
