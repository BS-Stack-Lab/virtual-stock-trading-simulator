const $ = (id) => document.getElementById(id);
const { action, subscribe } = window.desk;
const fmt = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const browserMode = document.documentElement.classList.contains('browser-mode');
const wonFormat = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 0 });
function validRate(value) {
  return Number.isFinite(value) && value >= 0.01 && value <= 100000;
}
let currency = localStorage.getItem('display-currency') === 'KRW' ? 'KRW' : 'USD';
let exchangeRate;
function money(v, usdFormatter = fmt) {
  if (!Number.isFinite(v)) return '—';
  const sign = v < 0 ? '−' : '';
  const amount = Math.abs(v) / 10000;
  if (currency === 'KRW' && validRate(exchangeRate))
    return sign + wonFormat.format(amount * exchangeRate) + '원';
  return sign + '$' + usdFormatter.format(amount);
}
function accountMoney(value) {
  if (!browserMode) return money(value);
  const fx = state?.toss?.exchangeRate ?? state?.toss?.lastExchangeRate;
  return validRate(fx) && Number.isFinite(value)
    ? wonFormat.format((value / 10000) * fx) + '원'
    : '환율 대기';
}
const signed = (v) => (v > 0 ? '+' + money(v) : money(v));
const rate = (v) => (Number.isFinite(v) ? (v > 0 ? '+' : '') + v.toFixed(2) + '%' : '');
const tone = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : '');
const time = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/New_York',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});
const monthDay = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  month: '2-digit',
  day: '2-digit',
});
const isDomesticSymbol = (symbol) => /^[0-9][A-Z0-9]{5}$/.test(symbol);
const domesticTicket = () => state.toss?.live && isDomesticSymbol(stock.symbol);
const detailOrderUnavailable = () =>
  Boolean(rankingQuoteDetail && (!domesticTicket() || rankingQuoteDetail.symbol !== stock.symbol));
const price = (s, symbol = s?.symbol) => {
  if (state.toss?.live && isDomesticSymbol(symbol)) {
    const native = s?.bars.at(-1)?.close ?? state.toss.quotes[symbol];
    const fx = state.toss.exchangeRate ?? state.toss.lastExchangeRate;
    return validRate(fx) && native > 0 ? Math.round(native / fx) : undefined;
  }
  return s?.bars.at(-1)?.close;
};
const logo = (s) =>
  '<span class="logo ' +
  s.symbol +
  '">' +
  ({ NVDA: 'N', AAPL: 'A', AMZN: 'a', GOOGL: 'G', KO: 'C', SPY: 'S' }[s.symbol] || s.symbol[0]) +
  '</span>';
const quoteFormat = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
});
const quotePrice = (v) => money(v, quoteFormat);
const pending = (o) => o.remaining && !o.closed;
let state,
  stock,
  interval = 1,
  isLine = false,
  cursor,
  tab = 0,
  isBuy = true,
  isLimit = false,
  timer;
function notify(message) {
  $('toast').textContent = message;
  $('toast').hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => ($('toast').hidden = true), 3200);
}
function toggle(id, fn) {
  const buttons = Array.from($(id).querySelectorAll('button'));
  buttons.forEach(
    (button, index) =>
      (button.onclick = () => {
        buttons.forEach((b) => {
          b.classList.toggle('active', b === button);
          if (b.hasAttribute('aria-pressed')) b.setAttribute('aria-pressed', String(b === button));
        });
        fn(index);
      }),
  );
}
function updateHTML(id, value) {
  if ($(id).innerHTML !== value) $(id).innerHTML = value;
}
function renderList() {
  if (onlyWatch && !$('search').value.trim()) $('count').textContent = state.watch.length;
  for (const el of [...$('stocks').children]) if (!state.watch.includes(el.id)) el.remove();
  for (const s of state.stocks.filter((s) => state.watch.includes(s.symbol))) {
    let el = $(s.symbol);
    if (!el) {
      el = document.createElement('button');
      el.id = s.symbol;
      el.onclick = () => selectAndOpen('select', s.symbol);
      $('stocks').append(el);
    }
    el.className = 'stock' + (s === stock ? ' active' : '');

    updateHTML(
      s.symbol,
      logo(s) +
        '<span>' +
        s.symbol +
        '<small>' +
        s.name.replaceAll('&', '&amp;').replaceAll('<', '&lt;') +
        '</small></span><span class="right">' +
        money(price(s)) +
        '<small class="' +
        tone(s.rate) +
        '">' +
        (rate(s.rate) || '—') +
        '</small></span>',
    );
  }
}
function recordStatus(o) {
  if (o.state === 'pending') {
    return o.limit ? '체결 대기 · 지정가 조건 확인 중' : '체결 대기 · 확정 분봉 수신 중';
  }
  if (o.state)
    return (
      {
        filled: '체결 완료',
        canceled: '취소',
        expired: '만료',
        rejected: '거절',
      }[o.state] + (o.closed ? ' · ' + o.closed : '')
    );
  if (!o.remaining) return '체결 완료';
  if (o.closed) return (o.remaining < o.qty ? '부분 체결 · ' : '') + o.closed;
  return o.qty === o.remaining ? '대기' : '부분 체결';
}
function renderPortfolio() {
  const a = state.account,
    positions = Object.entries(a.positions);
  const orders = a.orders.filter(pending);
  const completed = detailOpen && $('portfolio').dataset.detailView === 'completed';
  let net = a.cash;
  const rows = positions.map(([symbol, p]) => {
    const s = state.stocks.find((item) => item.symbol === symbol);
    const current = price(s, symbol);
    const value = Number.isFinite(current) ? current * p.shares : p.cost;
    net += value;
    return [
      '<button data-symbol="' + symbol + '">' + symbol + '</button>',
      p.shares + '주',
      money(p.cost / p.shares),
      money(current),
      money(Number.isFinite(current) ? value : undefined),
      '<b class="' + tone(value - p.cost) + '">' + signed(value - p.cost) + '</b>',
    ];
  });
  const initial = a.cashEntries?.[0]?.deltaUnits ?? 100000000;
  const pnl = net - initial - a.realized;
  $('total').textContent = accountMoney(net);
  $('return').textContent = initial === 0 ? '—' : rate((net / initial - 1) * 100) || '시세 대기';
  $('return').className = tone(net - initial);
  $('cash').textContent = accountMoney(state.funds.cash);
  $('unrealized').textContent = accountMoney(pnl);
  $('unrealized').className = tone(pnl);
  $('realized').textContent = accountMoney(a.realized);
  $('realized').className = tone(a.realized);
  $('holdingCount').textContent = positions.length;
  $('pendingCount').textContent = orders.length;
  let headers = ['종목', '수량', '평균 단가', '현재가', '평가 금액', '평가손익'];
  if (tab) {
    headers = ['일시 (ET)', '종목', '구분', '주문가', '체결/주문', '체결가', '상태'];
    if (tab === 1) headers.push('');
    rows.length = 0;
    const records = tab === 1 ? orders : a.orders.filter((order) => !completed || !pending(order));
    for (const o of records.reverse()) {
      const cells = [
        monthDay.format(o.at) + ' ' + time.format(o.at),
        o.symbol,
        o.side === 'buy' ? '<b class="up">매수</b>' : '<b class="down">매도</b>',
        o.limit
          ? o.usdKrw
            ? wonFormat.format(o.limit / 10000) + '원'
            : quotePrice(o.limit)
          : '시장가',
        o.qty - o.remaining + '/' + o.qty,
        quotePrice(o.amount / (o.qty - o.remaining)),
        recordStatus(o),
      ];
      if (tab === 1) cells.push('<button data-cancel="' + o.id + '">취소</button>');
      rows.push(cells);
    }
  }
  const empty =
    '<div class="empty"><svg viewBox="0 0 32 32" aria-hidden="true"><path d="M5 9h22v17H5zM11 9V5h10v4M5 15l11 3 11-3M16 16v4"/></svg>' +
    (completed
      ? '완료된 주문이 없어요'
      : ['아직 보유한 주식이 없어요', '체결을 기다리는 주문이 없어요', '아직 주문 내역이 없어요'][
          tab
        ]) +
    '</div>';
  updateHTML(
    'records',
    rows.length
      ? '<table><thead><tr><th>' +
          headers.join('</th><th>') +
          '</th></tr></thead><tbody>' +
          rows.map((row) => '<tr><td>' + row.join('</td><td>') + '</td></tr>').join('') +
          '</tbody></table>'
      : empty,
  );
}
function marketOrderPrice() {
  if (!state.toss?.live) return isBuy ? stock.book?.ask : stock.book?.bid;
  const detailSymbol = stock.symbol.replace('/', '.');
  const book = detailOpen && detailData?.symbol === detailSymbol ? detailData.book : undefined;
  const best = Number(book?.[isBuy ? 'asks' : 'bids']?.[0]?.price);
  if (best > 0) return Math.round(best * 10000);
  const rank =
    detailOpen && rankingSummary?.symbol === detailSymbol ? rankingSummary.nativePrice : null;
  return (
    stock.bars.at(-1)?.close ??
    state.toss.quotes[stock.symbol] ??
    (rank > 0 ? Math.round(rank * 10000) : undefined)
  );
}
function unitPrice() {
  if (isLimit) return Math.round($('limit').valueAsNumber * 10000);
  return marketOrderPrice();
}
function maximum() {
  const native = unitPrice();
  const fx = state.toss?.exchangeRate ?? state.toss?.lastExchangeRate;
  const unit = domesticTicket() ? (validRate(fx) ? Math.round(native / fx) : NaN) : native;
  return isBuy
    ? unit > 0
      ? Math.min(100000, Math.max(0, Math.floor(state.funds.cash / unit)))
      : 0
    : state.funds.shares;
}
function renderOrder() {
  if (!state || (detailOpen && detailOrderUnavailable())) return;
  const b = stock.book;
  const toss = state.mode === 'toss';
  $('depth').hidden = toss;
  const domestic = domesticTicket();
  const limit = $('limit');
  limit.disabled = !isLimit;
  limit.step = domestic ? '1' : toss ? '0.01' : '0.0001';
  limit.min = limit.step;
  limit.max = domestic ? '100000000' : '1000000';
  $('order-currency').textContent = domestic ? '원' : 'USD';
  if (!isLimit) suggest(marketOrderPrice());
  $('ticker').textContent = stock.symbol;
  for (const side of ['ask', 'bid']) {
    const name = side === 'ask' ? '매도' : '매수';
    $(side).disabled = !b;
    updateHTML(
      side,
      '<span>' +
        name +
        '호가</span><b>' +
        quotePrice(b?.[side]) +
        '</b><span>' +
        (b ? b[side + 's'].toLocaleString() + '주' : '—') +
        '</span>',
    );
  }
  $('age').textContent = toss
    ? state.toss.canTrade
      ? isLimit
        ? '확정 분봉이 지정가에 닿으면 모의체결'
        : '주문 이후 첫 확정 분봉 시가로 모의체결'
      : (state.toss.orderBlockReason ?? '주문 대기 · 정규장과 최신 시세를 확인해 주세요')
    : b
      ? (b.fromTrade ? '체결 시점 호가 ' : '호가 수신 ') + time.format(b.at) + ' ET'
      : '최신 호가 대기 중 · 주문 중지';
  $('capacityLabel').textContent = isBuy ? '매수 가능' : '매도 가능';
  $('capacity').textContent = maximum().toLocaleString() + '주';
  const total = $('qty').valueAsNumber * unitPrice();
  $('estimate').textContent =
    domestic && Number.isFinite(total) ? wonFormat.format(total / 10000) + '원' : money(total);
  $('submit').textContent = isBuy ? '매수하기' : '매도하기';
  $('submit').className = isBuy ? '' : 'sell';
  $('submit').disabled =
    (!toss && !b) ||
    state.failed ||
    (toss && !state.toss.canTrade) ||
    !$('order').checkValidity() ||
    $('qty').valueAsNumber > maximum() ||
    !(unitPrice() > 0);
}
function detailMoney(value) {
  if (!Number.isFinite(value)) return '—';
  return rankingQuoteDetail?.market === 'KR'
    ? wonFormat.format(value / 10000) + '원'
    : money(value);
}
const usesDailyHistory = () => interval === 0 || typeof interval === 'string';
function detailBars() {
  return usesDailyHistory()
    ? (detailData?.daily ?? [])
    : rankingQuoteDetail || (state.toss?.live && detailData)
      ? (detailData?.minute ?? [])
      : stock.bars;
}
const chartOptions = ['chart-sma', 'chart-bands', 'chart-volume'];
const { labels: studyLabels, marketFields } = window.chartIndicators;
for (const group of ['upper', 'lower']) {
  for (const [key, name] of Object.entries(studyLabels[group])) {
    if (key === 'volume') continue;
    const label = document.createElement('label');
    const control = document.createElement('input');
    control.type = 'checkbox';
    control.id = 'chart-study-' + key;
    label.append(control, name);
    $(group === 'upper' ? 'chart-upper' : 'chart-lower').append(label);
    chartOptions.push(control.id);
  }
}
let chartAnchor;
let chartOffset = 0;
const selectedStudies = (group) =>
  Object.keys(studyLabels[group]).filter((key) =>
    key === 'volume' ? $('chart-volume').checked : $('chart-study-' + key).checked,
  );
