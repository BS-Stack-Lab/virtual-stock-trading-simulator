const { STOCKS, UNIT, isPrice, isFresh } = require('./exchange.cjs');
const MAX_SUBSCRIPTIONS = 41;
// Reserve one trade stream per symbol, then assign independent quote streams by priority.
function plan(list) {
  const active = list.slice(0, MAX_SUBSCRIPTIONS);
  return active.flatMap((s, i) => {
    const key = ':D' + s.exchange + s.symbol;
    return i < MAX_SUBSCRIPTIONS - active.length
      ? ['HDFSASP0' + key, 'HDFSCNT0' + key]
      : ['HDFSCNT0' + key];
  });
}
const BASE = 'https://openapi.koreainvestment.com:9443';
const STREAM = 'ws://ops.koreainvestment.com:21000/tryitout';
const price = (value) => Math.round(Number(value) * UNIT);
function koreanTime(date, time) {
  if (!/^\d{8}$/.test(date) || !/^\d{6}$/.test(time)) return NaN;
  return Date.parse(
    date.slice(0, 4) +
      '-' +
      date.slice(4, 6) +
      '-' +
      date.slice(6) +
      'T' +
      time.slice(0, 2) +
      ':' +
      time.slice(2, 4) +
      ':' +
      time.slice(4) +
      '+09:00',
  );
}
function readBars(response) {
  if (response.rt_cd !== '0' || !Array.isArray(response.output2)) throw Error('chart');
  const bars = new Map();
  for (const row of response.output2) {
    const time = Math.floor(koreanTime(row.kymd, row.khms) / 60000) * 60000;
    const [open, high, low, close] = [row.open, row.high, row.low, row.last].map(price);
    const volume = Number(row.evol);
    if (
      [open, high, low, close].every(isPrice) &&
      Number.isFinite(time) &&
      Number.isSafeInteger(volume) &&
      volume >= 0 &&
      low <= Math.min(open, close) &&
      high >= Math.max(open, close)
    )
      bars.set(time, { time, open, high, low, close, volume });
  }
  return [...bars.values()].sort((a, b) => a.time - b.time);
}
function decode(data, now) {
  const [flag, tr, count, body] = data.split('|');
  if (
    flag !== '0' ||
    !['HDFSASP0', 'HDFSCNT0'].includes(tr) ||
    !body ||
    !/^\d{1,4}$/.test(count) ||
    !Number(count)
  )
    return [];
  const quote = tr === 'HDFSASP0';
  const fields = body.split('^');
  if (fields.at(-1) === '' && [17, 26, 71].includes((fields.length - 1) / Number(count)))
    fields.pop();
  const width = fields.length / Number(count);
  if (!(quote ? [17, 71] : [26]).includes(width)) return [];
  const events = [];
  for (let i = 0; i < fields.length; i += width) {
    const row = fields.slice(i, i + width);
    const symbol = row[1].trim();
    if (!STOCKS.some((s) => s.symbol === symbol && row[0].trim().slice(1) === s.exchange + symbol))
      continue;
    const at = quote ? koreanTime(row[5], row[6]) : koreanTime(row[6], row[7]);
    if (!isFresh({ at }, now)) continue;
    if (quote) {
      events.push({
        symbol,
        at,
        bid: price(row[11]),
        ask: price(row[12]),
        bids: Number(row[13]),
        asks: Number(row[14]),
      });
    } else {
      const last = price(row[11]),
        volume = Number(row[19]),
        rate = Number(row[14]);
      if (isPrice(last) && Number.isSafeInteger(volume) && volume >= 0)
        events.push({
          symbol,
          at,
          price: last,
          volume,
          tradeBook: {
            bid: price(row[15]),
            ask: price(row[16]),
            bids: Number(row[17]),
            asks: Number(row[18]),
          },
          rate: Number.isFinite(rate) ? rate : null,
        });
    }
  }
  return events;
}
async function request(path, options, signal) {
  const res = await fetch(BASE + path, {
    ...options,
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
  });
  if (!res.ok) throw Error('request');
  return res.json();
}
async function connect({ key, secret }, handlers) {
  if (
    ![key, secret].every(
      (v) => typeof v === 'string' && v.length >= 8 && v.length <= 512 && !/\s/.test(v),
    )
  )
    throw Error('keys');
  const control = new AbortController();
  const post = (endpoint, credentials) =>
    request(
      '/oauth2/' + endpoint,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ grant_type: 'client_credentials', appkey: key, ...credentials }),
      },
      control.signal,
    );
  const { access_token: token } = await post('tokenP', { appsecret: secret });
  if (!token) throw Error('token');
  const { approval_key: approval } = await post('Approval', { secretkey: secret });
  if (!approval) throw Error('approval');
  let socket,
    retry,
    watchdog,
    subscription,
    attempts = 0;
  let targets = plan(STOCKS);
  function open() {
    if (control.signal.aborted) return;
    socket = new WebSocket(STREAM);
    const ws = socket;
    function heartbeat() {
      clearTimeout(watchdog);
      watchdog = setTimeout(() => ws.close(), 70000);
    }
    watchdog = setTimeout(() => ws.close(), 12000);
    ws.onopen = () => {
      heartbeat();
      const sent = new Set();
      subscription = setInterval(() => {
        if (ws.readyState !== 1) return;
        const remove = [...sent].find((k) => !targets.includes(k));
        const key = remove || targets.find((k) => !sent.has(k));
        if (!key) return;
        if (remove) sent.delete(key);
        else sent.add(key);
        const [tr_id, tr_key] = key.split(':');
        ws.send(
          JSON.stringify({
            header: {
              approval_key: approval,
              custtype: 'P',
              tr_type: remove ? '2' : '1',
              'content-type': 'utf-8',
            },
            body: { input: { tr_id, tr_key } },
          }),
        );
      }, 160);
    };
    ws.onmessage = ({ data }) => {
      if (control.signal.aborted || typeof data !== 'string' || ws.readyState !== 1) return;
      heartbeat();
      if (data.startsWith('{')) {
        let message;
        try {
          message = JSON.parse(data);
        } catch {
          return;
        }
        if (message.header?.tr_id === 'PINGPONG') {
          ws.send(data);
          return;
        }
        if (message.body?.rt_cd !== '0') {
          handlers.status('구독 거절 · KIS 권한과 중복 접속을 확인하세요.');
          stop();
        } else handlers.status('구독 중');
        return;
      }
      for (const tick of decode(data, Date.now())) {
        attempts = 0;
        const item = STOCKS.find((s) => s.symbol === tick.symbol);
        if (!item) continue;
        const key = ':D' + item.exchange + item.symbol;
        if (!targets.includes('HDFSCNT0' + key)) continue;
        const separate = targets.includes('HDFSASP0' + key);
        if (!tick.tradeBook && !separate) continue;
        const { tradeBook, ...event } = tick;
        handlers.tick(separate ? event : { ...event, ...tradeBook, fromTrade: true });
      }
    };
    ws.onerror = () => ws.close();
    ws.onclose = () => {
      clearTimeout(watchdog);
      clearInterval(subscription);
      if (control.signal.aborted) return;
      attempts++;
      if (attempts > 5) {
        handlers.status('연결 종료 · KIS에 다시 연결하세요.');
        return;
      }
      handlers.status('시세 끊김 · 재연결 중');
      retry = setTimeout(open, Math.min(30000, 2000 * 2 ** attempts));
    };
  }
  function stop() {
    control.abort();
    clearInterval(subscription);
    clearTimeout(watchdog);
    clearTimeout(retry);
    socket?.close();
  }
  async function history(stock) {
    const params = new URLSearchParams({
      AUTH: '',
      EXCD: stock.exchange,
      SYMB: stock.symbol,
      NMIN: '1',
      PINC: '1',
      NEXT: '',
      NREC: '120',
      FILL: '',
      KEYB: '',
    });
    const headers = {
      authorization: 'Bearer ' + token,
      appkey: key,
      appsecret: secret,
      tr_id: 'HHDFS76950200',
      custtype: 'P',
      'Content-Type': 'application/json; charset=utf-8',
    };
    const res = await request(
      '/uapi/overseas-price/v1/quotations/inquire-time-itemchartprice?' + params,
      { headers },
      control.signal,
    );
    return readBars(res);
  }
  open();
  return {
    stop,
    history,
    watch(list) {
      targets = plan(list);
    },
  };
}
module.exports = { MAX_SUBSCRIPTIONS, plan, connect, readBars, decode };
