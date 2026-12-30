const { indicatorSymbols } = require('./marketOverview.cjs');
const studyResources = {
  short: 'short-selling',
  investor: 'investor-trading',
  lending: 'securities-lending',
  credit: 'credit-trades',
};
const rankingTypes = new Set([
  'TOSS_SECURITIES_TRADING_AMOUNT',
  'TOSS_SECURITIES_TRADING_VOLUME',
  'MARKET_TRADING_AMOUNT',
  'MARKET_TRADING_VOLUME',
  'TOP_GAINERS',
  'TOP_LOSERS',
]);
function rankingQuery({ marketCountry, type, duration, excludeInvestmentCaution } = {}) {
  if (
    !['KR', 'US'].includes(marketCountry) ||
    !rankingTypes.has(type) ||
    !['realtime', '1d', '1w', '1mo', '3mo', '6mo', '1y'].includes(duration) ||
    (duration === 'realtime' && type.startsWith('TOP_')) ||
    (excludeInvestmentCaution !== undefined && typeof excludeInvestmentCaution !== 'boolean')
  )
    throw Error('DATA_UNAVAILABLE');
  return {
    marketCountry,
    type,
    duration,
    count: '100',
    ...(excludeInvestmentCaution === undefined
      ? {}
      : { excludeInvestmentCaution: String(excludeInvestmentCaution) }),
  };
}
function allowsRanking(params) {
  try {
    const caution = params.get('excludeInvestmentCaution');
    const query = rankingQuery({
      marketCountry: params.get('marketCountry'),
      type: params.get('type'),
      duration: params.get('duration'),
      excludeInvestmentCaution: caution === null ? undefined : caution === 'true',
    });
    return (
      params.size === Object.keys(query).length &&
      Object.entries(query).every(([key, value]) => params.get(key) === value)
    );
  } catch {
    return false;
  }
}
const MINUTE = 60000;
const OPEN = Date.parse('2026-12-14T14:30:00Z');
const CLOSE = OPEN + 390 * MINUTE;
const SOURCE = 'toss-candle-fixture';
const zoned = (text) => typeof text === 'string' && /(?:Z|[+-]\d\d:\d\d)$/.test(text);

function parseCandles(result, currency = 'USD', interval = '1m') {
  if (!Array.isArray(result?.candles)) throw Error('DATA_UNAVAILABLE');
  const bars = new Map();
  for (const row of result.candles) {
    const end = zoned(row.timestamp) ? Date.parse(row.timestamp) : NaN;
    const [open, high, low, close] = ['openPrice', 'highPrice', 'lowPrice', 'closePrice'].map(
      (key) =>
        typeof row[key] === 'string' && /^\d+(?:\.\d{1,4})?$/.test(row[key])
          ? Math.round(Number(row[key]) * 10000)
          : NaN,
    );
    const volume = Number(row.volume);
    if (
      row.currency !== currency ||
      !Number.isSafeInteger(end) ||
      end % MINUTE ||
      ![open, high, low, close].every(
        (n) =>
          Number.isSafeInteger(n) &&
          n > 0 &&
          n <= (currency === 'KRW' ? 1000000000000 : 10000000000),
      ) ||
      !Number.isSafeInteger(volume) ||
      volume < 0 ||
      low > Math.min(open, close) ||
      high < Math.max(open, close)
    )
      throw Error('DATA_UNAVAILABLE');
    const time = interval === '1m' ? end - MINUTE : end;
    bars.set(time, { time, end, open, high, low, close, volume });
  }
  return [...bars.values()].sort((a, b) => a.time - b.time);
}