for (const id of chartOptions) {
  const control = $(id);
  const saved = localStorage.getItem(id);
  if (saved !== null) control.checked = saved === 'true';
  control.addEventListener('change', () => {
    localStorage.setItem(id, String(control.checked));
    chart();
    loadMarketStudies();
  });
}
$('chart-settings').addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  $('chart-settings').open = false;
  $('chart-settings').querySelector('summary').focus();
});

let chartMaxOffset = 0;
function chart() {
  if (!stock) return;
  const bars = detailOpen ? chartHistoryBars() : stock.bars;
  const daily = detailOpen && interval === 0;
  const showAverages = $('chart-sma').checked && daily && bars.length >= 5 && !isLine;
  const showBands = $('chart-bands').checked;
  const averageLegend = $('detail-averages');
  const averageOptions = window.studyAverageOptions;
  averageLegend.hidden = !showAverages;
  if (showAverages && averageOptions) {
    const periods = averageOptions.map(({ period, color }) => {
      const label = document.createElement('b');
      label.textContent = period;
      label.style.color = color;
      return label;
    });
    averageLegend.replaceChildren('이동평균선 ', ...periods);
  }
  $('chart-bands-label').hidden = !showBands;

  const isDomestic = rankingQuoteDetail?.market === 'KR';
  for (const key of Object.keys(marketFields))
    $('chart-study-' + key).disabled = !isDomestic || !daily;
  $('chart-study-vwap').disabled = daily;
  const viewport = window.drawChart(
    { ...stock, bars, history: daily ? '토스증권 일봉' : stock.history },
    detailOpen ? interval : interval || 1,
    isLine,
    cursor,
    (value) =>
      rankingQuoteDetail?.market === 'KR'
        ? wonFormat.format(value / 10000)
        : currency === 'KRW' && validRate(exchangeRate)
          ? money(value)
          : (value / 10000).toFixed(2),
    rankingQuoteDetail?.market === 'KR',
    {
      showAverages,
      showBands,
      offset: chartOffset,
      anchor: chartAnchor,
      upper: selectedStudies('upper').filter((key) => key !== 'vwap' || !daily),
      lower: selectedStudies('lower').filter((key) => !marketFields[key] || (isDomestic && daily)),
      marketSeries: detailData?.marketStudies,
    },
  );
  chartMaxOffset = viewport?.maxOffset ?? 0;
  if (viewport) chartOffset = viewport.offset;
  const history = detailData?.[usesDailyHistory() ? 'dailyHistory' : 'minuteHistory'];
  const loadAll = $('chart-history-all');
  loadAll.hidden = !detailOpen || !usesDailyHistory() || !history?.nextBefore;
  loadAll.disabled = Boolean(history?.loading);
  $('chart-history-status').textContent = detailOpen
    ? history?.loading
      ? '과거 시세를 불러오는 중이에요.'
      : (history?.error ?? '')
    : '';
}
function chartHistoryBars() {
  const history = detailData?.[usesDailyHistory() ? 'dailyHistory' : 'minuteHistory'];
  const current = detailBars();
  if (!history) return current;
  const merged = new Map(history.bars.map((bar) => [bar.time, bar]));
  for (const bar of current) merged.set(bar.time, bar);
  return [...merged.values()].sort((a, b) => a.time - b.time);
}
function moveChart(offset, towardOlder) {
  chartOffset = Math.max(0, Math.min(chartMaxOffset, offset));
  cursor = null;
  chart();
  if (towardOlder && chartOffset === chartMaxOffset) void loadOlderChart();
}
async function loadOlderChart(all = false) {
  const data = detailData;
  const requestedInterval = interval;
  const kind = usesDailyHistory() ? '1d' : '1m';
  const history = data?.[kind === '1d' ? 'dailyHistory' : 'minuteHistory'];
  if (!history?.nextBefore || history.loading) return;
  history.loading = true;
  history.error = '';
  chart();
  do {
    const cursor = history.nextBefore;
    const result = await requestDetail(data, kind, { before: cursor });
    if (detailData !== data) return;
    if (!result) {
      history.error = '이전 시세를 가져오지 못했어요. 다시 시도해 주세요.';
      break;
    }
    const oldest = history.bars[0]?.time ?? Infinity;
    const older = result.bars.filter((bar) => bar.time < oldest);
    history.bars = [...older, ...history.bars];
    history.nextBefore =
      Date.parse(result.nextBefore) < Date.parse(cursor) ? result.nextBefore : null;
    if (all && history.nextBefore && interval === requestedInterval)
      await new Promise((resolve) => setTimeout(resolve, 350));
  } while (all && history.nextBefore && detailData === data && interval === requestedInterval);
  history.loading = false;
  if (detailData !== data) return;
  if (all && !history.nextBefore && !history.error && history.bars.length) {
    const first = new Date(history.bars[0].time).toLocaleDateString('ko-KR', {
      timeZone: data.currency === 'KRW' ? 'Asia/Seoul' : 'America/New_York',
    });
    history.error = '토스 제공 범위 조회 완료 · 최초 봉 ' + first;
  }
  if (!all && interval === requestedInterval && chartOffset === chartMaxOffset)
    chartOffset = Infinity;
  chart();
  void loadMarketStudies();
}
$('chart-history-all').onclick = () => void loadOlderChart(true);
$('plot').addEventListener(
  'wheel',
  (event) => {
    if (!detailOpen || !event.deltaX) return;
    event.preventDefault();
    moveChart(chartOffset - Math.sign(event.deltaX) * 5, event.deltaX < 0);
  },
  { passive: false },
);
$('plot').addEventListener('keydown', (event) => {
  if (!detailOpen || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const towardOlder = event.key === 'ArrowLeft' || event.key === 'Home';
  if (event.key === 'Home') moveChart(chartMaxOffset, true);
  else moveChart(event.key === 'End' ? 0 : chartOffset + (towardOlder ? 5 : -5), towardOlder);
});
const plot = $('plot');
let chartDrag;
let didDrag = false;
plot.addEventListener('pointerdown', (event) => {
  if (!detailOpen || event.button !== 0) return;
  chartDrag = { x: event.clientX, offset: chartOffset, pointer: event.pointerId };
  didDrag = false;
});
plot.addEventListener('pointermove', (event) => {
  if (chartDrag?.pointer !== event.pointerId || !event.buttons) return;
  const delta = event.clientX - chartDrag.x;
  if (!didDrag && Math.abs(delta) < 5) return;
  if (!didDrag) plot.setPointerCapture(event.pointerId);
  didDrag = true;
  cursor = null;
  moveChart(chartDrag.offset + Math.round(delta / 8), delta > 0);
});
for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  plot.addEventListener(name, () => {
    chartDrag = undefined;
  });
}
$('plot').onclick = () => {
  if (didDrag) {
    didDrag = false;
    return;
  }
  if (!$('chart-study-anchored').checked || !cursor) return;
  if (!Number.isFinite(window.chartBarAtCursor)) return;
  chartAnchor = window.chartBarAtCursor;
  chart();
};
function suggest(value) {
  $('limit').value = value ? value / 10000 : '';
}
function render(next) {
  const first = !state;
  const sourceChanged = !!state?.toss?.live !== !!next.toss?.live;
  const reset = state?.selected !== next.selected || state?.mode !== next.mode;
  if (state && state.selected !== next.selected) {
    recent.delete(next.selected);
    recent.add(next.selected);
    if (recent.size > 40) recent.delete(recent.values().next().value);
  }
  state = next;
  exchangeRate = state.toss?.exchangeRate;
  renderCurrency();
  updateHTML(
    'market-indicators',
    window.marketOverviewMarkup(
      state.toss?.overview,
      validRate(exchangeRate) ? exchangeRate : null,
      state.toss?.lastExchangeRate,
      state.externalIndicators,
      state.toss?.exchangeHistory,
    ),
  );
  stock = state.stocks.find((s) => s.symbol === state.selected);
  if (sourceChanged && detailOpen) showDetail(false);
  if (reset) {
    $('qty').value = 1;
    if (isLimit) suggest(marketOrderPrice());
    cursor = null;
  }
  const toss = state.mode === 'toss';
  $('toss-live').hidden = toss && state.toss.live;
  $('paper-account-controls').hidden = !toss;
  if (toss) {
    const menu = $('paper-account');
    const list = state.toss.accounts;
    if (
      menu.options.length !== list.length ||
      list.some((item, i) => menu.options[i]?.value !== item.id)
    )
      menu.replaceChildren(...list.map((item) => new Option(item.name, item.id)));
    if (menu.value !== state.account.id) menu.value = state.account.id;
  }

  if ($('accounts-dialog').open) renderAccounts();

  $('mode').textContent = toss
    ? '토스 규격 · ' +
      (state.toss.status.includes('_') ? paperError(state.toss.status) : state.toss.status)
    : '데모 시세';
  $('mode').classList.toggle('live', toss && state.toss.live);
  const now = clockOverride();
  $('clock').textContent = '뉴욕 ' + time.format(now) + ' ET';
  $('korea-clock').textContent = '한국 ' + koreaTime.format(now) + ' KST';
  $('remove').textContent = state.watch.includes(stock.symbol) ? '★' : '☆';
  $('remove').setAttribute('aria-pressed', String(state.watch.includes(stock.symbol)));
  $('remove').title = state.watch.includes(stock.symbol)
    ? '관심 종목에서 삭제'
    : '관심 종목에 추가';
  updateCatalogPrices();
  $('demo').hidden = !toss;
  $('name').textContent = stock.name;
  $('exchange').textContent =
    stock.symbol +
    '  ·  ' +
    ({ NAS: 'NASDAQ', NYS: 'NYSE', AMS: 'AMEX' }[stock.exchange] ?? stock.exchange) +
    '  ·  USD';
  updateHTML('badge', logo(stock));
  $('price').textContent = money(price(stock));
  $('change').textContent = toss
    ? stock.bars.length
      ? (state.toss.live ? '토스증권 · 최신 봉 ' : '합성 · 최신 봉 ') +
        time.format(stock.bars.at(-1).end) +
        ' ET'
      : '분봉 대기'
    : rate(stock.rate) || stock.history || '최근 분봉';
  $('change').className = tone(stock.rate);
  renderList();
  if (first || sourceChanged) void search();
  chart();
  renderOrder();
  renderPortfolio();
  renderRight();
  renderDetail();
}
const koreaTime = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});
const clockOverride = () => Date.now();
let requestId = 0,
  catalogPage = 0,
  onlyWatch = false;
