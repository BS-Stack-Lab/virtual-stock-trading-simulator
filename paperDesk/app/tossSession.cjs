const market = require('./tossMarket.cjs');
const orders = require('./tossOrders.cjs');
const errors = new Set([
  'AUTH_FAILED',
  'RATE_LIMITED',
  'DATA_UNAVAILABLE',
  'INVALID_ORDER',
  'ORDER_CLOSED',
  'PERSIST_FAILED',
]);

const brokerSymbol = (instrumentId) => instrumentId.replace('/', '.');

function createSession({ getAccount, commit, selected, active, publish }) {
  let clock,
    client,
    page,
    symbol,
    busy,
    generation = 0;
  let status = '대기';
  const external = async (callback) => {
    try {
      return { success: true, data: await callback(), error: null };
    } catch (error) {
      return {
        success: false,
        data: null,
        error: { code: errors.has(error.message) ? error.message : 'DATA_UNAVAILABLE' },
      };
    }
  };
  function change(mutator) {
    const current = getAccount();
    return orders.transact(current, mutator, commit).result;
  }
  async function refresh(advance = false) {
    if (!active() || busy || !client) return;
    const source = client;
    busy = true;
    const epoch = generation;
    const instrument = selected();
    if (advance) clock = Math.min(clock + market.MINUTE, market.CLOSE);
    const time = clock;
    try {
      const due = [
        ...new Set(
          getAccount()
            .orders.filter((o) => o.state === 'pending' && o.eligibleBarAt + market.MINUTE <= time)
            .map((o) => o.symbol),
        ),
      ];
      const pages = new Map();
      for (const id of new Set([instrument, ...due])) {
        if (epoch !== generation) return;
        pages.set(id, await source.candles(brokerSymbol(id), undefined, 200));
      }
      if (epoch !== generation || !active()) return;
      change((account) =>
        due.map((id) => orders.settle(account, id, pages.get(id).bars, time)).some(Boolean),
      );
      const data = pages.get(instrument);
      page = data;
      symbol = instrument;
      status = data.bars.length ? '합성 데이터' : '분봉 없음';
    } catch (error) {
      if (epoch === generation) status = error.message;
    } finally {
      if (epoch === generation) {
        busy = false;
        publish();
        if (instrument !== selected()) void refresh();
      }
    }
  }
  return {
    async start() {
      generation++;
      busy = false;
      clock = market.OPEN + 90 * market.MINUTE;
      page = undefined;
      client = market.createClient(market.fixtureTransport(() => clock));
      await client.authenticate();
      await refresh();
    },
    stop() {
      if (getAccount().orders.some((o) => o.state === 'pending')) change(orders.cancelPending);
      generation++;
      busy = false;
      client = undefined;
    },
    refresh,
    snapshot() {
      return { clock, status, page: symbol === selected() ? page : null };
    },
    handlers: {
      'market:candles': (input) =>
        external(async () => {
          if (
            !active() ||
            !client ||
            input?.instrumentId !== selected() ||
            (input.limit !== undefined &&
              (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > 200)) ||
            (input.before !== undefined &&
              (typeof input.before !== 'string' ||
                !/(?:Z|[+-]\d\d:\d\d)$/.test(input.before) ||
                !Number.isFinite(Date.parse(input.before))))
          )
            throw Error('DATA_UNAVAILABLE');
          return client.candles(brokerSymbol(input.instrumentId), input.before, input.limit ?? 100);
        }),
      'paper:submit': (input) =>
        external(() => {
          if (
            !active() ||
            input?.instrumentId !== selected() ||
            !/^[A-Z][A-Z0-9.-]*$/.test(brokerSymbol(input.instrumentId))
          )
            throw Error('INVALID_ORDER');
          return change((account) => orders.submit(account, input, clock));
        }),
      'paper:cancel': (input) =>
        external(() => {
          if (!active() || typeof input?.orderId !== 'string') throw Error('ORDER_CLOSED');
          return change((account) => orders.cancel(account, input.orderId));
        }),
      'paper:snapshot': () =>
        external(() => {
          if (!active()) throw Error('DATA_UNAVAILABLE');
          const account = getAccount();
          return {
            account,
            positions: account.positions,
            orders: account.orders,
            fills: account.fills,
            sourceStatus: status,
          };
        }),
    },
  };
}
module.exports = { createSession };
