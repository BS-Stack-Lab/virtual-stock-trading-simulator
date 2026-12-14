const { STOCKS } = require('./exchange.cjs');
const round = (n) => Math.round(n / 100) * 100;
function demoHistory(index, now) {
  const base = STOCKS[index].base;
  const stable = STOCKS[index].english
    ? [...STOCKS[index].symbol].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 0)
    : ['NVDA', 'AAPL', 'TSLA', 'MSFT', 'AMZN', 'GOOGL', 'KO', 'SPY'].indexOf(STOCKS[index].symbol);
  let seed = stable + 117;
  const rng = () => (seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296;
  let last = base;
  const trend = [1, -1, 1, 1, -1, 1, -1, 1][stable % 8];
  return Array.from({ length: 240 }, (_, i) => {
    const open = last;
    const move = trend * 0.00012 + (rng() - 0.5) * 0.0028 + Math.sin(i / 5 + stable) * 0.00038;
    last = round(open * (1 + move));
    return {
      time: Math.floor(now / 60000) * 60000 - (239 - i) * 60000,
      open,
      close: last,
      high: round(Math.max(open, last) + rng() * base * 0.0009),
      low: round(Math.min(open, last) - rng() * base * 0.0009),
      volume: Math.floor(5000 + rng() ** 2 * 52000),
    };
  });
}
function demoTick(last, now) {
  const price = last + 100 * (Math.floor(Math.random() * 9) - 4);
  const size = () => Math.floor(Math.random() * 55) + 4;
  return {
    at: now,
    price,
    volume: Math.floor(Math.random() * 750) + 10,
    bid: price - 100,
    ask: price + 100,
    bids: size(),
    asks: size(),
  };
}
module.exports = { demoHistory, demoTick };
