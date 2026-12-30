(() => {
  const settings = document.getElementById('chart-settings');
  if (location.protocol !== 'http:' || !settings) return;

  const descriptions = {
    'chart-sma':
      '설정한 기간의 일봉 가격을 평균 내어 추세를 보여줘요. 기간마다 종가·시가·고가·저가를 선택할 수 있어요.',
    'chart-bands': '20개 봉의 평균과 표준편차를 사용해 가격 변동 범위를 그려요.',
    ichimoku: '전환선·기준선과 구름대로 추세와 지지·저항 구간을 살펴봐요.',
    supertrend: '평균 실제 범위(ATR)를 사용해 가격 추세와 전환점을 표시해요.',
    profile: '봉의 종가를 가격 구간별로 나누고 각 구간의 거래량을 합산해요.',
    envelope: '이동평균 위아래에 일정 비율의 채널을 표시해요.',
    fractals: '양옆 봉과 비교해 국지적인 고점과 저점을 표시해요.',
    ema: '최근 종가에 더 높은 가중치를 부여하는 이동평균이에요.',
    sar: '가격이 추세를 반전할 수 있는 지점을 점으로 표시해요.',
    channel: '일정 기간의 최고가와 최저가 사이에 채널을 그려요.',
    vwap: '분봉 가격을 거래량으로 가중해 같은 거래일의 평균 가격을 구해요.',
    anchored: '지정한 봉부터 거래량으로 가중한 평균 가격을 그려요.',
    'chart-volume': '각 봉의 거래량을 막대로 표시해요. 이동평균선을 켜면 거래량의 평균도 보여요.',
    shortVolume: '토스가 제공한 국내 종목의 일별 공매도 거래량이에요.',
    individual: '국내 종목에 대한 개인 투자자의 일별 순매수 주식 수예요.',
    institution: '국내 종목에 대한 기관 투자자의 일별 순매수 주식 수예요.',
    foreigner: '국내 종목에 대한 외국인 투자자의 일별 순매수 주식 수예요.',
    holdings: '토스가 제공한 국내 종목의 일별 외국인 보유 주식 수예요.',
    foreignRate: '발행 주식 가운데 외국인이 보유한 비율이에요.',
    lending: '빌린 뒤 아직 상환하지 않은 주식 수예요.',
    credit: '신용거래로 매수하거나 매도한 뒤 남은 잔고 수량이에요.',
    mass: '고가와 저가의 범위가 확대되는 정도로 추세 반전 가능성을 살펴봐요.',
    momentum: '현재 종가와 일정 기간 전 종가의 차이를 비교해요.',
    volumeOsc: '거래량의 단기·장기 이동평균 차이를 백분율로 나타내요.',
    percentB: '현재 종가가 볼린저 밴드 아래쪽과 위쪽 사이에서 어디에 있는지 보여줘요.',
    bandWidth: '볼린저 밴드의 폭을 중심선에 대한 비율로 나타내요.',
    stochastic: '일정 기간의 고가·저가 범위에서 종가의 상대 위치를 보여줘요.',
    stochasticRsi: '최근 RSI의 범위 안에서 현재 RSI가 어디에 있는지 보여줘요.',
    williams: '종가가 최근 고가·저가 범위의 어느 위치에 있는지 음수로 표시해요.',
    disparity: '이동평균선에 대한 현재 가격의 비율을 보여줘요.',
    intensity: '봉의 범위에서 종가 위치와 거래량을 결합해 매수·매도 압력을 살펴봐요.',
    chaikin: 'AD 라인의 단기·장기 지수이동평균 차이로 자금 흐름을 봐요.',
    trix: '세 번 평활한 지수이동평균의 변화율을 표시해요.',
    priceOsc: '단기·장기 가격 이동평균의 상대적인 차이를 백분율로 나타내요.',
    ad: '봉의 고가·저가 안에서 종가 위치와 거래량을 결합해 누적 자금 흐름을 표시해요.',
    adx: '가격의 방향과 관계없이 추세가 얼마나 강한지 보여줘요.',
    atr: '이전 종가와 각 봉의 고가·저가를 고려한 평균 변동 폭이에요.',
    cci: '대표 가격이 평균에서 얼마나 벗어났는지 보여줘요.',
    dmi: '상승 방향 움직임(+DI)과 하락 방향 움직임(−DI)을 비교해요.',
    macd: '단기·장기 지수이동평균의 차이와 신호선으로 추세를 살펴봐요.',
    mfi: '가격과 거래량을 함께 사용해 자금 유입과 유출의 균형을 보여줘요.',
    obv: '상승 봉의 거래량을 더하고 하락 봉의 거래량을 빼 누적해요.',
    roc: '현재 종가의 일정 기간 전 종가 대비 변화율이에요.',
    rsi: '최근 상승 폭과 하락 폭의 상대적인 크기를 보여줘요.',
    rmi: '여러 봉에 걸친 가격 모멘텀을 사용해 RSI 방식으로 균형을 계산해요.',
  };
  const defaults = { period: 20, color: '#00a86b', width: 1, enabled: true };
  let stored;
  try {
    stored = JSON.parse(localStorage.getItem('study-volume-options'));
  } catch {
    stored = null;
  }
  const options = {
    period:
      Number.isInteger(stored?.period) && stored.period >= 2 && stored.period <= 200
        ? stored.period
        : defaults.period,
    color: /^#[\da-f]{6}$/i.test(stored?.color) ? stored.color : defaults.color,
    width: [1, 2, 3].includes(stored?.width) ? stored.width : defaults.width,
    enabled: typeof stored?.enabled === 'boolean' ? stored.enabled : defaults.enabled,
  };
  window.studyVolumeOptions = options;

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  const fieldset = settings.querySelector('fieldset');
  const controls = [...fieldset.querySelectorAll('input[type=checkbox]')];
  const upper = new Set([
    ...fieldset.querySelectorAll('#chart-upper input'),
    ...controls.slice(0, 2),
  ]);
  const sections = { upper: [], lower: [] };
  for (const control of controls) {
    const label = control.closest('label').textContent.trim();
    sections[upper.has(control) ? 'upper' : 'lower'].push({
      control,
      label,
      description: descriptions[control.id.replace('chart-study-', '')],
    });
  }

  const list = element('div', 'study-menu-list');
  const detail = element('section', 'study-menu-detail');
  const title = element('h3');
  const description = element('p', 'study-menu-description');
  const tip = element('button', 'study-menu-help', '?');
  tip.type = 'button';
  tip.setAttribute('aria-label', '지표 설명');
  const tooltip = element('span', 'study-menu-tooltip');
  tooltip.id = 'study-menu-tooltip';
  tooltip.setAttribute('role', 'tooltip');
  tip.setAttribute('aria-describedby', tooltip.id);
  const heading = element('div', 'study-menu-heading');
  heading.append(title, tip, tooltip);
  const volume = element('div', 'study-menu-volume');
  const preferred = element('input');
  preferred.type = 'color';
  const lineWidth = element('select');
  for (const width of [1, 2, 3]) lineWidth.add(new Option(width + 'px', width));
  const length = element('input');
  length.type = 'number';
  length.min = '2';
  length.max = '200';
  length.step = '1';
  const enabled = element('input');
  enabled.type = 'checkbox';
  enabled.setAttribute('role', 'switch');
  for (const [control, text] of [
    [preferred, '이동평균선 색상'],
    [lineWidth, '선 두께'],
    [length, '평균 기간'],
    [enabled, '이동평균선 표시'],
  ]) {
    const label = element('label', 'study-menu-option');
    label.append(element('span', '', text), control);
    volume.append(label);
  }
  const reset = element('button', 'study-menu-reset', '초기화');
  reset.type = 'button';
  volume.append(reset);
  const averages = element('div', 'study-menu-averages');
  const averageDefaults = window.defaultChartAverages;
  const averageOptions = averageDefaults.map((option) => ({ ...option }));
  const priceFields = { close: '종가', open: '시가', high: '고가', low: '저가' };
  try {
    const saved = JSON.parse(localStorage.getItem('study-average-options'));
    if (
      Array.isArray(saved) &&
      saved.length >= 1 &&
      saved.length <= 8 &&
      saved.every(
        (option) =>
          option &&
          Number.isInteger(option.period) &&
          option.period >= 1 &&
          option.period <= 500 &&
          /^#[\da-f]{6}$/i.test(option.color) &&
          [1, 2, 3].includes(option.width) &&
          Object.hasOwn(priceFields, option.source),
      )
    ) {
      averageOptions.splice(0, averageOptions.length, ...saved);
    }
  } catch {
    // Use defaults for a damaged local preference.
  }
  window.studyAverageOptions = averageOptions;
  function saveAverages() {
    localStorage.setItem('study-average-options', JSON.stringify(averageOptions));
    document.getElementById('chart-sma').dispatchEvent(new Event('change'));
  }
  function renderAverages() {
    averages.replaceChildren();
    averageOptions.forEach((option, index) => {
      const row = element('div', 'study-menu-average');
      const caption = '기간 ' + (index + 1);
      const colorInput = element('input');
      colorInput.type = 'color';
      colorInput.value = option.color;
      const widthInput = element('select');
      for (const width of [1, 2, 3]) widthInput.add(new Option(width + 'px', width));
      widthInput.value = option.width;
      const fieldInput = element('select');
      for (const [key, label] of Object.entries(priceFields))
        fieldInput.add(new Option(label, key));
      fieldInput.value = option.source;
      const periodInput = element('input');
      periodInput.type = 'number';
      periodInput.min = '1';
      periodInput.max = '500';
      periodInput.value = option.period;
      row.append(element('span', '', caption));
      for (const [input, key, label] of [
        [colorInput, 'color', '색상'],
        [widthInput, 'width', '선 두께'],
        [fieldInput, 'source', '가격 기준'],
        [periodInput, 'period', '봉 수'],
      ]) {
        input.setAttribute('aria-label', caption + ' ' + label);
        input.addEventListener('change', () => {
          if (input.value && input.checkValidity()) {
            option[key] = key === 'period' || key === 'width' ? Number(input.value) : input.value;
            saveAverages();
          }
          input.value = option[key];
        });
        row.append(input);
      }
      if (index > 0) {
        const remove = element('button', '', '×');
        remove.type = 'button';
        remove.setAttribute('aria-label', caption + ' 제거');
        remove.onclick = () => {
          averageOptions.splice(index, 1);
          saveAverages();
          renderAverages();
        };
        row.append(remove);
      }
      averages.append(row);
    });
    const add = element('button', 'study-menu-reset', '+ 기간 추가');
    add.type = 'button';
    add.disabled = averageOptions.length >= 8;
    add.onclick = () => {
      const index = averageOptions.length;
      averageOptions.push({ ...averageDefaults[index % averageDefaults.length] });
      saveAverages();
      renderAverages();
      averages.querySelectorAll('input[type="number"]')[index].focus();
    };
    averages.append(add);
  }
  renderAverages();
  detail.append(heading, description, volume, averages);

  function syncVolumeInputs() {
    preferred.value = options.color;
    lineWidth.value = options.width;
    length.value = options.period;
    enabled.checked = options.enabled;
  }
  function saveVolume() {
    localStorage.setItem('study-volume-options', JSON.stringify(options));
    document.getElementById('chart-volume').dispatchEvent(new Event('change'));
  }
  preferred.addEventListener('input', () => {
    options.color = preferred.value;
    saveVolume();
  });
  lineWidth.addEventListener('change', () => {
    options.width = Number(lineWidth.value);
    saveVolume();
  });
  length.addEventListener('change', () => {
    if (length.value && length.checkValidity()) {
      options.period = length.valueAsNumber;
      saveVolume();
    }
    syncVolumeInputs();
  });
  enabled.addEventListener('change', () => {
    options.enabled = enabled.checked;
    saveVolume();
  });
  reset.addEventListener('click', () => {
    Object.assign(options, defaults);
    syncVolumeInputs();
    saveVolume();
  });
  syncVolumeInputs();

  let active;
  function show(entry) {
    active?.row.classList.remove('current');
    active?.button.setAttribute('aria-pressed', 'false');
    active = entry;
    entry.row.classList.add('current');
    entry.button.setAttribute('aria-pressed', 'true');
    title.textContent = entry.label;
    description.textContent = entry.description;
    tooltip.textContent =
      entry.control.id === 'chart-sma'
        ? '단기선이 장기선을 위로 통과하면 골든크로스, 아래로 통과하면 데드크로스라고 해요. 설정한 기간만큼 봉이 쌓여야 선이 표시돼요.'
        : entry.description;
    volume.hidden = entry.control.id !== 'chart-volume';
    averages.hidden = entry.control.id !== 'chart-sma';
  }

  for (const [section, entries] of Object.entries(sections)) {
    list.append(element('h4', 'study-menu-label', section === 'upper' ? '상단 지표' : '하단 지표'));
    for (const entry of entries) {
      entry.row = element('div', 'study-menu-item');
      entry.button = element('button', '', entry.label);
      entry.button.type = 'button';
      entry.button.setAttribute('aria-pressed', 'false');
      entry.button.addEventListener('click', () => show(entry));
      entry.control.setAttribute('aria-label', entry.label + ' 표시');
      entry.control.addEventListener('focus', () => show(entry));
      entry.control.addEventListener('change', () => show(entry));
      entry.row.append(entry.button, entry.control);
      list.append(entry.row);
    }
  }
  const trigger = document.getElementById('detail-chart-add');
  function placeMenu() {
    if (!settings.open) return;
    const anchor = trigger.getBoundingClientRect();
    const width = fieldset.offsetWidth;
    const left = Math.max(12, Math.min(anchor.left, innerWidth - width - 12));
    fieldset.style.setProperty('--study-left', left + 'px');
    fieldset.style.setProperty('--study-top', anchor.bottom + 6 + 'px');
  }
  settings.addEventListener('toggle', placeMenu);
  window.addEventListener('resize', placeMenu);
  window.addEventListener('scroll', placeMenu, true);

  fieldset.classList.add('study-menu');
  fieldset.replaceChildren(list, detail);
  show(sections.lower[0]);
})();
