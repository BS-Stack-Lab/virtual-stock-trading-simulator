const { randomUUID } = require('node:crypto');
const { emptyAccount } = require('./exchange.cjs');
const { MINUTE, OPEN, CLOSE, SOURCE } = require('./tossMarket.cjs');

function newAccount({ id = 'toss', name = '기본 합성 계좌', source = 'fixture', amount } = {}) {
  const account = emptyAccount();
  return {
    ...account,
    id,
    name,
    source,
    cash: amount ?? account.cash,
    mode: 'toss-candle',
    currency: 'USD',
    fills: [],
    cashEntries: [
      {
        id: 'initial',
        accountId: id,
        deltaUnits: amount ?? account.cash,
        kind: 'initial',
        createdAtUtc: Date.now(),
      },
    ],
  };
}
const answer = (order) => ({
  orderId: order.id,
  status: order.state,
  eligibleBarAt: order.eligibleBarAt,
});

function submit(account, request, now, session = { open: OPEN, close: CLOSE }, usdKrw) {
  const { requestId, instrumentId, side, qty, limit = 0 } = request;
  if (
    typeof requestId !== 'string' ||
    !/^[a-zA-Z0-9-]{1,80}$/.test(requestId) ||
    !['buy', 'sell'].includes(side) ||
    !Number.isSafeInteger(qty) ||
    qty < 1 ||
    qty > 100000 ||
    !Number.isSafeInteger(limit) ||
    limit < 0 ||
    limit > (usdKrw ? 100000000 : 1000000) * 10000
  )
    throw Error('INVALID_ORDER');
  const existing = account.orders.find((order) => order.requestId === requestId);
  if (existing) {
    if (
      existing.symbol !== instrumentId ||
      existing.side !== side ||
      existing.qty !== qty ||
      (existing.limit ?? 0) !== limit
    )
      throw Error('INVALID_ORDER');
    return answer(existing);
  }
  const eligibleBarAt = Math.floor(now / MINUTE) * MINUTE + MINUTE;
  if (!session || now < session.open || eligibleBarAt >= session.close)
    throw Error('INVALID_ORDER');
  const order = {
    id: randomUUID(),
    requestId,
    accountId: account.id,
    symbol: instrumentId,
    side,
    qty,
    at: now,
    acceptedAtUtc: now,
    eligibleBarAt,
    sessionClose: session.close,
    remaining: qty,
    limit,
    ...(usdKrw && { usdKrw }),
    amount: 0,
    state: 'pending',
  };
  account.orders.push(order);
  return answer(order);
}

function close(order, state, reason) {
  order.state = state;
  order.closed = reason;
}

function cancel(account, id) {
  const order = account.orders.find((item) => item.id === id);
  if (order?.state !== 'pending') throw Error('ORDER_CLOSED');
  close(order, 'canceled', '취소');
  return answer(order);
}

function settle(account, instrumentId, bars, now) {
  let changed = false;
  const confirmed = bars.filter((bar) => bar.end <= now).sort((a, b) => a.time - b.time);
  for (const order of account.orders) {
    if (order.state !== 'pending' || order.symbol !== instrumentId) continue;
    const expires = (order.sessionClose ?? CLOSE) + (account.source === 'live' ? MINUTE : 0);
    if (account.source === 'live' && now >= expires) {
      close(order, 'expired', '적격 분봉 미확인');
      changed = true;
      continue;
    }
    const buy = order.side === 'buy';
    const limit = order.limit;
    const bar = confirmed.find((candidate) => {
      if (candidate.time < order.eligibleBarAt || candidate.end > (order.sessionClose ?? CLOSE))
        return false;
      if (!limit) return account.source === 'live' || candidate.time === order.eligibleBarAt;
      return buy ? candidate.low <= limit : candidate.high >= limit;
    });
    if (!bar) {
      if (now >= expires) {
        close(order, 'expired', '적격 분봉 미확인');
        changed = true;
      }
      continue;
    }
    changed = true;
    const nativePrice = limit
      ? buy
        ? Math.min(bar.open, limit)
        : Math.max(bar.open, limit)
      : bar.open;
    const priceUnits = order.usdKrw ? Math.round(nativePrice / order.usdKrw) : nativePrice;
    const amount = priceUnits * order.qty;
    const position = account.positions[instrumentId] ?? { shares: 0, cost: 0 };
    const cash = account.cash + (buy ? -amount : amount);
    const shares = position.shares + (buy ? order.qty : -order.qty);
    const allocated = buy ? 0 : Math.round(position.cost * (order.qty / position.shares));
    const cost = position.cost + (buy ? amount : -allocated);
    const realized = account.realized + (buy ? 0 : amount - allocated);
    if (
      shares < 0 ||
      cash < 0 ||
      ![amount, cash, shares, cost, realized].every(Number.isSafeInteger)
    ) {
      close(order, 'rejected', shares < 0 ? '보유 수량 부족' : '예수금 또는 금액 범위 부족');
      continue;
    }
    account.cash = cash;
    account.realized = realized;
    if (shares) account.positions[instrumentId] = { shares, cost };
    else delete account.positions[instrumentId];
    Object.assign(order, { state: 'filled', remaining: 0, amount, filledAt: now });
    account.fills.push({
      orderId: order.id,
      qty: order.qty,
      priceUnits,
      ...(order.usdKrw && { nativePriceUnits: nativePrice, currency: 'KRW' }),
      barAtUtc: bar.time,
      recordedAtUtc: now,
      source: account.source === 'live' ? 'toss-candle-live' : SOURCE,
    });
    account.cashEntries.push({
      id: order.id,
      accountId: account.id,
      fillOrderId: order.id,
      deltaUnits: buy ? -amount : amount,
      kind: 'fill',
      createdAtUtc: now,
    });
  }
  return changed;
}
function cancelPending(account) {
  for (const order of account.orders)
    if (order.state === 'pending') close(order, 'canceled', '연습 세션 종료');
}
function transact(current, mutate, persist) {
  const next = structuredClone(current);
  const result = mutate(next);
  if (result === false) return { account: current, result };
  try {
    persist(next);
  } catch {
    throw Error('PERSIST_FAILED');
  }
  return { account: next, result };
}
module.exports = { newAccount, submit, cancel, settle, cancelPending, transact };