let catalogTotal = 0;
let catalogLoading = false;
function showCatalogStatus(message, retry) {
  $('catalog-message').textContent = message;
  $('catalog-status').hidden = !message;
  $('catalog-retry').hidden = !retry;
}
function updateCatalogPrices() {
  const listed = new Map(state.stocks.map((item) => [item.symbol, item]));
  for (const button of $('results').querySelectorAll('[data-ticker]')) {
    const item = listed.get(button.dataset.ticker);
    button.classList.toggle('active', item?.symbol === state.selected);
    const [priceCell, changeCell, amountCell, capCell, volumeCell, industryCell] = [
      ...button.children,
    ].slice(1);
    const quote = state.toss?.quotes?.[button.dataset.ticker];
    const latest = quote ?? (item && price(item));
    priceCell.textContent = Number.isFinite(latest)
      ? money(latest)
      : quote === null
        ? '시세 미제공'
        : '시세 대기';
    const brokerSymbol = button.dataset.ticker.replace('/', '.');
    const summary = state.toss?.rankings?.[brokerSymbol];
    const sector = state.toss?.sectorStats?.[brokerSymbol];
    const change = summary?.change ?? item?.rate;
    changeCell.textContent = rate(change) || '—';
    changeCell.className = tone(change);
    const amountKrw = summary?.amountKrw ?? sector?.amountKrw;
    if (Number.isFinite(amountKrw) && amountKrw >= 0) {
      amountCell.textContent =
        currency === 'USD' && validRate(exchangeRate)
          ? money((amountKrw / exchangeRate) * 10000)
          : wonFormat.format(amountKrw) + '원';
    } else {
      amountCell.textContent = '—';
    }
    amountCell.title = amountCell.textContent;
    changeCell.title = Number.isFinite(change) ? '' : '토스에서 등락률을 받은 종목에 표시합니다.';
    const shares = state.toss?.sharesOutstanding?.[button.dataset.ticker];
    capCell.textContent = money(
      Number.isFinite(shares) && Number.isFinite(latest) ? shares * latest : NaN,
    );
    const volume = summary?.volume ?? sector?.volume;
    volumeCell.textContent = Number.isFinite(volume) ? volume.toLocaleString() : '—';
    industryCell.textContent =
      state.toss?.industries?.[button.dataset.ticker.replace('/', '.')] ?? '—';
    industryCell.title = industryCell.textContent;
    volumeCell.title = Number.isFinite(volume)
      ? '일 거래량 ' + volumeCell.textContent
      : '일 거래량 미수신';
  }
}
async function search(append = false) {
  const results = $('results');
  if (append && (catalogLoading || results.hidden || results.childElementCount >= catalogTotal))
    return;
  const id = ++requestId;
  const query = $('search').value.trim();
  const showWatch = onlyWatch && !query;
  if (!append) {
    catalogPage = 0;
    catalogTotal = 0;
    showCatalogStatus('', false);
    if (!showWatch) $('count').textContent = '';
    results.replaceChildren();
    results.scrollTop = 0;
    results.hidden = showWatch;
    $('stocks').hidden = !showWatch;
    $('catalog-columns').hidden = showWatch;
    $('noResults').hidden = true;
  }
  if (showWatch) {
    catalogLoading = false;
    results.setAttribute('aria-busy', 'false');
    renderList();
    return;
  }
  catalogLoading = true;
  results.setAttribute('aria-busy', 'true');
  showCatalogStatus(
    append ? '다음 종목을 불러오는 중이에요.' : '종목 목록을 불러오는 중이에요.',
    false,
  );
  let response;
  try {
    response = await window.desk.lookup({ query, page: catalogPage });
  } catch {
    if (id === requestId) showCatalogStatus('종목 목록을 불러오지 못했어요.', true);
    return;
  } finally {
    if (id === requestId) {
      catalogLoading = false;
      results.setAttribute('aria-busy', 'false');
    }
  }
  if (id !== requestId) return;
  showCatalogStatus('', false);
  const { items, total } = response;
  catalogTotal = items.length ? total : results.childElementCount;
  catalogPage++;
  $('count').textContent = total.toLocaleString();
  $('noResults').hidden = append || !!items.length;
  for (const item of items) {
    const button = document.createElement('button');
    button.dataset.ticker = item.symbol;
    const name = document.createElement('span');
    const ticker = document.createElement('small');
    name.textContent = item.name;
    const exchange = { NAS: 'NASDAQ', NYS: 'NYSE', AMS: 'AMEX' }[item.exchange] ?? item.exchange;
    ticker.textContent = item.symbol + ' · ' + exchange;
    name.title = item.name;
    name.append(ticker);
    button.append(name, ...Array.from({ length: 6 }, () => document.createElement('span')));
    button.onclick = async () => {
      await selectAndOpen('browse', item.symbol);
    };
    results.append(button);
  }
  updateCatalogPrices();
}
function resetCatalog() {
  void search();
}
$('catalog-retry').onclick = () => void search(catalogPage > 0);
$('search').oninput = () => {
  if (detailOpen) showDetail(false);
  resetCatalog();
};
$('results').onscroll = (event) => {
  const list = event.currentTarget;
  if (list.scrollTop + list.clientHeight > list.scrollHeight / 2) void search(true);
};
$('catalog-tabs')
  .querySelectorAll('button')
  .forEach(
    (button, index) =>
      (button.onclick = () => {
        onlyWatch = index === 1;
        $('catalog-tabs')
          .querySelectorAll('button')
          .forEach((item) => {
            item.classList.toggle('active', item === button);
            item.setAttribute('aria-pressed', String(item === button));
          });
        $('search').value = '';
        resetCatalog();
      }),
  );
