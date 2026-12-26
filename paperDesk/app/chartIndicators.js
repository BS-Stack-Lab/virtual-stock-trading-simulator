(() => {
  const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const windowed = (values, period, evaluate) =>
    values.map((_, i) => {
      if (i < period - 1) return null;
      const slice = values.slice(i - period + 1, i + 1);
      return slice.every(Number.isFinite) ? evaluate(slice) : null;
    });
  const sma = (values, period) => windowed(values, period, mean);
  const smooth = (values, period, alpha = 2 / (period + 1)) => {
    let previous;
    const seed = [];
    return values.map((value) => {
      if (!Number.isFinite(value)) return null;
      if (previous === undefined) {
        seed.push(value);
        if (seed.length < period) return null;
        previous = mean(seed);
      } else previous += alpha * (value - previous);
      return previous;
    });
  };
  const divide = (a, b, scale = 1) =>
    Number.isFinite(a) && Number.isFinite(b) && b !== 0 ? (a / b) * scale : null;
  const pair = (a, b, fn) =>
    a.map((value, i) => (Number.isFinite(value) && Number.isFinite(b[i]) ? fn(value, b[i]) : null));
  const cumulative = (values) => {
    let sum = 0;
    return values.map((value) => (sum += value));
  };
  const oscillator = (values, lag, period) => {
    const change = values.map((value, i) => (i < lag ? null : value - values[i - lag]));
    const up = smooth(
      change.map((value) => (value === null ? null : Math.max(0, value))),
      period,
      1 / period,
    );
    const down = smooth(
      change.map((value) => (value === null ? null : Math.max(0, -value))),
      period,
      1 / period,
    );
    return pair(up, down, (gain, loss) => (gain + loss ? (100 * gain) / (gain + loss) : 50));
  };
  const labels = {
    upper: {
      ichimoku: '일목균형표',
      supertrend: '슈퍼트렌드',
      profile: '매물대분석 (봉 종가 기준)',
      envelope: '엔벨로프',
      fractals: '윌리엄스 프랙탈',
      ema: '지수이동평균선',
      sar: '파라볼릭 SAR',
      channel: '프라이스 채널',
      vwap: 'VWAP (분봉)',
      anchored: '고정된 VWAP',
    },
    lower: {
      volume: '거래량',
      shortVolume: '일별 공매도 거래량',
      individual: '일별 개인 순매수량',
      institution: '일별 기관 순매수량',
      foreigner: '일별 외국인 순매수량',
      holdings: '일별 외국인 보유수량',
      foreignRate: '일별 외국인 지분율',
      lending: '일별 대차잔고 수량',
      credit: '일별 신용잔고 수량',
      mass: '매스 인덱스',
      momentum: '모멘텀',
      volumeOsc: '볼륨 오실레이터',
      percentB: '볼린저 밴드 %B',
      bandWidth: '볼린저 밴드폭',
      stochastic: '스토캐스틱',
      stochasticRsi: '스토캐스틱 RSI',
      williams: '윌리엄스 R',
      disparity: '이격도',
      intensity: '일중 강도 지수',
      chaikin: '체이킨 오실레이터',
      trix: '트릭스',
      priceOsc: '프라이스 오실레이터',
      ad: 'AD 라인',
      adx: 'ADX',
      atr: 'ATR',
      cci: 'CCI',
      dmi: 'DMI',
      macd: 'MACD',
      mfi: 'MFI',
      obv: 'OBV',
      roc: 'ROC',
      rsi: 'RSI',
      rmi: 'RMI',
    },
  };
  const marketFields = {
    shortVolume: 'short',
    individual: 'investor',
    institution: 'investor',
    foreigner: 'investor',
    holdings: 'investor',
    foreignRate: 'investor',
    lending: 'lending',
    credit: 'credit',
  };
  function calculate(bars, upper, lower, { anchor, daily, isDomestic, marketSeries } = {}) {
    const close = bars.map((b) => b.close);
    const high = bars.map((b) => b.high);
    const low = bars.map((b) => b.low);
    const volume = bars.map((b) => b.volume);
    const typical = bars.map((b) => (b.high + b.low + b.close) / 3);
    const mid = (n) =>
      pair(
        windowed(high, n, (a) => Math.max(...a)),
        windowed(low, n, (a) => Math.min(...a)),
        (a, b) => (a + b) / 2,
      );
    const trueRange = bars.map((b, i) =>
      i
        ? Math.max(b.high - b.low, Math.abs(b.high - close[i - 1]), Math.abs(b.low - close[i - 1]))
        : b.high - b.low,
    );
    const rma = (values, n) => smooth(values, n, 1 / n);
    const atr = rma(trueRange, 14);
    const avg = sma(close, 20);
    const deviation = windowed(close, 20, (a) => {
      const m = mean(a);
      return Math.sqrt(mean(a.map((v) => (v - m) ** 2)));
    });
    const rsi = oscillator(close, 1, 14);
    const ad = cumulative(
      bars.map((b) =>
        b.high === b.low ? 0 : ((2 * b.close - b.high - b.low) / (b.high - b.low)) * b.volume,
      ),
    );
    const spread = bars.map((b) => b.high - b.low);
    const delta = (values, n, fn) =>
      values.map((v, i) =>
        i >= n && Number.isFinite(v) && Number.isFinite(values[i - n])
          ? fn(v, values[i - n])
          : null,
      );
    const percent = (a, b) => {
      const v = divide(a, b, 100);
      return v === null ? null : v - 100;
    };
    const stochastic = (values, highs, lows, n) => {
      const top = windowed(highs, n, (a) => Math.max(...a)),
        bottom = windowed(lows, n, (a) => Math.min(...a));
      return values.map((v, i) =>
        [v, top[i], bottom[i]].every(Number.isFinite)
          ? divide(v - bottom[i], top[i] - bottom[i], 100)
          : null,
      );
    };
    const k = stochastic(close, high, low, 14);
    const directional = (positive) =>
      bars.map((b, i) => {
        if (!i) return null;
        const up = b.high - high[i - 1],
          down = low[i - 1] - b.low;
        return positive ? (up > Math.max(0, down) ? up : 0) : down > Math.max(0, up) ? down : 0;
      });
    const plus = pair(rma(directional(true), 14), atr, (a, b) => divide(a, b, 100));
    const minus = pair(rma(directional(false), 14), atr, (a, b) => divide(a, b, 100));
    const macd = pair(smooth(close, 12), smooth(close, 26), (a, b) => a - b);
    const signal = smooth(macd, 9);
    const flow = typical.map((v, i) => (i ? Math.sign(v - typical[i - 1]) * v * volume[i] : 0));
    const vwap = (anchored) => {
      let total = 0,
        weight = 0,
        session;
      const date = new Intl.DateTimeFormat('en-CA', {
        timeZone: isDomestic ? 'Asia/Seoul' : 'America/New_York',
      });
      return bars.map((bar, i) => {
        if (anchored && (anchor == null || bar.time < anchor)) return null;
        if (!anchored && !daily) {
          const key = date.format(bar.time);
          if (key !== session) {
            session = key;
            total = 0;
            weight = 0;
          }
        }
        total += typical[i] * volume[i];
        weight += volume[i];
        return divide(total, weight);
      });
    };
    const supertrend = () => {
      let upper,
        lower,
        direction = -1;
      return rma(trueRange, 10).map((value, i) => {
        if (value === null) return null;
        const mid = (high[i] + low[i]) / 2;
        const top = mid + 3 * value,
          bottom = mid - 3 * value;
        upper = upper === undefined || top < upper || close[i - 1] > upper ? top : upper;
        lower = lower === undefined || bottom > lower || close[i - 1] < lower ? bottom : lower;
        if (direction < 0 && close[i] > upper) direction = 1;
        else if (direction > 0 && close[i] < lower) direction = -1;
        return direction > 0 ? lower : upper;
      });
    };
    const sar = () => {
      let up,
        stop,
        extreme,
        acceleration = 0.02;
      return bars.map((b, i) => {
        if (!i) return null;
        if (i === 1) {
          up = close[i] >= close[0];
          stop = up ? low[0] : high[0];
          extreme = up ? high[i] : low[i];
          return stop;
        }
        stop += acceleration * (extreme - stop);
        stop = up
          ? Math.min(stop, low[i - 1], low[i - 2])
          : Math.max(stop, high[i - 1], high[i - 2]);
        if (up ? b.low < stop : b.high > stop) {
          stop = extreme;
          up = !up;
          extreme = up ? b.high : b.low;
          acceleration = 0.02;
        } else if (up ? b.high > extreme : b.low < extreme) {
          extreme = up ? b.high : b.low;
          acceleration = Math.min(0.2, acceleration + 0.02);
        }
        return stop;
      });
    };
    const shift = (values, n) => values.map((_, i) => values[i - n] ?? null);
    const overlays = {
      ichimoku: () => [
        mid(9),
        mid(26),
        shift(
          pair(mid(9), mid(26), (a, b) => (a + b) / 2),
          26,
        ),
        shift(mid(52), 26),
        shift(close, -26),
      ],
      supertrend: () => [supertrend()],
      envelope: () => [
        avg.map((v) => (v === null ? null : v * 1.02)),
        avg.map((v) => (v === null ? null : v * 0.98)),
      ],
      fractals: () =>
        [high, low].map((values, side) =>
          values.map((v, i) =>
            i >= 2 &&
            i + 2 < values.length &&
            [-2, -1, 1, 2].every((n) => (side ? v < values[i + n] : v > values[i + n]))
              ? v
              : null,
          ),
        ),
      ema: () => [smooth(close, 20)],
      sar: () => [sar()],
      channel: () => [
        windowed(high, 20, (a) => Math.max(...a)),
        windowed(low, 20, (a) => Math.min(...a)),
      ],
      vwap: () => [vwap(false)],
      anchored: () => [vwap(true)],
    };
    const studies = {
      mass: () => [
        windowed(
          pair(smooth(spread, 9), smooth(smooth(spread, 9), 9), divide),
          25,
          (a) => mean(a) * 25,
        ),
      ],
      momentum: () => [delta(close, 10, (a, b) => a - b)],
      volumeOsc: () => [pair(smooth(volume, 5), smooth(volume, 10), percent)],
      percentB: () => [
        close.map((v, i) =>
          avg[i] === null ? null : divide(v - avg[i] + 2 * deviation[i], 4 * deviation[i]),
        ),
      ],
      bandWidth: () => [pair(deviation, avg, (a, b) => divide(4 * a, b, 100))],
      stochastic: () => [k, sma(k, 3)],
      stochasticRsi: () => {
        const raw = stochastic(rsi, rsi, rsi, 14);
        const fast = sma(raw, 3);
        return [fast, sma(fast, 3)];
      },
      williams: () => [k.map((v) => (v === null ? null : v - 100))],
      disparity: () => [pair(close, avg, (a, b) => divide(a, b, 100))],
      intensity: () => [
        bars.map((b) =>
          b.high === b.low ? 0 : ((2 * b.close - b.high - b.low) / (b.high - b.low)) * b.volume,
        ),
      ],
      chaikin: () => [pair(smooth(ad, 3), smooth(ad, 10), (a, b) => a - b)],
      trix: () => [delta(smooth(smooth(smooth(close, 15), 15), 15), 1, percent)],
      priceOsc: () => [pair(smooth(close, 12), smooth(close, 26), percent)],
      ad: () => [ad],
      adx: () => [
        rma(
          pair(plus, minus, (a, b) => divide(Math.abs(a - b), a + b, 100)),
          14,
        ),
      ],
      atr: () => [atr.map((v) => (v === null ? null : v / 10000))],
      cci: () => [
        windowed(typical, 20, (a) => {
          const m = mean(a);
          return divide(a.at(-1) - m, 0.015 * mean(a.map((v) => Math.abs(v - m))));
        }),
      ],
      dmi: () => [plus, minus],
      macd: () =>
        [macd, signal, pair(macd, signal, (a, b) => a - b)].map((values) =>
          values.map((v) => (v === null ? null : v / 10000)),
        ),
      mfi: () => [
        windowed(flow, 14, (a) => {
          const positive = a.reduce((s, v) => s + Math.max(0, v), 0);
          const negative = a.reduce((s, v) => s + Math.max(0, -v), 0);
          return positive + negative ? (positive / (positive + negative)) * 100 : 50;
        }),
      ],
      obv: () => [
        cumulative(close.map((v, i) => (i ? Math.sign(v - close[i - 1]) * volume[i] : 0))),
      ],
      roc: () => [delta(close, 12, percent)],
      rsi: () => [rsi],
      rmi: () => [oscillator(close, 5, 20)],
    };
    const fieldExtractors = {
      shortVolume: (r) => r?.shortSellingVolume,
      individual: (r) => r?.individual?.netBuyVolume,
      institution: (r) => r?.institution?.netBuyVolume,
      foreigner: (r) => r?.foreigner?.netBuyVolume,
      holdings: (r) => r?.foreignerHolding?.holdingQuantity,
      foreignRate: (r) =>
        r?.foreignerHolding?.holdingRate == null
          ? null
          : Number(r.foreignerHolding.holdingRate) * 100,
      lending: (r) => r?.balanceQuantity,
      credit: (r) => r?.marginLoan?.balanceQuantity,
    };
    const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' });
    function marketValues(key) {
      const records = marketSeries?.[marketFields[key]] ?? [];
      const byDate = new Map(
        records
          .slice()
          .reverse()
          .map((record) => [record.date, record]),
      );
      return bars.map((bar) => {
        const value = fieldExtractors[key](byDate.get(date.format(bar.time)));
        return value == null || value === '' || !Number.isFinite(Number(value))
          ? null
          : Number(value);
      });
    }
    return {
      overlays: upper.flatMap((key) =>
        (overlays[key]?.() ?? []).map((values) => ({ key, values })),
      ),
      studies: lower.map((key) => ({
        key,
        series:
          key === 'volume'
            ? [volume]
            : marketFields[key]
              ? [marketValues(key)]
              : (studies[key]?.() ?? []),
      })),
    };
  }
  window.chartIndicators = { labels, calculate, marketFields };
})();
