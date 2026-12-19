const { setTimeout: delay } = require('node:timers/promises');
const indexSymbols = ['KOSPI', 'KOSDAQ'];
const indicatorSymbols = [
  ...indexSymbols,
  ...[2, 3, 5, 10, 20, 30].map((year) => 'KR_BOND_' + year + 'Y'),
];
function numeric(value) {
  return typeof value === 'number' || (typeof value === 'string' && value.trim())
    ? Number(value)
    : NaN;
}

function dailyCloses(response) {
  if (!Array.isArray(response?.candles)) return null;
  return response.candles
    .map((candle) => [Date.parse(candle.timestamp), numeric(candle.closePrice)])
    .filter(([date, close]) => Number.isFinite(date) && Number.isFinite(close))
    .sort(([a], [b]) => a - b)
    .map(([, close]) => close);
}

function createMarketOverview(publish, now = Date.now) {
  let generation = 0;
  let prices = {};
  let history = {};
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
  }
  return {
    refresh,
    snapshot: () => ({ prices, history }),
    reset() {
      generation++;
      prices = {};
      history = {};
      nextPrice = nextDetails = 0;
    },
  };
}

module.exports = { createMarketOverview, indicatorSymbols };