$('remove').onclick = async () => {
  const row = detailOpen && rankingQuoteDetail;
  if (row) {
    const saved = (state.rankingFavorites ?? []).some(
      (favorite) => favorite.market === row.market && favorite.symbol === row.symbol,
    );
    const error = await action('ranking-favorite', {
      market: row.market,
      symbol: row.symbol,
      name: $('detail-name').textContent,
      saved: !saved,
    });
    if (error) notify(error);
    return;
  }
  const saved = state.watch.includes(stock.symbol);
  const error = await action(saved ? 'remove' : 'add', stock.symbol);
  notify(error || (saved ? '관심 종목에서 삭제했어요' : '관심 종목에 추가했어요'));
};
$('records').onclick = async (e) => {
  const { symbol, cancel } = e.target.dataset;
  if (symbol) void selectAndOpen(isDomesticSymbol(symbol) ? 'browse' : 'select', symbol);
  if (cancel && state.mode === 'toss') {
    const result = await window.desk.cancelPaper({ orderId: cancel, accountId: state.account.id });
    return notify(result.success ? '주문을 취소했어요' : paperError(result.error.code));
  }
  if (cancel)
    notify(
      (await action('cancel', { id: +cancel, mode: state.mode })) || '남은 주문을 취소했습니다.',
    );
};
toggle('tabs', (i) => {
  tab = i;
  renderPortfolio();
});
function setChartInterval(value) {
  interval = value;
  $('detail-minute-menu').classList.toggle('active', !usesDailyHistory());
  if (usesDailyHistory()) $('detail-minute-period').value = '';
  chartOffset = 0;
  loadMarketStudies();
  cursor = null;
  chart();
  renderDetail();
  if (!usesDailyHistory() && detailData && !detailData.minuteHistory) loadDetailMinute();
}
toggle('interval', (i) => setChartInterval([1, 5, 15, 0, 'week', 'month', 'year'][i]));
$('detail-minute-period').onchange = ({ target }) => {
  $('interval')
    .querySelectorAll('button')
    .forEach((button) => button.classList.remove('active'));
  $('detail-minute-caption').textContent = target.selectedOptions[0].textContent;
  setChartInterval(Number(target.value));
};
toggle('style', (i) => {
  isLine = !!i;
  $('detail-chart-type').setAttribute('aria-pressed', String(isLine));
  chart();
});
$('detail-chart-type').onclick = () =>
  $('style').querySelectorAll('button')[isLine ? 0 : 1].click();
$('detail-chart-clear').onclick = () => {
  for (const id of chartOptions) {
    const control = $(id);
    if (!control.checked) continue;
    control.checked = false;
    localStorage.setItem(id, 'false');
  }
  chartAnchor = undefined;
  chart();
};
$('detail-chart-add').onclick = () => {
  const settings = $('chart-settings');
  settings.open = !settings.open;
  if (settings.open)
    (
      settings.querySelector('.study-menu-item.current button') ?? settings.querySelector('summary')
    ).focus();
};
$('chart-settings').addEventListener('toggle', () => {
  $('detail-chart-add').setAttribute('aria-expanded', String($('chart-settings').open));
});
$('detail-chart-anchor').onclick = () => {
  const control = $('chart-study-anchored');
  if (!control.checked) control.click();
  notify('차트에서 VWAP 기준 봉을 클릭하세요.');
};
$('detail-chart-latest').onclick = () => moveChart(0, false);
$('detail-chart-expand').onclick = () => {
  void (
    document.fullscreenElement ? document.exitFullscreen() : $('market').requestFullscreen()
  ).catch(() => notify('차트를 크게 열 수 없어요.'));
};
document.addEventListener('fullscreenchange', () => {
  $('detail-chart-expand').setAttribute(
    'aria-pressed',
    String(Boolean(document.fullscreenElement)),
  );
  chart();
});
toggle('side', (i) => {
  isBuy = i === 0;
  if (isLimit) suggest(marketOrderPrice());
  renderOrder();
});
toggle('kind', (i) => {
  isLimit = i === 1;
  $('limit').disabled = !isLimit;
  if (isLimit) suggest(marketOrderPrice());
  else suggest(null);
  renderOrder();
});
for (const id of ['ask', 'bid'])
  $(id).onclick = () => {
    $('kind').querySelectorAll('button')[1].click();
    suggest(stock.book[id]);
    renderOrder();
  };
