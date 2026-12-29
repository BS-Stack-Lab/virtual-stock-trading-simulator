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
