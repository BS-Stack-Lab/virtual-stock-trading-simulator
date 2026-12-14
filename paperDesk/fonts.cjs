const fs = require('node:fs');
const source = 'node_modules/pretendard/dist/';
fs.mkdirSync('app/fonts', { recursive: true });
fs.copyFileSync(
  source + 'web/variable/woff2/PretendardVariable.woff2',
  'app/fonts/PretendardVariable.woff2',
);
fs.copyFileSync(source + 'LICENSE.txt', 'app/fonts/LICENSE.txt');
