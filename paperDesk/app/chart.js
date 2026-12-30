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
  const calendar = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' });
  for (const bar of bars) {
    let time = Math.floor(bar.time / step) * step;
    if (typeof interval === 'string') {
      const date = calendar.format(bar.time);
      if (interval === 'year') time = Date.parse(date.slice(0, 4) + '-01-01T12:00:00Z');
      else if (interval === 'month') time = Date.parse(date.slice(0, 7) + '-01T12:00:00Z');
      else {
        const tradingDay = new Date(date + 'T12:00:00Z');
        const daysSinceMonday = (tradingDay.getUTCDay() + 6) % 7;
        time = tradingDay.setUTCDate(tradingDay.getUTCDate() - daysSinceMonday);
      }
    }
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
const defaultAverages = [5, 20, 60, 120].map((period, index) => ({
  period,
  color: ['#179b69', '#f04452', '#e88312', '#9445bf'][index],
  width: 1,
  source: 'close',
}));
window.defaultChartAverages = defaultAverages;
window.drawChart = function (
  stock,
  interval,
  isLine,
  cursor,
  num,
  isDomestic,
  { showAverages, showBands, upper, lower, offset: requestedOffset, anchor, marketSeries },
) {
  window.chartBarAtCursor = undefined;
  const canvas = document.querySelector('#plot canvas');
  const studiesRoot = document.querySelector('#chart-studies');
  const showStudies = lower.length > 0;
  studiesRoot.hidden = !showStudies;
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
  const hasDateAxis = daily || typeof interval === 'string';
  const source = daily ? stock.bars : aggregate(stock.bars, interval);
  const visibleCount = Math.max(1, Math.floor(right / 8));
  const maxOffset = Math.max(0, source.length - visibleCount);
  const scrollOffset = Math.min(requestedOffset, maxOffset);
  const end = source.length - scrollOffset;
  const offset = Math.max(0, end - visibleCount);
  const bars = source.slice(offset, end);
  const { overlays, studies } = window.chartIndicators.calculate(source, upper, lower, {
    anchor,
    daily,
    isDomestic,
    marketSeries,
  });
  const averageStyles = window.studyAverageOptions ?? defaultAverages;
  const averages = showAverages
    ? averageStyles.map(({ period, source: field }) => {
        let sum = 0;
        return source
          .map((bar, i) => {
            sum += bar[field];
            if (i >= period) sum -= source[i - period][field];
            return i >= period - 1 ? sum / period : null;
          })
          .slice(offset, end);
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
        .slice(offset, end)
    : [];
  const bands = showBands
    ? ['upper', 'lower'].map((side) => volatility.map((value) => value?.[side] ?? null))
    : [];
  const date = isDomestic
    ? new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric' })
    : day;
  const axisDate =
    interval === 'year'
      ? new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric' })
      : interval === 'month'
        ? new Intl.DateTimeFormat('ko-KR', {
            timeZone: 'Asia/Seoul',
            year: 'numeric',
            month: 'short',
          })
        : date;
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
    studiesRoot.replaceChildren();
    studiesRoot.dataset.studies = '';
    return { maxOffset, offset: scrollOffset };
  }
  const top = 19,
    bottom = h - 34;
  const extra = overlays.map(({ values }) => values.slice(offset, end));
  const visibleOverlays = [...averages, ...bands, ...extra].flat().filter(Number.isFinite);
  const min = Math.min(...bars.map((b) => b.low), ...visibleOverlays),
    max = Math.max(...bars.map((b) => b.high), ...visibleOverlays);
  const range = Math.max(200, max - min);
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
    if (i % Math.max(1, Math.ceil(bars.length / 5)) === 0) {
      c.fillStyle = '#6b7684';
      c.textAlign = i ? 'center' : 'left';
      const label = axisDate.format(b.time) + (hasDateAxis ? '' : ' ' + hour.format(b.time));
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
  const overlayColors = ['#5364bb', '#bb5a7c', '#526d22', '#237d8f', '#8d62bf', '#b25e21'];
  const keys = [...new Set(overlays.map(({ key }) => key))];
  const legend = document.querySelector('#chart-overlay-label');
  legend.textContent = keys.map((key) => window.chartIndicators.labels.upper[key]).join(' · ');
  legend.title = legend.textContent;
  [...averages, ...bands, ...extra].forEach((series, index) => {
    const color =
      index < averages.length
        ? averageStyles[index].color
        : index < averages.length + bands.length
          ? '#5364bb'
          : overlayColors[
              keys.indexOf(overlays[index - averages.length - bands.length].key) %
                overlayColors.length
            ];
    for (let i = 1; i < series.length; i++) {
      if (series[i - 1] !== null && series[i] !== null)
        line(
          x(i - 1),
          y(series[i - 1]),
          x(i),
          y(series[i]),
          color,
          averageStyles[index]?.width ?? 1.25,
        );
      else if (series[i] !== null) {
        c.fillStyle = color;
        c.fillRect(x(i) - 1, y(series[i]) - 1, 3, 3);
      }
    }
  });
  if (upper.includes('profile') && max > min) {
    const binCount = 24;
    const bins = Array(binCount).fill(0);
    for (const b of bars) {
      if (b.close < min || b.close > max) continue;
      bins[Math.min(binCount - 1, Math.floor(((b.close - min) / (max - min)) * binCount))] +=
        b.volume;
    }
    const largest = Math.max(...bins);
    if (largest > 0)
      bins.forEach((value, i) => {
        const size = (value / largest) * right * 0.24;
        c.fillStyle = '#745ad333';
        c.fillRect(
          right - size,
          y(min + ((i + 1) * (max - min)) / binCount),
          size,
          (bottom - top) / binCount - 1,
        );
      });
  }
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
  window.chartBarAtCursor = bars[index]?.time;
  if (bars[index]) {
    line(x(index), 0, x(index), h - 21, '#7c8ca2');
    line(0, cursor.y, right, cursor.y, '#7c8ca2');
  }
  stamp.textContent =
    axisDate.format(b.time) +
    (hasDateAxis ? '' : ' ' + hour.format(b.time) + (isDomestic ? ' KST' : ' ET'));
  const percentChange = (value, reference) => {
    if (!(reference > 0)) return '';
    const change = 100 * (value / reference - 1);
    return (change > 0 ? '+' : '') + change.toFixed(2) + '%';
  };
  const base = source[offset + (bars[index] ? index : bars.length - 1) - 1]?.close;
  text.replaceChildren(
    ...['시작', '고가', '저가', '종가'].map((label, i) => {
      const item = document.createElement('span');
      const value = [b.open, b.high, b.low, b.close][i];
      item.textContent = label + ' ' + num(value) + ' ';
      const change = percentChange(value, base);
      if (change) {
        const percentage = document.createElement('small');
        percentage.className = value > base ? 'up' : value < base ? 'down' : '';
        percentage.title = '이전 봉 종가 대비';
        percentage.textContent = '(' + change + ')';
        item.append(percentage);
      }
      return item;
    }),
  );
  if (hasDateAxis && bars.length > 1) {
    const high = bars.reduce((best, bar) => (bar.high > best.high ? bar : best));
    const low = bars.reduce((best, bar) => (bar.low < best.low ? bar : best));
    c.setLineDash([]);
    for (const [bar, field, color] of [
      [high, 'high', '#f04452'],
      [low, 'low', '#3182f6'],
    ]) {
      const value = bar[field];
      const change = percentChange(source.at(-1).close, value);
      const label = num(value) + ' (' + change + ', ' + date.format(bar.time) + ')';
      const width = c.measureText(label).width;
      c.fillStyle = color;
      c.textAlign = 'left';
      c.fillText(
        label,
        Math.max(2, Math.min(right - width - 2, x(bars.indexOf(bar)) - width / 2)),
        field === 'high' ? Math.max(11, y(value) - 9) : Math.min(h - 20, y(value) + 14),
      );
    }
  }
  renderStudies(studiesRoot, studies, bars, offset, end, right, x, scale, index);
  return { maxOffset, offset: scrollOffset };
};

function renderStudies(root, studies, bars, offset, end, width, x, scale, cursorIndex) {
  const desired = studies.map(({ key }) => key).join(',');
  if (root.dataset.studies !== desired) {
    root.dataset.studies = desired;
    root.replaceChildren(
      ...studies.map(({ key }) => {
        const panel = document.createElement('section');
        const title = document.createElement('h3');
        const seriesNames = {
          dmi: '+DI · −DI',
          macd: 'MACD · 시그널 · 차이',
          stochastic: '%K · %D',
          stochasticRsi: '%K · %D',
        };
        title.textContent =
          window.chartIndicators.labels.lower[key] +
          (seriesNames[key] ? ' (' + seriesNames[key] + ')' : '');
        const canvas = document.createElement('canvas');
        canvas.setAttribute('aria-label', title.textContent + ' 차트');
        panel.append(title, canvas);
        return panel;
      }),
    );
  }
  studies.forEach(({ key, series }, index) => {
    const canvas = root.children[index]?.querySelector('canvas');
    if (!canvas) return;
    const panelWidth = canvas.clientWidth;
    const height = key === 'volume' ? 128 : 74;
    canvas.style.height = height + 'px';
    canvas.width = panelWidth * scale;
    canvas.height = height * scale;
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    const visible = series.map((values) => values.slice(offset, end));
    const values = visible.flat().filter(Number.isFinite);
    ctx.font = '11px Pretendard, sans-serif';
    if (!values.length) {
      ctx.fillStyle = '#6b7684';
      ctx.fillText('표시할 데이터가 없어요', 8, 24);
      return;
    }
    const min = key === 'volume' ? 0 : Math.min(...values);
    const max = Math.max(...values);
    const y = (v) => 6 + ((max - v) / (max - min || 1)) * (height - 17);
    const colors = ['#5364bb', '#e88312', '#179b69'];
    const drawX = (i) => (x(i) * panelWidth) / (width + 63);
    if (key === 'volume') {
      const style = window.studyVolumeOptions ?? {
        period: 20,
        color: '#00a86b',
        width: 1,
        enabled: true,
      };
      const period = style.period;
      const values = series[0];
      let sum = 0;
      const average = values
        .map((volume, i) => {
          sum += volume;
          if (i >= period) sum -= values[i - period];
          return i >= period - 1 ? sum / period : null;
        })
        .slice(offset, end);
      const cursor = cursorIndex >= 0 && cursorIndex < bars.length ? cursorIndex : bars.length - 1;
      const title = canvas.parentElement.querySelector('h3');
      const amount = new Intl.NumberFormat('ko-KR', {
        notation: 'compact',
        maximumFractionDigits: 2,
      });
      title.textContent =
        '거래량 (' +
        period +
        ') · ' +
        amount.format(visible[0][cursor]) +
        (style.enabled && Number.isFinite(average[cursor])
          ? ' · 이동평균 ' + amount.format(average[cursor])
          : '');
      visible[0].forEach((value, i) => {
        if (!Number.isFinite(value)) return;
        ctx.fillStyle = bars[i].close >= bars[i].open ? '#f0445280' : '#3182f680';
        const barWidth = Math.max(1, (drawX(1) - drawX(0)) * 0.72);
        ctx.fillRect(
          drawX(i) - barWidth / 2,
          y(value),
          barWidth,
          Math.max(0, height - 11 - y(value)),
        );
      });
      if (style.enabled) {
        ctx.beginPath();
        ctx.strokeStyle = style.color;
        ctx.lineWidth = style.width;
        average.forEach((value, i) => {
          if (value != null) ctx.lineTo(drawX(i), y(Math.min(max, value)));
        });
        ctx.stroke();
      }
      if (cursorIndex === cursor) {
        ctx.beginPath();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = '#7c8ca2';
        ctx.moveTo(drawX(cursor), 0);
        ctx.lineTo(drawX(cursor), height);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    } else
      visible.forEach((line, index) => {
        ctx.beginPath();
        ctx.strokeStyle = colors[index % colors.length];
        let connected = false;
        line.forEach((value, i) => {
          if (!Number.isFinite(value)) {
            connected = false;
            return;
          }
          if (connected) ctx.lineTo(drawX(i), y(value));
          else ctx.moveTo(drawX(i), y(value));
          connected = true;
        });
        ctx.stroke();
      });
    const axis = new Intl.NumberFormat('ko-KR', { notation: 'compact', maximumFractionDigits: 2 });
    ctx.fillStyle = '#6b7684';
    ctx.textAlign = 'right';
    ctx.fillText(axis.format(max), panelWidth - 5, 13);
    ctx.fillText(axis.format(min), panelWidth - 5, height - 4);
  });
}
