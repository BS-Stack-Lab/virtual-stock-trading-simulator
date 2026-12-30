const { app, BrowserWindow, ipcMain, dialog, Menu, net, safeStorage, shell } = require('electron');
const { join } = require('node:path');
const fs = require('node:fs');
const webMode = app.commandLine.hasSwitch('local-web');
let webServer;
const {
  STOCKS,
  emptyAccount,
  available,
  isOpen,
  isFresh,
  submit,
  updateBook,
  match,
  closeOrders,
} = require('./exchange.cjs');
const { demoHistory, demoTick } = require('./demo.cjs');
const updates = require('./appUpdate.cjs');
const { createExternalIndicators } = require('./externalIndicators.cjs');
const marketFetch = (url, options) => net.fetch(String(url), { ...options, credentials: 'omit' });
const externalIndicators = createExternalIndicators(marketFetch);
let applyingUpdate = false;
let installingUpdate = false;
function hasPendingOrders() {
  return [accounts.demo, accounts.kis, ...paperAccounts.list(accounts)].some((item) =>
    item.orders.some(isOpen),
  );
}
async function updateAction(type) {
  if (!app.isPackaged)
    return { version: app.getVersion(), error: '설치된 앱에서 업데이트할 수 있어요.' };
  if (type === 'update-check') {
    const release = await updates.check(app.getVersion(), process.platform, process.arch);
    return { version: app.getVersion(), latest: release?.version ?? null };
  }
  if (installingUpdate) return { error: '업데이트를 준비하고 있어요.' };
  installingUpdate = true;
  try {
    const release = await updates.check(app.getVersion(), process.platform, process.arch);
    if (!release) return { error: '설치할 새 버전이 없어요.' };
    await updates.install(release, process.platform, process.execPath, () => {
      if (hasPendingOrders() || connectingToss) throw Error('UPDATE_PENDING');
      applyingUpdate = true;
      return () => {
        applyingUpdate = false;
      };
    });
    if (process.platform === 'darwin') app.relaunch();
    app.quit();
    return { version: release.version };
  } finally {
    installingUpdate = false;
  }
}
const tossOrders = require('./tossOrders.cjs');
const paperAccounts = require('./paperAccounts.cjs');
const tossMarket = require('./tossMarket.cjs');
let isToss = false;
let tossSource = 'fixture';
let tossId = 'toss';
let connectingToss = false;
function persistAccounts(next) {
  if (failed) throw Error('PERSIST_FAILED');
  try {
    writeAccounts(next);
  } catch {
    throw Error('PERSIST_FAILED');
  }
  accounts = next;
}
function switchTossAccount(id, created) {
  const nextAccount = created ?? paperAccounts.find(accounts, id);
  if (!nextAccount || nextAccount.source !== tossSource) throw Error('INVALID_ACCOUNT');
  if (id === tossId && !created) return;
  let next = accounts;
  if (account && isToss && account.orders.some((o) => o.state === 'pending')) {
    const prior = structuredClone(account);
    tossOrders.cancelPending(prior);
    next = paperAccounts.replace(next, prior);
  }
  next = paperAccounts.replace(next, nextAccount);
  persistAccounts({ ...next, tossSelected: { ...next.tossSelected, [tossSource]: id } });
  tossId = id;
  account = nextAccount;
  toss.invalidate();
}

const toss = require('./tossSession.cjs').createSession({
  getAccount: () => paperAccounts.find(accounts, tossId),
  commit(next) {
    if (next.id !== tossId) throw Error('INVALID_ACCOUNT');
    persistAccounts(paperAccounts.replace(accounts, next));
    if (isToss) account = next;
  },
  selected: () => selected,
  active: () => isToss,
  publish: send,
});
let win,
  file,
  accounts,
  account,
  stocks,
  failed = false;
