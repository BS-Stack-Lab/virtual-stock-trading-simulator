const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

const { aggregate } = vm.runInNewContext(
  fs.readFileSync(require.resolve('../app/chart.js'), 'utf8') + '\n({ aggregate });',
  { window: {} },
);

test('주봉·월봉·연봉은 거래일 경계별로 시고저종과 거래량을 합친다', () => {
  const bar = (date, open, high, low, close, volume) => ({
    time: Date.parse(date + 'T15:00:00Z'),
    open,
    high,
    low,
    close,
    volume,
  });
  const bars = [
    bar('2026-08-27', 10, 14, 9, 12, 100),
    bar('2026-08-30', 12, 16, 11, 15, 200),
    bar('2026-08-31', 15, 18, 13, 14, 300),
  ];
  const summarize = (period) =>
    Array.from(aggregate(bars, period), ({ time, open, high, low, close, volume }) => [
      new Date(time).toISOString().slice(0, 10),
      open,
      high,
      low,
      close,
      volume,
    ]);
  assert.deepEqual(summarize('week'), [
    ['2026-08-24', 10, 14, 9, 12, 100],
    ['2026-08-31', 12, 18, 11, 14, 500],
  ]);
  assert.deepEqual(summarize('year'), [['2026-01-01', 10, 18, 9, 14, 600]]);
  assert.deepEqual(summarize('month'), [
    ['2026-08-01', 10, 16, 9, 15, 300],
    ['2026-09-01', 15, 18, 13, 14, 300],
  ]);
});
