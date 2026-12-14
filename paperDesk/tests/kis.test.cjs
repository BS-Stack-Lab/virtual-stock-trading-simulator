const test = require('node:test');
const assert = require('node:assert/strict');
const { connect, decode, readBars } = require('../app/kis.cjs');
const { STOCKS } = require('../app/exchange.cjs');
const now = Date.parse('2026-12-11T15:00:00Z');
const row = {
  kymd: '20261212',
  khms: '000000',
  open: '120',
  high: '125',
  low: '119',
  last: '124.56',
  evol: '19',
};
const quote = [
  'DNASNVDA',
  'NVDA',
  '4',
  '20261211',
  '100000',
  '20261212',
  '000000',
  8,
  5,
  0,
  0,
  '124.55',
  '124.56',
  8,
  5,
  0,
  0,
];
test('한국 시각 기준 분봉 정렬, 잘못된 봉 제외', () => {
  const [a, b] = readBars({
    rt_cd: '0',
    output2: [row, { ...row, high: '117' }, { ...row, kymd: '20261211', khms: '235900' }],
  });
  assert.equal(a.time, now - 60000);
  assert.equal(b.time, now);
  assert.equal(b.close, 1245600);
  assert.throws(() => readBars({ rt_cd: '1' }));
});
test('KIS 1호가 위치, 잔량, 다중 응답과 지연 거절', () => {
  const fields = quote.concat(Array(54).fill('0')).join('^');
  const s = '0|HDFSASP0|002|' + fields + '^' + fields;
  const ticks = decode(s, now);
  assert.equal(ticks.length, 2);
  assert.deepEqual(ticks[0], {
    at: now,
    bid: 1245500,
    ask: 1245600,
    bids: 8,
    asks: 5,
    symbol: 'NVDA',
  });
  assert.deepEqual(decode(s, now + 11000), []);
  assert.deepEqual(decode('0|HDFSASP0|001|bad', now), []);
});
test('KIS 체결가, 등락률, 단일 체결량 파싱', () => {
  const trade = [
    'DNASNVDA',
    'NVDA',
    '4',
    '20261211',
    '20261211',
    '100000',
    '20261212',
    '000000',
    120,
    125,
    119,
    124.56,
    2,
    1.56,
    1.27,
    124.55,
    124.56,
    8,
    5,
    10,
    10000,
    0,
    0,
    0,
    0,
    1,
  ];
  assert.deepEqual(decode('0|HDFSCNT0|001|' + trade.join('^'), now), [
    {
      symbol: 'NVDA',
      at: now,
      price: 1245600,
      volume: 10,
      tradeBook: { bid: 1245500, ask: 1245600, bids: 8, asks: 5 },
      rate: 1.27,
    },
  ]);
});
test('인증, 분봉 및 시세 구독만 호출하고 연결 종료 시 구독 중단', async (t) => {
  const requests = [],
    sent = [];
  const fixture = 'offline-fixture';
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    const endpoint = new URL(url);
    requests.push([opts.method ?? 'GET', endpoint.pathname]);
    assert.equal(endpoint.origin, 'https://openapi.koreainvestment.com:9443');
    assert.equal(opts.redirect, 'error');
    return {
      ok: true,
      json: async () => ({
        access_token: fixture,
        approval_key: fixture,
        rt_cd: '0',
        output2: [row],
      }),
    };
  });
  const original = globalThis.WebSocket;
  let ws;
  globalThis.WebSocket = class {
    constructor() {
      ws = this;
      this.readyState = 1;
    }
    send(value) {
      sent.push(JSON.parse(value));
    }
    close() {
      this.readyState = 3;
      this.onclose();
    }
  };
  t.after(() => {
    globalThis.WebSocket = original;
  });
  const feed = await connect({ key: fixture, secret: fixture }, { status: () => {} });
  try {
    ws.onopen();
    assert.equal((await feed.history(STOCKS[0]))[0].time, now);
    await new Promise((resolve) => setTimeout(resolve, 420));
    assert.deepEqual(
      sent.slice(0, 2).map((m) => m.body.input.tr_id),
      ['HDFSASP0', 'HDFSCNT0'],
    );
    assert.equal(sent[0].body.input.tr_key, 'DNASNVDA');
    assert.deepEqual(requests, [
      ['POST', '/oauth2/tokenP'],
      ['POST', '/oauth2/Approval'],
      ['GET', '/uapi/overseas-price/v1/quotations/inquire-time-itemchartprice'],
    ]);
  } finally {
    feed.stop();
  }
  assert.equal(ws.readyState, 3);
});

test('시세 41건 안에서 종목 수를 우선하고 여분으로 독립 호가 구독', () => {
  const { plan } = require('../app/kis.cjs');
  const stocks = Array.from({ length: 45 }, (_, i) => ({ exchange: 'NAS', symbol: 'S' + i }));
  for (const n of [1, 18, 20, 21, 40, 41, 45]) {
    const keys = plan(stocks.slice(0, n));
    assert.equal(keys.length, Math.min(2 * n, 41));
    assert.equal(new Set(keys).size, keys.length);
    assert.equal(keys.filter((k) => k.startsWith('HDFSCNT0')).length, Math.min(n, 41));
    assert.ok(keys.every((k) => /^HDFS(ASP0|CNT0):DNASS[0-9]+$/.test(k)));
  }
});