function createClient(
  transport,
  now = Date.now,
  credentials = { clientId: 'fixture', clientSecret: 'fixture' },
) {
  let token,
    expires = 0,
    issuing;
  const retryAt = new Map();
  const pending = new Map();
  async function request(path, options) {
    const endpoint = path.split('?')[0];
    let group = endpoint;
    if (endpoint.startsWith('/api/v1/sectors')) group = 'sectors';
    if (endpoint.startsWith('/api/v1/market-indicators/'))
      group = endpoint.endsWith('/candles') ? 'indicator-chart' : 'indicators';
    if (now() < (retryAt.get(group) ?? 0)) throw Error('RATE_LIMITED');
    const response = await transport(path, options);
    if (response.status === 429 || response.headers?.get('X-RateLimit-Remaining') === '0') {
      const wait =
        Number(response.headers?.get('Retry-After')) ||
        Number(response.headers?.get('X-RateLimit-Reset')) ||
        1;
      retryAt.set(group, now() + wait * 1000);
    }
    if (response.status === 429) throw Error('RATE_LIMITED');
    if (response.status === 401 || response.status === 403) {
      if (options.headers?.Authorization === 'Bearer ' + token) expires = 0;
      throw Error(
        response.status === 401 && options.headers?.Authorization
          ? 'TOKEN_REJECTED'
          : 'AUTH_FAILED',
      );
    }
    if (!response.ok) throw Error('DATA_UNAVAILABLE');
    return response.json();
  }
  async function authenticate() {
    if (token && now() < expires) return;
    issuing ??= request('/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: credentials.clientId,
        client_secret: credentials.clientSecret,
      }),
    })
      .then((body) => {
        if (typeof body.access_token !== 'string' || !(body.expires_in > 0))
          throw Error('AUTH_FAILED');
        token = body.access_token;
        expires = now() + body.expires_in * 1000;
      })
      .finally(() => {
        issuing = undefined;
      });
    return issuing;
  }
  async function candles(
    symbol,
    before,
    count,
    interval = '1m',
    currency = 'USD',
    adjusted = false,
  ) {
    const query = new URLSearchParams({
      symbol,
      interval,
      count: String(count),
      adjusted: String(adjusted),
    });
    if (before) query.set('before', before);
    const path = '/api/v1/candles?' + query;
    const key = currency + ':' + path;
    if (!pending.has(key))
      pending.set(
        key,
        (async () => {
          const result = await read(path);
          const bars = parseCandles(result, currency, interval);
          const cursor = result.nextBefore;
          const nextBefore =
            zoned(cursor) &&
            Number.isFinite(Date.parse(cursor)) &&
            (!before || Date.parse(cursor) < Date.parse(before))
              ? cursor
              : null;
          return {
            bars,
            nextBefore,
            source: SOURCE,
            latestBarAt: bars.at(-1)?.time ?? null,
            fetchedAt: now(),
          };
        })().finally(() => pending.delete(key)),
      );
    return pending.get(key);
  }
  async function read(path, values) {
    const query = new URLSearchParams(values).toString();
    const get = async () => {
      await authenticate();
      return request(query ? path + '?' + query : path, {
        method: 'GET',
        headers: { Authorization: 'Bearer ' + token },
      });
    };
    let response;
    try {
      response = await get();
    } catch (error) {
      if (error.message !== 'TOKEN_REJECTED') throw error;
      response = await get().catch((retryError) => {
        if (retryError.message === 'TOKEN_REJECTED') throw Error('AUTH_FAILED');
        throw retryError;
      });
    }
    return response.result;
  }
  return {
    authenticate,
    async tradeSocket(rejectedToken = false) {
      if (rejectedToken) expires = 0;
      await authenticate();
      const { WebSocket } = require('undici');
      return new WebSocket('wss://openapi-ws.tossinvest.com/ws/v1', {
        headers: { Authorization: 'Bearer ' + token },
      });
    },
    candles,
    stockStudy: (symbol, kind, until) =>
      read('/api/v1/stocks/' + symbol + '/' + studyResources[kind], {
        count: '100',
        ...(until ? { until } : {}),
      }),
    trades: async (symbol, currency) => {
      const result = await read('/api/v1/trades', { symbol, count: '50' });
      if (!Array.isArray(result)) throw Error('DATA_UNAVAILABLE');
      return result
        .flatMap((row) => {
          const time = zoned(row?.timestamp) ? Date.parse(row.timestamp) : NaN;
          const price = Number(row?.price);
          const volume = Number(row?.volume);
          return row?.currency === currency &&
            Number.isFinite(time) &&
            Number.isFinite(price) &&
            price > 0 &&
            Number.isFinite(volume) &&
            volume > 0
            ? [{ time, price, volume }]
            : [];
        })
        .sort((a, b) => b.time - a.time)
        .slice(0, 50);
    },
    orderbook: (symbol) => read('/api/v1/orderbook', { symbol }),
    sectors: () => read('/api/v1/sectors'),
    sectorStocks: (id, marketCountry = 'US') =>
      read('/api/v1/sectors/' + encodeURIComponent(id) + '/stocks', { marketCountry }),
    sectorEtfs: (id, marketCountry = 'US') =>
      read('/api/v1/sectors/' + encodeURIComponent(id) + '/etfs', { marketCountry }),
    indicators: () =>
      read('/api/v1/market-indicators/prices', { symbols: indicatorSymbols.join(',') }),
    indicatorCandles: (symbol) =>
      read('/api/v1/market-indicators/' + symbol + '/candles', { interval: '1d', count: '24' }),
    rankings: (input = { marketCountry: 'US', type: 'MARKET_TRADING_AMOUNT', duration: '1d' }) =>
      read('/api/v1/rankings', rankingQuery(input)),
    listedStocks: (market) => read('/api/v1/stocks/all', { market, status: 'ACTIVE' }),
    stocks: (symbols) => read('/api/v1/stocks', { symbols: symbols.join(',') }),
    prices: (symbols) => read('/api/v1/prices', { symbols: symbols.join(',') }),
    exchangeRate: () =>
      read('/api/v1/exchange-rate', { baseCurrency: 'USD', quoteCurrency: 'KRW' }),
  };
}

