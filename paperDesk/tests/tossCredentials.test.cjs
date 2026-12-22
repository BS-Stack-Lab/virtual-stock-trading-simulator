const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { randomBytes, createCipheriv, createDecipheriv } = require('node:crypto');
const {
  createCredentialStore,
  createLocalTossCredentialStore,
} = require('../app/tossCredentials.cjs');
test('연결 키는 계좌 파일과 분리해 암호화하고 재시작 후 복호화할 수 있다', async () => {
  const directory = fs.mkdtempSync(join(tmpdir(), 'paperdesk-vault-'));
  const path = join(directory, 'toss-connection.enc');
  const key = randomBytes(32),
    iv = randomBytes(16);
  const storage = {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (plain) => {
      const cipher = createCipheriv('aes-256-ctr', key, iv);
      return Buffer.concat([cipher.update(plain), cipher.final()]);
    },
    decryptStringAsync: async (bytes) => {
      const decipher = createDecipheriv('aes-256-ctr', key, iv);
      return {
        result: Buffer.concat([decipher.update(bytes), decipher.final()]).toString(),
        shouldReEncrypt: false,
      };
    },
  };
  const first = createCredentialStore(path, storage, 'darwin');
  const creds = { clientId: 'test-id', clientSecret: 'fixture-secret' };
  assert.equal(await first.remember(creds, () => false), false);
  assert.equal(first.exists(), false);
  await first.remember(creds, () => true);
  assert.ok(!fs.readFileSync(path).includes(Buffer.from(creds.clientSecret)));
  const restarted = createCredentialStore(path, storage, 'darwin');
  assert.deepEqual(await restarted.read(), creds);
  restarted.clear();
  assert.equal(await restarted.read(), null);
  await assert.rejects(
    createCredentialStore(path, storage, 'linux').remember(creds, () => true),
    /SECURE_STORAGE/,
  );
  fs.rmdirSync(directory);
});

test('보안 저장소 응답 시간 초과 후에도 저장된 키로 다시 시도할 수 있다', async (t) => {
  const directory = fs.mkdtempSync(join(tmpdir(), 'paperdesk-vault-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'toss-connection.enc');
  const bytes = Buffer.from('encrypted fixture');
  fs.writeFileSync(path, bytes);
  const credentials = { clientId: 'test-id', clientSecret: 'fixture-secret' };
  let attempts = 0;
  const storage = {
    isAsyncEncryptionAvailable: async () => true,
    decryptStringAsync: () => {
      if (++attempts === 1) return new Promise(() => {});
      return Promise.resolve({ result: JSON.stringify({ version: 1, ...credentials }) });
    },
  };
  const store = createCredentialStore(path, storage, 'darwin', 10);
  await assert.rejects(store.read(), /SECURE_STORAGE_TIMEOUT/);
  assert.deepEqual(fs.readFileSync(path), bytes);
  assert.deepEqual(await store.read(), credentials);
});

test('macOS 토스 키는 OS 사용자별 앱 데이터에서 키체인 없이 복원된다', async (t) => {
  const directory = fs.mkdtempSync(join(tmpdir(), 'paperdesk-local-key-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const firstUser = join(directory, 'user-a');
  const otherUser = join(directory, 'user-b');
  fs.mkdirSync(firstUser);
  const legacy = join(firstUser, 'toss-connection.enc');
  fs.writeFileSync(legacy, 'encrypted fixture');
  const store = createLocalTossCredentialStore(firstUser);
  const credentials = { clientId: 'test-id', clientSecret: 'fixture-secret' };
  assert.equal(store.needsReentry(), true);
  assert.equal(await store.read(), null);
  assert.equal(await store.remember(credentials, () => false), false);
  assert.equal(store.exists(), false);
  assert.equal(await store.remember(credentials, () => true), true);
  const restarted = createLocalTossCredentialStore(firstUser);
  assert.deepEqual(await restarted.read(), credentials);
  assert.equal(restarted.needsReentry(), false);
  assert.equal(await createLocalTossCredentialStore(otherUser).read(), null);
  if (process.platform !== 'win32') {
    const keyFile = join(firstUser, 'market-keys', 'toss.json');
    assert.equal(fs.statSync(keyFile).mode & 0o777, 0o600);
  }
  restarted.clear();
  assert.equal(await restarted.read(), null);
  assert.equal(fs.existsSync(legacy), false);
});
