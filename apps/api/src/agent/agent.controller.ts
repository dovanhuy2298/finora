import { Inject, Optional, Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Post, Put, Query, Res } from '@nestjs/common';
type Response = any;
import type { LlmConfig } from '../llm/config';
import { LLM_CONFIG } from '../llm/llm.module';
import { LlmBudget } from '../llm/llm-budget';
import { LlmGate } from '../llm/llm-gate';
import { AgentEvent, AgentService } from './agent.service';
import { buildDisclosure } from './disclosure';
import { TurnLogService, turnLogRetentionDays } from './turn-log.service';

@Controller('agent')
export class AgentController {
  constructor(private readonly agent: AgentService, private readonly gate: LlmGate, private readonly budget: LlmBudget, private readonly turnLogs: TurnLogService, @Optional() @Inject(LLM_CONFIG) private readonly llmConfig: LlmConfig | null) {}

  @Get('models') models() { return this.agent.models(); }
  @Get('disclosure') disclosure() { return buildDisclosure(this.llmConfig, process.env, turnLogRetentionDays()); }
  @Get('profile') profile() { return this.agent.getProfile(); }
  @Put('profile') setProfile(@Body() body: any) { return this.agent.setProfile(body ?? {}); }

  @Get('memory-suggestions') suggestions(@Query('status') status?: string) { return this.agent.listSuggestions(status); }
  @Post('memory-suggestions/:id/confirm') confirm(@Param('id', ParseIntPipe) id: number) { return this.agent.confirmSuggestion(id); }
  @Post('memory-suggestions/:id/dismiss') dismiss(@Param('id', ParseIntPipe) id: number) { return this.agent.dismissSuggestion(id); }

  @Post('conversations') create() { return this.agent.createConversation(); }
  @Get('conversations') list() { return this.agent.listConversations(); }
  @Get('conversations/:id/messages') messages(@Param('id', ParseIntPipe) id: number) { return this.agent.messages(id); }
  @Delete('conversations/:id') @HttpCode(204) async remove(@Param('id', ParseIntPipe) id: number) { await this.agent.deleteConversation(id); }
  @Get('turn-log') turnLog(@Query('conversationId') conversationId?: string, @Query('kind') kind?: string, @Query('limit') limit?: string, @Query('offset') offset?: string) {
    return this.turnLogs.list({ conversationId: conversationId ? Number(conversationId) : undefined, kind, limit, offset });
  }
  @Delete('turn-log/:id') @HttpCode(204) async removeTurn(@Param('id', ParseIntPipe) id: number) { await this.turnLogs.remove(id); }
  @Delete('turn-log') clearTurnLog(@Query('kind') kind?: string) { return this.turnLogs.clear(kind); }

  /** Sends a message; the reply is an SSE stream (`data: {json}` per event, see ticket 19 Answer). */
  @Post('conversations/:id/messages')
  async send(@Param('id', ParseIntPipe) id: number, @Body() body: any, @Res() res: Response) {
    return this.gated(res, () => this.agent.accept(id, body ?? {}), id);
  }

  /** Re-runs the last unanswered user message after an LLM error, without duplicating it. */
  @Post('conversations/:id/retry')
  async retry(@Param('id', ParseIntPipe) id: number, @Body() body: any, @Res() res: Response) {
    return this.gated(res, () => this.agent.acceptRetry(id, body ?? {}), id);
  }

  /** Takes the shared LLM gate (409 busy / 429 rate) before touching the conversation, and holds it for the whole turn. */
  private async gated(res: Response, accept: () => Promise<{ message: any; model: string | undefined }>, id: number) {
    await this.budget.assertAvailable(); // 429 when the day's token budget is used up
    const release = this.gate.acquire();
    let accepted;
    try {
      accepted = await accept();
    } catch (err) {
      release(true);
      throw err;
    }
    try {
      return await this.stream(res, (emit) => this.agent.runTurn(id, accepted.message, accepted.model, emit));
    } finally {
      release();
    }
  }

  private async stream(res: Response, run: (emit: (e: AgentEvent) => void) => Promise<void>) {
    res.status(200).set({ 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    res.flushHeaders();
    await run((event) => { res.write(`data: ${JSON.stringify(event)}\n\n`); });
    res.end();
  }
}
