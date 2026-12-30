const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createLocalWeb } = require('../app/localWeb.cjs');

test('브라우저 모드는 로컬 세션만 원장 조회와 주문 요청에 접근할 수 있다', async (t) => {
  const server = createLocalWeb(() => ({ account: { orders: [] } }));
  let submitted = 0;
  server.register('paper:submit', () => ++submitted);
  const url = new URL(await server.listen(0));
  t.after(() => server.close());
  assert.equal(url.hostname, '127.0.0.1');
  const headers = { Authorization: 'Bearer ' + url.hash.slice(1) };
  const call = (path, init) => fetch(url.origin + path, init);

  assert.equal((await call('/api/state')).status, 403);
  assert.equal((await call('/appUpdate.cjs')).status, 404);
  assert.deepEqual(await (await call('/api/state', { headers })).json(), {
    account: { orders: [] },
  });
  const submit = (origin) =>
    call('/api/paper:submit', {
      method: 'POST',
      headers: { ...headers, Origin: origin, 'Content-Type': 'application/json' },
      body: '[{}]',
    });
  assert.equal((await submit('https://example.com')).status, 403);
  assert.equal(submitted, 0);
  assert.equal(await (await submit(url.origin)).json(), 1);
});

test('체결 SSE는 같은 종목을 보는 탭의 토스 조회를 공유한다', async (t) => {
  const socket = new EventTarget();
  socket.readyState = 1;
  socket.close = () => {};
  let connections = 0;
  let declared;
  const declaration = new Promise((resolve) => (declared = resolve));
  socket.send = (data) => declared(JSON.parse(data));
  const server = createLocalWeb(
    () => ({}),
    async () => {
      connections++;
      setImmediate(() => socket.dispatchEvent(new Event('open')));
      return socket;
    },
  );
  let requests = 0;
  server.register('market:detail', (input) => {
    assert.deepEqual(input, { symbol: '005930', currency: 'KRW', kind: 'trades' });
    requests++;
    return { success: true, data: [{ time: 1798515540000, price: 180400, volume: 100 }] };
  });
  const url = new URL(await server.listen(0));
  const abort = new AbortController();
  t.after(() => {
    abort.abort();
    server.close();
  });
  const endpoint = url.origin + '/api/trades-stream?symbol=005930&currency=KRW';
  assert.equal((await fetch(endpoint)).status, 403);
  const options = {
    headers: { Authorization: 'Bearer ' + url.hash.slice(1) },
    signal: abort.signal,
  };
  const [first, second] = await Promise.all([fetch(endpoint, options), fetch(endpoint, options)]);
  const readers = [first, second].map((response) => {
    assert.match(response.headers.get('content-type'), /^text\/event-stream/);
    return response.body.getReader();
  });
  for (const reader of readers) {
    const { value } = await reader.read();
    assert.match(new TextDecoder().decode(value), /data: .*180400/);
  }
  assert.deepEqual(await declaration, [{ type: 'trade:kr', codes: ['005930'] }]);
  socket.dispatchEvent(
    new MessageEvent('message', {
      data: JSON.stringify({
        type: 'message',
        topic: 'trade:kr:005930',
        data: {
          timestamp: '2026-12-29T15:20:00+09:00',
          currency: 'KRW',
          price: '180500',
          volume: '5',
        },
      }),
    }),
  );
  for (const reader of readers) {
    const { value } = await reader.read();
    assert.match(new TextDecoder().decode(value), /data: .*180500/);
  }
  assert.equal(requests, 1);
  assert.equal(connections, 1);
});
