const et = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/New_York',
  hour: '2-digit',
  minute: '2-digit',
});
const day = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  month: '2-digit',
  day: '2-digit',
});
function aggregate(bars, interval) {
  const groups = [];
  const step = interval * 60000;
  for (const bar of bars) {
    const time = Math.floor(bar.time / step) * step;
    const prev = groups.at(-1);
    if (!prev || prev.time !== time) groups.push({ ...bar, time });
    else {
      prev.high = Math.max(prev.high, bar.high);
      prev.low = Math.min(prev.low, bar.low);
      prev.volume += bar.volume;
      prev.close = bar.close;
    }
  }
  return groups;
}
window.drawChart = function (
  stock,
  interval,
  isLine,
  cursor,
  num,
  isDomestic,
  { showAverages, showBands, showVolume },
) {
  const canvas = document.querySelector('canvas');
  const c = canvas.getContext('2d');
  const w = canvas.clientWidth,
    h = canvas.clientHeight;
  if (!w || !h) return;
  const scale = window.devicePixelRatio;
  canvas.width = w * scale;
  canvas.height = h * scale;
  c.scale(scale, scale);
  c.font = '12px Pretendard, -apple-system, "Segoe UI", sans-serif';
  const right = w - 63;
  const daily = interval === 0;
  const source = daily ? stock.bars : aggregate(stock.bars, interval);
  const bars = source.slice(-Math.floor(right / 8));
  const offset = source.length - bars.length;
  const averages = showAverages
    ? [5, 20, 60, 120].map((period) => {
        let sum = 0;
        return source
          .map((bar, i) => {
            sum += bar.close;
            if (i >= period) sum -= source[i - period].close;
            return i >= period - 1 ? sum / period : null;
          })
          .slice(offset);
      })
    : [];
  const volatility = showBands
    ? source
        .map((_, i) => {
          if (i < 19) return null;
          const closes = source.slice(i - 19, i + 1).map(({ close }) => close);
          const mean = closes.reduce((sum, close) => sum + close, 0) / 20;
          const deviation = Math.sqrt(
            closes.reduce((sum, close) => sum + (close - mean) ** 2, 0) / 20,
          );
          return { upper: mean + 2 * deviation, lower: mean - 2 * deviation };
        })
        .slice(offset)
    : [];
  const bands = showBands
    ? ['upper', 'lower'].map((side) => volatility.map((value) => value?.[side] ?? null))
    : [];
  const date = isDomestic
    ? new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric' })
    : day;
  const hour = isDomestic
    ? new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Seoul',
        hour: '2-digit',
        minute: '2-digit',
      })
    : et;
  const text = document.querySelector('#ohlc');
  const stamp = document.querySelector('#barTime');
  stamp.textContent = stock.history;
  text.textContent = '';
  if (!bars.length) {
    c.fillStyle = '#8493aa';
    c.textAlign = 'center';
    c.fillText('시세를 기다리고 있습니다', w / 2, h / 2);
    return;
  }
  const top = 19,
    bottom = showVolume ? h * 0.72 : h - 34;
  const visibleOverlays = [...averages, ...bands].flat().filter(Number.isFinite);
  const min = Math.min(...bars.map((b) => b.low), ...visibleOverlays),
    max = Math.max(...bars.map((b) => b.high), ...visibleOverlays);
  const range = Math.max(200, max - min);
  const volume = Math.max(1, ...bars.map((b) => b.volume));
  const dx = right / Math.max(16, bars.length);
  const x = (i) => (i + 0.5) * dx;
  const y = (p) => top + ((max - p) / range) * (bottom - top);
  const color = (b) => (b.close >= b.open ? '#f04452' : '#3182f6');
  function line(x1, y1, x2, y2, color, width = 1) {
    c.beginPath();
    c.strokeStyle = color;
    c.lineWidth = width;
    c.moveTo(x1, y1);
    c.lineTo(x2, y2);
    c.stroke();
  }
  const last = bars.at(-1);
  const lastY = y(last.close);
  for (let i = 0; i <= 4; i++) {
    const p = max - (range * i) / 4;
    line(0, y(p), right, y(p), '#f2f4f6');
    c.fillStyle = '#6b7684';
    c.textAlign = 'right';
    if (Math.abs(y(p) - lastY) > 15) c.fillText(num(p), w - 5, y(p) + 4);
  }
  const barWidth = Math.max(2, Math.floor(dx * 0.67));
  let lastLabelRight = -Infinity;
  bars.forEach((b, i) => {
    const cx = x(i);
    if (!isLine) {
      line(cx, y(b.high), cx, y(b.low), color(b));
      c.fillStyle = color(b);
      c.fillRect(
        cx - barWidth / 2,
        Math.min(y(b.open), y(b.close)),
        barWidth,
        Math.max(1, Math.abs(y(b.open) - y(b.close))),
      );
    }
    if (showVolume) {
      const height = (b.volume / volume) * 0.13 * h;
      c.fillStyle = color(b) + '66';
      c.fillRect(cx - barWidth / 2, h - 24 - height, barWidth, height);
    }
    if (i % Math.max(1, Math.ceil(bars.length / 5)) === 0) {
      c.fillStyle = '#6b7684';
      c.textAlign = i ? 'center' : 'left';
      const label = (daily ? date : hour).format(b.time);
      const width = c.measureText(label).width;
      const left = x(i) - (i ? width / 2 : 0);
      if (left >= lastLabelRight + 8) {
        c.fillText(label, x(i), h - 5);
        lastLabelRight = left + width;
      }
    }
  });
  if (isLine) {
    c.beginPath();
    bars.forEach((b, i) => c.lineTo(x(i), y(b.close)));
    c.strokeStyle = '#3182f6';
    c.lineWidth = 2;
    c.stroke();
    c.lineTo(x(bars.length - 1), bottom + 8);
    c.lineTo(x(0), bottom + 8);
    const gradient = c.createLinearGradient(0, 0, 0, bottom);
    gradient.addColorStop(0, '#3182f62b');
    gradient.addColorStop(1, '#3182f600');
    c.fillStyle = gradient;
    c.fill();
  }
  [...averages, ...bands].forEach((series, index) => {
    const color =
      index < averages.length ? ['#179b69', '#f04452', '#e88312', '#9445bf'][index] : '#5364bb';
    for (let i = 1; i < series.length; i++) {
      if (series[i - 1] !== null && series[i] !== null)
        line(x(i - 1), y(series[i - 1]), x(i), y(series[i]), color, 1.25);
    }
  });
  c.setLineDash([3, 3]);
  line(0, lastY, right, lastY, color(last) + 'ab');
  c.fillStyle = color(last);
  c.beginPath();
  c.roundRect(right + 4, lastY - 10, 59, 20, 4);
  c.fill();
  c.fillStyle = 'white';
  c.textAlign = 'center';
  c.fillText(num(last.close), right + 33, lastY + 4);
  const index = cursor ? Math.floor(cursor.x / dx) : -1;
  const b = bars[index] ?? last;
  if (bars[index]) {
    line(x(index), 0, x(index), h - 21, '#7c8ca2');
    line(0, cursor.y, right, cursor.y, '#7c8ca2');
  }
  stamp.textContent =
    date.format(b.time) + (daily ? '' : ' ' + hour.format(b.time) + (isDomestic ? ' KST' : ' ET'));
  text.innerHTML = ['시', '고', '저', '종', '거래량']
    .map(
      (label, i) =>
        label +
        '<b>' +
        (i === 4 ? b.volume.toLocaleString() : num([b.open, b.high, b.low, b.close][i])) +
        '</b>',
    )
    .join('');
};
