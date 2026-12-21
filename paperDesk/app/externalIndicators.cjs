const FRED = 'https://fred.stlouisfed.org/graph/fredgraph.csv';
const UPBIT = 'https://api.upbit.com/v1';
const MASSIVE = 'https://api.massive.com/futures/v1';
const DAY = 86400000;
const FRED_SERIES = ['NASDAQCOM', 'SP500', 'VIXCLS'];

function createExternalIndicators(fetchData = fetch, massiveKey = process.env.MASSIVE_API_KEY) {
  let fredKey;
  const revisions = { fred: 0, massive: 0 };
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
    if (!response.ok) throw Error('HTTP_' + response.status);
    return response;
  }
  function series(history, value = history.at(-1)) {
    if (!positive(value)) throw Error('INDICATOR_EMPTY');
    return { value, history: history.filter(positive).slice(-24) };
  }
  async function fred(key, now, token = fredKey) {
    if (token) {
      const query = new URLSearchParams({
        series_id: key,
        api_key: token,
        file_type: 'json',
        sort_order: 'desc',
        limit: '40',
      });
      const result = await (
        await request('https://api.stlouisfed.org/fred/series/observations?' + query)
      ).json();
      return series(
        result.observations
          .map((row) => Number(row.value))
          .filter(positive)
          .reverse(),
      );
    }
    const query = new URLSearchParams({ id: key, cosd: date(now - 60 * DAY) });
    const csv = await (await request(FRED + '?' + query, { Accept: 'text/csv' })).text();
    const [header, ...rows] = csv.trim().split(/\r?\n/);
    if (header.split(',')[1]?.trim().replaceAll('"', '') !== key) throw Error('INDICATOR_FORMAT');
    return series(
      rows.map((line) => Number(line.split(',')[1]?.trim().replaceAll('"', ''))).filter(positive),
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
  async function massiveJson(url, headers, stage) {
    try {
      return await (await request(url, headers)).json();
    } catch (error) {
      const code = /^HTTP_[1-5][0-9]{2}$/.test(error.message) ? error.message : 'UNAVAILABLE';
      throw Error('MASSIVE_' + stage + '_' + code, { cause: error });
    }
  }
  async function futures(now, token = massiveKey) {
    const headers = { Authorization: 'Bearer ' + token };
    const asOf = now - 8 * 3600000;
    const contractDate = date(asOf);
    async function nearestContract(lookupDate) {
      const query = new URLSearchParams({
        date: lookupDate,
        product_code: 'NQ',
        active: 'true',
        type: 'single',
        sort: 'ticker.asc',
        limit: '100',
      });
      const { results } = await massiveJson(MASSIVE + '/contracts?' + query, headers, 'CONTRACTS');
      return (results ?? [])
        .filter(
          ({ ticker, last_trade_date }) =>
            /^NQ[FGHJKMNQUVXZ][0-9]{1,4}$/.test(ticker ?? '') &&
            /^\d{4}-\d{2}-\d{2}$/.test(last_trade_date ?? '') &&
            last_trade_date >= contractDate,
        )
        .sort((a, b) => a.last_trade_date.localeCompare(b.last_trade_date))[0]?.ticker;
    }

    let ticker = await nearestContract(contractDate);
    const weekday = new Date(asOf).getUTCDay();
    if (!ticker && (weekday === 0 || weekday === 6)) {
      ticker = await nearestContract(date(asOf - (weekday === 0 ? 2 : 1) * DAY));
    }
    if (!ticker) throw Error('MASSIVE_CONTRACTS_EMPTY');
    const barsQuery = new URLSearchParams({
      resolution: '1hour',
      'window_start.lte': String(BigInt(asOf - 3600000) * 1000000n),
      sort: 'window_start.desc',
      limit: '24',
    });
    const bars = await massiveJson(MASSIVE + '/aggs/' + ticker + '?' + barsQuery, headers, 'BARS');
    const history = (bars.results ?? [])
      .reverse()
      .map((row) => row.close)
      .filter(positive);
    if (!history.length) throw Error('MASSIVE_BARS_EMPTY');
    return series(history);
  }
  function refresh(now = Date.now()) {
    const schedule = (key, interval, load, provider) => {
      if (now < (next.get(key) ?? 0)) return;
      const revision = revisions[provider];
      next.set(key, Infinity);
      void load()
        .then((value) => {
          if (revision !== revisions[provider]) return;
          values[key] = value;
          next.set(key, Date.now() + interval);
        })
        .catch((error) => {
          if (revision !== revisions[provider]) return;
          const forbidden = error.message.endsWith('HTTP_403');
          values[key] = { ...values[key], stale: true, forbidden };
          next.set(key, Date.now() + (forbidden ? interval : Math.min(interval, 60000)));
        });
    };
    for (const key of FRED_SERIES) schedule(key, 15 * 60000, () => fred(key, now), 'fred');
    schedule('BTC', 30000, bitcoin);
    schedule('XAU', 30000, gold);
    if (massiveKey) schedule('NQ', 300000, () => futures(now), 'massive');
  }
  function setKey(provider, key, verified) {
    revisions[provider]++;
    if (provider === 'fred') fredKey = key;
    else massiveKey = key;
    for (const symbol of provider === 'fred' ? FRED_SERIES : ['NQ']) {
      if (verified?.[symbol]) {
        values[symbol] = verified[symbol];
        next.set(symbol, Date.now() + (provider === 'fred' ? 900000 : 300000));
      } else {
        delete values[symbol];
        next.delete(symbol);
      }
    }
    refresh();
  }
  async function verifyKey(provider, key) {
    const now = Date.now();
    if (provider === 'massive') return { NQ: await futures(now, key) };
    return Object.fromEntries(
      await Promise.all(FRED_SERIES.map(async (symbol) => [symbol, await fred(symbol, now, key)])),
    );
  }
  return {
    refresh,
    setKey,
    verifyKey,
    snapshot: () => ({ ...values, futuresConfigured: !!massiveKey, fredConfigured: !!fredKey }),
  };
}

module.exports = { createExternalIndicators };
