import { startApp, TestApp } from './harness/app';

const LLM = { LLM_AGENT_MODELS: 'gemini:gemini-x', LLM_EXTRACT_MODEL: 'gemini:gemini-x', GEMINI_API_KEY: 'k' };

describe('Privacy disclosure', () => {
  let app: TestApp | null = null;
  afterEach(async () => {
    await app?.close(); app = null;
    // The harness only restores LLM keys; clear the other env this spec sets.
    for (const k of ['NEWS_SEARCH_SOURCE', 'TAVILY_API_KEY', 'PRICE_FX_SOURCE', 'AGENT_TURN_LOG_RETENTION_DAYS']) delete process.env[k];
  });

  it('follows the configured LLM provider and warns about training tiers', async () => {
    app = await startApp({ llmEnv: LLM });
    const gemini = (await app.get('/agent/disclosure')).body;
    expect(gemini.llm.providers).toEqual([expect.objectContaining({ provider: 'gemini', trainingRisk: true, roles: ['agent', 'extract'] })]);
    expect(gemini.llm.providers[0].warning).toMatch(/huấn luyện/);
    expect(gemini.llm.noOptOut).toMatch(/Không có công tắc/);
    await app.close();

    app = await startApp({ llmEnv: { LLM_AGENT_MODELS: 'anthropic:claude-x', LLM_EXTRACT_MODEL: 'anthropic:claude-x', ANTHROPIC_API_KEY: 'k' } });
    const anthropic = (await app.get('/agent/disclosure')).body;
    expect(anthropic.llm.providers).toEqual([expect.objectContaining({ provider: 'anthropic', trainingRisk: false, warning: null })]);
    expect(JSON.stringify(anthropic)).not.toContain('Google Gemini');
  });

  it('describes search, price sources and the turn log from the active config', async () => {
    app = await startApp({ llmEnv: LLM, env: { NEWS_SEARCH_SOURCE: 'tavily', TAVILY_API_KEY: 'k', PRICE_FX_SOURCE: 'vietcombank', AGENT_TURN_LOG_RETENTION_DAYS: '7' } });
    const d = (await app.get('/agent/disclosure')).body;
    expect(d.search).toMatchObject({ enabled: true, provider: 'Tavily' });
    expect(d.search.assetNames).toMatch(/tên tài sản/i);
    expect(d.search.retention).toMatch(/không nêu thời hạn/i);
    expect(d.prices.sources).toEqual(['Tỷ giá ngoại tệ (Vietcombank)']);
    expect(d.import.sends).toMatch(/ảnh hóa đơn/);
    expect(d.turnLog).toMatchObject({ retentionDays: 7 });
    expect(d.turnLog.text).toContain('tối đa 7 ngày');
  });

  it('says so when no search source is configured', async () => {
    app = await startApp();
    const d = (await app.get('/agent/disclosure')).body;
    expect(d.search).toMatchObject({ enabled: false, provider: null, warning: null });
    expect(d.llm.providers).toEqual([]);
  });
});
