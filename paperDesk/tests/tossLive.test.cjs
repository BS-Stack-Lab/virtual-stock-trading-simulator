const test = require('node:test');
const assert = require('node:assert/strict');
const { createClient, liveTransport } = require('../app/tossMarket.cjs');
const { usSession } = require('../app/usSession.cjs');
const accounts = require('../app/paperAccounts.cjs');

test('실제 토스 연결은 고정 HTTPS 호스트와 토큰 및 읽기 전용 시세 경로만 허용한다', async () => {
  const controller = new AbortController();
  const calls = [];
  const request = liveTransport(controller.signal, async (url, options) =>
    calls.push({ url, options }),
  );
  await request('/oauth2/token', { method: 'POST' });
  await request('/api/v1/candles?symbol=AAPL&interval=1m', { method: 'GET' });
  await request('/api/v1/trades?symbol=005930&count=50', { method: 'GET' });
  await request('/api/v1/prices?symbols=AAPL,MSFT', { method: 'GET' });
  await request('/api/v1/exchange-rate?baseCurrency=USD&quoteCurrency=KRW', { method: 'GET' });
  await request('/api/v1/market-indicators/KR_BOND_30Y/candles?interval=1d&count=24', {
    method: 'GET',
  });
  await request(
    '/api/v1/rankings?marketCountry=KR&type=TOP_GAINERS&duration=1d&count=100&excludeInvestmentCaution=true',
    { method: 'GET' },
  );
  await request('/api/v1/sectors/100/stocks?marketCountry=KR', { method: 'GET' });
  for (const duration of ['1w', '1mo', '3mo', '6mo', '1y'])
    await request(
      '/api/v1/rankings?marketCountry=US&type=TOP_LOSERS&duration=' + duration + '&count=100',
      { method: 'GET' },
    );
  for (const [url, method] of [
    ['/api/v1/prices?symbols=AAPL', 'POST'],
    ['/api/v1/trades?symbol=AAPL&count=50', 'POST'],
    ['/api/v1/trades?symbol=AAPL&count=51', 'GET'],
    ['/api/v1/trades?symbol=AAPL&count=50&extra=1', 'GET'],
    ['/api/v1/rankings?marketCountry=KR&type=TOP_GAINERS&duration=realtime&count=100', 'GET'],
    ['/api/v1/rankings?marketCountry=US&type=MARKET_TRADING_AMOUNT&duration=1d&count=101', 'GET'],
    ['/api/v1/exchange-rate?baseCurrency=KRW&quoteCurrency=USD', 'GET'],
    ['/api/v1/orders', 'POST'],
    ['/api/v1/accounts', 'GET'],
    ['https://elsewhere.example/oauth2/token', 'POST'],
    ['/api/v1/candles?interval=1d', 'GET'],
    ['/api/v1/market-indicators/AAPL/candles?interval=1d&count=24', 'GET'],
    ['/api/v1/market-indicators/KR_BOND_30Y/candles?interval=1m&count=24', 'GET'],
    ['/api/v1/market-indicators/KOSDAQ/investor-trading?interval=1d&count=1', 'GET'],
    ['/api/v1/market-indicators/KOSPI/investor-trading?interval=1d&count=1&extra=1', 'GET'],
  ])
    assert.throws(() => request(url, { method }), /DATA_UNAVAILABLE/);
  assert.ok(
    calls.every(
      ({ url, options }) =>
        url.origin === 'https://openapi.tossinvest.com' && options.redirect === 'error',
    ),
  );
  controller.abort();
  assert.equal(calls[0].options.signal.aborted, true);
});
test('최근 체결은 공식 시세 필드의 통화와 유효성을 검증하고 최신순으로 반환한다', async () => {
  const timestamp = '2026-12-24T20:00:00Z';
  const usd = { currency: 'USD', price: '140.5', volume: '4', timestamp };
  const client = createClient(async (path) => ({
    ok: true,
    json: async () => {
      if (path === '/oauth2/token') return { access_token: 'fixture', expires_in: 30 };
      assert.equal(path, '/api/v1/trades?symbol=NVDA&count=50');
      return {
        result: [
          usd,
          { ...usd, currency: 'KRW' },
          { ...usd, volume: '0' },
          { ...usd, timestamp: 'invalid' },
          { ...usd, timestamp: '2026-12-24T20:00:01Z', volume: '0.25' },
        ],
      };
    },
  }));
  assert.deepEqual(await client.trades('NVDA', 'USD'), [
    { time: Date.parse(timestamp) + 1000, price: 140.5, volume: 0.25 },
    { time: Date.parse(timestamp), price: 140.5, volume: 4 },
  ]);
});

