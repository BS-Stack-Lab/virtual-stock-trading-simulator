const fs = require('node:fs');

function valid(input) {
  return [input?.clientId, input?.clientSecret].every(
    (value) => typeof value === 'string' && value.length > 0 && value.length <= 1024,
  );
}
function createCredentialStore(path, storage, platform = process.platform, timeoutMs = 15000) {
  async function withTimeout(operation) {
    let timer;
    try {
      return await Promise.race([
        operation(),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(Error('SECURE_STORAGE_TIMEOUT')), timeoutMs);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
  async function available() {
    return ['darwin', 'win32'].includes(platform) && (await storage.isAsyncEncryptionAvailable());
  }
  return {
    exists: () => fs.existsSync(path),
    async read() {
      if (!fs.existsSync(path)) return null;
      const raw = await withTimeout(async () => {
        if (!(await available())) throw Error('SECURE_STORAGE');
        return storage.decryptStringAsync(fs.readFileSync(path));
      });
      const value = JSON.parse(raw.result);
      if (value.version !== 1 || !valid(value)) throw Error('SECURE_STORAGE');
      return { clientId: value.clientId, clientSecret: value.clientSecret };
    },
    async remember(input, isCurrent) {
      if (!valid(input)) throw Error('SECURE_STORAGE');
      const bytes = await withTimeout(async () => {
        if (!(await available())) throw Error('SECURE_STORAGE');
        return storage.encryptStringAsync(
          JSON.stringify({
            version: 1,
            clientId: input.clientId,
            clientSecret: input.clientSecret,
          }),
        );
      });
      if (!isCurrent()) return false;
      fs.writeFileSync(path + '.tmp', bytes, { mode: 0o600, flush: true });
      fs.renameSync(path + '.tmp', path);
      return true;
    },
    clear() {
      for (const candidate of [path, path + '.tmp']) {
        try {
          fs.unlinkSync(candidate);
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
      }
    },
  };
}
module.exports = { createCredentialStore, valid };
