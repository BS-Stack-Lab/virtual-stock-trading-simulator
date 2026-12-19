(() => {
  const number = new Intl.NumberFormat('ko-KR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 3,
  });
  const amount = new Intl.NumberFormat('ko-KR', { signDisplay: 'exceptZero' });
  const investors = ['개인', '외국인', '기관', '기타법인'];
  const cards = [
    ['KOSPI', '코스피', ''],
    ['KOSDAQ', '코스닥', ''],
    ['FX', '달러 환율', '원'],
    ...[2, 3, 5, 10, 20, 30].map((year) => [
      'KR_BOND_' + year + 'Y',
      '한국 국채 ' + year + '년',
      '%',
    ]),
  ];
  const unavailable = [
    '나스닥 100 선물',
    '나스닥',
    'S&P 500',
    '필라델피아 반도체',
    'VIX',
    '비트코인',
    '금',
  ];

  function sparkline(key, values) {
    if (!values || values.length < 2) return '';
    const minimum = Math.min(...values);
    const range = Math.max(...values) - minimum || 1;
    const points = values
      .map((value, index) =>
        [(index * 100) / (values.length - 1), 27 - ((value - minimum) * 24) / range].join(','),
      )
      .join(' ');
    const color = values.at(-1) < values[0] ? 'down' : 'up';
    const gradient = 'market-fill-' + key;
    return (
      '<svg viewBox="0 0 100 30" role="img" aria-label="최근 일봉 종가" class="' +
      color +
      '"><defs><linearGradient id="' +
      gradient +
      '" x2="0%" y2="100%"><stop stop-color="currentColor" stop-opacity=".24"/>' +
      '<stop offset="100%" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>' +
      '<polygon stroke="none" fill="url(#' +
      gradient +
      ')" points="0,30 ' +
      points +
      ' 100,30"/><polyline points="' +
      points +
      '"/></svg>'
    );
  }

  function investorMarkup(flow) {
    if (!flow || !/^\d{4}-\d{2}-\d{2}$/.test(flow.date)) return '';
    return (
      '<div class="market-investors"><small>' +
      flow.date +
      ' 순매수대금</small><dl>' +
      investors
        .map((label, index) => {
          const value = flow.amounts[index];
          return (
            '<dt>' +
            label +
            '</dt><dd>' +
            (Number.isSafeInteger(value) ? amount.format(value) + '원' : '—') +
            '</dd>'
          );
        })
        .join('') +
      '</dl></div>'
    );
  }

  window.marketOverviewMarkup = (overview, exchangeRate) => {
    const available = cards.map(([key, name, unit]) => {
      const value = key === 'FX' ? exchangeRate : overview?.prices[key];
      return (
        '<article><span>' +
        name +
        '</span><strong>' +
        (Number.isFinite(value) ? number.format(value) + unit : '시세 대기') +
        '</strong>' +
        sparkline(key, overview?.history[key]) +
        investorMarkup(overview?.flows[key]) +
        '</article>'
      );
    });
    return available
      .concat(
        unavailable.map(
          (name) => '<article><span>' + name + '</span><strong>API 미제공</strong></article>',
        ),
      )
      .join('');
  };
})();
