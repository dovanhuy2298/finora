import 'reflect-metadata';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { LLM_PROVIDER, PRICE_SOURCE, PriceSource } from '../../src/ports';
import { buildPriceSource } from '../../src/price/price-source.factory';
import { NEWS_SEARCH } from '../../src/agent/news';
import { CLOCK } from '../../src/clock';
import { FakeClock, FakeLlmProvider, FakeNewsSearch, FakePriceSource } from './fakes';
import { TestChatModule } from './test-chat.module';
import { TEST_DATABASE_URL } from './config';

export interface SseEvent {
  data: unknown;
}

export interface TestApp {
  baseUrl: string;
  priceSource: FakePriceSource;
  llm: FakeLlmProvider;
  news: FakeNewsSearch;
  clock: FakeClock;
  get(path: string): Promise<{ status: number; body: any }>;
  post(path: string, body?: unknown): Promise<{ status: number; body: any }>;
  patch(path: string, body?: unknown): Promise<{ status: number; body: any }>;
  delete(path: string): Promise<{ status: number; body: any }>;
  put(path: string, body?: unknown): Promise<{ status: number; body: any }>;
  /** Opens an SSE endpoint and reads every event until the server closes the stream. */
  sse(path: string): Promise<SseEvent[]>;
  /** Empties every domain table (keeps migrations). */
  reset(): Promise<void>;
  close(): Promise<void>;
}

/** Boots the real api against the test Postgres, with the fake Price Source and LLM provider. */
export interface StartOptions {
  /** Replaces the fake Price Source, e.g. with a real adapter fed recorded responses. */
  priceSource?: PriceSource;
  /**
   * Builds the real Price Source adapters from these `.env` values, with `fetch` as the only network port
   * (feed it recorded responses). Startup rejects when the configuration is wrong (e.g. an unknown source name).
   */
  priceAdapters?: { env: Record<string, string>; fetch: typeof fetch };
  /**
   * When set, the real LlmModule is used (not the fake) with these env vars as the whole LLM
   * configuration. Startup rejects when the configuration is wrong.
   */
  llmEnv?: Record<string, string>;
  /** Extra env for the api (e.g. LLM_MAX_TURNS_PER_MINUTE), applied before boot and cleared on close. */
  env?: Record<string, string>;
}

const LLM_ENV_KEYS = [
  'LLM_AGENT_MODELS', 'LLM_EXTRACT_MODEL', 'LLM_JUDGE_MODEL', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY',
  'OPENAI_COMPATIBLE_BASE_URL', 'OPENAI_COMPATIBLE_API_KEY', 'OPENAI_COMPATIBLE_TOOLS', 'OPENAI_COMPATIBLE_VISION',
  'LLM_MAX_TURNS_PER_MINUTE', 'LLM_DAILY_TOKEN_LIMIT',
];

export async function startApp(options: StartOptions = {}): Promise<TestApp> {
  const saved = Object.fromEntries(LLM_ENV_KEYS.map((k) => [k, process.env[k]]));
  const restoreEnv = () => {
    for (const k of LLM_ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  };
  // Tests never inherit LLM settings from the developer's shell.
  for (const k of LLM_ENV_KEYS) delete process.env[k];
  // The per-minute limit is high by default so ordinary specs can run many turns; limit specs set their own via `env`.
  process.env.LLM_MAX_TURNS_PER_MINUTE = '1000';
  Object.assign(process.env, options.llmEnv, options.env);
  try {
    return await boot(options);
  } catch (err) {
    restoreEnv();
    throw err;
  }
}

async function boot(options: StartOptions): Promise<TestApp> {
  process.env.DATABASE_URL = TEST_DATABASE_URL;
  const clock = new FakeClock();
  const priceSource = new FakePriceSource(clock);
  const llm = new FakeLlmProvider();
  const news = new FakeNewsSearch();

  let builder = Test.createTestingModule({ imports: [TestChatModule] })
    .overrideProvider(PRICE_SOURCE)
    .useValue(options.priceSource ?? (options.priceAdapters ? buildPriceSource(options.priceAdapters.env, options.priceAdapters.fetch) : priceSource))
    .overrideProvider(NEWS_SEARCH)
    .useValue(news)
    .overrideProvider(CLOCK)
    .useValue(clock);
  if (!options.llmEnv) builder = builder.overrideProvider(LLM_PROVIDER).useValue(llm);
  const moduleRef = await builder.compile();
  const app: NestExpressApplication = moduleRef.createNestApplication({ bodyParser: false });
  app.useBodyParser('json', { limit: '24mb' });
  await app.listen(0);
  const baseUrl = (await app.getUrl()).replace('[::1]', 'localhost');

  const request = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(baseUrl + path, {
      method,
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : undefined };
  };

  const db = new PrismaClient({ datasources: { db: { url: TEST_DATABASE_URL } } });

  return {
    baseUrl,
    priceSource,
    llm,
    news,
    clock,
    get: (path) => request('GET', path),
    post: (path, body) => request('POST', path, body),
    patch: (path, body) => request('PATCH', path, body),
    delete: (path) => request('DELETE', path),
    put: (path, body) => request('PUT', path, body),
    async sse(path) {
      const res = await fetch(baseUrl + path, { headers: { accept: 'text/event-stream' } });
      const text = await res.text();
      return text
        .split('\n\n')
        .map((chunk) => chunk.split('\n').find((l) => l.startsWith('data:')))
        .filter((l): l is string => !!l)
        .map((l) => ({ data: JSON.parse(l.slice(5).trim()) }));
    },
    async reset() {
      clock.set(null);
      const tables = await db.$queryRaw<{ tablename: string }[]>`
        SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
      if (tables.length) {
        const list = tables.map((t) => `"${t.tablename}"`).join(', ');
        await db.$executeRawUnsafe(`TRUNCATE ${list} RESTART IDENTITY CASCADE`);
      }
    },
    async close() {
      await db.$disconnect();
      await app.close();
      for (const k of LLM_ENV_KEYS) delete process.env[k];
    },
  };
}
