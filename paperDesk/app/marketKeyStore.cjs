const fs = require('node:fs');
const { join } = require('node:path');

function writePrivateJson(directory, file, value) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const staging = fs.mkdtempSync(join(directory, '.save-'));
  try {
    const temporary = join(staging, 'key');
    fs.writeFileSync(temporary, JSON.stringify(value), {
      mode: 0o600,
      flush: true,
    });
    fs.renameSync(temporary, file);
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

function createMarketKeyStore(userData, provider) {
  const directory = join(userData, 'market-keys');
  const file = join(directory, provider + '.json');
  const legacy = join(userData, provider + '-market-key.enc');
  const pattern = provider === 'fred' ? /^[a-z0-9]{32}$/ : /^[A-Za-z0-9_-]{1,256}$/;

  function valid(key) {
    return typeof key === 'string' && pattern.test(key);
  }

  return {
    valid,
    read() {
      try {
        const value = JSON.parse(fs.readFileSync(file, 'utf8'));
        return value?.version === 1 && valid(value.key) ? value.key : null;
      } catch {
        return null;
      }
    },
    save(key) {
      if (!valid(key)) throw Error('MARKET_KEY_INVALID');
      writePrivateJson(directory, file, { version: 1, key });
    },
    clear() {
      for (const candidate of [legacy, legacy + '.tmp', file])
        fs.rmSync(candidate, { force: true });
    },
  };
}

module.exports = { createMarketKeyStore, writePrivateJson };
