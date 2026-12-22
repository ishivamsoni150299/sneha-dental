import { copyFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const browser = join('dist', 'mydentalplatform', 'browser');
const shell = join(browser, 'index.csr.html');
const index = join(browser, 'index.html');

if (existsSync(shell)) {
  copyFileSync(shell, index);
} else if (!existsSync(index)) {
  throw new Error(`Expected index.csr.html or index.html in ${browser} after the Angular build.`);
}
