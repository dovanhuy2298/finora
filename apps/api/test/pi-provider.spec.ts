import { PiLlmProvider } from '../src/llm/pi-provider';
import { LlmEvent, LlmRequest } from '../src/ports';
import { LlmConfig } from '../src/llm/config';

const config = {
  agentModels: [{ spec: 'gemini:g', provider: 'gemini', model: 'g', apiKey: 'k' }],
  extractModel: { spec: 'gemini:g', provider: 'gemini', model: 'g', apiKey: 'k' },
} as unknown as LlmConfig;

/** Fake pi-ai: replays scripted event lists, one per stream() call, and records every context it was given. */
function fakePi(turns: any[][]) {
  const contexts: any[] = [];
  const sleeps: number[] = [];
  return {
    contexts,
    sleeps,
    pi: {
      async *streamSimple(_model: unknown, context: unknown) {
        contexts.push(JSON.parse(JSON.stringify(context)));
        const turn = turns[contexts.length - 1];
        if (!turn) throw new Error('no scripted turn');
        for (const e of turn) yield e;
      },
    },
  };
}

async function collect(provider: PiLlmProvider, request: LlmRequest): Promise<LlmEvent[]> {
  const out: LlmEvent[] = [];
  for await (const e of provider.stream(request)) out.push(e);
  return out;
}

describe('PiLlmProvider thoughtSignature', () => {
  it('keeps the thoughtSignature of a tool call and sends it back on the next round', async () => {
    const f = fakePi([
      [
        { type: 'toolcall_end', toolCall: { id: 'c1', name: 'get_price', arguments: { asset: 'VNM' }, thoughtSignature: 'SIG-1' } },
        { type: 'done' },
      ],
      [{ type: 'text_delta', delta: 'ok' }, { type: 'done' }],
    ]);
    const provider = new PiLlmProvider(config, async () => f.pi);
    const round1 = await collect(provider, { messages: [{ role: 'user', content: 'giá VNM' }] });
    const call = round1.find((e) => e.type === 'tool_call') as any;
    expect(call.thoughtSignature).toBe('SIG-1');

    await collect(provider, {
      messages: [
        { role: 'user', content: 'giá VNM' },
        { role: 'assistant', content: '', toolCalls: [{ id: 'c1', name: 'get_price', args: { asset: 'VNM' }, thoughtSignature: call.thoughtSignature }] },
        { role: 'tool', content: '{}', toolCallId: 'c1', toolName: 'get_price' },
      ],
    });
    const sent = f.contexts[1].messages[1].content.find((b: any) => b.type === 'toolCall');
    expect(sent.thoughtSignature).toBe('SIG-1');
  });
});

describe('PiLlmProvider transient errors', () => {
  const err = (msg: string) => ({ type: 'error', error: { errorMessage: msg } });
  const ok = [{ type: 'text_delta', delta: 'ok' }, { type: 'done' }];
  const make = (turns: any[][]) => {
    const f = fakePi(turns);
    const sleeps: number[] = [];
    const provider = new PiLlmProvider(config, async () => f.pi, async (ms) => { sleeps.push(ms); });
    return { f, sleeps, provider };
  };
  const req: LlmRequest = { messages: [{ role: 'user', content: 'hi' }] };

  it('retries a 503 with growing backoff and then answers', async () => {
    const { f, sleeps, provider } = make([[err('503 UNAVAILABLE: high demand')], [err('503 UNAVAILABLE')], ok]);
    const events = await collect(provider, req);
    expect(events).toEqual([{ type: 'text', text: 'ok' }, { type: 'done', model: 'gemini:g' }]);
    expect(f.contexts).toHaveLength(3);
    expect(sleeps).toHaveLength(2);
    expect(sleeps[1]).toBeGreaterThan(sleeps[0]);
  });

  it('retries a 429 too, and gives up with the error after 3 attempts', async () => {
    const { f, provider } = make([[err('429 RESOURCE_EXHAUSTED')], [err('429 RESOURCE_EXHAUSTED')], [err('429 RESOURCE_EXHAUSTED')], ok]);
    await expect(collect(provider, req)).rejects.toThrow(/429/);
    expect(f.contexts).toHaveLength(3);
  });

  it('does not retry other errors', async () => {
    const { f, provider } = make([[err('400 INVALID_ARGUMENT')], ok]);
    await expect(collect(provider, req)).rejects.toThrow(/400/);
    expect(f.contexts).toHaveLength(1);
  });

  it('does not retry once text has been streamed out', async () => {
    const { f, provider } = make([[{ type: 'text_delta', delta: 'Xin ' }, err('503 UNAVAILABLE')], ok]);
    const seen: LlmEvent[] = [];
    await expect((async () => { for await (const e of provider.stream(req)) seen.push(e); })()).rejects.toThrow(/503/);
    expect(seen).toEqual([{ type: 'text', text: 'Xin ' }]);
    expect(f.contexts).toHaveLength(1);
  });
});