$('plot').onmousemove = (e) => {
  if (chartDrag && didDrag) return;
  cursor = { x: e.offsetX, y: e.offsetY };
  chart();
};
$('plot').onmouseleave = () => {
  cursor = null;
  chart();
};
new ResizeObserver(chart).observe($('plot'));
$('minus').onclick = () => {
  $('qty').stepDown();
  renderOrder();
};
$('plus').onclick = () => {
  $('qty').stepUp();
  renderOrder();
};
$('qty').oninput = $('limit').oninput = renderOrder;
Array.from($('percent').children).forEach(
  (btn, i) =>
    (btn.onclick = () => {
      const n = Math.floor(maximum() * [0.1, 0.25, 0.5, 1][i]);
      if (!n) {
        $('qty').value = '';
        renderOrder();
        return notify(isBuy ? '선택한 금액으로 1주를 살 수 없어요.' : '매도 가능한 주식이 없어요.');
      }
      $('qty').value = n;
      renderOrder();
    }),
);
function paperError(code) {
  return (
    {
      MARKET_CLOSED: '정규장과 최신 확정 분봉을 확인하세요.',
      INVALID_ORDER: '주문 가격, 수량, 연습 세션 시간을 확인하세요.',
      ORDER_CLOSED: '이미 처리된 주문이에요.',
      PERSIST_FAILED: '기록 저장에 실패했어요.',
      AUTH_FAILED: '인증에 실패했어요. 키와 허용 IP를 확인하세요.',
      DATA_UNAVAILABLE: '분봉을 불러올 수 없어요.',
      RATE_LIMITED: '잠시 후 다시 시도하세요.',
    }[code] ?? '처리 중 오류가 발생했어요.'
  );
}
$('toss-live').onclick = () => {
  $('toss-error').textContent = '';
  $('toss-login').showModal();
};
$('toss-login').onclose = () => $('toss-keys').reset();
$('toss-keys').onsubmit = async (event) => {
  event.preventDefault();
  const button = $('toss-connect');
  if (button.disabled) return;
  button.disabled = true;
  const request = window.desk.marketConnect({
    provider: 'toss-live',
    clientId: $('toss-id').value.trim(),
    clientSecret: $('toss-secret').value.trim(),
    remember: $('toss-remember').checked,
  });
  $('toss-keys').reset();
  try {
    const result = await request;
    if (result.success) {
      $('toss-login').close();
      if (result.data.warning) notify('시세에 연결했지만 키를 이 사용자 계정에 저장하지 못했어요.');
    } else $('toss-error').textContent = paperError(result.error.code);
  } finally {
    button.disabled = false;
  }
};
if (!browserMode) {
  const funds = $('paper-funds');
  $('paper-form').querySelector('label[for="paper-funds"]').textContent = '시작 금액 (USD)';
  funds.max = '999999999.99';
  funds.step = '0.01';
  funds.defaultValue = '10000';
}
$('paper-new').onclick = () => $('paper-create').showModal();
$('paper-account').onchange = async (event) => {
  const error = await action('toss-select', event.target.value);
  if (error) notify(error);
};
$('paper-form').onsubmit = async (event) => {
  event.preventDefault();
  const fx = state.toss?.exchangeRate ?? state.toss?.lastExchangeRate;
  if (browserMode && !validRate(fx)) return notify('토스 환율을 받은 뒤 계좌를 만들 수 있어요.');
  const error = await action('toss-create', {
    name: $('paper-name').value,
    initialUsd: browserMode
      ? ($('paper-funds').valueAsNumber / fx).toFixed(2)
      : $('paper-funds').value,
  });
  if (error) return notify(error);
  $('paper-form').reset();
  $('paper-create').close();
};
$('order').onsubmit = async (e) => {
  e.preventDefault();
  if (state.mode === 'toss') {
    const result = await window.desk.submitPaper({
      requestId: crypto.randomUUID(),
      accountId: state.account.id,
      instrumentId: stock.symbol,
      side: isBuy ? 'buy' : 'sell',
      qty: $('qty').valueAsNumber,
      limit: isLimit ? unitPrice() : 0,
    });
    if (!result.success) return notify(paperError(result.error.code));
    $('tabs').children[1].click();
    return notify('대기 주문을 접수했어요');
  }
  const error = await action('order', {
    mode: state.mode,
    symbol: stock.symbol,
    side: isBuy ? 'buy' : 'sell',
    qty: $('qty').valueAsNumber,
    limit: isLimit ? unitPrice() : 0,
  });
  if (error) return notify(error);
  const o = state.account.orders.at(-1);
  notify(o.symbol + ' · ' + recordStatus(o) + ' (' + (o.qty - o.remaining) + '/' + o.qty + '주)');
  $('tabs').children[pending(o) ? 1 : 2].click();
};
$('info').onclick = () => $('help').showModal();
document
  .querySelectorAll('.close')
  .forEach((btn) => (btn.onclick = () => btn.closest('dialog').close()));
$('demo').onclick = async () => {
  await action('demo');
  $('my-page-dialog').close();
};
subscribe(render);
action('ready');

const accountControls = $('paper-account-controls');
const orderControlsParent = accountControls.parentNode;
function renderAccounts() {
  const list = $('account-balances');
  const accounts = state.toss?.accounts ?? [
    {
      id: state.mode,
      cash: state.account.cash,
      name: '데모 가상 계좌',
    },
  ];
  $('account-mode').textContent = state.toss
    ? '거래할 가상 계좌를 선택하거나 추가하세요.'
    : '현재 시세 모드의 가상 계좌입니다.';
  const rows = accounts.map(({ id, name, cash }) => {
    const row = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.disabled = !state.toss || id === state.account.id;
    button.textContent =
      name + (id === state.account.id ? ' · 선택됨' : '') + ' · ' + accountMoney(cash);
    button.onclick = async () => {
      const error = await action('toss-select', id);
      if (error) notify(error);
    };
    row.append(button);
    return row;
  });
  const signature = JSON.stringify(rows.map((row) => row.textContent));
  if (list.dataset.signature !== signature) {
    list.replaceChildren(...rows);
    list.dataset.signature = signature;
  }
}
$('accounts-tab').onclick = () => {
  if (!state) return;
  $('account-controls-slot').append(accountControls);
  renderAccounts();
  $('accounts-dialog').showModal();
};
$('accounts-dialog').onclose = () =>
  orderControlsParent.querySelector('#side').before(accountControls);
const marketKeyForms = document.querySelectorAll('[data-market-provider]');
$('preferences').onclick = () => {
  for (const form of marketKeyForms) {
    const flag = form.dataset.marketProvider === 'fred' ? 'fredConfigured' : 'futuresConfigured';
    form.querySelector('p').textContent = state?.externalIndicators?.[flag] ? '연결 설정됨' : '';
  }
  $('my-page-dialog').showModal();
};
$('my-page-dialog').addEventListener('close', () => {
  for (const form of marketKeyForms) form.reset();
});
for (const form of marketKeyForms) {
  const input = form.querySelector('input');
  const status = form.querySelector('p');
  const buttons = form.querySelectorAll('button');
  async function updateMarketKey(remove) {
    const key = input.value.trim();
    form.reset();
    for (const button of buttons) button.disabled = true;
    status.textContent = remove ? '삭제 중' : '연결 확인 중';
    try {
      const result = await window.desk.marketKey({
        provider: form.dataset.marketProvider,
        key,
        remove,
      });
      status.textContent =
        result === null
          ? remove
            ? '삭제됨'
            : '연결됨'
          : typeof result === 'string'
            ? result
            : '처리하지 못했어요.';
    } catch {
      status.textContent = '처리하지 못했어요. 잠시 후 다시 시도하세요.';
    } finally {
      for (const button of buttons) button.disabled = false;
    }
  }
  form.onsubmit = (event) => {
    event.preventDefault();
    void updateMarketKey(false);
  };
  form.querySelector('[data-remove-key]').onclick = () => void updateMarketKey(true);
}
$('workspace-tab').onclick = () => {
  if (detailOpen) showDetail(false);
};
for (const dialog of [$('accounts-dialog'), $('my-page-dialog')]) {
  dialog.onclick = (event) => {
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    if (
      event.clientX < box.left ||
      event.clientX >= box.right ||
      event.clientY < box.top ||
      event.clientY >= box.bottom
    )
      dialog.close();
  };
}
$('my-connect').onclick = () => $('toss-live').click();
$('toss-restore').onclick = () => void action('toss-restore');
$('toss-forget').onclick = async () => {
  const error = await action('toss-forget');
  if (error) notify(error);
};
async function update(type) {
  const check = $('update-check'),
    install = $('update-install'),
    status = $('update-status');
  check.disabled = true;
  install.disabled = true;
  status.textContent =
    type === 'update-check' ? '최신 버전을 확인하고 있어요.' : '설치 파일을 확인하고 있어요.';
  try {
    const result = await action(type);
    if (result?.error) {
      status.textContent = result.error;
      return;
    }
    if (type === 'update-check') {
      status.textContent = result.latest
        ? `현재 ${result.version} · 새 버전 ${result.latest}`
        : `${result.version} · 설치할 새 버전이 없어요.`;
      install.hidden = !result.latest;
    }
  } finally {
    check.disabled = false;
    install.disabled = false;
  }
}
$('update-check').onclick = () => update('update-check');
$('update-install').onclick = () => update('update-install');

