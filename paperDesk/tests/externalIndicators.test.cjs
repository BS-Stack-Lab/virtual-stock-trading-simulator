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
      return Response.json({ results: [{ ticker: 'NQH7' }] });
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