test('뉴욕 정규장 계산은 서머타임, 조기 폐장, 휴장 및 미지원 연도를 처리한다', () => {
  const minute = Date.parse;
  assert.equal(usSession(minute('2026-07-06T14:00Z')).open, minute('2026-07-06T13:30Z'));
  assert.equal(usSession(minute('2026-12-24T16:00Z')).close, minute('2026-12-24T18:00Z'));
  assert.equal(usSession(minute('2026-12-25T16:00Z')), null);
  assert.equal(usSession(minute('2028-01-03T16:00Z')), null);
});
test('계좌 ID, 시작 금액, 원장이 분리되며 기존 계좌를 보존한다', () => {
  const store = { demo: { cash: 123 }, kis: { cash: 456 } };
  accounts.initialize(store);
  const first = accounts.create({ name: '첫 계좌', initialUsd: '321.50' }, 'live');
  const second = accounts.create({ name: '둘째 계좌', initialUsd: '0' }, 'live');
  const updated = accounts.replace(accounts.replace(store, first), second);
  assert.equal(accounts.find(updated, first.id).cash, 3215000);
  assert.equal(accounts.find(updated, second.id).cash, 0);
  assert.equal(first.cashEntries[0].accountId, first.id);
  assert.notEqual(first.id, second.id);
  assert.equal(updated.toss, store.toss);
  assert.equal(updated.kis.cash, 456);
  assert.throws(() => accounts.create({ name: 'x', initialUsd: '-1' }, 'live'), /INVALID_ACCOUNT/);
});

test('운영 시세의 세션 만료 후 정상 봉이 도착해도 체결하지 않는다', () => {
  const { newAccount, submit, settle } = require('../app/tossOrders.cjs');
  const now = Date.parse('2026-12-15T20:57:00Z');
  const session = usSession(now);
  const account = newAccount({ source: 'live' });
  const order = submit(
    account,
    { requestId: 'expiry', instrumentId: 'AAPL', side: 'buy', qty: 1 },
    now,
    session,
  );
  const time = order.eligibleBarAt;
  settle(account, 'AAPL', [{ time, end: time + 60000, open: 1000000 }], session.close + 60000);
  assert.equal(account.orders[0].state, 'expired');
  assert.equal(account.fills.length, 0);
});

test('삼성전자 지정가와 엔비디아 시장가를 동일한 USD 원장에 기록한다', () => {
  const { newAccount, submit, settle } = require('../app/tossOrders.cjs');
  const { available } = require('../app/exchange.cjs');
  const minute = 60000;
  const now = Date.parse('2026-12-28T01:00:00Z');
  const session = { open: now, close: now + 30 * minute };
  const account = newAccount({ source: 'live', amount: 10000000 });
  const limit = {
    requestId: 'samsung-limit',
    instrumentId: '005930',
    side: 'buy',
    qty: 2,
    limit: 1300000000,
  };
  const order = submit(account, limit, now, session, 1300);
  assert.deepEqual(submit(account, limit, now, session, 1400), order);
  assert.throws(() => submit(account, { ...limit, limit: 0 }, now, session, 1300), /INVALID_ORDER/);
  assert.equal(available(account, 'NVDA').cash, 8000000);
  const time = order.eligibleBarAt;
  const first = { time, end: time + minute, open: 1320000000, low: 1310000000 };
  const second = { time: time + minute, end: time + 2 * minute, open: 1310000000, low: 1290000000 };
  assert.equal(settle(account, '005930', [second, first], first.end), false);
  assert.equal(settle(account, '005930', [second, first], second.end), true);
  assert.equal(account.fills[0].nativePriceUnits, limit.limit);
  assert.equal(account.fills[0].priceUnits, 1000000);
  assert.equal(account.positions['005930'].cost, 2000000);
  const market = submit(
    account,
    { requestId: 'nvda-market', instrumentId: 'NVDA', side: 'buy', qty: 1 },
    now,
    session,
  );
  const bar = { time: market.eligibleBarAt, end: market.eligibleBarAt + minute, open: 1755000 };
  assert.equal(settle(account, 'NVDA', [bar], bar.end), true);
  assert.equal(account.cash, 6245000);
});