let rightPanel = 'watch';
const recent = new Set();
const panelNames = {
  invest: '내 투자',
  watch: '관심 종목',
  recent: '최근 본 종목',
  live: '실시간 시세',
  order: '가상 주문',
};
function renderRight() {
  if (!state) return;
  $('right-title').textContent =
    detailOpen && rightPanel === 'watch' ? '관심' : panelNames[rightPanel];
  $('portfolio').hidden = detailOpen ? detailOrderUnavailable() : railCollapsed;
  $('ticket').hidden = detailOpen
    ? detailOrderUnavailable()
    : railCollapsed || rightPanel !== 'order';
  $('right-content').hidden = railCollapsed || rightPanel === 'order';
  $('right-summary').hidden = rightPanel !== 'invest';
  $('right-cash').textContent = money(state.account.cash);
  const list = $('right-list');
  $('detail-watch-intro').hidden = !(detailOpen && rightPanel === 'watch');
  list.hidden = ['invest', 'order'].includes(rightPanel);
  $('right-pane').classList.toggle('watch-panel', rightPanel === 'watch' && !detailOpen);
  $('right-sort-label').hidden = rightPanel !== 'live';
  $('right-feed-note').hidden = rightPanel !== 'live';
  $('right-feed-note').textContent =
    state.mode === 'demo' ? '데모 시세 · 조회한 종목' : '연결된 시세 · 조회한 종목';
  $('saved-connection').textContent =
    state.tossConnection.status ||
    (state.tossConnection.remembered
      ? '이 기기에 저장된 토스 연결이 있어요.'
      : '저장된 토스 연결이 없어요.');
  $('toss-restore').hidden = !state.tossConnection.remembered || !!state.toss?.live;
  $('toss-restore').disabled = state.tossConnection.restoring;
  $('toss-forget').disabled = !state.tossConnection.remembered && !state.tossConnection.legacy;
  if (list.hidden) return;
  const sort = $('right-sort');
  const order = sort.value;
  const live = state.mode === 'toss';
  const labels = live
    ? ['일 거래량', '등락률 높은 순', '등락률 낮은 순']
    : ['최근 분봉 거래량', '직전 봉 상승률', '직전 봉 하락률'];
  Array.from(sort.options).forEach((option, index) => {
    if (option.textContent !== labels[index]) option.textContent = labels[index];
  });
  const score = (item) => {
    if (live) {
      const summary = state.toss?.rankings?.[item.symbol.replace('/', '.')];
      const value = order === 'volume' ? summary?.volume : summary?.change;
      return Number.isFinite(value) ? (order === 'falling' ? -value : value) : null;
    }
    if (order === 'volume') return item.bars.at(-1)?.volume ?? null;
    const previous = item.bars.at(-2)?.close;
    const latest = price(item);
    if (!previous || !Number.isFinite(latest)) return null;
    const change = (latest / previous - 1) * 100;
    return order === 'rising' ? change : -change;
  };
  const symbols =
    rightPanel === 'watch'
      ? state.watch
      : rightPanel === 'recent'
        ? [...recent].reverse()
        : state.stocks
            .map((item) => ({ symbol: item.symbol, value: score(item) }))
            .filter(({ value }) => Number.isFinite(value))
            .sort((a, b) => b.value - a.value)
            .map(({ symbol }) => symbol);
  const rows = symbols.map((symbol) => {
    const item = state.stocks.find((stock) => stock.symbol === symbol);
    const button = document.createElement('button');
    button.className = 'side-stock';
    button.dataset.sideSymbol = symbol;
    const name = document.createElement('span');
    name.textContent = item?.name ?? symbol;
    const emblem = window.stockDetail.stockEmblem(detailOpen ? symbol : '·');
    const value = document.createElement('span');
    value.className = 'watch-value';
    const latest = isDomesticSymbol(symbol)
      ? price(item, symbol)
      : (state.toss?.quotes?.[symbol] ?? price(item));
    value.textContent = money(latest);
    const change = state.toss?.rankings?.[symbol.replace('/', '.')]?.change ?? item?.rate;
    if (Number.isFinite(change)) {
      const movement = document.createElement('small');
      movement.className = tone(change);
      movement.textContent = rate(change);
      value.append(movement);
    }
    button.append(emblem, name, value);
    return button;
  });
  if (rightPanel === 'watch') {
    for (const favorite of state.rankingFavorites ?? []) {
      if (favorite.market === 'US' && state.watch.includes(favorite.symbol)) continue;
      const row = document.createElement('div');
      row.className = 'side-stock ranking-favorite-item';
      const label = document.createElement('span');
      label.textContent = favorite.name + ' · ' + favorite.symbol;
      const market = document.createElement('small');
      market.textContent = favorite.market === 'KR' ? '국내' : '해외';
      if (detailOpen) row.append(window.stockDetail.stockEmblem(favorite.symbol));
      row.append(label, market);
      rows.push(row);
    }
  }
  if (!rows.length) {
    const empty = document.createElement('p');
    empty.className = 'side-empty';
    empty.textContent =
      rightPanel === 'recent'
        ? '최근 본 종목이 없어요'
        : rightPanel === 'watch'
          ? '관심 종목이 없어요'
          : '표시할 시세가 없어요';
    rows.push(empty);
  }
  const signature = rows
    .map((row) => (row.dataset.sideSymbol ?? '') + ':' + row.textContent)
    .join('|');
  if (list.dataset.signature !== signature) {
    list.dataset.signature = signature;
    list.replaceChildren(...rows);
  }
}
$('right-list').onclick = (event) => {
  const symbol = event.target.closest('[data-side-symbol]')?.dataset.sideSymbol;
  if (symbol) void selectAndOpen('select', symbol);
};
function openPanel(name) {
  rightPanel = name;
  for (const button of $('right-tabs').querySelectorAll('[data-panel]'))
    button.setAttribute('aria-pressed', String(button.dataset.panel === name));
  renderRight();
}
$('right-tabs').onclick = (event) => {
  const panel = event.target.closest('[data-panel]')?.dataset.panel;
  if (panel === 'order' && detailOpen) $('qty').focus();
  else if (panel) {
    setRailCollapsed(false);
    openPanel(panel);
  }
};
$('right-trade').onclick = () => {
  if (detailOpen) $('qty').focus();
  else openPanel('order');
};
$('right-sort').onchange = renderRight;

let detailOpen = false;
let railCollapsed = false;
const ticketAnchor = document.createComment('ticket');
const currencyAnchor = document.createComment('currency-display');
$('currency-display').before(currencyAnchor);
const portfolioAnchor = document.createComment('portfolio');
const depthAnchor = document.createComment('depth');
$('ticket').before(ticketAnchor);
$('portfolio').before(portfolioAnchor);
$('depth').before(depthAnchor);

function setRailCollapsed(value) {
  railCollapsed = value;
  $('workspace').classList.toggle('rail-collapsed', value);
  const toggle = $('toggle-rail');
  const label = value ? '우측 패널 펼치기' : '우측 패널 접기';
  toggle.setAttribute('aria-expanded', String(!value));
  toggle.setAttribute('aria-label', label);
  toggle.title = label;
  toggle.firstElementChild.textContent = value ? '«' : '»';
  renderRight();
  if (!value && detailOpen && rightPanel === 'order') openPanel('invest');
}

let rankingQuoteDetail;
let rankingSummary;
let detailRailState;
let detailData;
let detailNavigation = 0;
const detailDate = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'short' });
const detailKoreaTime = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  timeStyle: 'medium',
});

