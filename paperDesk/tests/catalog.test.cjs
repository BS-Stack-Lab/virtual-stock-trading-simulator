const test = require('node:test');
const assert = require('node:assert/strict');
const { directory, search } = require('../app/catalog.cjs');
const rows = require('../app/catalog.json');
const index = directory(rows);
test('미국 세 시장의 고유 종목과 한글·영문·티커 검색', () => {
  assert.ok(index.size > 10000);
  assert.equal(search(index, 'brk.b')[0].symbol, 'BRK/B');
  assert.equal(search(index, 'a')[0].symbol, 'A');
  assert.ok(search(index, '버크셔').some((s) => s.symbol === 'BRK/B'));
  assert.ok(search(index, 'microsoft').some((s) => s.symbol === 'MSFT'));
  assert.equal(search(index, '   ').length, 0);
  assert.throws(() => directory(rows.concat(rows[0])));
});
