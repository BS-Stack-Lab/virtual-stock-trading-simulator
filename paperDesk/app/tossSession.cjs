const { setTimeout: delay } = require('node:timers/promises');
const market = require('./tossMarket.cjs');
const { createMarketOverview } = require('./marketOverview.cjs');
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

const domestic = (symbol) => /^[0-9][A-Z0-9]{5}$/.test(symbol);
const candleCurrency = (symbol) => (domestic(symbol) ? 'KRW' : 'USD');
function tradingSession(symbol, now) {
  if (!domestic(symbol)) return usSession(now);
  // KRX regular hours. Submission also requires fresh bars from this session.
  const korea = new Date(now + 9 * 3600000);
  if ([0, 6].includes(korea.getUTCDay())) return null;
  const open = Date.UTC(korea.getUTCFullYear(), korea.getUTCMonth(), korea.getUTCDate());
  return { open, close: open + 390 * market.MINUTE };
}
const brokerSymbol = (instrumentId) => instrumentId.replace('/', '.');
const marketDate = (time) => Math.floor((time + 9 * 3600000) / 86400000);

async function detailDailyCandles(source, symbol, currency, isCurrent) {
  const first = await source.candles(symbol, undefined, 200, '1d', currency, currency === 'USD');
  if (!first.bars.length) return first;
  const cutoff = marketDate(first.bars.at(-1).time) - 364;
  let history = first.bars;
  let nextHistoryBefore = first.nextBefore;
  if (marketDate(history[0].time) > cutoff && first.nextBefore && isCurrent()) {
    const previous = await source
      .candles(symbol, first.nextBefore, 100, '1d', currency, currency === 'USD')
      .catch(() => null);
    if (previous) {
      history = [...previous.bars, ...history];
      nextHistoryBefore = previous.nextBefore;
    }
  }
  const result = { ...first, historyBars: history, nextHistoryBefore };
  if (marketDate(history[0].time) > cutoff) return result;
  const year = history.filter(({ time }) => marketDate(time) >= cutoff);
  return {
    ...result,
    range52Weeks: {
      low: Math.min(...year.map(({ low }) => low)),
      high: Math.max(...year.map(({ high }) => high)),
    },
  };
}

