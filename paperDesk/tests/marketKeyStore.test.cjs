const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { createMarketKeyStore } = require('../app/marketKeyStore.cjs');

test('시장 데이터 키가 앱 데이터에서 복원되고 제공사별로 교체 및 삭제된다', (t) => {
  const directory = fs.mkdtempSync(join(tmpdir(), 'pista-market-keys-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const massive = createMarketKeyStore(directory, 'massive');
  const fred = createMarketKeyStore(directory, 'fred');
  const legacy = join(directory, 'massive-market-key.enc');
  fs.writeFileSync(legacy, 'legacy');
  assert.equal(massive.read(), null);
  massive.save('example-key');
  massive.save('replacement-key');
  fred.save('a'.repeat(32));
  assert.equal(createMarketKeyStore(directory, 'massive').read(), 'replacement-key');
  const file = join(directory, 'market-keys', 'massive.json');
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.throws(() => massive.save(''), /MARKET_KEY_INVALID/);
  assert.equal(massive.read(), 'replacement-key');
  massive.clear();
  assert.equal(massive.read(), null);
  assert.equal(fs.existsSync(legacy), false);
  assert.equal(fred.read(), 'a'.repeat(32));
});
