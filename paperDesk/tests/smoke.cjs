/* global document, window */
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
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.setDefaultTimeout(4500);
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
    await click('#interval button:last-child');
    await click('#style button:last-child');
    assert.equal(await text('#name'), '애플');
    await fill('#search', 'BRK.B');
    await click('[data-ticker="BRK/B"]');
    await page.waitForSelector('[id="BRK/B"]');
    await click('#kind button:first-child');
    await click('#submit');
    await page.waitForFunction(() => document.getElementById('holdingCount').textContent === '1');
    await click('#settings');
    assert.ok(await page.locator('#login').isVisible());
    await click('#login .close');
    await page.reload();
    await page.waitForSelector('#NVDA');
    await click('#tabs button:last-child');
    assert.match(await text('#records'), /취소/);
    await click('#toss-mode');
    await page.waitForFunction(() =>
      document.getElementById('mode').textContent.includes('합성 데이터'),
    );
    await click('#submit');
    await page.waitForFunction(() => document.getElementById('pendingCount').textContent === '1');
    await click('#AAPL');
    await click('#toss-next');
    assert.match(await text('#records'), /체결 대기/);
    await click('#toss-next');
    await page.waitForFunction(() => document.getElementById('holdingCount').textContent === '1');
    await click('#tabs button:last-child');
    assert.match(await text('#records'), /체결 완료/);
    await click('#submit');
    await click('[data-cancel]');
    assert.equal(
      (await page.evaluate(() => window.desk.paperSnapshot())).data.orders.at(-1).state,
      'canceled',
    );
    assert.deepEqual(errors, []);
    process.stdout.write('Desktop checks passed. ' + profile + '\n');
  } finally {
    await instance.close();
  }
  assert.deepEqual(JSON.parse(fs.readFileSync(file + '.pre-1.1')), legacy);
  const saved = JSON.parse(fs.readFileSync(file));
  assert.equal(saved.kis.cash, legacy.kis.cash);
  assert.equal(saved.toss.fills.length, 1);
  assert.equal(saved.demo.positions['BRK/B'].shares, 1);
  const restart = await launch();
  try {
    const page = await restart.firstWindow();
    await page.waitForSelector('[id="BRK/B"]', { timeout: 5000 });
    assert.match(await page.locator('#records').innerText(), /BRK\/B/);
  } finally {
    await restart.close();
  }
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), saved);
}
run().catch((e) => {
  process.stderr.write(profile + '\n' + e.stack + '\n');
  process.exitCode = 1;
});
