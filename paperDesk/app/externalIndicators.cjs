const FRED = 'https://fred.stlouisfed.org/graph/fredgraph.csv';
const UPBIT = 'https://api.upbit.com/v1';
const MASSIVE = 'https://api.massive.com/futures/v1';
const DAY = 86400000;

function createExternalIndicators(fetchData = fetch, massiveKey = process.env.MASSIVE_API_KEY) {
  const values = {};
  const next = new Map();
  let goldTimestamp;
  const date = (time) => new Date(time).toISOString().slice(0, 10);
  const positive = (value) => Number.isFinite(value) && value > 0;
  async function request(url, headers) {
    const response = await fetchData(url, {
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) throw Error('INDICATOR_UNAVAILABLE');
    return response;
  }
  function series(history, value = history.at(-1)) {
    if (!positive(value)) throw Error('INDICATOR_EMPTY');
    return { value, history: history.filter(positive).slice(-24) };
  }
  async function fred(key, now) {
    const query = new URLSearchParams({ id: key, cosd: date(now - 60 * DAY) });
    const csv = await (await request(FRED + '?' + query)).text();
    return series(
      csv
        .trim()
        .split(/\r?\n/)
        .slice(1)
        .map((line) => Number(line.split(',')[1]))
        .filter(positive),
    );
  }
  async function bitcoin() {
    const [ticker, candles] = await Promise.all([
      request(UPBIT + '/ticker?markets=KRW-BTC').then((r) => r.json()),
      request(UPBIT + '/candles/minutes/1?market=KRW-BTC&count=24').then((r) => r.json()),
    ]);
    return series(
      candles.reverse().map((row) => row.trade_price),
      ticker[0]?.trade_price,
    );
  }
  async function gold() {
    const { price, updatedAt } = await (await request('https://api.gold-api.com/price/XAU')).json();
    if (!positive(price)) throw Error('INDICATOR_EMPTY');
    const history = values.XAU?.history ?? [];
    if (updatedAt === goldTimestamp && history.length) return series(history, price);
    goldTimestamp = updatedAt;
    return series([...history, price], price);
  }
  async function futures(now) {
    const headers = { Authorization: 'Bearer ' + massiveKey };
    const asOf = now - 8 * 3600000;
    const query = new URLSearchParams({
      date: date(asOf),
      product_code: 'NQ',
      active: 'true',
      type: 'single',
      'last_trade_date.gt': date(asOf),
      sort: 'last_trade_date.asc',
      limit: '1',
    });
    const contracts = await (await request(MASSIVE + '/contracts?' + query, headers)).json();
    const ticker = contracts.results?.[0]?.ticker;
    if (!/^NQ[FGHJKMNQUVXZ][0-9]{1,4}$/.test(ticker ?? '')) throw Error('INDICATOR_EMPTY');
    const barsQuery = new URLSearchParams({
      resolution: '1hour',
      'window_start.lt': String(BigInt(asOf) * 1000000n),
      sort: 'window_start.desc',
      limit: '24',
    });
    const bars = await (
      await request(MASSIVE + '/aggs/' + ticker + '?' + barsQuery, headers)
    ).json();
    return series(
      (bars.results ?? [])
        .reverse()
        .map((row) => row.close)
        .filter(positive),
    );
  }
  function refresh(now = Date.now()) {
    const schedule = (key, interval, load) => {
      if (now < (next.get(key) ?? 0)) return;
      next.set(key, Infinity);
      void load()
        .then((value) => {
          values[key] = value;
        })
        .catch(() => {
          values[key] = { ...values[key], stale: true };
        })
        .finally(() => next.set(key, Date.now() + interval));
    };
    for (const key of ['NASDAQCOM', 'SP500', 'VIXCLS'])
      schedule(key, 15 * 60000, () => fred(key, now));
    schedule('BTC', 30000, bitcoin);
    schedule('XAU', 30000, gold);
    if (massiveKey) schedule('NQ', 300000, () => futures(now));
  }
  return { refresh, snapshot: () => ({ ...values, futuresConfigured: !!massiveKey }) };
}

module.exports = { createExternalIndicators };
