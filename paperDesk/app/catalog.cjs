const { unzipSync } = require('fflate');
const fs = require('node:fs');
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
async function refresh(file) {
  const rows = (
    await Promise.all(
      markets.map(async (exchange) => {
        const response = await fetch(
          'https://new.real.download.dws.co.kr/common/master/' +
            exchange.toLowerCase() +
            'mst.cod.zip',
          { signal: AbortSignal.timeout(15000), redirect: 'error' },
        );
        if (!response.ok) throw Error('download');
        return parse(new Uint8Array(await response.arrayBuffer()), exchange);
      }),
    )
  ).flat();
  const map = directory(rows);
  fs.writeFileSync(file + '.tmp', JSON.stringify(rows));
  fs.renameSync(file + '.tmp', file);
  return map;
}
module.exports = { parse, directory, search, refresh, markets };
