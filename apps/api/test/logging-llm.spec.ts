import { PiLlmProvider } from '../src/llm/pi-provider';
import { LlmConfig } from '../src/llm/config';
import { LlmRequest } from '../src/ports';
import { captureLogs } from './harness/log-capture';

const SECRET_KEY = 'sk-SECRET-KEY-12345';
const config = {
  agentModels: [{ spec: 'gemini:g', provider: 'gemini', model: 'g', apiKey: SECRET_KEY }],
  extractModel: { spec: 'gemini:g', provider: 'gemini', model: 'g', apiKey: SECRET_KEY },
} as unknown as LlmConfig;

const QUESTION = 'Số dư tài khoản 0123456789 của tôi là bao nhiêu?';
const req: LlmRequest = { role: 'agent', messages: [{ role: 'user', content: QUESTION }], system: 'SYSTEM-PROMPT-TEXT' };

function make(turns: any[][]) {
  let n = 0;
  const pi = { async *streamSimple() { for (const e of turns[n++]) yield e; } };
  const sleeps: number[] = [];
  return { provider: new PiLlmProvider(config, async () => pi, async (ms) => { sleeps.push(ms); }) };
}
async function run(provider: PiLlmProvider) { for await (const _ of provider.stream(req)); }

describe('LLM logging', () => {
  const logs = captureLogs();
  afterAll(() => logs.restore());
  beforeEach(() => logs.clear());
  const llm = () => logs.lines.filter((l) => l.context === 'Llm');

  it('logs role, model, time to first token, total, tokens and tool-call count per call', async () => {
    const { provider } = make([[
      { type: 'text_delta', delta: 'Câu trả lời bí mật' },
      { type: 'toolcall_end', toolCall: { id: 'c1', name: 'get_price', arguments: { asset: 'VNM' } } },
      { type: 'done', message: { usage: { input: 120, output: 30 } } },
    ]]);
    await run(provider);
    const line = llm().find((l) => l.message.startsWith('call'))!;
    expect(line.message).toMatch(/^call role=agent model=gemini:g first=\d+ms total=\d+ms tokens=120\/30 toolCalls=1$/);
  });

  it('logs retries with attempt number and wait, and the final failure', async () => {
    const err = { type: 'error', error: { errorMessage: '503 UNAVAILABLE' } };
    const { provider } = make([[err], [err], [err]]);
    await expect(run(provider)).rejects.toThrow();
    const msgs = llm().map((l) => l.message);
    expect(msgs).toContain('retry role=agent model=gemini:g attempt=1/3 wait=1000ms reason=503');
    expect(msgs).toContain('retry role=agent model=gemini:g attempt=2/3 wait=2000ms reason=503');
    const fail = llm().find((l) => l.level === 'error')!;
    expect(fail.message).toMatch(/^failed role=agent model=gemini:g attempt=3\/3 total=\d+ms/);
  });

  it('never logs the question, the system prompt, the answer or the key', async () => {
    const { provider } = make([[
      { type: 'text_delta', delta: 'Câu trả lời bí mật' },
      { type: 'done', message: { usage: { input: 1, output: 1 } } },
    ]]);
    await run(provider);
    const bad = make([[{ type: 'error', error: { errorMessage: `400 bad request for key ${SECRET_KEY}` } }]]);
    await expect(run(bad.provider)).rejects.toThrow();
    const all = logs.text();
    for (const secret of [QUESTION, '0123456789', 'SYSTEM-PROMPT-TEXT', 'bí mật', SECRET_KEY]) expect(all).not.toContain(secret);
  });
});
