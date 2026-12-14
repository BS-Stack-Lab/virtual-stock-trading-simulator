const test = require('node:test');
const assert = require('node:assert/strict');
const { releaseAsset } = require('../app/appUpdate.cjs');

const release = {
  tag_name: 'v1.10.0',
  draft: false,
  prerelease: false,
  assets: [
    {
      name: 'PaperDesk-1.10.0-arm64.dmg',
      browser_download_url:
        'https://github.com/BS-Stack-Lab/virtual-stock-trading-simulator/releases/download/v1.10.0/PaperDesk-1.10.0-arm64.dmg',
      digest: 'sha256:' + 'a'.repeat(64),
      size: 1024,
    },
  ],
};
test('업데이트는 정확한 플랫폼 자산과 더 높은 안정 버전만 고른다', () => {
  assert.equal(releaseAsset(release, '1.9.0', 'darwin', 'arm64').version, '1.10.0');
  assert.equal(releaseAsset(release, '1.10.0', 'darwin', 'arm64'), null);
  assert.equal(releaseAsset(release, '2.0.0', 'darwin', 'arm64'), null);
  assert.equal(releaseAsset(release, '1.3.0', 'darwin', 'x64'), null);
  assert.equal(releaseAsset({ ...release, prerelease: true }, '1.3.0', 'darwin', 'arm64'), null);
  for (const fields of [
    { digest: null },
    { size: 501000000 },
    { browser_download_url: 'https://other.example/app.dmg' },
  ])
    assert.equal(
      releaseAsset(
        { ...release, assets: [{ ...release.assets[0], ...fields }] },
        '1.3.0',
        'darwin',
        'arm64',
      ),
      null,
    );
});