function fixtureTransport(getReplayTime) {
  const reply = (body) => ({ ok: true, status: 200, json: async () => body });
  return async (path, options) => {
    if (path === '/oauth2/token' && options.method === 'POST')
      return reply({ access_token: 'synthetic', expires_in: 86400 });
    const url = new URL(path, 'https://fixture.invalid');
    if (url.pathname !== '/api/v1/candles' || options.method !== 'GET')
      throw Error('DATA_UNAVAILABLE');
    const symbol = url.searchParams.get('symbol');
    const before = url.searchParams.get('before');
    const last = Math.min(getReplayTime(), CLOSE, before ? Date.parse(before) : Infinity);
    const seed = [...symbol].reduce((total, c) => total + c.charCodeAt(0), 0);
    const candles = [];
    for (
      let end = Math.floor(last / MINUTE) * MINUTE;
      end > OPEN && candles.length < Number(url.searchParams.get('count'));
      end -= MINUTE
    ) {
      const n = (end - OPEN) / MINUTE;
      const open = 30 + (seed % 250) + n / 50 + Math.sin(n / 6 + seed) * 1.2;
      const close = open + Math.sin(n / 3) * 0.45;
      candles.push({
        timestamp: new Date(end).toISOString(),
        openPrice: open.toFixed(4),
        highPrice: (Math.max(open, close) + 0.2).toFixed(4),
        lowPrice: (Math.min(open, close) - 0.2).toFixed(4),
        closePrice: close.toFixed(4),
        volume: String(1000 + n * 12),
        currency: 'USD',
      });
    }
    return reply({ result: { candles, nextBefore: candles.at(-1)?.timestamp ?? null } });
  };
}
function liveTransport(signal, fetcher = fetch) {
  return (path, options) => {
    const url = new URL(path, 'https://openapi.tossinvest.com');
    const [, , , group, symbol, resource] = url.pathname.split('/');
    const overviewAllowed =
      group === 'market-indicators' &&
      (url.pathname === '/api/v1/market-indicators/prices'
        ? url.searchParams.size === 1 &&
          url.searchParams.get('symbols') === indicatorSymbols.join(',')
        : url.pathname === '/api/v1/market-indicators/' + symbol + '/' + resource &&
          url.searchParams.size === 2 &&
          url.searchParams.get('interval') === '1d' &&
          resource === 'candles' &&
          indicatorSymbols.includes(symbol) &&
          url.searchParams.get('count') === '24');
    const allowed =
      url.origin === 'https://openapi.tossinvest.com' &&
      ((url.pathname === '/oauth2/token' && !url.search && options.method === 'POST') ||
        (url.pathname === '/api/v1/candles' &&
          options.method === 'GET' &&
          ['1m', '1d'].includes(url.searchParams.get('interval')) &&
          /^[A-Z0-9.-]{1,20}$/.test(url.searchParams.get('symbol') ?? '')) ||
        (url.pathname === '/api/v1/orderbook' &&
          options.method === 'GET' &&
          url.searchParams.size === 1 &&
          /^[A-Z0-9.-]{1,20}$/.test(url.searchParams.get('symbol') ?? '')) ||
        (url.pathname === '/api/v1/trades' &&
          options.method === 'GET' &&
          url.searchParams.size === 2 &&
          url.searchParams.get('count') === '50' &&
          /^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(url.searchParams.get('symbol') ?? '')) ||
        (options.method === 'GET' &&
          (((url.pathname === '/api/v1/prices' || url.pathname === '/api/v1/stocks') &&
            /^[A-Z0-9.-]+(?:,[A-Z0-9.-]+){0,199}$/.test(url.searchParams.get('symbols') ?? '')) ||
            (group === 'stocks' &&
              /^[A-Z0-9]{6}$/.test(symbol ?? '') &&
              Object.values(studyResources).includes(resource) &&
              url.pathname === '/api/v1/stocks/' + symbol + '/' + resource &&
              (url.searchParams.size === 1 ||
                (url.searchParams.size === 2 &&
                  /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get('until') ?? ''))) &&
              url.searchParams.get('count') === '100') ||
            (url.pathname === '/api/v1/stocks/all' &&
              ['NASDAQ', 'NYSE', 'AMEX', 'US_ETC'].includes(url.searchParams.get('market')) &&
              url.searchParams.get('status') === 'ACTIVE') ||
            (url.pathname === '/api/v1/sectors' && !url.search) ||
            (/^\/api\/v1\/sectors\/[A-Za-z0-9_-]{1,40}\/(?:stocks|etfs)$/.test(url.pathname) &&
              url.searchParams.size === 1 &&
              ['KR', 'US'].includes(url.searchParams.get('marketCountry'))) ||
            overviewAllowed ||
            (url.pathname === '/api/v1/rankings' && allowsRanking(url.searchParams)) ||
            (url.pathname === '/api/v1/exchange-rate' &&
              url.searchParams.get('baseCurrency') === 'USD' &&
              url.searchParams.get('quoteCurrency') === 'KRW'))));
    if (!allowed) throw Error('DATA_UNAVAILABLE');
    return fetcher(url, {
      ...options,
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
    });
  };
}
module.exports = {
  liveTransport,
  MINUTE,
  OPEN,
  CLOSE,
  SOURCE,
  parseCandles,
  createClient,
  fixtureTransport,
};
