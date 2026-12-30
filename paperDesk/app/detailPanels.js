(() => {
  if (location.protocol !== 'http:') return;

  const workspace = document.getElementById('workspace');
  const quotes = document.getElementById('detail-quotes');
  const stack = document.getElementById('detail-order-stack');
  const portfolio = document.getElementById('portfolio');
  const tabGroup = document.getElementById('tabs');
  const recordTabs = [...tabGroup.querySelectorAll('button')];
  const order = document.getElementById('ticket');
  const qty = document.getElementById('qty');
  const [marketOrder, limitOrder] = document.querySelectorAll('#kind button');
  const format = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 2 });

  function button(label, listener) {
    const element = document.createElement('button');
    element.type = 'button';
    element.textContent = label;
    element.addEventListener('click', listener);
    return element;
  }

  function mountTabs(heading, choices, onChange) {
    const tabs = document.createElement('div');
    tabs.className = 'detail-panel-tabs';
    tabs.setAttribute('role', 'group');
    tabs.setAttribute('aria-label', heading.dataset.panelTitle || '패널');
    const add = document.createElement('details');
    add.className = 'detail-panel-add-menu';
    const summary = document.createElement('summary');
    summary.textContent = '+';
    summary.setAttribute('aria-label', '닫은 패널 열기');
    const list = document.createElement('div');
    add.append(summary, list);
    heading.replaceChildren(tabs, add);

    const visible = new Set(choices.map(([key]) => key));
    let selected = choices[0][0];
    function render() {
      tabs.replaceChildren();
      list.replaceChildren();
      for (const [key, label] of choices) {
        if (!visible.has(key)) {
          list.append(
            button(label, () => {
              visible.add(key);
              add.open = false;
              select(key);
            }),
          );
          continue;
        }
        const item = document.createElement('span');
        item.className = 'detail-panel-tab';
        const active = key === selected;
        const tab = button(label, () => {
          select(key);
          tabs.querySelector('[aria-pressed="true"]')?.focus();
        });
        tab.setAttribute('aria-pressed', String(active));
        item.append(tab);
        if (active) {
          const close = button('×', () => {
            visible.delete(key);
            select(choices.find(([candidate]) => visible.has(candidate))?.[0]);
            heading.querySelector('button, summary')?.focus();
          });
          close.setAttribute('aria-label', label + ' 닫기');
          item.append(close);
        }
        tabs.append(item);
      }
      add.hidden = visible.size === choices.length;
    }

    function select(key) {
      selected = key;
      render();
      onChange(key);
    }

    render();
    return {
      selected: () => selected,
      restore(key) {
        visible.add(key);
        select(key);
      },
      sync: () => onChange(selected),
    };
  }

  const quoteTabs = mountTabs(
    quotes.querySelector('.detail-panel-heading'),
    [
      ['book', '호가'],
      ['book-order', '호가 주문'],
    ],
    (key) => {
      quotes.dataset.bookView = key || 'closed';
    },
  );
  const quoteHint = document.createElement('div');
  quoteHint.className = 'detail-book-order-hint';
  const instructions = document.createElement('p');
  instructions.textContent = '수량을 고른 뒤 호가를 선택하면 지정가 주문에 반영돼요.';
  const bookQuantity = document.createElement('div');
  bookQuantity.className = 'detail-book-quantity';
  bookQuantity.setAttribute('role', 'group');
  bookQuantity.setAttribute('aria-label', '호가 주문 수량');
  for (const count of [1, 10, 100]) {
    const preset = button(count + '주', () => {
      qty.value = count;
      qty.dispatchEvent(new Event('input', { bubbles: true }));
      for (const option of bookQuantity.children)
        option.setAttribute('aria-pressed', String(option === preset));
    });
    preset.setAttribute('aria-pressed', 'false');
    bookQuantity.append(preset);
  }
  quoteHint.append(instructions, bookQuantity);
  quotes.querySelector('.detail-quote-body').prepend(quoteHint);
  quoteTabs.sync();

  const quick = document.createElement('div');
  quick.className = 'detail-quick-quantities';
  quick.setAttribute('role', 'group');
  quick.setAttribute('aria-label', '빠른 주문 수량');
  for (const units of [1, 5, 10]) {
    quick.append(
      button(units + '주', () => {
        qty.value = units;
        qty.dispatchEvent(new Event('input', { bubbles: true }));
      }),
    );
  }
  const conditionalHint = document.createElement('p');
  conditionalHint.className = 'detail-condition-hint';
  conditionalHint.textContent = '정규장에 설정한 지정가 조건에 도달하면 모의 체결됩니다.';
  order.querySelector('#order').before(quick, conditionalHint);
  const orderTabs = mountTabs(
    stack.querySelector('.detail-panel-heading'),
    [
      ['normal', '일반주문'],
      ['quick', '빠른주문'],
      ['conditional', '조건주문'],
    ],
    (key) => {
      if (stack.dataset.orderView === key) return;
      stack.dataset.orderView = key || 'closed';
      if (workspace.classList.contains('symbol-detail') && key === 'conditional')
        limitOrder.click();
      if (workspace.classList.contains('symbol-detail') && key === 'quick') marketOrder.click();
    },
  );
  orderTabs.sync();

  const average = document.createElement('form');
  average.className = 'detail-average';
  average.setAttribute('aria-label', '물타기 계산기');
  const fields = [
    ['보유 수량', 1, '1'],
    ['기존 평균 단가', 0.01, '0.01'],
    ['추가 수량', 1, '1'],
    ['추가 매수 단가', 0.01, '0.01'],
  ].map(([label, min, step]) => {
    const field = document.createElement('label');
    const control = document.createElement('input');
    control.type = 'number';
    control.inputMode = step === '1' ? 'numeric' : 'decimal';
    control.min = min;
    control.step = step;
    control.required = true;
    field.append(label, control);
    average.append(field);
    return control;
  });
  const result = document.createElement('output');
  result.textContent = '예상 평균 단가 —';
  average.append(result);
  average.addEventListener('submit', (event) => event.preventDefault());
  average.addEventListener('input', () => {
    const [held, paid, extra, offer] = fields.map((field) => field.valueAsNumber);
    const cost = (held * paid + extra * offer) / (held + extra);
    result.textContent =
      '예상 평균 단가 ' +
      (average.checkValidity() && Number.isFinite(cost) ? format.format(cost) : '—');
  });

  const accountHeading = document.createElement('div');
  accountHeading.className = 'detail-panel-heading detail-account-heading';
  accountHeading.dataset.panelTitle = '계좌 내역';
  portfolio.prepend(accountHeading);
  portfolio.append(average);
  const accountTabs = mountTabs(
    accountHeading,
    [
      ['holdings', '보유 주식'],
      ['history', '주문내역'],
      ['completed', '완료된 주문'],
      ['average', '물타기 계산기'],
    ],
    (key) => {
      if (!workspace.classList.contains('symbol-detail')) return;
      portfolio.dataset.detailView = key || 'closed';
      if (key === 'holdings') recordTabs[0].click();
      if (key === 'history') recordTabs[1].click();
      if (key === 'completed') recordTabs[2].click();
    },
  );

  let inDetail = workspace.classList.contains('symbol-detail');
  new MutationObserver(() => {
    const next = workspace.classList.contains('symbol-detail');
    if (inDetail === next) return;
    inDetail = next;
    if (next) {
      accountTabs.sync();
    } else {
      delete portfolio.dataset.detailView;
      recordTabs[0].click();
    }
  }).observe(workspace, { attributes: true, attributeFilter: ['class'] });

  window.detailPanels = {
    isQuoteOrder: () => quoteTabs.selected() === 'book-order',
    openOrder: () => orderTabs.restore('normal'),
  };
})();
