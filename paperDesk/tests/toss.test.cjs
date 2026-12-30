const test = require('node:test');
const assert = require('node:assert/strict');
const {
  OPEN,
  CLOSE,
  MINUTE,
  parseCandles,
  createClient,
  fixtureTransport,
} = require('../app/tossMarket.cjs');
const { newAccount, submit, settle, cancel, transact } = require('../app/tossOrders.cjs');
const accept = OPEN + 10 * MINUTE;
const order = { requestId: 'sample', instrumentId: 'NVDA', side: 'buy', qty: 1 };
test('토스 분봉 종료 시각과 오프셋을 정규화하고 중복을 제거한다', () => {
  const row = {
    timestamp: '2026-12-14T23:41:00+09:00',
    openPrice: '100.12',
    highPrice: '101',
    lowPrice: '99',
    closePrice: '100',
    volume: '123',
    currency: 'USD',
  };
  const bars = parseCandles({
    candles: [row, { ...row, timestamp: new Date(accept + MINUTE).toISOString() }],
  });
  assert.equal(bars.length, 1);
  assert.equal(bars[0].time, accept);
  assert.equal(bars[0].open, 1001200);
  assert.deepEqual(parseCandles({ candles: [] }), []);
});
test('주문 이후 첫 적격 확정 봉에서 한 번만 체결하고 원장을 일치시킨다', () => {
  const a = newAccount();
  const result = submit(a, order, accept);
  assert.deepEqual(submit(a, order, accept + MINUTE), result);
  assert.throws(() => submit(a, { ...order, qty: 2 }, accept), /INVALID_ORDER/);
  const old = { time: accept, end: accept + MINUTE, open: 999999 };
  const eligible = { time: accept + MINUTE, end: accept + 2 * MINUTE, open: 1100000 };
  assert.equal(settle(a, 'NVDA', [old, eligible], eligible.end - 1), false);
  assert.equal(settle(a, 'NVDA', [eligible, old], eligible.end), true);
  assert.equal(settle(a, 'NVDA', [eligible], eligible.end), false);
  assert.equal(a.fills[0].priceUnits, eligible.open);
  assert.equal(
    a.cash,
    a.cashEntries.reduce((sum, e) => sum + e.deltaUnits, 0),
  );
});
test('누락 봉에는 만료, 잔고 부족에는 거절, 취소 주문에는 체결 없음', () => {
  const a = newAccount();
  const canceled = submit(a, order, accept);
  cancel(a, canceled.orderId);
  assert.throws(() => cancel(a, canceled.orderId), /ORDER_CLOSED/);
  submit(a, { ...order, requestId: 'large', qty: 100000 }, accept);
  submit(a, { ...order, requestId: 'missing' }, accept - MINUTE);
  settle(a, 'NVDA', [{ time: accept + MINUTE, end: accept + 2 * MINUTE, open: 1100000 }], CLOSE);
  assert.deepEqual(
    a.orders.map((o) => o.state),
    ['canceled', 'rejected', 'expired'],
  );
  assert.equal(a.fills.length, 0);
});
test('실제 시세 시장가는 누락된 대상 분봉 다음의 확정 분봉에서 체결한다', () => {
  const account = newAccount({ source: 'live' });
  submit(account, order, accept);
  const stale = { time: accept, end: accept + MINUTE, open: 900000 };
  const later = { time: accept + 2 * MINUTE, end: accept + 3 * MINUTE, open: 1100000 };
  assert.equal(settle(account, 'NVDA', [stale, later], later.end - 1), false);
  assert.equal(settle(account, 'NVDA', [stale, later], later.end), true);
  assert.equal(account.fills[0].priceUnits, later.open);
});
test('저장 실패가 체결, 원장, 잔고를 바꾸지 않는다', () => {
  const a = newAccount();
  submit(a, order, accept);
  const before = structuredClone(a);
  assert.throws(
    () =>
      transact(
        a,
        (next) =>
          settle(
            next,
            'NVDA',
            [{ time: accept + MINUTE, end: accept + 2 * MINUTE, open: 1100000 }],
            accept + 2 * MINUTE,
          ),
        () => {
          throw Error('disk');
        },
      ),
    /PERSIST_FAILED/,
  );
  assert.deepEqual(a, before);
});
test('토큰 재사용, 429 재시도, 중복 요청과 페이지 경계를 검증한다', async () => {
  let now = accept;
  const fixture = fixtureTransport(() => now);
  const calls = [];
  let throttle = true;
  const client = createClient(
    async (path, options) => {
      calls.push([path, options.method]);
      if (path.includes('candles') && throttle) {
        throttle = false;
        return { status: 429, headers: new Map([['Retry-After', '2']]) };
      }
      return fixture(path, options);
    },
    () => now,
  );
  await assert.rejects(client.candles('NVDA', undefined, 5), /RATE_LIMITED/);
  await assert.rejects(client.candles('NVDA', undefined, 5), /RATE_LIMITED/);
  now += 2000;
  const [first, duplicate] = await Promise.all([
    client.candles('NVDA', undefined, 5),
    client.candles('NVDA', undefined, 5),
  ]);
  assert.deepEqual(first, duplicate);
  const second = await client.candles('NVDA', first.nextBefore, 5);
  assert.equal(second.bars.at(-1).time, first.bars[0].time);
  assert.equal(calls.filter(([path]) => path === '/oauth2/token').length, 1);
  assert.ok(
    calls.every(([path, method]) =>
      path === '/oauth2/token'
        ? method === 'POST'
        : path.startsWith('/api/v1/candles?') && method === 'GET',
    ),
  );
});

test('토큰이 폐기된 섹터 조회를 새 토큰으로 한 번 다시 조회한다', async () => {
  let issued = 0;
  const authenticated = [];
  const client = createClient(async (url, options) => {
    if (url === '/oauth2/token') {
      return Response.json({ access_token: 'token-' + ++issued, expires_in: 60 });
    }
    authenticated.push(options.headers.Authorization);
    if (authenticated.length === 1) return new Response(null, { status: 401 });
    return Response.json({ result: { stocks: [{ symbol: 'MSFT' }] } });
  });
  assert.deepEqual(await client.sectorStocks('87'), { stocks: [{ symbol: 'MSFT' }] });
  assert.deepEqual(authenticated, ['Bearer token-1', 'Bearer token-2']);
});
