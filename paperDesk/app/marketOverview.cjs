const { setTimeout: delay } = require('node:timers/promises');
const indexSymbols = ['KOSPI', 'KOSDAQ'];
const indicatorSymbols = [
  ...indexSymbols,
  ...[2, 3, 5, 10, 20, 30].map((year) => 'KR_BOND_' + year + 'Y'),
];
const investorKeys = ['individual', 'foreigner', 'institution', 'otherCorporation'];

function numeric(value) {
  return typeof value === 'number' || (typeof value === 'string' && value.trim())
    ? Number(value)
    : NaN;
}

function netAmount(pair) {
  const buy = numeric(pair?.buyAmount);
  const sell = numeric(pair?.sellAmount);
  return Number.isSafeInteger(buy) && Number.isSafeInteger(sell) && buy >= 0 && sell >= 0
    ? buy - sell
    : null;
}

function dailyCloses(response) {
  if (!Array.isArray(response?.candles)) return null;
  return response.candles
    .map((candle) => [Date.parse(candle.timestamp), numeric(candle.closePrice)])
    .filter(([date, close]) => Number.isFinite(date) && Number.isFinite(close))
    .sort(([a], [b]) => a - b)
    .map(([, close]) => close);
}

function investorFlow(response) {
  if (!Array.isArray(response?.records)) return undefined;
  const row = response.records[0];
  if (!row || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)) return null;
  return {
    date: row.date,
    amounts: investorKeys.map((key) => netAmount(row[key])),
  };
}

function createMarketOverview(publish, now = Date.now) {
  let generation = 0;
  let prices = {};
  let history = {};
  let flows = {};
  let nextPrice = 0;
  let nextDetails = 0;
  function refresh(client) {
    const time = now();
    const current = generation;
    function update(operation, apply) {
      return operation
        .then((result) => {
          if (current !== generation) return;
          apply(result);
          publish();
        })
        .catch(() => {});
    }
    if (time >= nextPrice) {
      nextPrice = time + 60000;
      void update(client.indicators(), (rows) => {
        if (!Array.isArray(rows)) return;
        for (const row of rows) {
          const value = numeric(row.lastPrice);
          if (indicatorSymbols.includes(row.symbol) && Number.isFinite(value))
            prices[row.symbol] = value;
        }
      });
    }
    if (time < nextDetails) return;
    nextDetails = time + 300000;
    async function refreshHistory() {
      for (const symbol of indicatorSymbols) {
        if (current !== generation) return;
        await update(client.indicatorCandles(symbol), (response) => {
          const closes = dailyCloses(response);
          if (closes) history[symbol] = closes;
        });
        if (symbol !== indicatorSymbols.at(-1)) await delay(250, undefined, { ref: false });
      }
    }
    void refreshHistory();
    for (const symbol of indexSymbols)
      void update(client.indicatorInvestors(symbol), (response) => {
        const flow = investorFlow(response);
        if (flow !== undefined) flows[symbol] = flow;
      });
  }
  return {
    refresh,
    snapshot: () => ({ prices, history, flows }),
    reset() {
      generation++;
      prices = {};
      history = {};
      flows = {};
      nextPrice = nextDetails = 0;
    },
  };
}

module.exports = { createMarketOverview, indicatorSymbols, indexSymbols };
