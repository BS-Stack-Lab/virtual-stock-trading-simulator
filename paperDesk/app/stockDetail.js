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
  window.stockDetail = { renderStatistics };
})();