function requestDetail(data, kind, parameters = {}) {
  return window.desk
    .detail({ symbol: data.symbol, currency: data.currency, kind, ...parameters })
    .then(
      (result) => result.data,
      () => null,
    );
}
async function loadDetailMinute() {
  const data = detailData;
  if (!data || data.minutePending) return;
  data.minutePending = true;
  try {
    const result = await requestDetail(data, '1m');
    data.minute = result?.bars ?? [];
    data.minuteHistory = result;
    if (detailData === data) {
      chart();
      renderDetail();
    }
  } finally {
    data.minutePending = false;
  }
}
async function loadMarketStudies() {
  const data = detailData;
  if (!data || data.currency !== 'KRW' || interval !== 0) return;
  data.marketStudies ??= {};
  const groups = new Set(
    selectedStudies('lower')
      .map((key) => marketFields[key])
      .filter(Boolean),
  );
  const oldest = data.dailyHistory?.bars[0];
  const start =
    oldest && new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(oldest.time);
  data.studyPages ??= {};
  for (const group of groups) {
    const page = (data.studyPages[group] ??= {});
    if (page.loading) continue;
    page.loading = true;
    try {
      do {
        if (page.next === null || (page.oldest && (!start || page.oldest <= start))) break;
        const response = await requestDetail(data, group, { until: page.next });
        if (detailData !== data || !response || !Array.isArray(response.records)) break;
        data.marketStudies[group] = [...(data.marketStudies[group] ?? []), ...response.records];
        page.oldest = response.records.at(-1)?.date;
        const next = response.nextUntil;
        page.next =
          response.records.length &&
          typeof next === 'string' &&
          /^\d{4}-\d{2}-\d{2}$/.test(next) &&
          (!page.next || next < page.next)
            ? next
            : null;
        chart();
      } while (start && interval === 0);
    } finally {
      page.loading = false;
    }
  }
}
const tradeKoreaTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Seoul',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});
let detailPricesDaily = false;
let detailTradeTimer;
let detailTradeStream;
let detailBookStream;
function connectDetailBook() {
  detailBookStream?.abort();
  const data = detailData;
  if (!data || document.hidden || !state.toss?.live || !window.desk.streamOrderbook) return;
  detailBookStream = new AbortController();
  const { signal } = detailBookStream;
  void window.desk.streamOrderbook(
    data,
    (book) => {
      if (signal.aborted || data !== detailData || !book) return;
      data.book = book;
      data.bookLive = true;
      renderDetail();
      renderOrder();
    },
    signal,
  );
}
document.addEventListener('visibilitychange', connectDetailBook);
function queueDetailTrades() {
  clearTimeout(detailTradeTimer);
  detailTradeStream?.abort();
  const data = detailData;
  if (!data || detailPricesDaily || !state.toss?.live || document.hidden) return;
  if (window.desk.streamTrades) {
    detailTradeStream = new AbortController();
    const signal = detailTradeStream.signal;
    let delivered = false;
    void window.desk
      .streamTrades(
        data,
        (result) => {
          if (signal.aborted || data !== detailData) return;
          delivered = true;
          data.tradesError = !Array.isArray(result);
          if (!data.tradesError) data.trades = result;
          renderPriceTable();
        },
        signal,
      )
      .finally(() => {
        if (!signal.aborted && data === detailData && !detailPricesDaily && !document.hidden)
          detailTradeTimer = setTimeout(queueDetailTrades, delivered ? 30000 : 60000);
      });
    return;
  }
  if (data.tradesPending) return;
  data.tradesPending = true;
  void requestDetail(data, 'trades').then((result) => {
    data.tradesPending = false;
    if (data !== detailData || !state.toss?.live) return;
    data.tradesError = !Array.isArray(result);
    if (!data.tradesError) data.trades = result;
    renderPriceTable();
    if (!detailPricesDaily && !document.hidden)
      detailTradeTimer = setTimeout(queueDetailTrades, data.tradesError ? 30000 : 10000);
  });
}
document.addEventListener('visibilitychange', queueDetailTrades);
toggle('detail-period', (index) => {
  detailPricesDaily = index === 1;
  renderPriceTable();
  queueDetailTrades();
});
function openDetailData() {
  const row = rankingQuoteDetail;
  const data = {
    symbol: row?.symbol ?? stock.symbol.replace('/', '.'),
    currency: row?.market === 'KR' || domesticTicket() ? 'KRW' : 'USD',
  };
  detailData = data;
  if (!usesDailyHistory()) void loadDetailMinute();
  queueDetailTrades();
  connectDetailBook();
  loadMarketStudies();
  if (
    !row?.name ||
    row.name === row.symbol ||
    !rankingSummary ||
    !Number.isFinite(rankingSummary.marketCap)
  ) {
    void requestDetail(data, 'stock').then((metadata) => {
      if (detailData !== data || !state.toss?.live) return;
      data.metadata = metadata;
      renderDetail();
    });
  }
  for (const [kind, key] of [
    ['1d', 'daily'],
    ...(window.desk.streamOrderbook ? [] : [['book', 'book']]),
  ]) {
    void requestDetail(data, kind)
      .then((result) => {
        if (detailData !== data || !state.toss?.live) return;
        if (kind === 'book' && data.bookLive) return;
        data[key] = kind === '1d' ? (result?.bars ?? []) : (result ?? null);
        if (kind === '1d') {
          data.range52Weeks = result?.range52Weeks;
          data.dailyHistory = result && {
            bars: result.historyBars ?? result.bars,
            nextBefore: result.historyBars ? result.nextHistoryBefore : result.nextBefore,
          };
          void loadMarketStudies();
        }
        renderDetail();
        if (kind === 'book') renderOrder();
        chart();
      })
      .catch(() => {
        if (detailData !== data) return;
        data[key] = kind === '1d' ? [] : null;
        renderDetail();
      });
  }
}
$('ranking-panel').addEventListener('ranking-detail', async ({ detail }) => {
  const navigation = ++detailNavigation;
  const canTrade = !(await action('browse', detail.symbol.replace('.', '/')));
  if (navigation !== detailNavigation) return;
  rankingSummary = detail;
  rankingQuoteDetail = canTrade && detail.market === 'US' ? undefined : detail;
  showDetail(true);
});

function renderDetail() {
  if (!detailOpen || !state) return;
  const row = rankingQuoteDetail;
  const bars = detailBars();
  const isDomestic = row?.market === 'KR';
  $('detail-name').textContent = detailData?.metadata?.name ?? row?.name ?? stock.name;
  $('detail-symbol').textContent = row
    ? row.symbol + (isDomestic ? ' · 국내 · KRW' : ' · 미국 · USD')
    : stock.symbol + ' · ' + stock.exchange + ' · USD';
  $('detail-price').textContent = row?.price ?? money(price(stock));
  if (row) {
    const saved = (state.rankingFavorites ?? []).some(
      (favorite) => favorite.market === row.market && favorite.symbol === row.symbol,
    );
    $('remove').setAttribute('aria-pressed', String(saved));
    $('remove').title = saved ? '관심 종목에서 삭제' : '관심 종목에 추가';
  }
  const change = rankingSummary?.change ?? rate(stock.rate);
  $('detail-change').textContent = change;
  $('detail-change').className = tone(parseFloat(change));
  const book = detailData?.book;
  const hasBook =
    book?.currency === detailData?.currency && (book?.asks?.length || book?.bids?.length);
  $('toss-depth').hidden = !hasBook;
  $('depth').hidden = Boolean(row) || !stock.book || Boolean(hasBook);
  if (hasBook) {
    const validLevels = (side) =>
      (Array.isArray(book[side]) ? book[side] : [])
        .filter((level) => Number(level.price) > 0 && Number(level.volume) >= 0)
        .slice(0, 10);
    const asks = validLevels('asks').sort((a, b) => Number(b.price) - Number(a.price));
    const bids = validLevels('bids').sort((a, b) => Number(b.price) - Number(a.price));
    const base = rankingSummary?.basePrice;
    const depthMax = Math.max(1, ...[...asks, ...bids].map((level) => Number(level.volume)));
    const quoteRows = (levels, bid) => {
      const missing = Array(Math.max(0, 10 - levels.length)).fill(null);
      const rows = bid ? [...levels, ...missing] : [...missing, ...levels];
      return rows
        .map((level) => {
          if (!level) return '<tr class="book-missing"><td></td><td>—</td><td></td></tr>';
          const price = Number(level.price);
          const quantity = Number(level.volume);
          const label = quantity.toLocaleString();
          const cell =
            '<td class="book-size ' +
            (bid ? 'book-bid' : 'book-ask') +
            '"><meter min="0" max="' +
            depthMax +
            '" value="' +
            quantity +
            '" aria-hidden="true"></meter><span>' +
            label +
            '</span></td>';
          const relative = base > 0 ? (price / base - 1) * 100 : NaN;
          return (
            '<tr>' +
            (bid ? '<td></td>' : cell) +
            '<td><button type="button" data-book-price="' +
            price +
            '" data-book-side="' +
            (bid ? 'bid' : 'ask') +
            '" class="' +
            tone(relative) +
            '">' +
            detailMoney(price * 10000) +
            (Number.isFinite(relative) ? ' <small>' + rate(relative) + '</small>' : '') +
            '</button></td>' +
            (bid ? cell : '<td></td>') +
            '</tr>'
          );
        })
        .join('');
    };
    const bestAsk = Number(asks.at(-1)?.price);
    const bestBid = Number(bids[0]?.price);
    const spread = bestAsk >= bestBid ? detailMoney(Math.round((bestAsk - bestBid) * 10000)) : '—';
    const quantityTotal = (levels) =>
      levels.reduce((total, level) => total + Number(level.volume), 0).toLocaleString();
    const summary =
      '<dl class="detail-book-summary"><div><dt>매도 잔량 합계</dt><dd>' +
      quantityTotal(asks) +
      '</dd></div><div><dt>최우선 호가 차이</dt><dd>' +
      spread +
      '</dd></div><div><dt>매수 잔량 합계</dt><dd>' +
      quantityTotal(bids) +
      '</dd></div></dl>';
    updateHTML(
      'toss-depth',
      summary +
        '<table aria-label="토스증권 호가"><thead><tr><th>매도 잔량</th><th>가격</th><th>매수 잔량</th></tr></thead><tbody>' +
        quoteRows(asks, false) +
        quoteRows(bids, true) +
        '</tbody></table>',
    );
  }
  const bookTime = Date.parse(book?.timestamp);
  $('quote-source').textContent = hasBook
    ? (detailData.bookLive ? '토스증권 실시간 호가' : '토스증권 조회 호가') +
      (Number.isFinite(bookTime) ? ' · ' + detailKoreaTime.format(bookTime) + ' KST' : '') +
      ' · 매도 ' +
      book.asks.length +
      '단계 / 매수 ' +
      book.bids.length +
      '단계'
    : stock.book && !row
      ? '최우선 매수·매도 호가'
      : detailData?.book === null
        ? '조회 가능한 호가가 없어요.'
        : '호가 수신 대기 중';
  const dailyBars = detailData?.daily ?? [];
  const dailyRange = dailyBars.at(-1);
  const bar = dailyRange ?? bars.at(-1);
  const annualRange = detailData?.range52Weeks;
  const shares = detailData?.metadata?.shares;
  const latest = row ? row.nativePrice * 10000 || stock.bars.at(-1)?.close : price(stock);
  const marketCap = Number.isFinite(rankingSummary?.marketCap)
    ? rankingSummary.marketCap
    : shares > 0
      ? (shares * latest) / 10000
      : NaN;
  const compactCurrency = new Intl.NumberFormat(isDomestic ? 'ko-KR' : 'en-US', {
    notation: 'compact',
    maximumFractionDigits: 2,
    ...(isDomestic ? {} : { style: 'currency', currency: 'USD' }),
  });
  const compact = (value) =>
    Number.isFinite(value) ? compactCurrency.format(value) + (isDomestic ? '원' : '') : '—';
  const metrics = [
    ['1일 범위', '—', dailyRange],
    ['52주 범위', '—', annualRange],
    ['거래대금', compact(rankingSummary?.tradingAmount)],
    ['일 거래량', bar?.volume?.toLocaleString() ?? '—'],
    ['산업', rankingSummary?.industry ?? '—'],
    ['시가총액', compact(marketCap)],
  ];
  window.stockDetail.renderStatistics(metrics, latest, detailMoney);
  window.stockDetail.renderPreferences({
    symbol: row?.symbol ?? stock.symbol,
    currency: isDomestic ? 'KRW' : 'USD',
    price: state.toss?.live && latest > 0 ? latest / 10000 : NaN,
    notify,
  });
  renderPriceTable();
}

