function readBook(data, currency) {
  if (data?.currency !== currency || !Array.isArray(data.asks) || !Array.isArray(data.bids))
    return null;
  const levels = (rows) =>
    rows.slice(0, 10).flatMap((row) => {
      const price = Number(row?.price);
      const volume = Number(row?.volume);
      return row?.volume != null &&
        Number.isFinite(price) &&
        price > 0 &&
        Number.isFinite(volume) &&
        volume >= 0
        ? [{ price, volume }]
        : [];
    });
  return {
    currency,
    timestamp:
      typeof data.timestamp === 'string' && Number.isFinite(Date.parse(data.timestamp))
        ? data.timestamp
        : null,
    asks: levels(data.asks),
    bids: levels(data.bids),
  };
}

function createTradeRelay(connect, loadSnapshot) {
  const feeds = new Map();
  let socket, connecting, reconnect, declareTimer, heartbeat;
  let retry = 1000;
  const maxTrades = 50;
  let rejectedToken = false;

  function send(feed, rows) {
    const frame = 'data: ' + JSON.stringify(rows) + '\n\n';
    if (frame === feed.frame) return;
    feed.frame = frame;
    for (const response of feed.listeners) {
      if (response.writableNeedDrain) response.destroy();
      else response.write(frame);
    }
  }

  function queueFrame(feed) {
    feed.flush ??= setTimeout(() => {
      feed.flush = undefined;
      send(feed, feed.channel === 'trade' ? feed.rows : feed.book);
    }, 100);
  }

  function declare() {
    if (socket?.readyState !== 1) return;
    clearTimeout(declareTimer);
    declareTimer = setTimeout(() => {
      if (socket?.readyState !== 1) return;
      const subscriptions = new Map();
      for (const { channel, market, symbol } of feeds.values()) {
        const type = channel + ':' + market;
        if (!subscriptions.has(type)) subscriptions.set(type, []);
        subscriptions.get(type).push(symbol);
      }
      socket.send(JSON.stringify([...subscriptions].map(([type, codes]) => ({ type, codes }))));
    }, 300);
  }

  function retryConnection() {
    if (!feeds.size || !connect || reconnect) return;
    reconnect = setTimeout(() => {
      reconnect = undefined;
      void ensureConnection();
    }, retry);
    retry = Math.min(retry * 2, 60000);
  }

  async function ensureConnection() {
    if (!connect || !feeds.size || connecting || socket || reconnect) return;
    connecting = true;
    try {
      const current = await connect(rejectedToken);
      rejectedToken = false;
      if (!feeds.size) return current.close();
      socket = current;
      current.addEventListener('open', () => {
        declare();
        heartbeat = setInterval(() => {
          if (current.readyState === 1) current.send('PING');
          for (const feed of feeds.values()) {
            for (const response of feed.listeners) {
              if (response.writableNeedDrain) response.destroy();
              else response.write(': keepalive\n\n');
            }
          }
        }, 60000);
      });
      current.addEventListener('message', ({ data }) => {
        let frame;
        try {
          frame = JSON.parse(data);
        } catch {
          return;
        }
        if (frame?.type === 'subscriptions') retry = 1000;
        if (frame?.error?.code === 'auth-revoked') rejectedToken = true;
        const feed = feeds.get(frame?.topic);
        const item = frame?.data;
        if (frame?.type !== 'message' || !feed || item?.currency !== feed.currency) return;
        if (feed.channel === 'orderbook') {
          const book = readBook(item, feed.currency);
          if (book) {
            feed.book = book;
            queueFrame(feed);
          }
          return;
        }
        const time = Date.parse(item.timestamp);
        const price = Number(item.price);
        const volume = Number(item.volume);
        if (
          !Number.isFinite(time) ||
          !Number.isFinite(price) ||
          !Number.isFinite(volume) ||
          price <= 0 ||
          volume <= 0
        )
          return;
        feed.rows = [{ time, price, volume }, ...feed.rows].slice(0, maxTrades);
        queueFrame(feed);
      });
      current.addEventListener('close', () => {
        if (socket !== current) return;
        socket = undefined;
        clearInterval(heartbeat);
        retryConnection();
      });
    } catch {
      retryConnection();
    } finally {
      connecting = false;
    }
  }

  function disconnect() {
    clearTimeout(reconnect);
    reconnect = undefined;
    clearTimeout(declareTimer);
    clearInterval(heartbeat);
    const current = socket;
    socket = undefined;
    current?.close();
  }

  return {
    subscribe(symbol, currency, response, channel = 'trade') {
      const market = currency === 'KRW' ? 'kr' : 'us';
      const key = channel + ':' + market + ':' + symbol;
      let feed = feeds.get(key);
      if (!feed) {
        if (feeds.size >= 40) return response.writeHead(429).end();
        feed = { symbol, currency, market, channel, listeners: new Set(), rows: [] };
        feeds.set(key, feed);
        const current = feed;
        void Promise.resolve()
          .then(() =>
            loadSnapshot({ symbol, currency, kind: channel === 'trade' ? 'trades' : 'book' }),
          )
          .then((result) => {
            if (feeds.get(key) !== current) return;
            if (channel === 'orderbook') {
              if (!current.book)
                send(current, result.success ? readBook(result.data, currency) : null);
              return;
            }
            if (result.success && Array.isArray(result.data)) {
              const boundary = current.rows.at(-1)?.time ?? Infinity;
              current.rows = [
                ...current.rows,
                ...result.data.filter((item) => item.time < boundary),
              ].slice(0, maxTrades);
            }
            if (!current.frame || current.rows.length)
              send(current, result.success || current.rows.length ? current.rows : null);
          })
          .catch(() => {
            if (feeds.get(key) === current && !current.frame) send(current, null);
          });
        declare();
        void ensureConnection();
      }
      feed.listeners.add(response);
      response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
      response.flushHeaders();
      if (feed.frame) response.write(feed.frame);
      response.once('close', () => {
        feed.listeners.delete(response);
        if (feed.listeners.size) return;
        clearTimeout(feed.flush);
        feeds.delete(key);
        if (feeds.size) declare();
        else disconnect();
      });
    },
    close() {
      disconnect();
      for (const feed of feeds.values()) {
        clearTimeout(feed.flush);
        for (const response of feed.listeners) response.end();
      }
      feeds.clear();
    },
  };
}

module.exports = { createTradeRelay };
