import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, TestApp } from './harness/app';

const fixture = (name: string) => readFileSync(join(__dirname, 'fixtures/price', name), 'utf8');

type Reply = { status?: number; body: string };
const GOLD_URL = 'https://vang.example/api/prices';
const FX_URL = 'https://vcb.example/pXML.aspx';
const BOTH = { PRICE_GOLD_SOURCE: 'vang.today', PRICE_GOLD_URL: GOLD_URL, PRICE_FX_SOURCE: 'vietcombank', PRICE_FX_URL: FX_URL };

/**
 * The only network port of the real adapters: a fake fetch serving recorded responses (never the network).
 * `gold` and `fx` are the replies per host; an Error means a network failure. Requested URLs are recorded.
 */
function fakeFetch() {
  const state: { gold: Reply | Error; fx: Reply | Error; urls: string[] } = {
    gold: { body: fixture('vang-today-sjc.json') },
    fx: { body: fixture('vietcombank-exrate.xml') },
    urls: [],
  };
  const fn = (async (url: string) => {
    state.urls.push(String(url));
    const reply = String(url).includes('vcb.example') ? state.fx : state.gold;
    if (reply instanceof Error) throw reply;
    const status = reply.status ?? 200;
    return { ok: status >= 200 && status < 300, status, text: async () => reply.body, json: async () => JSON.parse(reply.body) };
  }) as unknown as typeof fetch;
  return { state, fn };
}

const RECORDED_AT = '2026-12-04T03:54:24Z';

describe('real Price Source adapters, through REST with recorded responses', () => {
  let app: TestApp;
  const net = fakeFetch();

  beforeAll(async () => {
    process.env.PRICE_CACHE_SECONDS = '0';
    app = await startApp({ priceAdapters: { env: BOTH, fetch: net.fn } });
  });
  afterAll(async () => {
    delete process.env.PRICE_CACHE_SECONDS;
    await app.close();
  });
  beforeEach(async () => {
    await app.reset();
    app.clock.set(new Date(Date.parse(RECORDED_AT) + 24 * 3600_000).toISOString());
    net.state.gold = { body: fixture('vang-today-sjc.json') };
    net.state.fx = { body: fixture('vietcombank-exrate.xml') };
    net.state.urls = [];
  });

  const gold = (asset = 'SJC') => app.get(`/prices/${asset}?assetClass=GOLD`);
  const usd = (asset = 'USD') => app.get(`/prices/${asset}?assetClass=FOREIGN_CURRENCY`);

  describe('gold (vang.today)', () => {
    it('serves a recorded quote at the buy price with the source timestamp; being a day old it is "cũ" (stale)', async () => {
      const res = await gold();
      expect(res.body).toMatchObject({ price: 133_500_000, source: 'vang.today', priceStatus: 'stale', asOf: '2026-12-04T03:30:04.000Z' });
      expect(net.state.urls[0]).toBe(`${GOLD_URL}?type=SJL1L10`);
    });
    it('a quote within the freshness window is "fresh"', async () => {
      app.clock.set('2026-12-04T03:35:00Z');
      expect((await gold()).body).toMatchObject({ price: 133_500_000, priceStatus: 'fresh' });
    });
    it('an unknown product is "no price", not a failure', async () => {
      net.state.gold = { status: 404, body: fixture('vang-today-unknown.json') };
      expect((await gold('NOPE123')).body).toMatchObject({ price: null, priceStatus: 'none' });
    });
    it.each([
      ['server error', { status: 503, body: 'down' }],
      ['non-JSON body', { body: '<html>blocked</html>' }],
      ['changed shape', { body: '{"success":true,"buy":"abc"}' }],
      ['network error', new Error('ECONNRESET')],
    ] as [string, Reply | Error][])('%s is a source failure: with nothing stored there is no price', async (_n, reply) => {
      net.state.gold = reply;
      expect((await gold()).body).toMatchObject({ price: null, priceStatus: 'none' });
    });
  });

  describe('foreign currency (Vietcombank XML)', () => {
    it('serves USD at the transfer rate, reading the XML timestamp as Vietnam time', async () => {
      expect((await usd()).body).toMatchObject({ price: 26_020, source: 'vietcombank', priceStatus: 'stale', asOf: '2026-12-04T03:54:24.000Z' });
    });
    it('a currency the bank does not list is "no price"', async () => {
      expect((await usd('XYZ')).body).toMatchObject({ price: null, priceStatus: 'none' });
    });
    it.each([
      ['server error', { status: 500, body: 'x' }],
      ['not the expected XML', { body: '<html>blocked</html>' }],
      ['unreadable timestamp', { body: '<ExrateList><DateTime>soon</DateTime><Exrate CurrencyCode="USD" Transfer="1,000.00"/></ExrateList>' }],
      ['network error', new Error('timeout')],
    ] as [string, Reply | Error][])('%s is a source failure: with nothing stored there is no price', async (_n, reply) => {
      net.state.fx = reply;
      expect((await usd()).body).toMatchObject({ price: null, priceStatus: 'none' });
    });
  });

  describe('routing and fallback', () => {
    it('sends gold assets to vang.today and currency codes to Vietcombank', async () => {
      expect((await gold()).body.source).toBe('vang.today');
      expect((await usd()).body.source).toBe('vietcombank');
    });
    it('an asset class with no configured source (stocks) has no price and makes no network call', async () => {
      const res = await app.get('/prices/VNM?assetClass=GOLD');
      expect(res.body).toMatchObject({ price: null, priceStatus: 'none' });
      expect(net.state.urls).toHaveLength(0);
    });
    it('when the source fails, the last stored quote is served as stale; a manual price is fresh', async () => {
      expect((await gold()).body.price).toBe(133_500_000);
      net.state.gold = new Error('offline');
      expect((await gold()).body).toMatchObject({ price: 133_500_000, priceStatus: 'stale' });
      net.state.fx = new Error('offline');
      expect((await usd()).body).toMatchObject({ priceStatus: 'none', price: null });
      await app.post('/prices', { asset: 'USD', assetClass: 'FOREIGN_CURRENCY', price: 26_000, asOf: new Date(app.clock.now().getTime() - 60_000).toISOString() });
      expect((await usd()).body).toMatchObject({ price: 26_000, manual: true, priceStatus: 'fresh' });
    });
  });
});

