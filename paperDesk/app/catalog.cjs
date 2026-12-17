const { unzipSync } = require('fflate');
const markets = ['NAS', 'NYS', 'AMS'];
function parse(bytes, exchange) {
  const archive = unzipSync(bytes, {
    filter: (f) => f.name.toUpperCase() === exchange + 'MST.COD' && f.originalSize < 16000000,
  });
  const raw = Object.values(archive)[0];
  if (!raw) throw Error('archive');
  const rows = new TextDecoder('euc-kr')
    .decode(raw)
    .trim()
    .split('\n')
    .map((line) => {
      const f = line.split('\t');
      const symbol = f[4]?.trim();
      if (f[2] !== exchange || !symbol || !/^[A-Z0-9./-]+$/.test(symbol))
        throw Error('invalid symbol');
      return { symbol, exchange, name: f[6].trim() || symbol, english: f[7].trim() };
    });
  if (rows.length < 100) throw Error('incomplete');
  return rows;
}
function directory(rows) {
  const map = new Map(rows.map((s) => [s.symbol, s]));
  if (map.size !== rows.length || !markets.every((e) => rows.some((s) => s.exchange === e)))
    throw Error('invalid catalog');
  return map;
}
function search(map, value) {
  const query = value.trim().toUpperCase().replace(/[.-]/g, '/');
  if (!query) return [];
  const normalizeSymbol = (symbol) => symbol.replace(/[.-]/g, '/');
  const rank = (s) => {
    const symbol = normalizeSymbol(s.symbol);
    return symbol === query ? 0 : symbol.startsWith(query) ? 1 : 2;
  };
  return [...map.values()]
    .filter(
      (s) =>
        normalizeSymbol(s.symbol).includes(query) ||
        [s.name, s.english].some((name) => name.toUpperCase().includes(value.trim().toUpperCase())),
    )
    .sort((a, b) => rank(a) - rank(b) || a.symbol.localeCompare(b.symbol));
}
module.exports = { parse, directory, search, markets };
