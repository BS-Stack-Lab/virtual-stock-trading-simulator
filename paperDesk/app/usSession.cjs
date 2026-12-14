const { MINUTE } = require('./tossMarket.cjs');

const holidays = new Set([
  '2026-01-01',
  '2026-01-19',
  '2026-02-16',
  '2026-04-03',
  '2026-05-25',
  '2026-06-19',
  '2026-07-03',
  '2026-09-07',
  '2026-11-26',
  '2026-12-25',
  '2027-01-01',
  '2027-01-18',
  '2027-02-15',
  '2027-03-26',
  '2027-05-31',
  '2027-06-18',
  '2027-07-05',
  '2027-09-06',
  '2027-11-25',
  '2027-12-24',
]);
const early = new Set(['2026-11-27', '2026-12-24', '2027-11-26']);
const clock = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  weekday: 'short',
});
function usSession(now) {
  const parts = Object.fromEntries(
    clock.formatToParts(now).map(({ type, value }) => [type, value]),
  );
  const date = [parts.year, parts.month, parts.day].join('-');
  if (
    !['2026', '2027'].includes(parts.year) ||
    holidays.has(date) ||
    ['Sat', 'Sun'].includes(parts.weekday)
  )
    return null;
  const minute = Number(parts.hour) * 60 + Number(parts.minute);
  const midnight = Math.floor(now / MINUTE) * MINUTE - minute * MINUTE;
  return {
    open: midnight + 570 * MINUTE,
    close: midnight + (early.has(date) ? 780 : 960) * MINUTE,
  };
}
module.exports = { usSession };
