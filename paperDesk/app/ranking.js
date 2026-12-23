(() => {
  const panel = document.getElementById('ranking-panel');
  const form = document.getElementById('ranking-filters');
  const status = document.getElementById('ranking-status');
  const rows = document.getElementById('ranking-rows');
  const metric = document.getElementById('ranking-metric');
  const search = document.getElementById('search');
  const catalogHeading = document.getElementById('catalog-heading');
  let browsing = false;
  const watch = document.getElementById('watch');
  const integer = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 0 });
  const amountNumber = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 4 });
  const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
  const compactWon = new Intl.NumberFormat('ko-KR', {
    notation: 'compact',
    maximumFractionDigits: 1,
  });
  const compactDollars = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    notation: 'compact',
    maximumFractionDigits: 2,
  });
  const timestamp = new Intl.DateTimeFormat('ko-KR', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'Asia/Seoul',
  });
  const marketNames = { KR: '국내', US: '해외 · 미국' };
  let request = 0;
  let live = false;
  let favorites = new Set();
  const numeric = (value) => (value == null || value === '' ? NaN : Number(value));
  const format = (value, formatter, suffix = '') =>
    Number.isFinite(value) ? formatter.format(value) + suffix : '—';
  const percent = (change) =>
    Number.isFinite(change) ? (change > 0 ? '+' : '') + change.toFixed(2) + '%' : '—';

  function updateHearts() {
    for (const button of rows.querySelectorAll('[data-favorite]')) {
      const saved = favorites.has(button.dataset.favorite);
      button.setAttribute('aria-pressed', String(saved));
      button.setAttribute(
        'aria-label',
        button.dataset.name + (saved ? ' 관심 해제' : ' 관심 등록'),
      );
    }
  }

  function heart(market, row) {
    const button = document.createElement('button');
    const name = row.name ?? row.symbol;
    button.type = 'button';
    button.className = 'ranking-heart';
    button.dataset.favorite = market + ':' + row.symbol;
    button.dataset.name = name;
    button.onclick = async () => {
      button.disabled = true;
      try {
        const error = await window.desk.action('ranking-favorite', {
          market,
          symbol: row.symbol,
          name,
          saved: !favorites.has(button.dataset.favorite),
        });
        if (error) status.textContent = error;
      } catch {
        status.textContent = '관심 종목을 저장하지 못했어요.';
      } finally {
        button.disabled = false;
      }
    };
    return button;
  }

  function render(results, type) {
    const fragment = document.createDocumentFragment();
    for (const { market, data } of results) {
      const heading = document.createElement('tr');
      heading.className = 'ranking-market';
      const label = document.createElement('th');
      label.colSpan = 8;
      const at = Date.parse(data?.rankedAt);
      const info = !data
        ? '조회 실패'
        : !data.rows.length
          ? '조회된 종목이 없어요'
          : Number.isFinite(at)
            ? timestamp.format(at) + ' 기준'
            : '';
      label.textContent = marketNames[market] + (info ? ' · ' + info : '');
      heading.append(label);
      fragment.append(heading);

      for (const row of data?.rows ?? []) {
        const tr = document.createElement('tr');
        const price = numeric(row.price?.lastPrice);
        const change = numeric(row.price?.changeRate) * 100;
        const shares = numeric(row.shares);
        const money = (value) =>
          row.currency === 'USD' ? format(value, dollars) : format(value, integer, '원');
        const criterion = type.endsWith('_VOLUME')
          ? format(numeric(row.tradingVolume), integer, '주')
          : type.startsWith('TOP_')
            ? percent(change)
            : row.currency === 'KRW' || type.startsWith('TOSS_')
              ? money(numeric(row.tradingAmount))
              : format(numeric(row.tradingAmount), amountNumber);
        tr.className = 'ranking-stock-row';
        tr.onclick = (event) => {
          if (event.target.closest('.ranking-heart')) return;
          panel.dispatchEvent(
            new CustomEvent('ranking-detail', {
              detail: {
                market,
                name: row.name ?? row.symbol,
                symbol: row.symbol,
                price: money(price),
                nativePrice: price,
                tradingAmount: numeric(row.tradingAmount),
                change: percent(change),
                marketCap: shares > 0 && price > 0 ? shares * price : NaN,
                industry: tr.lastElementChild.textContent,
              },
            }),
          );
        };
        const favorite = tr.insertCell();
        favorite.append(heart(market, row));
        [
          row.rank ?? '—',
          row.name ? row.name + ' · ' + row.symbol : row.symbol,
          money(price),
          percent(change),
          criterion,
          money(shares > 0 && price > 0 ? shares * price : NaN),
          row.industry ?? '—',
        ].forEach((value, index) => {
          const cell = tr.insertCell();
          if (index === 1) {
            const name = document.createElement('button');
            name.type = 'button';
            name.className = 'ranking-name';
            name.title = value;
            const label = document.createElement('span');
            label.textContent = value;
            name.append(label);
            cell.append(name);
          } else if (index === 6 && row.industry) {
            const tag = document.createElement('span');
            tag.className = 'ranking-industry';
            tag.textContent = value;
            cell.append(tag);
          } else if ((index === 4 || index === 5) && value.length > 11 && !value.endsWith('%')) {
            const number =
              index === 5
                ? shares * price
                : numeric(type.endsWith('_VOLUME') ? row.tradingVolume : row.tradingAmount);
            const isWon = value.endsWith('원');
            cell.textContent = format(
              number,
              isWon || !value.startsWith('$') ? compactWon : compactDollars,
              isWon ? '원' : value.endsWith('주') ? '주' : '',
            );
            cell.title = value;
          } else cell.textContent = value;
          if (value === '—') cell.title = '토스증권 데이터 미수신';
          if (index === 3 || (index === 4 && type.startsWith('TOP_')))
            cell.className = change > 0 ? 'up' : change < 0 ? 'down' : '';
        });
        tr.lastElementChild.dataset.industry = market + ':' + row.symbol;
        fragment.append(tr);
      }
    }
    rows.replaceChildren(fragment);
    updateHearts();
  }

  async function load() {
    const id = ++request;
    rows.replaceChildren();
    const { marketCountry, type, duration, excludeInvestmentCaution } = form.elements;
    const moving = type.value.startsWith('TOP_');
    duration.options[0].disabled = moving;
    if (duration.selectedOptions[0].disabled) duration.value = '1d';
    metric.textContent = moving
      ? '기간 등락률 순'
      : type.value.endsWith('_VOLUME')
        ? '거래량 순'
        : '거래대금 순';
    if (!live) {
      status.textContent = '토스증권에 연결하면 시장 순위를 볼 수 있어요.';
      return;
    }
    status.textContent = '토스 시장 순위를 불러오는 중이에요.';
    const markets = marketCountry.value === 'ALL' ? ['KR', 'US'] : [marketCountry.value];
    const rankingType = type.value;
    const results = await Promise.all(
      markets.map(async (market) => {
        try {
          const result = await window.desk.rankings({
            marketCountry: market,
            type: rankingType,
            duration: duration.value,
            excludeInvestmentCaution: excludeInvestmentCaution.checked,
          });
          return { market, data: result.success ? result.data : null };
        } catch {
          return { market, data: null };
        }
      }),
    );
    if (id !== request) return;
    status.textContent = results.some(({ data }) => data)
      ? duration.value === 'realtime'
        ? '조회 시점 실시간 순위 · 새로고침으로 갱신'
        : ''
      : '시장 순위를 불러오지 못했어요.';
    render(results, rankingType);
  }

  function updateView() {
    const showRanking = live && !browsing;
    catalogHeading.textContent = live ? '종목 검색' : '미국 종목';
    if (showRanking === !panel.hidden) return;
    ++request;
    watch.classList.toggle('show-ranking', showRanking);
    panel.hidden = !showRanking;
    if (showRanking) void load();
  }
  search.addEventListener('focus', () => {
    browsing = true;
    updateView();
  });
  search.addEventListener('input', () => {
    browsing = Boolean(search.value.trim());
    updateView();
  });
  search.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !live) return;
    search.value = '';
    search.dispatchEvent(new Event('input'));
    search.blur();
  });
  form.onchange = () => void load();
  form.onsubmit = (event) => {
    event.preventDefault();
    void load();
  };
  window.desk.subscribe((state) => {
    favorites = new Set(
      (state.rankingFavorites ?? []).map(({ market, symbol }) => market + ':' + symbol),
    );
    updateHearts();
    for (const cell of rows.querySelectorAll('[data-industry]')) {
      const [market, symbol] = cell.dataset.industry.split(':');
      const industries = market === 'KR' ? state.toss?.domesticIndustries : state.toss?.industries;
      if (industries?.[symbol]) {
        const tag = cell.firstElementChild ?? document.createElement('span');
        tag.className = 'ranking-industry';
        if (tag.textContent !== industries[symbol]) tag.textContent = industries[symbol];
        if (!tag.parentNode) cell.replaceChildren(tag);
        cell.title = '';
      }
    }
    const connected = !!state.toss?.live;
    if (connected === live) return;
    live = connected;
    updateView();
  });
})();
