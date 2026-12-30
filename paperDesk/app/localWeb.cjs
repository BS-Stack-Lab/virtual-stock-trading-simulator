const { createServer } = require('node:http');
const { randomBytes } = require('node:crypto');
const { createReadStream } = require('node:fs');
const { join, extname } = require('node:path');

const { createTradeRelay } = require('./tradeRelay.cjs');
const host = '127.0.0.1';
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function json(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(value));
}

function serveAsset(path, response) {
  const name = path === '/' ? 'index.html' : path.slice(1);
  const type = types[extname(name)];
  if (!type || !/^(?:[\w-]+\/)*[\w-]+\.[\w]+$/.test(name)) {
    response.writeHead(404).end();
    return;
  }
  const stream = createReadStream(join(__dirname, name));
  stream.once('open', () => {
    response.writeHead(200, { 'Content-Type': type });
    stream.pipe(response);
  });
  stream.once('error', () => {
    if (response.headersSent) response.destroy();
    else response.writeHead(404).end();
  });
  response.once('close', () => stream.destroy());
}

function createLocalWeb(snapshot, connectTrades) {
  const token = randomBytes(32).toString('hex');
  const handlers = new Map();
  let origin;
  const tradeRelay = createTradeRelay(connectTrades, (input) =>
    handlers.get('market:detail')(input),
  );
  const server = createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    const { headers, method, url } = request;
    if (headers.host !== origin?.slice('http://'.length)) {
      response.writeHead(403).end();
      return;
    }
    if (!url.startsWith('/api/')) {
      if (method === 'GET') serveAsset(url, response);
      else response.writeHead(405).end();
      return;
    }
    if (
      headers.authorization !== 'Bearer ' + token ||
      (headers.origin && headers.origin !== origin) ||
      (headers['sec-fetch-site'] && headers['sec-fetch-site'] !== 'same-origin')
    ) {
      response.writeHead(403).end();
      return;
    }
    try {
      const stream = method === 'GET' && /^\/api\/(trades|orderbook)-stream\?/.exec(url);
      if (stream) {
        const { searchParams } = new URL(url, origin);
        const symbol = searchParams.get('symbol');
        const currency = searchParams.get('currency');
        if (!/^[A-Z0-9.-]{1,20}$/.test(symbol ?? '') || !['KRW', 'USD'].includes(currency)) {
          response.writeHead(400).end();
          return;
        }
        tradeRelay.subscribe(
          symbol,
          currency,
          response,
          stream[1] === 'trades' ? 'trade' : 'orderbook',
        );
        return;
      }
      if (method === 'GET' && url === '/api/state') {
        json(response, 200, snapshot());
        return;
      }
      const handler = handlers.get(url.slice('/api/'.length));
      if (method !== 'POST' || !handler || headers.origin !== origin) {
        response.writeHead(404).end();
        return;
      }
      if (headers['content-type'] !== 'application/json') {
        response.writeHead(415).end();
        return;
      }
      const chunks = [];
      let size = 0;
      for await (const chunk of request) {
        size += chunk.length;
        if (size > 16384) {
          json(response, 413, null);
          return;
        }
        chunks.push(chunk);
      }
      let args;
      try {
        args = JSON.parse(Buffer.concat(chunks).toString());
      } catch {
        json(response, 400, null);
        return;
      }
      if (!Array.isArray(args) || args.length > 2) {
        json(response, 400, null);
        return;
      }
      json(response, 200, (await handler(...args)) ?? null);
    } catch {
      json(response, 500, null);
    }
  });

  return {
    register(channel, handler) {
      handlers.set(channel, handler);
    },
    get url() {
      return origin && origin + '/#' + token;
    },
    listen(port = 4173) {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          origin = 'http://' + host + ':' + server.address().port;
          resolve(this.url);
        });
      });
    },
    close() {
      tradeRelay.close();
      server.close();
    },
  };
}

module.exports = { createLocalWeb };
