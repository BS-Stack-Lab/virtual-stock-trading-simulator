function mountSegmentedControl(group) {
  const indicator = document.createElement('i');
  indicator.className = 'segmented-selection';
  indicator.setAttribute('aria-hidden', 'true');
  indicator.hidden = true;

  function updateSelection() {
    const selected = group.querySelector(
      ':scope > button.active:not([hidden]), :scope > button[aria-pressed="true"], input:checked + span',
    );
    if (!selected?.offsetWidth || !group.offsetWidth) {
      if (!indicator.hidden) indicator.hidden = true;
      group.removeAttribute('data-segment-ready');
      return;
    }
    indicator.style.setProperty('--segment-width', selected.offsetWidth + 'px');
    indicator.style.setProperty('--segment-height', selected.offsetHeight + 'px');
    indicator.style.setProperty('--segment-x', selected.offsetLeft + 'px');
    indicator.style.setProperty('--segment-y', selected.offsetTop + 'px');
    if (indicator.hidden) indicator.hidden = false;
    if (!group.hasAttribute('data-segment-ready')) {
      indicator.getBoundingClientRect();
      group.setAttribute('data-segment-ready', '');
    }
  }

  group.classList.add('segmented-control');
  group.append(indicator);
  group.addEventListener('change', updateSelection);
  const state = new MutationObserver(updateSelection);
  state.observe(group, {
    subtree: true,
    attributes: true,
    attributeFilter: ['aria-pressed', 'class', 'hidden'],
  });
  const layout = new ResizeObserver(updateSelection);
  layout.observe(group);
  group.querySelectorAll(':scope > button, :scope > label > span').forEach((item) => {
    layout.observe(item);
  });
  updateSelection();
}

if (location.protocol === 'http:' || location.protocol === 'https:') {
  document
    .querySelectorAll('.switch, .ranking-group, #currency-display, #tabs')
    .forEach(mountSegmentedControl);
}
