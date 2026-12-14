const market = require('./tossMarket.cjs');
const orders = require('./tossOrders.cjs');
const { usSession } = require('./usSession.cjs');
const FIXTURE_SESSION = { open: market.OPEN, close: market.CLOSE };
const errors = new Set([
  'AUTH_FAILED',
  'RATE_LIMITED',
  'DATA_UNAVAILABLE',
  'INVALID_ORDER',
  'ORDER_CLOSED',
  'PERSIST_FAILED',
  'MARKET_CLOSED',
]);

const brokerSymbol = (instrumentId) => instrumentId.replace('/', '.');

function createSession({ getAccount, commit, selected, active, publish }) {
  let clock,
    client,
    page,
    symbol,
    busy,
    live = false,
    controller,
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
    const accountId = getAccount().id;
    if (live) clock = Date.now();
    else if (advance) clock = Math.min(clock + market.MINUTE, market.CLOSE);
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
      const failures = new Map();
      for (const id of new Set([instrument, ...due])) {
        if (epoch !== generation) return;
        try {
          pages.set(id, await source.candles(brokerSymbol(id), undefined, 200));
        } catch (error) {
          failures.set(id, error);
        }
      }
      if (epoch !== generation || !active() || accountId !== getAccount().id) return;
      change((account) =>
        due.map((id) => orders.settle(account, id, pages.get(id)?.bars ?? [], time)).some(Boolean),
      );
      if (failures.has(instrument)) throw failures.get(instrument);
      const data = pages.get(instrument);
      page = live
        ? { ...data, source: 'toss-candle-live', bars: data.bars.filter((bar) => bar.end <= time) }
        : data;
      symbol = instrument;
      status = data.bars.length ? (live ? '실제 1분봉' : '합성 데이터') : '분봉 없음';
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
  const sessionApi = {
    async start(connection) {
      generation++;
      busy = false;
      live = !!connection;
      controller = connection?.controller;
      clock = live ? Date.now() : market.OPEN + 90 * market.MINUTE;
      page = undefined;
      client = connection?.client ?? market.createClient(market.fixtureTransport(() => clock));
      await client.authenticate();
      await refresh();
    },
    stop() {
      if (getAccount().orders.some((o) => o.state === 'pending')) change(orders.cancelPending);
      generation++;
      busy = false;
      controller?.abort();
      controller = undefined;
      client = undefined;
    },
    refresh,
    invalidate() {
      generation++;
      busy = false;
      void refresh();
    },
    snapshot() {
      const currentPage = symbol === selected() ? page : null;
      const now = live ? Date.now() : clock;
      const session = live ? usSession(now) : FIXTURE_SESSION;
      const eligible = Math.floor(now / market.MINUTE) * market.MINUTE + market.MINUTE;
      const last = currentPage?.bars.at(-1);
      const canTrade =
        !!session &&
        now >= session.open &&
        eligible < session.close &&
        !!last &&
        (!live ||
          (last.time >= session.open &&
            now - last.end <= 3 * market.MINUTE &&
            status === '실제 1분봉'));
      return { clock: now, status, live, canTrade, page: currentPage };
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
            input.accountId !== getAccount().id ||
            !/^[A-Z][A-Z0-9.-]*$/.test(brokerSymbol(input.instrumentId))
          )
            throw Error('INVALID_ORDER');
          const now = live ? Date.now() : clock;
          if (
            live &&
            !sessionApi.snapshot().canTrade &&
            !getAccount().orders.some((o) => o.requestId === input.requestId)
          )
            throw Error('MARKET_CLOSED');
          return change((account) =>
            orders.submit(account, input, now, live ? usSession(now) : FIXTURE_SESSION),
          );
        }),
      'paper:cancel': (input) =>
        external(() => {
          if (
            !active() ||
            typeof input?.orderId !== 'string' ||
            input.accountId !== getAccount().id
          )
            throw Error('ORDER_CLOSED');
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
  return sessionApi;
}
module.exports = { createSession };
