const assert = require('node:assert/strict');
const test = require('node:test');
const { setImmediate: settle } = require('node:timers/promises');
const { createExternalIndicators } = require('../app/externalIndicators.cjs');

test('FRED에서 CSV를 요청하고 결측을 건너뛰며 접근 거부를 구분한다', async () => {
  const client = createExternalIndicators(async (url, options) => {
    const symbol = new URL(url).searchParams.get('id');
    if (symbol === 'VIXCLS') return new Response(null, { status: 403 });
    if (symbol === 'NASDAQCOM') {
      assert.equal(options.headers.Accept, 'text/csv');
      return new Response(
        'observation_date,"NASDAQCOM"\r\n2026-12-17,"24000.1"\r\n2026-12-18,.\r\n2026-12-19,"24100.2"',
      );
    }
    return new Response(null, { status: 503 });
  }, '');
  client.refresh();
  await settle();
  const snapshot = client.snapshot();
  assert.deepEqual(snapshot.NASDAQCOM, { value: 24100.2, history: [24000.1, 24100.2] });
  assert.deepEqual(snapshot.VIXCLS, { stale: true, forbidden: true });
  assert.deepEqual(snapshot.SP500, { stale: true, forbidden: false });
});

test('Massive 연결 검증은 NQ 근월물 봉을 조회하고 키를 화면 상태에 넣지 않는다', async () => {
  const key = 'example-key';
  const client = createExternalIndicators(async (url, options) => {
    const target = new URL(url);
    if (target.hostname !== 'api.massive.com') return new Response(null, { status: 503 });
    assert.equal(options.headers.Authorization, 'Bearer ' + key);
    if (target.pathname.endsWith('/contracts')) {
      assert.equal(target.searchParams.get('product_code'), 'NQ');
      assert.deepEqual([...target.searchParams.keys()].sort(), [
        'active',
        'date',
        'limit',
        'product_code',
        'sort',
        'type',
      ]);
      assert.equal(target.searchParams.get('sort'), 'ticker.asc');
      return Response.json({
        results: [
          { ticker: 'NQU7', last_trade_date: '9999-09-17' },
          { ticker: 'NQZ6', last_trade_date: '2000-12-15' },
          { ticker: 'ESF7', last_trade_date: '9998-01-01' },
          { ticker: 'NQH7', last_trade_date: '9999-03-19' },
        ],
      });
    }
    assert.equal(target.pathname, '/futures/v1/aggs/NQH7');
    return Response.json({ results: [{ close: 24800 }, { close: 24790 }] });
  }, '');
  const verified = await client.verifyKey('massive', key);
  client.setKey('massive', key, verified);
  assert.deepEqual(client.snapshot().NQ, { value: 24800, history: [24790, 24800] });
  assert.equal(client.snapshot().futuresConfigured, true);
  assert.equal(JSON.stringify(client.snapshot()).includes(key), false);
  client.setKey('massive', undefined);
  assert.equal(client.snapshot().NQ, undefined);
});

test('Massive 연결 오류는 계약 조회와 시간봉 조회 단계를 구분한다', async () => {
  const cases = [
    { contracts: 401, bars: 200, error: 'MASSIVE_CONTRACTS_HTTP_401' },
    { contracts: 200, bars: 403, error: 'MASSIVE_BARS_HTTP_403' },
    { contracts: 200, bars: 200, error: 'MASSIVE_BARS_EMPTY' },
  ];
  for (const { contracts, bars, error } of cases) {
    const client = createExternalIndicators(async (url) => {
      const target = new URL(url);
      if (target.pathname.endsWith('/contracts')) {
        return Response.json(
          { results: [{ ticker: 'NQH7', last_trade_date: '9999-03-19' }] },
          { status: contracts },
        );
      }
      const time = BigInt(target.searchParams.get('window_start.lte'));
      assert.ok(time <= BigInt(Date.now() - 9 * 3600000) * 1000000n);
      return Response.json({ results: [] }, { status: bars });
    }, '');
    await assert.rejects(client.verifyKey('massive', 'example-key'), { message: error });
    assert.equal(client.snapshot().futuresConfigured, false);
  }
});

test('Massive는 빈 주말 계약 목록만 금요일로 재조회한다', async (t) => {
  t.mock.method(Date, 'now', () => Date.parse('2026-12-20T08:30:00Z'));
  const dates = [];
  const client = createExternalIndicators(async (url) => {
    const target = new URL(url);
    if (!target.pathname.endsWith('/contracts')) {
      assert.equal(target.pathname, '/futures/v1/aggs/NQH7');
      return Response.json({ results: [{ close: 24800 }] });
    }
    dates.push(target.searchParams.get('date'));
    return Response.json({
      results:
        dates.length === 1
          ? []
          : [
              { ticker: 'NQZ6', last_trade_date: '2026-12-18' },
              { ticker: 'NQH7', last_trade_date: '2027-03-19' },
            ],
    });
  }, '');
  assert.equal((await client.verifyKey('massive', 'example-key')).NQ.value, 24800);
  assert.deepEqual(dates, ['2026-12-20', '2026-12-18']);

  let requests = 0;
  const rejected = createExternalIndicators(async () => {
    requests++;
    return new Response(null, { status: 400 });
  }, '');
  await assert.rejects(rejected.verifyKey('massive', 'example-key'), {
    message: 'MASSIVE_CONTRACTS_HTTP_400',
  });
  assert.equal(requests, 1);
});