const catalog = require('./catalog.cjs');
const defaults = STOCKS.slice();
let index, watch;
function synchronize() {
  accounts.watchlist = STOCKS.filter((s) => watch.has(s.symbol));
  save();
}
function select(symbol) {
  selected = symbol;
  synchronize();
  if (isToss) toss.refresh();
}
let selected = STOCKS[0].symbol;
function writeAccounts(value) {
  fs.writeFileSync(file + '.tmp', JSON.stringify(value), { mode: 0o600, flush: true });
  fs.renameSync(file + '.tmp', file);
}
function save() {
  if (failed) return;
  try {
    writeAccounts(accounts);
  } catch {
    failed = true;
    dialog.showErrorBox(
      '저장 오류',
      '기록을 저장하지 못해 거래를 중지했습니다. 저장 공간과 폴더 권한을 확인하세요.',
    );
  }
}
function marketTick(tick) {
  const s = stocks[tick.symbol];
  if (!s) return;
  if (tick.price) {
    const time = Math.floor(tick.at / 60000) * 60000;
    const last = s.bars.at(-1);
    if (!last || time > last.time) {
      s.bars.push({
        time,
        open: tick.price,
        close: tick.price,
        high: tick.price,
        low: tick.price,
        volume: tick.volume,
      });
      if (s.bars.length > 480) s.bars.shift();
    } else if (time === last.time) {
      last.high = Math.max(last.high, tick.price);
      last.low = Math.min(last.low, tick.price);
      last.close = tick.price;
      last.volume += tick.volume;
    }
    s.rate = (tick.price / s.base - 1) * 100;
  }
  if ('bid' in tick) {
    const now = Date.now();
    s.book = updateBook(s.book, tick, now);
    if (!failed && match(account, tick.symbol, s.book, now)) save();
  }
}
function changeMode(useToss = false, provider = 'fixture', persist = true) {
  const list = useToss ? paperAccounts.list(accounts).filter((a) => a.source === provider) : [];
  let nextAccount = list.find((a) => a.id === accounts.tossSelected[provider]) ?? list[0];
  if (useToss && !nextAccount) {
    nextAccount = paperAccounts.create(
      { name: '기본 시세 연습 계좌', initialUsd: '10000' },
      provider,
    );
    persistAccounts(paperAccounts.replace(accounts, nextAccount));
  }
  if (isToss) toss.stop();
  if (!isToss && account) closeOrders(account, '모드 전환');
  isToss = useToss;
  if (isToss) {
    tossSource = provider;
    tossId = nextAccount.id;
  }
  account = isToss ? paperAccounts.find(accounts, tossId) : accounts.demo;
  const now = Date.now();
  stocks = Object.fromEntries(
    STOCKS.map((s, i) => [
      s.symbol,
      {
        ...s,
        bars: isToss ? [] : demoHistory(i, now),
        history: '',
      },
    ]),
  );
  if (persist) save();
  if (!isToss) demo();
}
function demo() {
  if (isToss) return;
  for (const s of Object.values(stocks))
    marketTick({ symbol: s.symbol, ...demoTick(s.bars.at(-1).close, Date.now()) });
}
function snapshot() {
  const now = Date.now();
  return {
    tossConnection: {
      remembered: credentialStore.exists(),
      legacy: credentialStore.needsReentry?.() ?? false,
      status: restoreStatus,
      restoring,
    },
    mode: isToss ? 'toss' : 'demo',
    toss: isToss
      ? {
          ...toss.snapshot(),
          accounts: paperAccounts
            .list(accounts)
            .filter((a) => a.source === tossSource)
            .map(({ id, name, cash }) => ({ id, name, cash })),
        }
      : null,
    externalIndicators: externalIndicators.snapshot(),
    watch: [...watch],
    rankingFavorites: Object.values(accounts.rankingFavorites ?? {}),
    selected,
    account,
    failed,
    funds: available(account, selected),
    stocks: Object.values(stocks).map(({ symbol, name, exchange, bars, book, rate, history }) => ({
      symbol,
      name,
      exchange,
      bars:
        isToss && symbol === selected
          ? (toss.snapshot().page?.bars ?? [])
          : bars.slice(symbol === selected ? -480 : -40),
      book: isFresh(book, now) ? book : null,
      rate,
      history,
    })),
  };
}
function send() {
  if (win && !win.isDestroyed()) win.webContents.send('state', snapshot());
}
async function action(type, payload) {
  if (type === 'ranking-favorite') {
    const { market, symbol, name, saved } = payload ?? {};
    const pattern = market === 'KR' ? /^[A-Z0-9]{6}$/ : /^[A-Z0-9][A-Z0-9.-]{0,19}$/;
    if (
      !['KR', 'US'].includes(market) ||
      typeof symbol !== 'string' ||
      !pattern.test(symbol) ||
      typeof saved !== 'boolean' ||
      failed
    )
      return '관심 종목을 저장하지 못했어요.';
    const next = { ...accounts.rankingFavorites };
    const key = market + ':' + symbol;
    if (saved)
      next[key] = { market, symbol, name: typeof name === 'string' ? name.slice(0, 120) : symbol };
    else delete next[key];
    const updated = { ...accounts, rankingFavorites: next };
    persistAccounts(updated);
    return null;
  }
  if (type === 'toss-restore') {
    await restoreToss();
    return null;
  }
  if (type === 'toss-forget') {
    restoreEpoch++;
    credentialStore.clear();
    loginAttempt?.abort();
    loginAttempt = undefined;
    connectingToss = false;
    if (isToss) changeMode(false, 'fixture', false);
    restoreStatus = '저장된 토스 연결을 삭제했어요.';
    return null;
  }
  if (type === 'toss-create' || type === 'toss-select') {
    if (!isToss) return '토스 연습 모드에서 계좌를 선택하세요.';
    if (type === 'toss-create') {
      let created;
      try {
        created = paperAccounts.create(payload, tossSource);
      } catch {
        return '계좌 이름과 시작 금액을 확인하세요.';
      }
      switchTossAccount(created.id, created);
    } else switchTossAccount(payload);
  } else if (type === 'add' || type === 'browse') {
    const entry =
      isToss && tossSource === 'live'
        ? (toss.directoryEntry(payload) ?? stocks[payload])
        : index.get(payload);
    if (!entry) return '목록을 다시 확인하세요.';
    if (!stocks[payload]) {
      const item = { ...entry, base: 1000000 };
      STOCKS.push(item);
      stocks[payload] = {
        ...item,
        bars: isToss ? [] : demoHistory(STOCKS.length - 1, Date.now()),
        history: '',
      };
      if (!isToss)
        marketTick({ symbol: payload, ...demoTick(stocks[payload].bars.at(-1).close, Date.now()) });
    }
    if (type === 'add') watch.add(payload);
    select(payload);
  } else if (type === 'remove') {
    if (watch.size <= 1) return '한 종목 이상 남겨주세요.';
    if (
      [accounts.demo, accounts.kis, ...paperAccounts.list(accounts)].some(
        (a) => a.positions[payload] || a.orders.some((o) => isOpen(o) && o.symbol === payload),
      )
    )
      return '보유 중이거나 미체결 주문이 있는 종목은 유지해 주세요.';
    const i = STOCKS.findIndex((s) => s.symbol === payload);
    if (i < 0) return '이미 삭제된 종목입니다.';
    STOCKS.splice(i, 1);
    watch.delete(payload);
    delete stocks[payload];
    select(selected === payload ? [...watch][0] : selected);
  } else if (type === 'demo' && !connectingToss) changeMode(false);
  else if (type === 'select' && STOCKS.some((s) => s.symbol === payload)) select(payload);
  else if (type === 'order' || type === 'cancel') {
    if (failed || isToss || payload.mode !== 'demo') return '계좌 상태를 다시 확인하세요.';
    if (type === 'order') {
      if (payload.symbol !== selected) return '선택한 종목을 확인하세요.';
      const result = submit(account, stocks[selected].book, payload, Date.now());
      if (typeof result === 'string') return result;
    } else {
      const order = account.orders.find((o) => o.id === payload.id && isOpen(o));
      if (!order) return '이미 처리된 주문입니다.';
      order.closed = '취소';
    }
    save();
  }
  return null;
}
const {
  createCredentialStore,
  createLocalTossCredentialStore,
  valid,
} = require('./tossCredentials.cjs');
const { createMarketKeyStore } = require('./marketKeyStore.cjs');
let credentialStore;
let loginAttempt;
let restoreStatus = '';
let restoring = false;
let restoreEpoch = 0;
async function connectToss(input, restore = false) {
  const reject = (code) => ({ success: false, data: null, error: { code } });
  if (input?.provider !== 'toss-live' || connectingToss || !valid(input))
    return reject('AUTH_FAILED');
  if (!restore) {
    restoreEpoch++;
    restoreStatus = '';
  }
  const controller = new AbortController();
  loginAttempt = controller;
  connectingToss = true;
  const current = () => loginAttempt === controller && !controller.signal.aborted;
  try {
    const client = tossMarket.createClient(
      tossMarket.liveTransport(controller.signal, marketFetch),
      Date.now,
      {
        clientId: input.clientId,
        clientSecret: input.clientSecret,
      },
    );
    await client.authenticate();
    if (!current()) return reject('AUTH_FAILED');
    changeMode(true, 'live', !restore);
    await toss.start({ client, controller });
    if (!current()) return reject('AUTH_FAILED');
    let warning = null;
    if (!restore) {
      try {
        if (input.remember === true) await credentialStore.remember(input, current);
        else credentialStore.clear();
      } catch {
        warning = 'SECURE_STORAGE';
      }
    }
    if (!current()) return reject('AUTH_FAILED');
    restoreStatus = warning ? '연결됨 · 키 저장 실패' : '연결됨';
    return { success: true, data: { status: 'live', warning }, error: null };
  } catch (error) {
    controller.abort();
    if (error.message === 'PERSIST_FAILED') throw error;
    return reject(
      ['AUTH_FAILED', 'RATE_LIMITED'].includes(error.message) ? error.message : 'DATA_UNAVAILABLE',
    );
  } finally {
    if (loginAttempt === controller) {
      loginAttempt = undefined;
      connectingToss = false;
    }
  }
}
async function restoreToss() {
  if (restoring || connectingToss || isToss || !credentialStore.exists()) return;
  restoring = true;
  const epoch = restoreEpoch;
  restoreStatus = '저장된 연결 복원 중';
  send();
  try {
    const secret = await credentialStore.read();
    if (epoch !== restoreEpoch || connectingToss || isToss) return;
    if (!secret) {
      restoreStatus = '';
      return;
    }
    restoreStatus = '토스에 연결 중';
    send();
    const result = await connectToss({ ...secret, provider: 'toss-live' }, true);
    if (epoch === restoreEpoch && !result.success)
      restoreStatus = '자동 연결 실패 · 키, 허용 IP 또는 네트워크를 확인하세요.';
  } catch (error) {
    if (epoch === restoreEpoch)
      restoreStatus =
        error.message === 'SECURE_STORAGE_TIMEOUT'
          ? '보안 저장소 응답이 지연됐어요. 다시 시도해 주세요.'
          : '저장된 키를 열 수 없어요. 다시 연결하세요.';
  } finally {
    restoring = false;
    send();
  }
}
function register(channel, handler) {
  if (webMode) {
    webServer.register(channel, handler);
    return;
  }
  ipcMain.handle(channel, (event, ...args) => {
    if (event.senderFrame === win.webContents.mainFrame) return handler(...args);
  });
}
async function boot() {
  const userData = app.getPath('userData');
  file = join(userData, 'practice-v1.json');
  credentialStore =
    process.platform === 'darwin'
      ? createLocalTossCredentialStore(userData)
      : createCredentialStore(join(userData, 'toss-connection.enc'), safeStorage);
  if (credentialStore.needsReentry?.())
    restoreStatus = '토스 키를 한 번 다시 입력하고 연결 기억하기를 선택해 주세요.';
  try {
    accounts = fs.existsSync(file)
      ? JSON.parse(fs.readFileSync(file, 'utf8'))
      : { demo: emptyAccount(), kis: emptyAccount() };
    paperAccounts.initialize(accounts);
    for (const item of paperAccounts.list(accounts)) tossOrders.cancelPending(item);
    for (const a of [accounts.demo, accounts.kis]) {
      if (!Number.isSafeInteger(a.cash) || !a.positions || !Array.isArray(a.orders)) throw Error();
      closeOrders(a, '앱 종료');
    }
  } catch {
    dialog.showErrorBox(
      '계좌 불러오기 실패',
      '기존 연습 기록을 보호하기 위해 앱을 종료합니다. ' + file,
    );
    return app.quit();
  }
  const cache = join(app.getPath('userData'), 'us-market.json');
  try {
    index = catalog.directory(JSON.parse(fs.readFileSync(cache, 'utf8')));
  } catch {
    index = catalog.directory(require('./catalog.json'));
  }
  if (accounts.watchlist?.length) STOCKS.splice(0, STOCKS.length, ...accounts.watchlist);
  for (const a of [accounts.kis, accounts.demo, ...paperAccounts.list(accounts)])
    for (const symbol of Object.keys(a.positions)) {
      if (!STOCKS.some((s) => s.symbol === symbol))
        STOCKS.push(
          defaults.find((s) => s.symbol === symbol) ?? {
            ...index.get(symbol),
            symbol,
            name: index.get(symbol)?.name ?? symbol,
            base: 1000000,
          },
        );
    }
  watch = new Set(STOCKS.map((s) => s.symbol));
  selected = STOCKS[0].symbol;
  if (fs.existsSync(file) && !fs.existsSync(file + '.pre-1.1'))
    fs.copyFileSync(file, file + '.pre-1.1', fs.constants.COPYFILE_EXCL);
  changeMode(false, 'fixture', !fs.existsSync(file));

  if (webMode) webServer = require('./localWeb.cjs').createLocalWeb(snapshot, toss.tradeSocket);
  else {
    Menu.setApplicationMenu(
      process.platform === 'darwin'
        ? Menu.buildFromTemplate([
            { role: 'appMenu' },
            { role: 'editMenu' },
            { role: 'windowMenu' },
          ])
        : null,
    );
    win = new BrowserWindow({
      width: 1380,
      height: 910,
      minWidth: 1080,
      minHeight: 740,
      backgroundColor: '#f4f6fa',
      title: 'PaperDesk',
      webPreferences: {
        preload: join(__dirname, 'preload.cjs'),
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        devTools: !app.isPackaged,
      },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (event) => event.preventDefault());
    win.webContents.session.setPermissionRequestHandler((wc, permission, respond) =>
      respond(false),
    );
  }
  register('action', async (type, payload) => {
    if (applyingUpdate) return '업데이트를 설치하고 있어요.';
    if (['update-check', 'update-install'].includes(type)) {
      try {
        return await updateAction(type);
      } catch (error) {
        return {
          error:
            error.message === 'UPDATE_PENDING'
              ? '미체결 주문과 연결 작업을 정리한 뒤 다시 시도하세요.'
              : '업데이트에 실패했어요. 인터넷 연결과 앱 설치 권한을 확인하세요.',
        };
      }
    }
    let error;
    try {
      error = await action(type, payload);
    } catch {
      error = '변경을 저장하지 못했어요.';
    }
    send();
    return error;
  });
  let lookupSequence = 0;
  let currentLookup;
  register('lookup', async (input) => {
    if (
      typeof input?.query !== 'string' ||
      input.query.length > 120 ||
      !Number.isSafeInteger(input.page) ||
      input.page < 0
    )
      return { items: [], total: 0 };
    const liveCatalog = isToss && tossSource === 'live';
    const sequence = ++lookupSequence;
    const query = input.query.trim();
    let rows;
    if (input.page > 0) {
      if (currentLookup?.query !== query || currentLookup.liveCatalog !== liveCatalog)
        return { items: [], total: 0 };
      rows = currentLookup.rows;
    } else {
      currentLookup = undefined;
      const directory = liveCatalog ? await toss.loadDirectory() : index;
      rows = query ? catalog.search(directory, query) : [...directory.values()];
      if (sequence !== lookupSequence || liveCatalog !== (isToss && tossSource === 'live'))
        return { items: [], total: 0 };
      currentLookup = { query, liveCatalog, rows };
    }
    const offset = input.page * 200;
    const items = rows.slice(offset, offset + 200);
    toss.setCatalog(
      items.map((item) => item.symbol).filter((symbol) => /^[A-Z0-9./-]+$/.test(symbol)),
      input.page === 0,
    );
    return { items, total: rows.length };
  });
  const marketKeyStores = new Map(
    ['fred', 'massive'].map((provider) => [
      provider,
      createMarketKeyStore(app.getPath('userData'), provider),
    ]),
  );
  const marketKeyOperations = new Set();
  async function marketKey({ provider, key, remove } = {}) {
    const store = marketKeyStores.get(provider);
    if (!store || marketKeyOperations.has(provider)) return '잠시 후 다시 시도하세요.';
    marketKeyOperations.add(provider);
    try {
      if (remove === true) {
        try {
          store.clear();
        } catch {
          return 'PISTA 저장 공간에서 API 키를 삭제하지 못했어요.';
        }
        externalIndicators.setKey(provider, undefined);
        return null;
      }
      if (!store.valid(key)) return 'API 키 형식을 확인하세요.';
      const quotes = await externalIndicators.verifyKey(provider, key);
      if (applyingUpdate) return '업데이트 후 다시 시도하세요.';
      try {
        store.save(key);
      } catch {
        return 'PISTA 저장 공간에 API 키를 저장하지 못했어요.';
      }
      externalIndicators.setKey(provider, key, quotes);
      return null;
    } catch (error) {
      const massiveFailure =
        /^MASSIVE_(CONTRACTS|BARS)_(HTTP_[1-5][0-9]{2}|EMPTY|UNAVAILABLE)$/.exec(error.message);
      if (massiveFailure) {
        const stage = massiveFailure[1] === 'CONTRACTS' ? '선물 계약 조회' : '시간봉 조회';
        const code = massiveFailure[2];
        const messages = {
          HTTP_400: 'Massive가 요청 형식을 거부했어요 (400).',
          HTTP_401: 'Massive가 API 키 인증을 거부했어요 (401).',
          HTTP_403:
            'Massive가 접근을 거부했어요 (403). Futures 이용 권한과 시세 지연 조건을 확인하세요.',
          HTTP_429: 'Massive 요청 한도에 도달했어요 (429). 잠시 후 다시 시도하세요.',
          EMPTY: 'Massive에서 조회 결과를 받지 못했어요.',
          UNAVAILABLE: 'Massive 응답을 받거나 읽지 못했어요.',
        };
        return stage + ' 실패. ' + (messages[code] ?? 'Massive 응답 오류 (' + code.slice(5) + ').');
      }
      if (/^HTTP_(400|401|403)$/.test(error.message))
        return 'API 키와 데이터 이용 권한을 확인하세요.';
      return '시세를 조회하지 못했어요. 잠시 후 다시 시도하세요.';
    } finally {
      marketKeyOperations.delete(provider);
    }
  }
  for (const [provider, store] of marketKeyStores) {
    const saved = store.read();
    if (saved) externalIndicators.setKey(provider, saved);
  }
  const handlers = {
    ...toss.handlers,
    'market:key': marketKey,
    'market:connect': (input) => connectToss(input),
  };
  for (const [channel, handler] of Object.entries(handlers))
    register(channel, async (input) => {
      if (applyingUpdate)
        return { success: false, data: null, error: { code: 'DATA_UNAVAILABLE' } };
      try {
        return await handler(input);
      } catch (error) {
        return {
          success: false,
          data: null,
          error: {
            code: error.message === 'PERSIST_FAILED' ? 'PERSIST_FAILED' : 'DATA_UNAVAILABLE',
          },
        };
      } finally {
        send();
      }
    });
  if (webMode) {
    app.on('before-quit', () => webServer.close());
    const url = await webServer.listen();
    process.stdout.write('PISTA 브라우저 서버 실행 중 (127.0.0.1)\n');
    await shell.openExternal(url);
    void restoreToss();
  } else win.loadFile(join(__dirname, 'index.html')).then(restoreToss);
  externalIndicators.refresh();
  setInterval(() => externalIndicators.refresh(), 5000);
  setInterval(demo, 1800);
  setInterval(send, 500);
  setInterval(() => {
    if (isToss && tossSource === 'live') {
      void toss.refresh();
      void toss.refreshList();
      void toss.refreshIndustries();
    }
  }, 15000);
  app.on('before-quit', () => {
    if (applyingUpdate) return;
    const pending = account.orders.some(isOpen);
    if (isToss) {
      try {
        toss.stop();
      } catch {
        return;
      }
    } else if (pending) {
      closeOrders(account, '앱 종료');
      save();
    }
  });
}
if (!app.requestSingleInstanceLock()) {
  if (webMode) process.stderr.write('기존 PISTA를 종료한 뒤 브라우저 모드를 실행하세요.\n');
  app.exit(webMode ? 1 : 0);
} else {
  app.on('second-instance', () => {
    if (webServer?.url) void shell.openExternal(webServer.url);
    win?.restore();
    win?.focus();
  });
  if (!webMode) app.on('window-all-closed', () => app.quit());
  else {
    process.on('SIGINT', () => app.quit());
    process.on('SIGTERM', () => app.quit());
  }
  app
    .whenReady()
    .then(boot)
    .catch(() => {
      process.stderr.write('PISTA를 시작하지 못했어요. 포트와 저장 공간을 확인하세요.\n');
      app.exit(1);
    });
}
