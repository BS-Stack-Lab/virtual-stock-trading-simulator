const test = require('node:test');
const assert = require('node:assert/strict');
const {
  emptyAccount,
  submit,
  updateBook,
  match,
  available,
  isOpen,
  closeOrders,
  UNIT,
  START,
} = require('../app/exchange.cjs');
const now = 50000;
const tick = { at: now, bid: 99 * UNIT, ask: 100 * UNIT, bids: 2, asks: 3 };
const buy = (qty, limit = 0) => ({ side: 'buy', qty, limit: limit * UNIT, symbol: 'NVDA' });
function setup() {
  return { a: emptyAccount(), b: updateBook(null, tick, now) };
}
test('시장가 잔량 한도와 나머지 자동 취소, 동일 호가 중복 소비 방지', () => {
  const { a, b } = setup();
  const o = submit(a, b, buy(5), now);
  assert.equal(o.remaining, 2);
  assert.equal(o.closed, '잔량 부족');
  assert.equal(a.cash, START - 300 * UNIT);
  const same = updateBook(b, { ...tick, at: now + 1000 }, now + 1000);
  assert.equal(same.asks, 0);
  assert.equal(submit(a, same, buy(1), now + 1000).amount, 0);
  assert.equal(updateBook(same, { ...tick, at: now + 2000, asks: 5 }, now + 2000).asks, 2);
});
test('지정가 미체결, 가격·시간 우선, 부분 체결과 예약금 반환', () => {
  const { a, b } = setup();
  const first = submit(a, b, buy(1, 96), now);
  const second = submit(a, b, buy(2, 98), now);
  const third = submit(a, b, buy(2, 98), now);
  assert.equal(available(a, 'AAPL').cash, START - 488 * UNIT);
  const lower = updateBook(b, { ...tick, bid: 94 * UNIT, ask: 95 * UNIT }, now);
  match(a, 'NVDA', lower, now);
  assert.equal(first.remaining, 1);
  assert.equal(second.remaining, 0);
  assert.equal(third.remaining, 1);
  assert.equal(a.positions.NVDA.cost, 285 * UNIT);
  assert.equal(available(a, 'NVDA').cash, START - (285 + 96 + 98) * UNIT);
  closeOrders(a, '취소');
  assert.equal(available(a, 'NVDA').cash, a.cash);
});
test('매도 예약, 초과 매도 거절, 매수호가에 부분 체결 후 손익 반영', () => {
  const { a, b } = setup();
  submit(a, b, buy(3), now);
  const sell = { ...buy(3, 101), side: 'sell' };
  const order = submit(a, b, sell, now);
  assert.equal(available(a, 'NVDA').shares, 0);
  assert.match(submit(a, b, sell, now), /부족/);
  const next = updateBook(b, { ...tick, bid: 102 * UNIT, ask: 103 * UNIT }, now);
  match(a, 'NVDA', next, now);
  assert.equal(order.remaining, 1);
  assert.ok(isOpen(order));
  assert.equal(a.realized, 4 * UNIT);
  assert.equal(a.positions.NVDA.cost, 100 * UNIT);
});
test('현금 부족, 음수·소수 수량, 시세 지연, 비정상 호가 거절', () => {
  const { a, b } = setup();
  for (const qty of [101, -1, 0, 1.5, NaN])
    assert.equal(typeof submit(a, b, buy(qty), now), 'string');
  assert.match(submit(a, b, buy(1), now + 10001), /호가/);
  assert.equal(updateBook(b, { ...tick, bid: 101 * UNIT }, now), null);
  assert.equal(updateBook(b, { ...tick, bids: -1 }, now), null);
  assert.equal(a.orders.length, 0);
});