function createSession({ getAccount, commit, selected, active, publish }) {
  const exchangeHistory = [];
  let clock,
    client,
    page,
    symbol,
    busy,
    live = false,
    controller,
    generation = 0;
  let status = '대기';
  let directory = new Map();
  const domesticDirectory = new Map();
  let directoryRequest;
  let directoryExpires = 0;
  const marketDirectories = new Map();
  async function loadDirectory() {
    if (!live || !client) throw Error('DATA_UNAVAILABLE');
    if (Date.now() < directoryExpires) return directory;
    if (directoryRequest) return directoryRequest;
    const source = client;
    const request = (async () => {
      const markets = [
        ['NASDAQ', 'NAS'],
        ['NYSE', 'NYS'],
        ['AMEX', 'AMS'],
        ['US_ETC', 'US_ETC'],
      ];
      const entries = new Map();
      for (const [market, exchange] of markets) {
        let rows = marketDirectories.get(market);
        if (!rows) {
          for (let attempt = 0; attempt < 3; attempt++) {
            try {
              rows = await source.listedStocks(market);
              break;
            } catch (error) {
              if (source !== client) throw error;
              if (error.message !== 'RATE_LIMITED' || attempt === 2) break;
              await delay(1250 * (attempt + 1));
            }
          }
          if (source !== client) throw Error('DATA_UNAVAILABLE');
          if (!Array.isArray(rows)) continue;
          marketDirectories.set(market, rows);
        }
        for (const row of rows) {
          if (
            typeof row.symbol !== 'string' ||
            !/^[A-Z0-9.-]+$/.test(row.symbol) ||
            typeof row.name !== 'string'
          )
            continue;
          const symbol = row.symbol.replace('.', '/');
          if (!entries.has(symbol))
            entries.set(symbol, { symbol, exchange, name: row.name || symbol, english: '' });
        }
      }
      if (!entries.size) throw Error('DATA_UNAVAILABLE');
      directory = entries;
      directoryExpires =
        Date.now() + (marketDirectories.size === markets.length ? 86400000 : 60000);
      if (marketDirectories.size === markets.length) marketDirectories.clear();
      return directory;
    })();
    directoryRequest = request;
    try {
      return await request;
    } finally {
      if (directoryRequest === request) directoryRequest = undefined;
    }
  }
  let catalogSymbols = [];
  let catalogQueue = [];
  let catalogEpoch = 0;
  let quotes = {};
  let sharesOutstanding = {};
  let rankings = {};
  const overview = createMarketOverview(publish);
  let industries = {};
  let sectorStats = {};
  let etfDepths = new Map();
  let domesticIndustries = {};
  const sectorLookups = new Map();
  const nextSectorLookup = new Map();
  async function refreshIndustries(market = 'US') {
    if (
      !active() ||
      !live ||
      !client ||
      sectorLookups.has(market) ||
      Date.now() < (nextSectorLookup.get(market) ?? 0)
    )
      return;
    const names = market === 'KR' ? domesticIndustries : industries;
    const source = client;
    const load = (async () => {
      const { sectors } = await source.sectors();
      let incomplete = false;
      const validSectors = sectors.filter(
        ({ sectorId, name, depth }) =>
          Number.isInteger(depth) &&
          depth >= 0 &&
          depth <= 2 &&
          /^[A-Za-z0-9_-]{1,40}$/.test(sectorId) &&
          typeof name === 'string' &&
          name.trim(),
      );
      async function loadMembers(sectorId, kind) {
        await delay(250, undefined, { ref: false });
        if (source !== client) return [];
        const request = () =>
          kind === 'stocks'
            ? source.sectorStocks(sectorId, market)
            : source.sectorEtfs(sectorId, market);
        try {
          let result;
          try {
            result = await request();
          } catch (error) {
            if (error.message !== 'RATE_LIMITED') throw error;
            await delay(1250, undefined, { ref: false });
            if (source !== client) return [];
            result = await request();
          }
          if (Array.isArray(result?.[kind])) return result[kind];
        } catch {
          incomplete = true;
          return [];
        }
        incomplete = true;
        return [];
      }
      for (const { sectorId, name } of validSectors.filter(({ depth }) => depth === 0)) {
        if (source !== client) return;
        const stocks = await loadMembers(sectorId, 'stocks');
        if (source !== client) return;
        for (const row of stocks) {
          if (typeof row.symbol !== 'string' || !/^[A-Z0-9.-]+$/.test(row.symbol)) continue;
          names[row.symbol] ??= name;
          if (market !== 'US') continue;
          const stats = (sectorStats[row.symbol] ??= {});
          const volume = row.volume == null ? NaN : Number(row.volume);
          const amount = row.tradingAmount == null ? NaN : Number(row.tradingAmount);
          if (Number.isFinite(volume) && volume >= 0) stats.volume = volume;
          if (row.currency === 'KRW' && Number.isFinite(amount) && amount >= 0)
            stats.amountKrw = amount;
        }
        if (stocks.length) publish();
      }
      const etfIndustries = {};
      for (const { sectorId, name, depth } of validSectors.sort(
        (a, b) => b.depth - a.depth || a.sectorId.localeCompare(b.sectorId),
      )) {
        if (source !== client) return;
        const etfs = await loadMembers(sectorId, 'etfs');
        if (source !== client) return;
        let changed = false;
        for (const { symbol } of etfs) {
          if (typeof symbol !== 'string' || !/^[A-Z0-9.-]+$/.test(symbol) || etfIndustries[symbol])
            continue;
          etfIndustries[symbol] = name;
          const key = market + ':' + symbol;
          if ((etfDepths.get(key) ?? -1) > depth) continue;
          etfDepths.set(key, depth);
          names[symbol] = name;
          changed = true;
        }
        if (changed) publish();
      }
      if (source !== client) return;
      nextSectorLookup.set(market, Date.now() + (incomplete ? 900000 : 300000));
      publish();
    })();
    sectorLookups.set(market, load);
    try {
      await load;
    } catch {
      if (source === client) nextSectorLookup.set(market, Date.now() + 3600000);
    } finally {
      if (sectorLookups.get(market) === load) sectorLookups.delete(market);
    }
  }
  let nextRankings = 0;
  let fx;
  let nextPrices = 0;
  let nextFx = 0;
  let listRequest;
  async function refreshList() {
    if (!live || !client || !active()) return;
    overview.refresh(client);
    if (listRequest) return;
    const source = client;
    const batch = catalogQueue.shift();
    const holdings = Object.keys(getAccount().positions).filter(domestic);
    const symbols = batch?.symbols ?? [...new Set([...catalogSymbols, ...holdings])];
    const epoch = catalogEpoch;
    const now = Date.now();
    const tasks = [];
    if (symbols.length && (batch || now >= nextPrices)) {
      nextPrices = now + 15000;
      if (batch)
        tasks.push(
          source.stocks(symbols.map(brokerSymbol)).then((rows) => {
            if (source !== client || epoch !== catalogEpoch || !Array.isArray(rows)) return;
            const requested = new Map(symbols.map((id) => [brokerSymbol(id), id]));
            for (const row of rows) {
              const id = requested.get(row.symbol);
              const shares = Number(row.sharesOutstanding);
              if (id && row.currency === 'USD' && Number.isFinite(shares) && shares > 0)
                sharesOutstanding[id] = shares;
            }
          }),
        );
      tasks.push(
        source.prices(symbols.map(brokerSymbol)).then((rows) => {
          if (source !== client || epoch !== catalogEpoch) return;
          if (!Array.isArray(rows)) return;
          const bySymbol = new Map(rows.map((row) => [row.symbol, row]));
          Object.assign(
            quotes,
            Object.fromEntries(
              symbols.flatMap((id) => {
                const row = bySymbol.get(brokerSymbol(id));
                const units = Math.round(Number(row?.lastPrice) * 10000);
                return row?.currency === candleCurrency(id) &&
                  Number.isSafeInteger(units) &&
                  units > 0
                  ? [[id, units]]
                  : [[id, quotes[id] ?? null]];
              }),
            ),
          );
        }),
      );
    }
    if (now >= nextRankings) {
      nextRankings = now + 60000;
      tasks.push(
        source.rankings().then((result) => {
          if (source !== client || !Array.isArray(result?.rankings)) return;
          rankings = Object.fromEntries(
            result.rankings
              .filter((row) => row.currency === 'USD')
              .map((row) => [
                row.symbol,
                {
                  change: row.price?.changeRate == null ? null : Number(row.price.changeRate) * 100,
                  volume: row.tradingVolume == null ? null : Number(row.tradingVolume),
                  // US market-wide turnover is returned in KRW, even for USD quotes.
                  amountKrw: row.tradingAmount == null ? null : Number(row.tradingAmount),
                },
              ]),
          );
        }),
      );
    }
    if (now >= nextFx) {
      nextFx = now + 5000;
      tasks.push(
        source.exchangeRate().then((row) => {
          if (source !== client) return;
          const rate = Number(row?.rate);
          const until = Date.parse(row?.validUntil);
          if (
            row?.baseCurrency === 'USD' &&
            row.quoteCurrency === 'KRW' &&
            Number.isFinite(rate) &&
            rate > 0 &&
            until > Date.now()
          ) {
            fx = { rate, until };
            exchangeHistory.push(rate);
            if (exchangeHistory.length > 24) exchangeHistory.shift();
            nextFx = Math.max(Date.now() + 3000, until);
          }
        }),
      );
    }
    if (!tasks.length) return;
    const request = Promise.allSettled(tasks);
    listRequest = request;
    await request;
    if (listRequest !== request) return;
    listRequest = undefined;
    publish();
    if (catalogQueue.length) void refreshList();
  }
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
          pages.set(
            id,
            await source.candles(brokerSymbol(id), undefined, 200, '1m', candleCurrency(id)),
          );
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
      void refreshList();
      void refreshIndustries();
    },
    stop() {
      if (getAccount().orders.some((o) => o.state === 'pending')) change(orders.cancelPending);
      generation++;
      busy = false;
      controller?.abort();
      controller = undefined;
      client = undefined;
      directory = new Map();
      domesticDirectory.clear();
      directoryRequest = undefined;
      directoryExpires = 0;
      marketDirectories.clear();
      listRequest = undefined;
      quotes = {};
      rankings = {};
      overview.reset();
      industries = {};
      sectorStats = {};
      etfDepths = new Map();
      domesticIndustries = {};
      sectorLookups.clear();
      nextSectorLookup.clear();
      sharesOutstanding = {};
      nextRankings = 0;
      fx = undefined;
      exchangeHistory.length = 0;
      nextPrices = nextFx = 0;
    },
    tradeSocket(rejectedToken) {
      if (!active() || !live || !client) throw Error('DATA_UNAVAILABLE');
      return client.tradeSocket(rejectedToken);
    },
    refresh,
    refreshList,
    refreshIndustries,
    loadDirectory,
    directoryEntry: (symbol) => directory.get(symbol) ?? domesticDirectory.get(symbol),
    setCatalog(symbols, reset) {
      if (reset) {
        catalogEpoch++;
        catalogQueue = [];
      }
      catalogSymbols = symbols;
      if (symbols.length) catalogQueue.push({ symbols });
      void refreshList();
    },
    invalidate() {
      generation++;
      busy = false;
      void refresh();
    },
    snapshot() {
      const currentPage = symbol === selected() ? page : null;
      const now = live ? Date.now() : clock;
      const session = live ? tradingSession(selected(), now) : FIXTURE_SESSION;
      const eligible = Math.floor(now / market.MINUTE) * market.MINUTE + market.MINUTE;
      const last = currentPage?.bars.at(-1);
      const canTrade =
        !!session &&
        now >= session.open &&
        eligible < session.close &&
        !!last &&
        (!domestic(selected()) || fx?.until > now) &&
        (!live ||
          (last.time >= session.open &&
            now - last.end <= 3 * market.MINUTE &&
            status === '실제 1분봉'));
      return {
        clock: now,
        status,
        live,
        canTrade,
        orderBlockReason:
          !canTrade && live
            ? !session || now < session.open || eligible >= session.close
              ? '정규장이 끝났거나 아직 열리지 않았어요.'
              : domestic(selected()) && !(fx?.until > now)
                ? '주문에 필요한 토스 환율을 기다리고 있어요.'
                : '주문에 필요한 최신 확정 1분봉을 기다리고 있어요.'
            : null,
        page: currentPage,
        quotes,
        rankings,
        overview: overview.snapshot(),
        industries,
        domesticIndustries,
        sectorStats,
        sharesOutstanding,
        exchangeRate: fx?.until > now ? fx.rate : null,
        lastExchangeRate: fx?.rate ?? null,
        exchangeHistory,
      };
    },
    handlers: {
      'market:rankings': (input) =>
        external(async () => {
          if (!active() || !live || !client || !input) throw Error('DATA_UNAVAILABLE');
          const source = client;
          const result = await source.rankings(input);
          if (!Array.isArray(result?.rankings)) throw Error('DATA_UNAVAILABLE');
          if (input.marketCountry === 'KR') void refreshIndustries('KR');
          const names = input.marketCountry === 'KR' ? domesticIndustries : industries;
          const currency = input.marketCountry === 'KR' ? 'KRW' : 'USD';
          const rows = result.rankings.filter(
            (row) => row.currency === currency && /^[A-Z0-9.-]+$/.test(row.symbol ?? ''),
          );
          const symbols = [...new Set(rows.map(({ symbol }) => symbol))].slice(0, 100);
          const details = symbols.length ? await source.stocks(symbols).catch(() => []) : [];
          const metadata = new Map(
            (Array.isArray(details) ? details : []).map((row) => [row.symbol, row]),
          );
          if (source !== client || !live) throw Error('DATA_UNAVAILABLE');
          if (currency === 'KRW') {
            for (const row of rows.filter((row) => domestic(row.symbol))) {
              const name = metadata.get(row.symbol)?.name ?? row.name;
              const nativePrice = Math.round(Number(row.price?.lastPrice) * 10000);
              if (Number.isSafeInteger(nativePrice) && nativePrice > 0)
                quotes[row.symbol] = nativePrice;
              domesticDirectory.set(row.symbol, {
                symbol: row.symbol,
                name: name || row.symbol,
                exchange: 'KRX',
              });
            }
          }
          return {
            rankedAt: result.rankedAt,
            rows: rows.map((row) => ({
              ...row,
              name: metadata.get(row.symbol)?.name,
              shares: metadata.get(row.symbol)?.sharesOutstanding,
              industry: names[row.symbol],
            })),
          };
        }),
      'market:detail': (input) =>
        external(async () => {
          const source = client;
          if (
            !live ||
            !source ||
            !/^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(input?.symbol ?? '') ||
            !['KRW', 'USD'].includes(input?.currency) ||
            ![
              '1d',
              '1m',
              'book',
              'trades',
              'stock',
              'short',
              'investor',
              'lending',
              'credit',
            ].includes(input?.kind)
          )
            throw Error('DATA_UNAVAILABLE');
          if (
            input.before !== undefined &&
            (!['1d', '1m'].includes(input.kind) ||
              typeof input.before !== 'string' ||
              !/(?:Z|[+-]\d\d:\d\d)$/.test(input.before) ||
              !Number.isFinite(Date.parse(input.before)))
          )
            throw Error('DATA_UNAVAILABLE');
          if (['short', 'investor', 'lending', 'credit'].includes(input.kind)) {
            if (
              input.currency !== 'KRW' ||
              !/^[A-Z0-9]{6}$/.test(input.symbol) ||
              (input.until !== undefined &&
                (typeof input.until !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(input.until)))
            )
              throw Error('DATA_UNAVAILABLE');
            const result = await source.stockStudy(input.symbol, input.kind, input.until);
            if (source !== client || !live) throw Error('DATA_UNAVAILABLE');
            return result;
          }
          if (input.kind === 'trades') {
            const result = await source.trades(input.symbol, input.currency);
            if (source !== client || !live) throw Error('DATA_UNAVAILABLE');
            return result;
          }
          if (input.kind === 'stock') {
            const stocks = await source.stocks([input.symbol]);
            if (source !== client || !live) throw Error('DATA_UNAVAILABLE');
            const item =
              Array.isArray(stocks) &&
              stocks.find(
                (stock) => stock.symbol === input.symbol && stock.currency === input.currency,
              );
            return {
              name: typeof item?.name === 'string' ? item.name.trim() : null,
              shares: Number(item?.sharesOutstanding),
            };
          }
          const result =
            input.kind === 'book'
              ? await source.orderbook(input.symbol)
              : input.kind === '1d' && !input.before
                ? await detailDailyCandles(
                    source,
                    input.symbol,
                    input.currency,
                    () => live && source === client,
                  )
                : await source.candles(
                    input.symbol,
                    input.before,
                    200,
                    input.kind,
                    input.currency,
                    input.kind === '1d' && input.currency === 'USD',
                  );
          if (source !== client || !live) throw Error('DATA_UNAVAILABLE');
          return result;
        }),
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
          return client.candles(
            brokerSymbol(input.instrumentId),
            input.before,
            input.limit ?? 100,
            '1m',
            candleCurrency(input.instrumentId),
          );
        }),
      'paper:submit': (input) =>
        external(() => {
          if (
            !active() ||
            input?.instrumentId !== selected() ||
            input.accountId !== getAccount().id ||
            !(
              /^[A-Z][A-Z0-9.-]*$/.test(brokerSymbol(input.instrumentId)) ||
              (live && domesticDirectory.has(input.instrumentId))
            )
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
            orders.submit(
              account,
              input,
              now,
              live ? tradingSession(selected(), now) : FIXTURE_SESSION,
              domestic(selected()) ? fx?.rate : undefined,
            ),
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
