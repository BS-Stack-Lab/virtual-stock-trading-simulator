(() => {
  if (window.desk || location.protocol !== 'http:') return;

  document.documentElement.classList.add('browser-mode');

  const fragment = location.hash.slice(1);
  if (/^[a-f0-9]{64}$/.test(fragment)) {
    sessionStorage.setItem('pista-local-session', fragment);
    history.replaceState(null, '', location.pathname);
  }
  const token = sessionStorage.getItem('pista-local-session');
  const notice = document.createElement('p');
  notice.setAttribute('role', 'status');
  notice.hidden = true;
  document.body.prepend(notice);

  async function request(channel, args) {
    const headers = { Authorization: 'Bearer ' + token };
    const options = { headers, signal: AbortSignal.timeout(30000) };
    if (args) {
      headers['Content-Type'] = 'application/json';
      options.method = 'POST';
      options.body = JSON.stringify(args);
    }
    const response = await fetch('/api/' + channel, options);
    if (response.status === 403)
      throw Error('PISTA를 실행한 터미널에서 브라우저를 다시 열어 주세요.');
    if (!response.ok) throw Error('PISTA 로컬 서버에 연결하지 못했어요.');
    return response.json();
  }
  const subscribers = new Set();
  let nextSequence = 0;
  let appliedSequence = 0;
  async function refresh() {
    const sequence = ++nextSequence;
    let state;
    try {
      state = await request('state');
      notice.hidden = true;
    } catch (error) {
      notice.textContent = error.message;
      notice.hidden = false;
    }
    if (state && sequence > appliedSequence) {
      appliedSequence = sequence;
      for (const render of subscribers) render(state);
    }
  }
  const invoke =
    (channel, refreshAfter = false) =>
    async (...args) => {
      let result;
      try {
        result = await request(channel, args);
      } catch (error) {
        notice.textContent = error.message;
        notice.hidden = false;
        return channel === 'action' || channel === 'market:key'
          ? error.message
          : { success: false, data: null, error: { code: 'DATA_UNAVAILABLE' } };
      }
      if (refreshAfter) await refresh();
      return result;
    };
  async function streamMarket(channel, { symbol, currency }, onData, signal) {
    const query = new URLSearchParams({ symbol, currency });
    try {
      const response = await fetch('/api/' + channel + '-stream?' + query, {
        headers: { Authorization: 'Bearer ' + token },
        signal,
      });
      if (!response.ok || !response.body) throw Error('DATA_UNAVAILABLE');
      let buffer = '';
      for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
        buffer += chunk;
        const frames = buffer.split('\n\n');
        buffer = frames.pop();
        for (const frame of frames) {
          if (frame.startsWith('data: ')) onData(JSON.parse(frame.slice(6)));
        }
      }
    } catch {
      if (signal.aborted) return;
    }
    if (!signal.aborted) onData(null);
  }
  window.desk = {
    lookup: invoke('lookup'),
    rankings: invoke('market:rankings'),
    marketKey: invoke('market:key'),
    marketConnect: invoke('market:connect', true),
    detail: invoke('market:detail'),
    streamTrades: (input, callback, signal) => streamMarket('trades', input, callback, signal),
    streamOrderbook: (input, callback, signal) =>
      streamMarket('orderbook', input, callback, signal),
    candles: invoke('market:candles'),
    submitPaper: invoke('paper:submit', true),
    cancelPaper: invoke('paper:cancel'),
    paperSnapshot: invoke('paper:snapshot'),
    action: invoke('action', true),
    subscribe(callback) {
      subscribers.add(callback);
      if (subscribers.size > 1) return;
      async function poll() {
        try {
          await refresh();
        } finally {
          setTimeout(poll, 1000);
        }
      }
      void poll();
    },
  };
})();
