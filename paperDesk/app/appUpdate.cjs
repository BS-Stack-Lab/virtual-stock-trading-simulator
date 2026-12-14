const fs = require('node:fs/promises');
const { constants, createWriteStream } = require('node:fs');
const { createHash } = require('node:crypto');
const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');
const { pipeline } = require('node:stream/promises');
const { join, dirname, basename } = require('node:path');
const { tmpdir } = require('node:os');
const exec = promisify(execFile);
const repo = 'BS-Stack-Lab/virtual-stock-trading-simulator';
const versionPattern = /^\d+\.\d+\.\d+$/;

function releaseAsset(release, current, platform, arch) {
  const version = release?.tag_name?.replace(/^v/, '');
  if (
    !versionPattern.test(version) ||
    !versionPattern.test(current) ||
    release.draft ||
    release.prerelease
  )
    return null;
  const existing = current.split('.').map(Number);
  const next = version.split('.').map(Number);
  const difference = next.findIndex((part, i) => part !== existing[i]);
  if (difference < 0 || next[difference] <= existing[difference]) return null;
  const name =
    platform === 'darwin' && arch === 'arm64'
      ? `PaperDesk-${version}-arm64.dmg`
      : platform === 'win32' && arch === 'x64'
        ? `PaperDesk-Setup-${version}-x64.exe`
        : null;
  if (!name || !Array.isArray(release.assets)) return null;
  const asset = release.assets.find((item) => item.name === name);
  const url = `https://github.com/${repo}/releases/download/${release.tag_name}/${encodeURIComponent(name)}`;
  if (
    !asset ||
    asset.browser_download_url !== url ||
    !/^sha256:[0-9a-f]{64}$/.test(asset.digest) ||
    !Number.isSafeInteger(asset.size) ||
    asset.size < 1 ||
    asset.size > 500_000_000
  )
    return null;
  return { version, name, url, digest: asset.digest.slice(7), size: asset.size };
}

async function check(version, platform, arch) {
  const response = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json' },
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw Error('UPDATE_CHECK');
  return releaseAsset(await response.json(), version, platform, arch);
}

async function download(asset, path) {
  const response = await fetch(asset.url, { signal: AbortSignal.timeout(180000) });
  const endpoint = new URL(response.url);
  if (
    !response.ok ||
    !response.body ||
    endpoint.protocol !== 'https:' ||
    ![
      'github.com',
      'release-assets.githubusercontent.com',
      'objects.githubusercontent.com',
    ].includes(endpoint.hostname)
  )
    throw Error('UPDATE_DOWNLOAD');
  let size = 0;
  const hash = createHash('sha256');
  await pipeline(
    response.body,
    async function* (chunks) {
      for await (const chunk of chunks) {
        size += chunk.length;
        if (size > asset.size) throw Error('UPDATE_VERIFY');
        hash.update(chunk);
        yield chunk;
      }
    },
    createWriteStream(path, { flags: 'wx', mode: 0o700 }),
  );
  if (size !== asset.size || hash.digest('hex') !== asset.digest) throw Error('UPDATE_VERIFY');
}

async function swapMac(asset, image, current, beforeInstall) {
  if (basename(current) !== 'PaperDesk.app' || !current.startsWith('/Applications/'))
    throw Error('UPDATE_LOCATION');
  const parent = dirname(current);
  await fs.access(parent, constants.W_OK);
  const stage = await fs.mkdtemp(join(parent, '.paperdesk-update-'));
  const next = join(stage, 'PaperDesk.app');
  const previous = join(stage, 'previous.app');
  const mount = join(dirname(image), 'mount');
  await fs.mkdir(mount);
  await exec('/usr/bin/hdiutil', ['attach', '-readonly', '-nobrowse', '-mountpoint', mount, image]);
  try {
    const installed = join(mount, 'PaperDesk.app');
    await exec('/usr/bin/ditto', [installed, next]);
  } finally {
    await exec('/usr/bin/hdiutil', ['detach', mount]);
  }
  await exec('/usr/bin/codesign', ['--verify', '--deep', '--strict', next]);
  const plist = join(next, 'Contents', 'Info.plist');
  for (const [key, expected] of [
    ['CFBundleIdentifier', 'local.paperdesk.trainer'],
    ['CFBundleShortVersionString', asset.version],
  ]) {
    const { stdout } = await exec('/usr/libexec/PlistBuddy', ['-c', 'Print :' + key, plist]);
    if (stdout.trim() !== expected) throw Error('UPDATE_VERIFY');
  }
  const release = beforeInstall();
  try {
    await fs.rename(current, previous);
    try {
      await fs.rename(next, current);
    } catch (error) {
      await fs.rename(previous, current);
      throw error;
    }
  } catch (error) {
    release();
    throw error;
  }
}

async function install(asset, platform, executable, beforeInstall) {
  const dir = await fs.mkdtemp(join(tmpdir(), 'paperdesk-download-'));
  const path = join(dir, asset.name);
  await download(asset, path);
  if (platform === 'darwin') {
    const current = dirname(dirname(dirname(executable)));
    await swapMac(asset, path, current, beforeInstall);
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    return;
  }
  const release = beforeInstall();
  try {
    const child = spawn(path, [], { detached: true, stdio: 'ignore' });
    await new Promise((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', reject);
    });
    child.unref();
  } catch (error) {
    release();
    throw error;
  }
}
module.exports = { releaseAsset, check, install };
