import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';

// Include only the CSR application, never Angular's route-specific prerenders.
const browser = 'dist/mydentalplatform/browser';
const target = 'dist/android';
const html = readFileSync(browser + '/index.csr.html', 'utf8');
if (!html.includes('src="main-')) throw new Error('Missing Angular entry point');
rmSync(target, { recursive: true, force: true });
mkdirSync(target);
for (const entry of readdirSync(browser, { withFileTypes: true })) {
  if (entry.isDirectory() ? ['assets', 'fonts', 'icons', 'media'].includes(entry.name)
    : /\.(js|css|svg|png|ico|webmanifest)$/.test(entry.name)) {
    cpSync(browser + '/' + entry.name, target + '/' + entry.name, { recursive: true });
  }
}
cpSync('node_modules/@phosphor-icons/web/src/regular/style.css', target + '/fonts/icons.css');
cpSync('scripts/android-shell.js', target + '/android-shell.js');
cpSync('scripts/android-shell.css', target + '/android-shell.css');
writeFileSync(target + '/index.html', html
  .replace(/<link[^>]*href="https:\/\/(fonts\.googleapis\.com|unpkg\.com)[^>]*>/g, '')
  .replace(` media="print" onload="this.media='all'"`, '')
  .replace('<head>', `<head>
    <meta http-equiv="Content-Security-Policy" content="script-src 'self'; object-src 'none'; base-uri 'self'; frame-src 'none'">
    <link rel="stylesheet" href="/fonts/icons.css">
    <script defer src="/android-shell.js"></script>`)
  .replace('</head>', '<link rel="stylesheet" href="/android-shell.css"></head>'));
