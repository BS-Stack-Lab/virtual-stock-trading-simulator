(() => {
  const number = new Intl.NumberFormat('ko-KR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 3,
  });
  const bonds = [2, 3, 5, 10, 20, 30];
  const columns = [
    [
      ['KOSDAQ', '코스닥'],
      ['FX', '달러 환율', '원'],
      ['VIXCLS', 'VIX'],
    ],
    [
      ['NQ', '나스닥 100 선물'],
      ['NASDAQCOM', '나스닥'],
      ['SP500', 'S&P 500'],
    ],
    [
      ['BTC', '비트코인'],
      ['XAU', '금'],
    ],
  ];

  function sparkline(key, values, description = '최근 일봉 종가') {
    if (!values || values.length < 2)
      return '<span class="indicator-baseline" aria-hidden="true"></span>';
    const minimum = Math.min(...values);
    const range = Math.max(...values) - minimum;
    const points = values
      .map((value, index) =>
        [
          (index * 100) / (values.length - 1),
          range ? 27 - ((value - minimum) * 24) / range : 15,
        ].join(','),
      )
      .join(' ');
    const color = values.at(-1) < values[0] ? 'down' : 'up';
    const gradient = 'market-fill-' + key;
    return (
      '<svg viewBox="0 0 100 30" preserveAspectRatio="none" role="img" aria-label="' +
      description +
      '" class="' +
      color +
      '"><defs><linearGradient id="' +
      gradient +
      '" x2="0%" y2="100%"><stop stop-color="currentColor" stop-opacity=".24"/>' +
      '<stop offset="100%" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>' +
      '<polygon stroke="none" fill="url(#' +
      gradient +
      ')" points="0,30 ' +
      points +
      ' 100,30"/><polyline vector-effect="non-scaling-stroke" points="' +
      points +
      '"/></svg>'
    );
  }

  const sources = {
    NASDAQCOM: 'FRED · 일별 종가',
    SP500: 'FRED · 일별 종가',
    VIXCLS: 'FRED · 일별 종가',
    NQ: 'Massive · 8시간 지연',
    BTC: '업비트 · 1분봉',
    XAU: 'Gold API · USD/트로이온스',
  };
  const won = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 0 });
  window.marketOverviewMarkup = (
    overview,
    exchangeRate,
    lastExchangeRate,
    external,
    exchangeHistory,
  ) => {
    function card([key, name, unit = ''], featured = false) {
      const isFx = key === 'FX';
      const quote = external?.[key];
      const value = isFx
        ? (exchangeRate ?? lastExchangeRate)
        : (quote?.value ?? overview?.prices[key]);
      const label = Number.isFinite(value)
        ? key === 'BTC'
          ? won.format(value) + '원'
          : number.format(value) + unit
        : key === 'NQ' && !external?.futuresConfigured
          ? 'API 키 필요'
          : quote?.forbidden
            ? '접근 거부'
            : quote?.stale
              ? '시세 미수신'
              : '시세 대기';
      const source = sources[key];
      return `<article class="indicator-card${featured ? ' indicator-featured' : ''}">
        <div class="indicator-value">
          <span>${name}</span><strong${Number.isFinite(value) ? '' : ' class="indicator-unavailable"'}>${label}</strong>
          ${source ? `<small>${source}${quote?.stale && Number.isFinite(value) ? ' · 최근 수신' : ''}</small>` : ''}
          ${isFx && exchangeRate == null && Number.isFinite(value) ? '<small>최근 수신 환율</small>' : ''}
          ${isFx && Number.isFinite(value) && (exchangeHistory?.length ?? 0) < 2 ? '<small>환율 기록 수집 중</small>' : ''}
        </div>
        <div class="indicator-plot">${sparkline(key, isFx ? exchangeHistory : (quote?.history ?? overview?.history[key]), isFx ? '세션에서 받은 환율 기록' : source)}</div>
      </article>`;
    }
    return `<div class="indicator-summary">
      ${card(['KOSPI', '코스피'], true)}
      ${columns.map((column) => `<div class="indicator-column">${column.map((item) => card(item)).join('')}</div>`).join('')}
    </div>
    <div class="indicator-bonds">${bonds.map((year) => card(['KR_BOND_' + year + 'Y', '한국 국채 ' + year + '년', '%'])).join('')}</div>`;
  };
})();
