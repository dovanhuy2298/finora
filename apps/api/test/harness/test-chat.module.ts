import { Controller, Get, Inject, Module, Query, Sse, MessageEvent } from '@nestjs/common';
import { Observable } from 'rxjs';
import { AppModule } from '../../src/app.module';
import { LLM_PROVIDER, LlmProvider, LlmRequest } from '../../src/ports';

// 1x1 transparent PNG.
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

/**
 * Test-only stand-in for the future agent chat endpoint, so the SSE helper and the LLM seam are exercised.
 * Query: q (text), role, model, tools=1 (declares a get_price tool), image=1 (attaches a PNG).
 */
@Controller('__test')
class TestChatController {
  constructor(@Inject(LLM_PROVIDER) private readonly llm: LlmProvider) {}

  @Get('boom')
  boom() { throw new Error('kaboom'); }

  @Sse('chat')
  chat(
    @Query('q') q: string,
    @Query('role') role?: 'agent' | 'extract',
    @Query('model') model?: string,
    @Query('tools') tools?: string,
    @Query('image') image?: string,
  ): Observable<MessageEvent> {
    const request: LlmRequest = {
      role,
      model,
      messages: [{ role: 'user', content: q, images: image ? [{ mimeType: 'image/png', data: PNG }] : undefined }],
      tools: tools
        ? [{
            name: 'get_price',
            description: 'Latest price of an asset',
            parameters: { type: 'object', properties: { asset: { type: 'string' } }, required: ['asset'] },
          }]
        : undefined,
    };
    return new Observable((sub) => {
      (async () => {
        for await (const event of this.llm.stream(request)) sub.next({ data: event });
        sub.complete();
      })().catch((err) => {
        // A failed LLM call ends the stream with an error event the client can show with "Thử lại".
        sub.next({ data: { type: 'error', message: err instanceof Error ? err.message : String(err) } });
        sub.complete();
      });
    });
  }
}

@Module({ imports: [AppModule], controllers: [TestChatController] })
export class TestChatModule {}