$('toss-depth').addEventListener('click', (event) => {
  const button = event.target.closest('[data-book-price]');
  if (!button || detailOrderUnavailable() || !window.detailPanels?.isQuoteOrder()) return;
  window.detailPanels.openOrder();
  $('side').querySelectorAll('button')[button.dataset.bookSide === 'bid' ? 1 : 0].click();
  $('kind').querySelectorAll('button')[1].click();
  suggest(Number(button.dataset.bookPrice) * 10000);
  renderOrder();
  $('qty').focus();
});

function renderPriceTable() {
  const daily = detailPricesDaily;
  const isDomestic = detailData?.currency === 'KRW';
  $('detail-price-label').textContent = daily ? '종가' : '체결가';
  $('detail-size-label').hidden = daily;
  $('detail-time-label').textContent = daily ? '날짜' : '시간';
  $('detail-price-table').setAttribute('aria-label', daily ? '일별 시세' : '최근 체결 시세');
  $('detail-period')
    .querySelectorAll('button')
    .forEach((button, index) => {
      const isActive = index === Number(daily);
      button.classList.toggle('active', isActive);
      button.setAttribute('aria-pressed', String(isActive));
    });
  const recentDaily = (detailData?.daily ?? []).slice(-51).reverse();
  const bars = daily ? recentDaily : [];
  const tradeDay = new Intl.DateTimeFormat('en-CA', {
    timeZone: isDomestic ? 'Asia/Seoul' : 'America/New_York',
  });
  const trades = daily || !state?.toss?.live ? [] : (detailData?.trades ?? []);
  const rows = daily ? bars.slice(0, 50) : trades;
  const empty = $('detail-price-empty');
  empty.hidden = rows.length > 0 && (daily || !detailData?.tradesError);
  empty.textContent = daily
    ? '수신된 일별 시세가 없어요.'
    : !detailData
      ? '토스증권에 연결하면 최근 체결을 볼 수 있어요.'
      : detailData.tradesError
        ? '최근 체결을 불러오지 못했어요. 잠시 후 다시 조회해요.'
        : detailData.tradesPending && !detailData.trades
          ? '최근 체결을 불러오고 있어요.'
          : '토스증권에서 당일 체결을 아직 제공하지 않았어요.';
  updateHTML(
    'detail-price-rows',
    rows
      .map((item, index) => {
        const date = daily ? null : tradeDay.format(item.time);
        const previous = daily
          ? bars[index + 1]?.close
          : recentDaily.find((bar) => tradeDay.format(bar.time) < date)?.close;
        const tradePrice = daily ? item.close : item.price * 10000;
        const change = previous > 0 ? (tradePrice / previous - 1) * 100 : NaN;
        const dayVolume = daily
          ? null
          : recentDaily.find((bar) => tradeDay.format(bar.time) === date)?.volume;
        const quantity = (item.volume ?? NaN).toLocaleString('ko-KR', {
          maximumFractionDigits: 12,
        });
        const previousTrade = trades.slice(index + 1).find((trade) => trade.price !== item.price);
        const sameTradeDay = previousTrade && tradeDay.format(previousTrade.time) === date;
        const tickTone = sameTradeDay ? tone(item.price - previousTrade.price) : '';
        const values = daily
          ? [detailMoney(item.close), rate(change) || '—', quantity, detailDate.format(item.end)]
          : [
              detailMoney(item.price * 10000),
              quantity,
              rate(change) || '—',
              dayVolume == null ? '—' : dayVolume.toLocaleString('ko-KR'),
              (isDomestic ? tradeKoreaTime : time).format(item.time),
            ];
        return (
          '<tr>' +
          values
            .map(
              (value, i) =>
                '<td class="' +
                (i === (daily ? 1 : 2) ? tone(change) : !daily && i === 1 ? tickTone : '') +
                '">' +
                value +
                '</td>',
            )
            .join('') +
          '</tr>'
        );
      })
      .join(''),
  );
}

function showDetail(value) {
  detailOpen = value;
  clearTimeout(detailTradeTimer);
  detailPricesDaily = false;
  detailTradeStream?.abort();
  detailBookStream?.abort();
  detailData = undefined;
  chartOffset = 0;
  chartAnchor = undefined;
  if (value && domesticTicket() && !rankingQuoteDetail) {
    rankingQuoteDetail = { market: 'KR', symbol: stock.symbol, name: stock.name };
  }
  if (!value) {
    detailNavigation++;
    rankingQuoteDetail = undefined;
    rankingSummary = undefined;
  }
  const useDaily = value && state.toss?.live;
  for (const id of [
    'detail-daily',
    'detail-weekly',
    'detail-monthly',
    'detail-yearly',
    'detail-minute-menu',
  ])
    $(id).hidden = !useDaily;
  interval = useDaily ? 0 : 1;
  $('detail-minute-caption').textContent = '1분';
  $('detail-minute-period').value = '';
  $('detail-minute-menu').classList.remove('active');
  cursor = null;
  [...$('interval').querySelectorAll('button')].forEach((button, i) =>
    button.classList.toggle('active', i === (useDaily ? 3 : 0)),
  );
  $('workspace').classList.toggle('symbol-detail', value);
  for (const id of [
    'detail-heading',
    'detail-quotes',
    'detail-statistics',
    'detail-actions',
    'detail-prices',
    'detail-order-stack',
  ])
    $(id).hidden = !value;
  $('detail-order-unavailable').hidden = !value || !detailOrderUnavailable();
  $('watch').hidden = value;
  $('market').hidden = !value;
  if (value) {
    $('detail-order-stack').append($('ticket'), $('portfolio'));
    $('ticket').hidden = detailOrderUnavailable();
    $('portfolio').hidden = detailOrderUnavailable();
    if (useDaily) openDetailData();
    $('detail-actions').append($('remove'));
    $('detail-depth').append($('depth'));
    $('remove').hidden = false;
    detailRailState ??= { panel: rightPanel, collapsed: railCollapsed };
    $('detail-actions').append($('currency-display'));
    openPanel('watch');
    setRailCollapsed(false);
    renderOrder();
    renderDetail();
  } else {
    $('ticket').hidden = false;
    $('portfolio').hidden = false;
    $('remove').hidden = false;
    $('name').after($('remove'));
    ticketAnchor.after($('ticket'));
    portfolioAnchor.after($('portfolio'));
    depthAnchor.after($('depth'));
    currencyAnchor.after($('currency-display'));
    if (detailRailState) {
      const { panel, collapsed } = detailRailState;
      detailRailState = undefined;
      openPanel(panel);
      setRailCollapsed(collapsed);
    }
    renderOrder();
  }
  chart();
}

async function selectAndOpen(type, symbol) {
  const error = await action(type, symbol);
  if (error) return notify(error);
  rankingQuoteDetail = undefined;
  rankingSummary = undefined;
  showDetail(true);
}
$('toggle-rail').onclick = () => setRailCollapsed(!railCollapsed);
$('detail-back').onclick = () => showDetail(false);

function renderCurrency() {
  const isWon = currency === 'KRW';
  $('currency-usd').setAttribute('aria-pressed', String(!isWon));
  $('currency-krw').setAttribute('aria-pressed', String(isWon));
  $('fx-status').hidden = !isWon || validRate(exchangeRate);
  $('display-basis').textContent = validRate(
    state?.toss?.exchangeRate ?? state?.toss?.lastExchangeRate,
  )
    ? '토스 참고 환율로 원화 환산'
    : '환율 대기';
}
function selectCurrency(value) {
  currency = value;
  localStorage.setItem('display-currency', currency);
  document.dispatchEvent(new CustomEvent('display-currency', { detail: currency }));
  if (state) render(state);
  else renderCurrency();
}
$('currency-usd').onclick = () => selectCurrency('USD');
$('currency-krw').onclick = () => selectCurrency('KRW');
renderCurrency();
