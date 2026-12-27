/* global document */
const { _electron: electron } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'paperdesk-test-'));
const { emptyAccount } = require('../app/exchange.cjs');
const legacy = { demo: emptyAccount(), kis: emptyAccount() };
legacy.kis.cash = 81234567;
const file = path.join(profile, 'practice-v1.json');
fs.writeFileSync(file, JSON.stringify(legacy));
async function run() {
  const binary = process.argv[2];
  const launch = () =>
    electron.launch({
      args: [...(binary ? [] : ['.']), '--user-data-dir=' + profile],
      executablePath: binary ? path.resolve(binary) : require('electron'),
    });
  const instance = await launch();
  try {
    const page = await instance.firstWindow();
    await instance.evaluate(async ({ net }) => {
      const { createServer } = process.mainModule.require('node:http');
      const assert = process.mainModule.require('node:assert/strict');
      let reached = 0;
      let signalRequest;
      const requested = new Promise((resolve) => {
        signalRequest = resolve;
      });
      const server = createServer((req, res) => {
        if (req.url === '/slow') {
          signalRequest();
          return;
        }
        if (req.url === '/redirect') {
          res.writeHead(302, { Location: '/result' }).end();
          return;
        }
        reached++;
        req.setEncoding('utf8');
        let body = '';
        req.on('data', (chunk) => {
          body += chunk;
        });
        req.on('end', () => res.end(body));
      });
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      try {
        const origin = 'http://127.0.0.1:' + server.address().port;
        const controller = new AbortController();
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]);
        const aborted = assert.rejects(net.fetch(origin + '/slow', { signal }));
        await Promise.race([
          requested,
          aborted.then(() => {
            throw Error('Loopback request never reached the server');
          }),
        ]);
        controller.abort();
        await aborted;
        await assert.rejects(net.fetch(origin + '/redirect', { redirect: 'error' }));
        assert.equal(reached, 0);
        const response = await net.fetch(origin + '/result', {
          method: 'POST',
          body: new URLSearchParams({ grant_type: 'client_credentials' }),
          credentials: 'omit',
        });
        assert.equal(await response.text(), 'grant_type=client_credentials');
        assert.equal(reached, 1);
      } finally {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
      }
    });

    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.setDefaultTimeout(4500);
    await page.waitForSelector('#results [data-ticker]');
    assert.match(await page.locator('#clock').innerText(), /뉴욕.*ET/);
    assert.match(await page.locator('#korea-clock').innerText(), /한국.*KST/);
    assert.equal(await page.locator('#toss-mode').count(), 0);
    await page.screenshot({ path: path.join(profile, 'invest.png'), scale: 'css' });
    await page.locator('#preferences').click();
    assert.ok(await page.locator('#workspace').isVisible());
    assert.equal(await page.locator('#update-check').isVisible(), true);
    await page.screenshot({ path: path.join(profile, 'profile.png'), scale: 'css' });
    await page.keyboard.press('Escape');
    assert.ok(!(await page.locator('#my-page-dialog').isVisible()));
    await page.locator('#accounts-tab').click();
    assert.match(await page.locator('#account-balances').innerText(), /데모 가상 계좌/);
    assert.ok(await page.locator('#accounts-dialog #metrics').isVisible());
    await page.keyboard.press('Escape');
    await page.locator('[data-panel="recent"]').click();
    assert.match(await page.locator('#right-list').innerText(), /최근 본 종목이 없어요/);
    await page.screenshot({ path: path.join(profile, 'recent.png'), scale: 'css' });
    await page.locator('[data-panel="watch"]').click();
    assert.match(await page.locator('#right-list').innerText(), /엔비디아/);
    assert.equal(await page.locator('#market').isVisible(), false);
    await page.screenshot({ path: path.join(profile, 'watch.png'), scale: 'css' });
    await page.locator('[data-panel="live"]').click();
    await page.locator('#right-sort').selectOption('rising');
    assert.ok((await page.locator('#right-list [data-side-symbol]').count()) > 0);
    await page.screenshot({ path: path.join(profile, 'live.png'), scale: 'css' });
    await page.locator('[data-panel="order"]').click();
    assert.equal(await page.locator('#results [data-ticker]').count(), 200);
    await page.locator('#results').evaluate((list) => {
      list.scrollTop = list.scrollHeight * 0.51;
    });
    await page.waitForFunction(() => document.querySelector('#results').childElementCount === 400);
    await page.locator('#catalog-tabs button:last-child').click();
    await page.waitForSelector('#NVDA');
    assert.equal(await instance.evaluate(() => typeof WebSocket), 'function');
    await page.evaluate(() => document.fonts.ready);
    const dimensions = await page.evaluate(() =>
      ['#submit', '#kind', '#side', '#percent button', '.stock .logo'].map(
        (selector) => document.querySelector(selector).getBoundingClientRect().height,
      ),
    );
    assert.deepEqual(dimensions, [48, 38, 38, 32, 30]);
    await page.screenshot({ scale: 'css', path: path.join(profile, 'main.png') });
    const click = (s) => page.locator(s).click();
    const fill = (s, value) => page.locator(s).fill(value);
    const text = (s) => page.locator(s).innerText();
    assert.equal(await text('#mode'), '데모 시세');
    await click('#submit');
    await page.waitForSelector('#records td');
    assert.match(await text('#records'), /체결 완료/);
    await click('#tabs button:first-child');
    assert.match(await text('#records'), /NVDA/);
    await click('#side button:last-child');
    await click('#submit');
    await page.waitForFunction(() => document.querySelector('#holdingCount').textContent === '0');
    await click('#side button:first-child');
    await click('#kind button:last-child');
    await fill('#limit', '1');
    await click('#submit');
    await click('[data-cancel]');
    await page.waitForFunction(() => document.querySelector('#pendingCount').textContent === '0');
    await fill('#search', '애플');
    await click('[data-ticker="AAPL"]');
    await click('#interval button:nth-child(3)');
    await click('#detail-chart-type');
    assert.equal(await page.locator('#detail-chart-type').getAttribute('aria-pressed'), 'true');
    assert.equal(await text('#detail-name'), '애플');
    assert.ok(await page.locator('#detail-quotes').isVisible());
    await click('#currency-krw');
    assert.match(await text('#detail-price'), /^\$/);
    assert.ok(await page.locator('#fx-status').isVisible());
    await click('#currency-usd');
    assert.match(await text('#detail-price'), /^\$/);
    assert.ok(await page.locator('#ticket').isVisible());
    assert.ok(await page.locator('#portfolio').isVisible());
    assert.equal(await page.locator('#toggle-rail').getAttribute('aria-expanded'), 'true');
    await page.screenshot({ path: path.join(profile, 'detail.png'), scale: 'css' });
    await click('#toggle-rail');
    assert.equal(await page.locator('#toggle-rail').getAttribute('aria-expanded'), 'false');
    await click('#detail-back');
    const catalogRow = page.locator('[data-ticker="AAPL"]');
    await catalogRow.hover();
    assert.ok(await catalogRow.evaluate((row) => row.matches(':hover')));
    assert.equal(await catalogRow.locator(':scope > span').count(), 7);
    assert.ok(await page.locator('#search').isVisible());
    assert.equal(await text('#name'), '애플');
    await fill('#search', 'BRK.B');
    await click('[data-ticker="BRK/B"]');
    await click('#remove');
    await page.waitForSelector('[id="BRK/B"]', { state: 'attached' });
    await click('#kind button:first-child');
    await click('#submit');
    await page.waitForFunction(() => document.getElementById('holdingCount').textContent === '1');
    assert.equal(await page.locator('#settings, #login').count(), 0);
    await page.reload();
    await page.locator('[data-panel="order"]').click();
    await page.waitForSelector('#results [data-ticker]');
    await click('#tabs button:last-child');
    assert.match(await text('#records'), /취소/);
    await instance.evaluate(({ net }) => {
      let at = Date.parse('2026-12-15T15:00:00Z');
      globalThis.advanceTossTestClock = () => {
        at += 120000;
      };
      Date.now = () => at;
      const calls = [];
      globalThis.tossTestCalls = calls;
      const fetch = net.fetch.bind(net);
      net.fetch = async (url, options) => {
        const target = new URL(url);
        if (target.origin !== 'https://openapi.tossinvest.com') return fetch(url, options);
        calls.push([target.origin, target.pathname, options.method]);
        if (target.pathname === '/oauth2/token' && options.method === 'POST')
          return new Response(JSON.stringify({ access_token: 'mocktoken', expires_in: 3600 }));
        if (target.pathname === '/api/v1/sectors')
          return Response.json({
            result: { sectors: [{ sectorId: '10', name: '금융', depth: 0 }] },
          });
        if (target.pathname === '/api/v1/sectors/10/stocks')
          return Response.json({
            result: {
              stocks:
                target.searchParams.get('marketCountry') === 'KR'
                  ? [{ symbol: '005930' }]
                  : [
                      { symbol: 'AAAP' },
                      { symbol: 'ZZQ0', currency: 'KRW', tradingAmount: '123456', volume: '123' },
                    ],
            },
          });
        if (target.pathname === '/api/v1/sectors/10/etfs')
          return Response.json({ result: { etfs: [{ symbol: 'SOXL' }, { symbol: 'SOXS' }] } });
        if (target.pathname === '/api/v1/market-indicators/prices')
          return Response.json({
            result: [
              { symbol: 'KOSPI', lastPrice: '2812.45' },
              { symbol: 'KOSDAQ', lastPrice: '845.32' },
              ...[2, 3, 5, 10, 20, 30].map((year) => ({
                symbol: 'KR_BOND_' + year + 'Y',
                lastPrice: '3.125',
              })),
            ],
          });
        if (
          target.pathname.startsWith('/api/v1/market-indicators/') &&
          target.pathname.endsWith('/candles')
        )
          return Response.json({
            result: {
              candles: [
                { timestamp: '2026-12-15T00:00:00Z', closePrice: '3.125' },
                { timestamp: '2026-12-14T00:00:00Z', closePrice: '3.255' },
              ],
            },
          });
        if (target.pathname === '/api/v1/rankings') {
          const domestic = target.searchParams.get('marketCountry') === 'KR';
          return Response.json({
            result: {
              rankedAt: '2026-12-15T00:00:00Z',
              rankings: [
                {
                  rank: 1,
                  symbol: domestic ? '005930' : 'AAAP',
                  currency: domestic ? 'KRW' : 'USD',
                  price: { lastPrice: domestic ? '100000' : '25', changeRate: '0.0125' },
                  tradingAmount: '33750000',
                  tradingVolume: '246',
                },
              ],
            },
          });
        }
        if (target.pathname === '/api/v1/exchange-rate')
          return Response.json({
            result: {
              baseCurrency: 'USD',
              quoteCurrency: 'KRW',
              rate: '1350',
              validUntil: new Date(at + 60000).toISOString(),
            },
          });
        if (target.pathname === '/api/v1/stocks/all') {
          await new Promise((resolve) => setTimeout(resolve, 400));
          return Response.json({
            result:
              target.searchParams.get('market') === 'NASDAQ'
                ? [
                    { symbol: 'AAAP', name: '토스 테스트 펀드' },
                    { symbol: 'AAPL', name: '애플' },
                    { symbol: 'SOXL', name: 'SOXL' },
                    { symbol: 'SOXS', name: 'SOXS' },
                    ...Array.from({ length: 400 }, (_, i) => ({
                      symbol: 'ZZQ' + i,
                      name: '토스 전용 종목 ' + i,
                    })),
                  ]
                : [],
          });
        }
        if (target.pathname === '/api/v1/stocks')
          return Response.json({
            result: target.searchParams
              .get('symbols')
              .split(',')
              .map((symbol) => ({
                symbol,
                currency: symbol === '005930' ? 'KRW' : 'USD',
                name: target.searchParams.get('symbols') === '005930' ? '삼성전자' : undefined,
                sharesOutstanding: '1000',
              })),
          });
        if (target.pathname === '/api/v1/prices')
          return Response.json({
            result: target.searchParams
              .get('symbols')
              .split(',')
              .map((symbol) => ({ symbol, currency: 'USD', lastPrice: '101' })),
          });
        const domestic = target.searchParams.get('symbol') === '005930';
        if (target.pathname === '/api/v1/trades')
          return Response.json({
            result: [
              {
                timestamp: new Date(at).toISOString(),
                currency: domestic ? 'KRW' : 'USD',
                price: domestic ? '100000' : '101',
                volume: '12',
              },
            ],
          });
        if (target.pathname === '/api/v1/orderbook')
          return Response.json({
            result: {
              timestamp: new Date(at).toISOString(),
              currency: domestic ? 'KRW' : 'USD',
              asks: [{ price: domestic ? '100000' : '101', volume: '12' }],
              bids: [{ price: domestic ? '99900' : '100', volume: '20' }],
            },
          });
        if (target.pathname !== '/api/v1/candles' || options.method !== 'GET')
          throw Error('unexpected endpoint');
        const daily = target.searchParams.get('interval') === '1d';
        const older = daily && target.searchParams.has('before');
        const offset = older ? 125 : 0;
        const candles = Array.from({ length: daily ? (older ? 100 : 125) : 3 }, (_, i) => ({
          timestamp: new Date(at - (i + offset) * (daily ? 2 * 86400000 : 60000)).toISOString(),
          openPrice: '100.25',
          highPrice: '103',
          lowPrice: older ? '80' : '99',
          closePrice: '101',
          volume: '12',
          currency: domestic ? 'KRW' : 'USD',
        }));
        return Response.json({
          result: {
            candles,
            nextBefore: daily && !older ? new Date(at - 250 * 86400000).toISOString() : null,
          },
        });
      };
    });
    await click('#toss-live');
    await fill('#toss-id', 'fixture-id');
    await fill('#toss-secret', 'fixture-secret');
    await click('#toss-connect');
    await page.waitForFunction(() =>
      document.getElementById('mode').textContent.includes('실제 1분봉'),
    );
    await page.waitForSelector('#ranking-panel:not([hidden])');
    await click('#search');
    await page.waitForSelector('#catalog-status:not([hidden])');
    assert.match(await text('#catalog-message'), /불러오는 중/);
    assert.equal(await text('#count'), '');
    await click('#currency-krw');
    await page.waitForFunction(() => document.getElementById('cash').textContent.endsWith('원'));
    await page.waitForFunction(
      () =>
        document.querySelector('#results [data-ticker] > span:nth-child(2)')?.textContent ===
        '136,350원',
    );
    assert.equal(await page.locator('#fx-rate').count(), 0);
    await click('[data-panel="watch"]');
    assert.match(await text('#market-indicators'), /2,812.45/);
    assert.doesNotMatch(await text('#market-indicators'), /순매수대금|필라델피아 반도체/);
    assert.match(await text('#market-indicators'), /1,350.00원/);
    const bond = page.locator('#market-indicators article').filter({ hasText: '한국 국채 30년' });
    await bond.getByRole('img', { name: '최근 일봉 종가' }).waitFor({ state: 'attached' });
    assert.match(await bond.innerText(), /3\.125%/);
    assert.equal(
      await page.locator('#market-indicators strong').filter({ hasText: '3.125%' }).count(),
      6,
    );
    await page.waitForFunction(
      () =>
        document.querySelector('#results [data-ticker]').children[4].textContent ===
        '136,350,000원',
    );
    await page.waitForFunction(
      () => document.querySelector('#results [data-ticker]').children[6].textContent === '금융',
    );
    assert.equal(await page.locator('[data-ticker="ZZQ0"] > span').nth(3).innerText(), '123,456원');
    assert.equal(await page.locator('[data-ticker="ZZQ0"] > span').nth(5).innerText(), '123');
    for (const symbol of ['SOXL', 'SOXS']) {
      const industry = page.locator('[data-ticker="' + symbol + '"] > span').nth(6);
      await industry
        .getByText('금융', { exact: true })
        .or(industry.filter({ hasText: '금융' }))
        .waitFor();
    }
    const rankedCells = page.locator('[data-ticker="AAAP"] > span');
    assert.equal(await rankedCells.nth(2).innerText(), '+1.25%');
    assert.equal(await rankedCells.nth(3).innerText(), '33,750,000원');
    assert.equal(await rankedCells.nth(5).innerText(), '246');
    await click('#currency-usd');
    assert.equal(await rankedCells.nth(3).innerText(), '$25,000.00');
    await click('#currency-krw');
    await click('#search');
    await page.locator('#search').press('Escape');
    await page.waitForSelector('[data-favorite="KR:005930"]');
    await page.waitForSelector('[data-favorite="US:AAAP"]');
    await page.locator('[data-industry="KR:005930"]').filter({ hasText: '금융' }).waitFor();
    await page.locator('.ranking-name').filter({ hasText: '005930' }).press('Enter');
    assert.match(await text('#detail-symbol'), /005930.*KRW/);
    await page
      .locator('#detail-name')
      .getByText('삼성전자', { exact: true })
      .or(page.locator('#detail-name').filter({ hasText: /^삼성전자$/ }))
      .waitFor();
    assert.equal(await page.locator('#right-content').isVisible(), true);
    await page.locator('#detail-prices').waitFor();
    await page.locator('#detail-price-rows').getByText('100,000원').waitFor();
    assert.equal(await page.locator('#detail-price-rows tr td').count(), 5);
    await click('#detail-period button:last-child');
    await page.locator('#detail-price-rows tr td').first().waitFor();
    assert.equal(await page.locator('#detail-price-table th:visible').count(), 4);
    await click('#detail-period button:first-child');
    await page.locator('#detail-averages').waitFor();
    await click('#chart-settings summary');
    await page.locator('#chart-bands').check();
    await page.locator('#chart-bands-label').waitFor();
    await page.locator('#chart-volume').uncheck();
    assert.equal(await page.evaluate(() => localStorage.getItem('chart-volume')), 'false');
    await page.locator('#chart-bands').uncheck();
    await page.locator('#chart-volume').check();
    await click('#chart-settings summary');
    await page.locator('#toss-depth').getByText('100,000원', { exact: true }).waitFor();
    const ranges = page.locator('#detail-statistics .detail-range');
    const range = ranges.nth(1);
    const dayMarker = ranges.first().getByRole('img', { name: /1일 범위에서 현재가/ });
    await dayMarker.waitFor();
    assert.deepEqual(
      await ranges.first().locator('span:not(.detail-range-track)').allTextContents(),
      ['99원', '103원'],
    );
    assert.deepEqual(await range.locator('span:not(.detail-range-track)').allTextContents(), [
      '80원',
      '103원',
    ]);
    const marker = range.getByRole('img', { name: /52주 범위에서 현재가/ });
    assert.ok(await marker.isVisible());
    assert.equal(
      await marker.evaluate((track) => track.style.getPropertyValue('--range-position')),
      '1',
    );
    assert.equal(await page.locator('#detail-order-unavailable').isVisible(), false);
    assert.equal(await page.locator('#ticket').isVisible(), true);
    assert.equal(await page.locator('#order-currency').innerText(), '원');
    await click('#kind button:last-child');
    await page.locator('#limit').fill('100000');
    await page.locator('#qty').fill('2');
    await click('#plus');
    assert.equal(await page.locator('#estimate').innerText(), '300,000원');
    await click('#minus');
    assert.equal(await page.locator('#estimate').innerText(), '200,000원');
    await click('#kind button:first-child');
    assert.ok(await page.locator('#limit').isDisabled());
    await click('#detail-back');
    await page.locator('.ranking-name').filter({ hasText: 'AAAP' }).click();
    await page.locator('#detail-symbol').filter({ hasText: 'AAAP' }).waitFor();
    await page.locator('#detail-averages').waitFor();
    await page.locator('#toss-depth').waitFor();
    assert.equal(await page.locator('#ticket').isVisible(), true);
    await click('#detail-back');
    await click('[data-favorite="KR:005930"]');
    await page.waitForSelector('[data-favorite="KR:005930"][aria-pressed="true"]');
    await page.locator('.ranking-favorite-item').filter({ hasText: '005930' }).waitFor();
    await click('[data-favorite="KR:005930"]');
    await page.waitForSelector('[data-favorite="KR:005930"][aria-pressed="false"]');
    await page
      .locator('.ranking-favorite-item')
      .filter({ hasText: '005930' })
      .waitFor({ state: 'detached' });
    await click('[data-favorite="KR:005930"]');
    await page.waitForSelector('[data-favorite="KR:005930"][aria-pressed="true"]');
    await page.locator('select[name="duration"]').selectOption('1y');
    await page.waitForSelector('[data-favorite="KR:005930"]');
    await page.locator('#ranking-filters').getByText('거래량', { exact: true }).click();
    assert.equal(await text('#ranking-metric'), '거래량 순');
    await page.waitForSelector('[data-favorite="KR:005930"]');
    assert.match(await text('#ranking-rows'), /246주/);
    await page.screenshot({ path: path.join(profile, 'market-ranking.png'), scale: 'css' });
    await click('#search');
    await page.waitForSelector('#results [data-ticker]');
    await page.screenshot({ path: path.join(profile, 'overview-krw.png'), scale: 'css' });
    assert.match(
      await page.locator('#results [data-ticker]').first().innerText(),
      /토스 테스트 펀드/,
    );
    assert.equal(await page.locator('#results [data-ticker]').count(), 200);
    await page.locator('#results').evaluate((list) => {
      list.scrollTop = list.scrollHeight * 0.51;
    });
    await page.waitForFunction(() => document.querySelector('#results').childElementCount === 400);
    await fill('#search', '토스 전용 종목 399');
    await page.waitForSelector('[data-ticker="ZZQ399"]');
    assert.equal(await page.locator('#results [data-ticker]').count(), 1);
    await fill('#search', 'AAPL');
    await page.waitForSelector('#results [data-ticker="AAPL"]');
    assert.equal(await page.locator('#results [data-ticker]').count(), 1);
    await fill('#search', '');
    await page.waitForSelector('#ranking-panel:not([hidden])');
    await page.locator('#search').blur();
    await click('#search');
    await page.waitForFunction(() => document.querySelector('#results').childElementCount === 200);
    await page.locator('#results').evaluate((list) => {
      list.scrollTop = list.scrollHeight * 0.51;
    });
    await page.waitForFunction(() => document.querySelector('#results').childElementCount === 400);
    await click('[data-panel="order"]');
    await click('#currency-usd');
    await click('#accounts-tab');
    await click('#paper-new');
    await fill('#paper-name', '소액 연습');
    await fill('#paper-funds', '321.50');
    await click('#paper-form button');
    await page.waitForFunction(() =>
      document.getElementById('cash').textContent.includes('321.50'),
    );
    const accountId = await page.locator('#paper-account').inputValue();
    await page.keyboard.press('Escape');
    await click('#submit');
    await page.waitForFunction(() => document.getElementById('pendingCount').textContent === '1');
    await instance.evaluate(() => globalThis.advanceTossTestClock());
    await click('#catalog-tabs button:last-child');
    await click('#NVDA');
    await page.waitForFunction(() => document.getElementById('holdingCount').textContent === '1');
    assert.match(await text('#cash'), /221.25/);
    await page.locator('#paper-account').selectOption({ label: '기본 시세 연습 계좌' });
    await page.waitForFunction(() => document.getElementById('holdingCount').textContent === '0');
    assert.match(await text('#cash'), /10,000.00/);
    await page.locator('#paper-account').selectOption(accountId);
    await page.waitForFunction(() => document.getElementById('holdingCount').textContent === '1');
    const calls = await instance.evaluate(() => globalThis.tossTestCalls);
    assert.equal(calls.filter(([, endpoint]) => endpoint === '/api/v1/stocks/all').length, 4);
    assert.ok(calls.filter(([, endpoint]) => endpoint === '/api/v1/prices').length >= 2);
    assert.equal(calls.filter(([, endpoint]) => endpoint === '/oauth2/token').length, 1);
    assert.ok(
      calls.every(
        ([host, endpoint, method]) =>
          host === 'https://openapi.tossinvest.com' &&
          (endpoint === '/oauth2/token'
            ? method === 'POST'
            : [
                '/api/v1/candles',
                '/api/v1/orderbook',
                '/api/v1/trades',
                '/api/v1/prices',
                '/api/v1/stocks',
                '/api/v1/stocks/all',
                '/api/v1/sectors',
                '/api/v1/sectors/10/stocks',
                '/api/v1/sectors/10/etfs',
                '/api/v1/exchange-rate',
                '/api/v1/rankings',
                '/api/v1/market-indicators/prices',
                ...[
                  'KOSPI',
                  'KOSDAQ',
                  ...[2, 3, 5, 10, 20, 30].map((year) => 'KR_BOND_' + year + 'Y'),
                ].map((symbol) => '/api/v1/market-indicators/' + symbol + '/candles'),
              ].includes(endpoint) && method === 'GET'),
      ),
    );
    assert.deepEqual(errors, []);
    process.stdout.write('Desktop checks passed. ' + profile + '\n');
  } finally {
    await instance.close();
  }
  assert.deepEqual(JSON.parse(fs.readFileSync(file + '.pre-1.1')), legacy);
  const savedBytes = fs.readFileSync(file);
  const saved = JSON.parse(savedBytes);
  assert.equal(saved.kis.cash, legacy.kis.cash);
  assert.equal(saved.rankingFavorites['KR:005930'].symbol, '005930');
  assert.equal(saved.toss.fills.length, 0);
  assert.equal(saved.tossAccounts[saved.tossSelected.live].cash, 2212500);
  assert.equal(saved.tossAccounts[saved.tossSelected.live].fills[0].source, 'toss-candle-live');
  assert.ok(!JSON.stringify(saved).includes('fixture-secret'));
  assert.equal(saved.demo.positions['BRK/B'].shares, 1);
  const restart = await launch();
  try {
    const page = await restart.firstWindow();
    await page.waitForSelector('#results [data-ticker]', { timeout: 5000 });
    await page.locator('[data-panel="watch"]').click();
    await page.locator('.ranking-favorite-item').filter({ hasText: '005930' }).waitFor();
    await page.locator('#catalog-tabs button:last-child').click();
    await page.waitForSelector('[id="BRK/B"]');
    assert.match(await page.locator('#records').innerText(), /BRK\/B/);
  } finally {
    await restart.close();
  }
  assert.deepEqual(fs.readFileSync(file), savedBytes);
}
run().catch((e) => {
  process.stderr.write(profile + '\n' + e.stack + '\n');
  process.exitCode = 1;
});
