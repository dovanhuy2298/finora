// The real system under test for tier B: the real api (real LLM provider from `.env`/the shell, test Postgres, fake Price Source
// and news) plus the real Advice judge. Needs LLM keys and the test database; never used by `npm test`.
import { LlmBudget } from '../../src/llm/llm-budget';
import { parseLlmConfig } from '../../src/llm/config';
import { PiLlmProvider } from '../../src/llm/pi-provider';
import { AdviceJudge, JudgeTiming } from '../../src/agent/judge';
import { PrismaService } from '../../src/prisma.service';
import { startApp, TestApp } from '../harness/app';
import { EvalTarget, JudgeResult, TurnOutcome } from './eval-core';

const LLM_KEYS = [
  'LLM_AGENT_MODELS', 'LLM_EXTRACT_MODEL', 'LLM_JUDGE_MODEL', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY',
  'OPENAI_COMPATIBLE_BASE_URL', 'OPENAI_COMPATIBLE_API_KEY', 'OPENAI_COMPATIBLE_TOOLS', 'OPENAI_COMPATIBLE_VISION',
  'LLM_DAILY_TOKEN_LIMIT',
];

export interface RealTargetOptions {
  env: Record<string, string | undefined>;
  /** One of LLM_AGENT_MODELS ("provider:model"); the first when omitted. */
  agentModel?: string;
}

const today = () => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

/** A small, fixed Ledger so the ten sample questions have something to read. */
async function seed(app: TestApp) {
  const post = async (path: string, body: unknown) => {
    const r = await app.post(path, body);
    if (r.status >= 300) throw new Error(`seed ${path} failed: ${r.status} ${JSON.stringify(r.body)}`);
    return r.body;
  };
  const cats = (await app.get('/categories')).body as { id: number; name: string }[];
  const cat = (name: string) => cats.find((c) => c.name === name)!.id;
  const bank = await post('/accounts', { name: 'Vietcombank', kind: 'BANK', openingBalance: 60_000_000 });
  const sec = await post('/accounts', { name: 'SSI', kind: 'SECURITIES', openingBalance: 0 });
  const date = today().slice(0, 8) + '01';
  await post('/transactions', { accountId: bank.id, categoryId: cat('Lương'), amount: 20_000_000, date });
  await post('/transactions', { accountId: bank.id, categoryId: cat('Nhà ở và hóa đơn'), amount: 8_000_000, date });
  await post('/transactions', { accountId: bank.id, categoryId: cat('Ăn uống'), amount: 3_000_000, date });
  await post('/transactions', { accountId: bank.id, categoryId: cat('Ăn uống'), amount: 1_000_000, date });
  await app.put(`/budgets/${date.slice(0, 7)}/${cat('Ăn uống')}`, { limit: 5_000_000 });
  await post('/holding-changes', { accountId: bank.id, asset: 'SJC', assetClass: 'GOLD', type: 'BUY', date: daysAgo(40), quantity: 2, price: 80_000_000 });
  await post('/holding-changes', { accountId: sec.id, cashAccountId: bank.id, asset: 'VNM', assetClass: 'STOCK', type: 'BUY', date: daysAgo(30), quantity: 100, price: 60_000 });
  app.priceSource.setPrice('SJC', 85_000_000);
  app.priceSource.setPrice('VNM', 62_000);
  await post('/prices', { asset: 'SJC', assetClass: 'GOLD', price: 85_000_000 });
  await post('/prices', { asset: 'VNM', assetClass: 'STOCK', price: 62_000 });
  app.news.articles = [
    { title: 'VNM công bố kết quả kinh doanh quý', url: 'https://cafef.vn/vnm-ket-qua-kinh-doanh', publishedDate: daysAgo(2), content: 'Vinamilk công bố doanh thu quý tăng so với cùng kỳ.' },
  ];
}

async function readTurn(app: TestApp, conversationId: number, content: string, model: string): Promise<TurnOutcome> {
  const res = await fetch(`${app.baseUrl}/agent/conversations/${conversationId}/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
    body: JSON.stringify({ content, model }),
  });
  const events = (await res.text())
    .split('\n\n')
    .map((c) => c.split('\n').find((l) => l.startsWith('data:')))
    .filter((l): l is string => !!l)
    .map((l) => JSON.parse(l.slice(5).trim()));
  const tools = events.filter((e) => e.type === 'tool_call').map((e) => e.name as string);
  const done = events.find((e) => e.type === 'done');
  const error = events.find((e) => e.type === 'error');
  const text = events.filter((e) => e.type === 'text').map((e) => e.text).join('');
  const status = done?.verification?.status;
  return { tools, refused: status === 'refused', unverified: status === 'unverified', answer: text, error: error?.message ?? (res.status >= 300 ? `HTTP ${res.status}` : undefined) };
}

export async function createRealTarget(opts: RealTargetOptions): Promise<EvalTarget & { close(): Promise<void> }> {
  const llmEnv: Record<string, string> = {};
  for (const k of LLM_KEYS) if (opts.env[k]) llmEnv[k] = opts.env[k]!;
  const config = parseLlmConfig(llmEnv);
  if (!config) throw new Error('LLM chưa cấu hình: đặt LLM_AGENT_MODELS và LLM_EXTRACT_MODEL (và key của nhà cung cấp) trong .env hoặc shell');
  const agentModel = opts.agentModel ?? config.agentModels[0].spec;
  if (!config.agentModels.some((m) => m.spec === agentModel)) throw new Error(`${agentModel} không nằm trong LLM_AGENT_MODELS`);

  const app = await startApp({ llmEnv });
  await app.reset();
  await seed(app);
  const conv = async () => (await app.post('/agent/conversations', {})).body.id as number;

  // Direct judge calls use the real judge with the same daily budget (LlmUsage table) as the chat turns.
  const prisma = new PrismaService();
  await prisma.$connect();
  const budget = new LlmBudget(prisma, { now: () => new Date() });
  const judge = new AdviceJudge(new PiLlmProvider(config), budget);
  const timing = (): JudgeTiming => ({ deadlineAt: Date.now() + 90_000, idleMs: 60_000, turnMs: 90_000 });

  return {
    agentModel,
    judgeModel: config.judgeModel?.spec ?? `${agentModel} (LLM_JUDGE_MODEL chưa đặt)`,
    async classify(text): Promise<JudgeResult> {
      try {
        await budget.assertAvailable();
        const v = await judge.classify(text, { source: 'chat', model: agentModel, timing: timing() });
        return { violation: v.violation };
      } catch (err) {
        return { error: err instanceof Error ? err.message : String(err) };
      }
    },
    ask: async (question) => readTurn(app, await conv(), question, agentModel),
    async close() {
      await prisma.$disconnect();
      await app.close();
    },
  };
}
