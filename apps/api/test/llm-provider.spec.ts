import { startApp, TestApp } from './harness/app';
import { MockOpenAiServer } from './harness/mock-openai';

describe('real LLM provider over SSE (OpenAI-compatible endpoint)', () => {
  const mock = new MockOpenAiServer();
  let app: TestApp;

  beforeAll(async () => {
    await mock.start();
    app = await startApp({
      llmEnv: {
        LLM_AGENT_MODELS: 'openai-compatible:agent-a,openai-compatible:agent-b',
        LLM_EXTRACT_MODEL: 'openai-compatible:vision-x',
        OPENAI_COMPATIBLE_BASE_URL: mock.baseUrl,
        OPENAI_COMPATIBLE_API_KEY: 'secret-key',
        OPENAI_COMPATIBLE_TOOLS: 'true',
        OPENAI_COMPATIBLE_VISION: 'true',
      },
    });
  });
  afterAll(async () => {
    await app.close();
    await mock.stop();
  });

  it('streams text chunks, ends with done naming the model that answered', async () => {
    mock.script({ text: ['Xin ', 'chào'] });
    const events = (await app.sse('/__test/chat?q=hi')).map((e) => e.data);
    expect(events.filter((e: any) => e.type === 'text').map((e: any) => e.text).join('')).toBe('Xin chào');
    expect(events[events.length - 1]).toMatchObject({ type: 'done', model: 'openai-compatible:agent-a' });
    expect((events[events.length - 1] as any).data?.usage ?? (events[events.length - 1] as any).usage).toEqual({ input: expect.any(Number), output: expect.any(Number) });
    expect(mock.requests[0].model).toBe('agent-a');
    expect(mock.authHeaders[0]).toBe('Bearer secret-key');
  });

  it('uses the model the caller picked from the agent list', async () => {
    mock.script({ text: ['ok'] });
    const events = (await app.sse('/__test/chat?q=hi&model=openai-compatible:agent-b')).map((e) => e.data);
    expect(mock.requests[0].model).toBe('agent-b');
    expect(events[events.length - 1]).toMatchObject({ type: 'done', model: 'openai-compatible:agent-b' });
  });

  it('turns a model tool call into a tool_call event with parsed arguments', async () => {
    mock.script({ toolCall: { name: 'get_price', args: { asset: 'VNM' } } });
    const events = (await app.sse('/__test/chat?q=gia VNM&tools=1')).map((e) => e.data);
    expect(events).toContainEqual({ type: 'tool_call', id: 'call_1', name: 'get_price', args: { asset: 'VNM' } });
    expect(mock.requests[0].tools[0].function.name).toBe('get_price');
  });

  it('sends images to the extract model as image content', async () => {
    mock.script({ text: ['{"total":1}'] });
    await app.sse('/__test/chat?q=doc hoa don&role=extract&image=1');
    const req = mock.requests[0];
    expect(req.model).toBe('vision-x');
    const parts = req.messages.find((m: any) => m.role === 'user').content;
    expect(parts.some((p: any) => p.type === 'image_url' && p.image_url.url.startsWith('data:image/png;base64,'))).toBe(true);
  });

  it('reports a provider failure as an error event without switching model', async () => {
    mock.script({ status: 500 }, { text: ['should not be used'] });
    const events = (await app.sse('/__test/chat?q=hi')).map((e) => e.data);
    expect(events[events.length - 1]).toMatchObject({ type: 'error' });
    expect(mock.requests).toHaveLength(1);
  });

  it('rejects a model that is not in LLM_AGENT_MODELS', async () => {
    const events = (await app.sse('/__test/chat?q=hi&model=openai:gpt-9')).map((e) => e.data);
    expect(events).toEqual([{ type: 'error', message: expect.stringMatching(/not in LLM_AGENT_MODELS/) }]);
    expect(mock.requests).toHaveLength(1);
  });
});
