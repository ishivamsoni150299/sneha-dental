// Supply an extracted APK's assets/public directory. Nothing can reach the network.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(process.argv[2] || 'dist/android');
const configFile = process.argv[2] ? resolve(root, '../capacitor.config.json') : 'capacitor.config.json';
const config = JSON.parse(readFileSync(configFile, 'utf8'));
const origin = 'https://mydentalplatform.com';
assert.equal(config.server.hostname, new URL(origin).hostname);
assert.equal(config.server.androidScheme, 'https');
assert.equal(config.server.url, undefined);
assert.equal(config.android.allowMixedContent, false);
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
try {
  for (const width of [360, 412]) {
    const page = await browser.newPage({ viewport: { width, height: 820 }, isMobile: true, serviceWorkers: 'block' });
    page.setDefaultTimeout(12000);
    // Exercise the shell callback without claiming an Android runtime or using a real bridge.
    await page.addInitScript(() => {
      window.Capacitor = { Plugins: { App: {
        addListener(name, listener) { if (name === 'backButton') window.simulateBack = listener; },
        minimizeApp() { window.minimized = true; },
      } } };
    });
    const errors = [];
    let expired = false, sessions = 0, rotations = 0;
    const auth = { user: { id: 'demo', role: 'patient', email: 'demo@example.test' }, accessToken: 'fixture', expiresIn: 3600 };
    const login = token => ({ json: auth, headers: {
      'Set-Cookie': 'refresh_token=' + token + '; Path=/api/auth; HttpOnly; Secure; SameSite=Strict'
    } });
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', async route => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname;
      if (url.origin !== origin) return route.abort();
      if (path.startsWith('/api/')) {
        const headers = await req.allHeaders();
        if (path === '/api/auth/refresh') {
          if (!headers.cookie || expired) return route.fulfill({ status: 401, json: {} });
          if (headers.cookie !== 'refresh_token=demo' + rotations) errors.push('Wrong refresh cookie');
          return route.fulfill(login('demo' + ++rotations));
        }
        if (path === '/api/auth/login') return route.fulfill(login('demo0'));
        if (path === '/api/patient/account/session') {
          if (headers.cookie || headers.authorization !== 'Bearer fixture') errors.push('Wrong session credentials');
          sessions++;
          return route.fulfill({ json: { profile: { accountLabel: 'Synthetic patient' }, appointments: [] } });
        }
        if (path.startsWith('/api/admin/') || req.method() !== 'GET') errors.push(path);
        if (path === '/api/v1/providers') return route.fulfill({ json: { providers: [], totalCount: 0 } });
        return route.fulfill({ json: [] });
      }
      const file = resolve(root, req.isNavigationRequest() ? 'index.html' : path.slice(1));
      if (!file.startsWith(root + '/') || !existsSync(file)) return route.abort();
      return route.fulfill({ path: file });
    });
    await page.goto(origin);
    await page.waitForURL('**/dentists');
    await page.locator('h1').first().waitFor();
    assert.ok(await page.evaluate(() => {
      const dialog = document.createElement('dialog');
      document.body.append(dialog);
      dialog.showModal();
      window.simulateBack({ canGoBack: true });
      const closed = !dialog.open;
      dialog.remove();
      window.simulateBack({ canGoBack: false });
      return closed && window.minimized;
    }));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.context().setOffline(true);
    await page.getByText(/^Offline\./).waitFor();
    await page.context().setOffline(false);
    await page.getByText(/^Offline\./).waitFor({state:'hidden'});
    await page.goto(origin + '/account');
    await page.getByLabel('Email address').fill('demo@example.test');
    await page.getByLabel('Password', { exact: true }).fill('fixture-only');
    await page.getByRole('button', { name: 'Sign in', exact: true }).press('Enter');
    const label = page.getByText('Synthetic patient', { exact: true });
    await label.waitFor();
    await page.reload();
    await label.waitFor();
    const [cookie] = await page.context().cookies(origin + '/api/auth/refresh');
    assert.ok(cookie.httpOnly && cookie.secure && cookie.sameSite === 'Strict');
    assert.equal(cookie.path, '/api/auth');
    assert.ok(rotations >= 1 && sessions >= 2);
    assert.ok(await page.evaluate(() => !JSON.stringify([localStorage,sessionStorage]).includes('fixture')));
    await page.goto(origin + '/business/dentists/verification');
    await page.waitForURL(url => !url.pathname.startsWith('/business/'));
    expired = true;
    const count = sessions;
    await page.goto(origin + '/account');
    await page.getByLabel('Email address').waitFor();
    assert.equal(sessions, count);
    assert.deepEqual(errors, []);
    console.log('PASS', width, 'directory, offline, patient login, strict refresh, role guard and expiry');
    await page.close();
  }
} finally { await browser.close(); }
