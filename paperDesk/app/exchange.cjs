const UNIT = 10000;
const START = 10000 * UNIT;
const MAX_AGE = 10000;
const STOCKS = [
  ['NVDA', '엔비디아', 'NAS', 142.18],
  ['AAPL', '애플', 'NAS', 226.51],
  ['TSLA', '테슬라', 'NAS', 338.32],
  ['MSFT', '마이크로소프트', 'NAS', 417.28],
  ['AMZN', '아마존', 'NAS', 218.36],
  ['GOOGL', '알파벳 A', 'NAS', 184.63],
  ['KO', '코카콜라', 'NYS', 69.23],
  ['SPY', 'S&P 500 ETF', 'AMS', 587.23],
].map(([symbol, name, exchange, base]) => ({
  symbol,
  name,
  exchange,
  base: Math.round(base * UNIT),
}));
const isPrice = (value) => Number.isSafeInteger(value) && value > 0 && value <= 1000000 * UNIT;
const isSize = (value) => Number.isSafeInteger(value) && value >= 0;
function emptyAccount() {
  return { cash: START, positions: {}, orders: [], realized: 0 };
}
function isOpen(order) {
  return order.remaining > 0 && !order.closed;
}
function available(account, symbol) {
  let cash = account.cash;
  let shares = account.positions[symbol]?.shares ?? 0;
  for (const o of account.orders.filter(isOpen)) {
    if (o.side === 'buy')
      cash -= o.remaining * (o.usdKrw ? Math.round(o.limit / o.usdKrw) : o.limit);
    else if (o.symbol === symbol) shares -= o.remaining;
  }
  return { cash, shares };
}
function isFresh(book, now) {
  return !!book && now - book.at <= MAX_AGE && book.at - now <= 2000;
}
function updateBook(previous, tick, now) {
  if (
    !isFresh(tick, now) ||
    !isPrice(tick.bid) ||
    !isPrice(tick.ask) ||
    tick.bid > tick.ask ||
    !isSize(tick.bids) ||
    !isSize(tick.asks)
  )
    return null;
  if (previous && previous.at > tick.at) return previous;
  const book = { ...tick };
  // A repeated snapshot must not restore liquidity already consumed locally.
  for (const side of ['bid', 'ask']) {
    const size = side + 's';
    const raw = 'shown' + side;
    book[raw] = tick[size];
    if (previous?.[side] === tick[side]) {
      book[size] = Math.max(0, previous[size] + tick[size] - previous[raw]);
    }
  }
  return book;
}
function match(account, symbol, book, now) {
  if (!isFresh(book, now)) return false;
  let changed = false;
  for (const side of ['buy', 'sell']) {
    const buy = side === 'buy';
    const price = buy ? book.ask : book.bid;
    const size = buy ? 'asks' : 'bids';
    const queue = account.orders
      .filter((o) => o.symbol === symbol && o.side === side && isOpen(o))
      .sort((a, b) => (buy ? b.limit - a.limit : a.limit - b.limit) || a.id - b.id);
    for (const o of queue) {
      if (o.limit && (buy ? o.limit < price : o.limit > price)) continue;
      const count = Math.min(book[size], o.remaining);
      if (!count) break;
      const pos = (account.positions[symbol] ??= { shares: 0, cost: 0 });
      const amount = price * count;
      if (buy) {
        account.cash -= amount;
        pos.shares += count;
        pos.cost += amount;
      } else {
        const cost = Math.round(pos.cost * (count / pos.shares));
        pos.cost -= cost;
        pos.shares -= count;
        account.cash += amount;
        account.realized += amount - cost;
        if (!pos.shares) delete account.positions[symbol];
      }
      o.amount += amount;
      o.remaining -= count;
      o.filledAt = now;
      book[size] -= count;
      changed = true;
    }
  }
  return changed;
}
function submit(account, book, request, now) {
  const { symbol, side, qty, limit } = request;
  if (
    !STOCKS.some((s) => s.symbol === symbol) ||
    !['buy', 'sell'].includes(side) ||
    !Number.isInteger(qty) ||
    qty < 1 ||
    qty > 100000 ||
    (limit !== 0 && !isPrice(limit))
  )
    return '주문 가격과 수량을 확인하세요.';
  if (!isFresh(book, now)) return '최신 호가가 없어 주문할 수 없습니다.';
  const funds = available(account, symbol);
  if (side === 'buy' && (limit || book.ask) * qty > funds.cash)
    return '주문 가능 금액이 부족합니다.';
  if (side === 'sell' && qty > funds.shares) return '매도할 수 있는 주식이 부족합니다.';
  const order = {
    symbol,
    side,
    qty,
    limit,
    at: now,
    id: account.orders.length + 1,
    remaining: qty,
    amount: 0,
  };
  account.orders.push(order);
  match(account, symbol, book, now);
  if (!limit && order.remaining) order.closed = '잔량 부족';
  return order;
}
function closeOrders(account, reason) {
  for (const o of account.orders.filter(isOpen)) o.closed = reason;
}
module.exports = {
  UNIT,
  START,
  STOCKS,
  emptyAccount,
  isOpen,
  available,
  isFresh,
  isPrice,
  updateBook,
  match,
  submit,
  closeOrders,
};