describe('Price Source configuration (.env)', () => {
  beforeAll(() => {
    process.env.PRICE_CACHE_SECONDS = '0';
  });
  afterAll(() => {
    delete process.env.PRICE_CACHE_SECONDS;
  });

  const boot = (env: Record<string, string>) => {
    const net = fakeFetch();
    return startApp({ priceAdapters: { env, fetch: net.fn } }).then(async (app) => {
      await app.reset();
      return { app, net };
    });
  };

  it('returns no price for everything, with no network call, when nothing is configured', async () => {
    const { app, net } = await boot({});
    try {
      expect((await app.get('/prices/SJC?assetClass=GOLD')).body.priceStatus).toBe('none');
      expect((await app.get('/prices/USD?assetClass=FOREIGN_CURRENCY')).body.priceStatus).toBe('none');
      expect(net.state.urls).toHaveLength(0);
    } finally {
      await app.close();
    }
  });
  it('uses the documented default URL when only the source is switched on', async () => {
    const { app, net } = await boot({ PRICE_GOLD_SOURCE: 'vang.today' });
    try {
      await app.get('/prices/SJC?assetClass=GOLD');
      expect(net.state.urls[0]).toBe('https://www.vang.today/api/prices?type=SJL1L10');
    } finally {
      await app.close();
    }
  });
  it('rejects an unknown source name at startup instead of silently ignoring it', async () => {
    await expect(boot({ PRICE_GOLD_SOURCE: 'nope' })).rejects.toThrow(/PRICE_GOLD_SOURCE/);
  });
});
