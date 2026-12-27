(() => {
  const headingTemplate = document.getElementById('detail-panel-heading-template');
  for (const mount of document.querySelectorAll('.detail-panel-heading')) {
    const heading = headingTemplate.content.cloneNode(true);
    heading.querySelector('h2').textContent = mount.dataset.panelTitle;
    const action = heading.querySelector('button');
    if (mount.parentElement.id === 'market') {
      action.hidden = false;
      action.setAttribute('aria-label', '차트 지표 추가');
      action.onclick = () => document.getElementById('detail-chart-add').click();
    }
    mount.append(heading);
  }
  function renderPriceRange(cell, label, range, current, formatPrice) {
    const low = range?.low;
    const high = range?.high;
    if (![low, high].every(Number.isFinite) || high < low) return;
    const rangeView = document.getElementById('detail-range-template').content.cloneNode(true);
    const lower = rangeView.querySelector('[data-range-low]');
    const upper = rangeView.querySelector('[data-range-high]');
    const track = rangeView.querySelector('.detail-range-track');
    lower.textContent = formatPrice(low);
    upper.textContent = formatPrice(high);
    if (Number.isFinite(current)) {
      const position =
        high === low
          ? current === low
            ? 0.5
            : Number(current > high)
          : Math.min(1, Math.max(0, (current - low) / (high - low)));
      track.style.setProperty('--range-position', String(position));
      track.setAttribute('role', 'img');
      track.setAttribute('aria-label', label + '에서 현재가 ' + formatPrice(current));
    } else {
      track.setAttribute('aria-hidden', 'true');
    }
    cell.classList.add('detail-range');
    cell.replaceChildren(rangeView);
  }

  function renderStatistics(metrics, latest, formatPrice) {
    const stats = document.getElementById('detail-statistics');
    const fragment = document.createDocumentFragment();
    for (const [index, [label, value, priceRange]] of metrics.entries()) {
      if (index % 2 === 0) fragment.append(document.createElement('div'));
      const term = document.createElement('dt');
      const definition = document.createElement('dd');
      term.textContent = label;
      definition.textContent = value;
      if (priceRange) renderPriceRange(definition, label, priceRange, latest, formatPrice);
      fragment.lastChild.append(term, definition);
    }
    stats.replaceChildren(fragment);
  }
  const element = (id) => document.getElementById(id);
  const dialog = element('detail-preference-dialog');
  const memoButton = element('detail-memo');
  const alertButton = element('detail-alert');
  let selected;
  let editing;
  const preferenceKey = (symbol, mode) => 'stock-detail:' + symbol + ':' + mode;
  function readPreference(key) {
    try {
      return JSON.parse(localStorage.getItem(key));
    } catch {
      return null;
    }
  }
  function renderPreferences({ symbol, currency, price, notify }) {
    selected = { symbol, currency };
    const memo = readPreference(preferenceKey(symbol, 'memo'));
    memoButton.textContent = memo ? '메모 편집' : '메모 작성';
    const key = preferenceKey(symbol, 'alert');
    const alert = readPreference(key);
    const hasAlert = alert?.currency === currency && Number.isFinite(alert.price);
    const triggered =
      hasAlert &&
      Number.isFinite(price) &&
      (alert.direction === 'above' ? price >= alert.price : price <= alert.price);
    if (triggered && !alert.triggered) {
      localStorage.setItem(key, JSON.stringify({ ...alert, triggered: true }));
      notify(symbol + ' 가격이 설정한 알림 기준에 도달했어요.');
    }
    alertButton.setAttribute('aria-pressed', String(hasAlert));
  }
  function openPreference(mode) {
    if (!selected || dialog.open) return;
    editing = { ...selected, mode, key: preferenceKey(selected.symbol, mode) };
    const saved = readPreference(editing.key);
    const memo = mode === 'memo';
    element('detail-preference-title').textContent =
      selected.symbol + (memo ? ' 메모' : ' 가격 알림');
    element('detail-memo-field').hidden = !memo;
    element('detail-alert-field').hidden = memo;
    element('detail-memo-text').value = memo ? (saved ?? '') : '';
    element('detail-alert-currency').textContent = selected.currency;
    element('detail-alert-price').value = !memo && saved ? saved.price : '';
    element('detail-alert-price').required = !memo;
    element('detail-alert-direction').value = !memo && saved ? saved.direction : 'above';
    element('detail-preference-remove').hidden = saved === null;
    dialog.showModal();
  }
  memoButton.onclick = () => openPreference('memo');
  alertButton.onclick = () => openPreference('alert');
  element('detail-preference-cancel').onclick = () => dialog.close();
  element('detail-preference-remove').onclick = () => {
    localStorage.removeItem(editing.key);
    dialog.close();
  };
  element('detail-preference-form').onsubmit = (event) => {
    event.preventDefault();
    const value =
      editing.mode === 'memo'
        ? element('detail-memo-text').value.trim()
        : {
            price: element('detail-alert-price').valueAsNumber,
            currency: editing.currency,
            direction: element('detail-alert-direction').value,
          };
    if (value) localStorage.setItem(editing.key, JSON.stringify(value));
    else localStorage.removeItem(editing.key);
    dialog.close();
  };
  function stockEmblem(symbol) {
    const emblem = document.createElement('span');
    emblem.className = 'watch-emblem';
    emblem.setAttribute('aria-hidden', 'true');
    emblem.textContent = symbol.slice(0, 4);
    return emblem;
  }
  window.stockDetail = { renderStatistics, renderPreferences, stockEmblem };
})();
