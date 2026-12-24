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
      window.locationRequests = 0;
      Object.defineProperty(navigator, 'geolocation', { value: {
        getCurrentPosition(_success, failure) { window.locationRequests++; failure({code: 1}); }
      } });
      window.Capacitor = { Plugins: { App: {
        addListener(name, listener) { if (name === 'backButton') window.simulateBack = listener; },
        minimizeApp() { window.minimized = true; },
      } } };
    });
    const errors = [];
    let expired = false, sessions = 0, rotations = 0, reads = 0, authRequests = 0;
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
          authRequests++;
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
        if (path === '/api/v1/providers') {
          if (++reads === 1) return route.abort();
          return route.fulfill({ json: { providers: [], totalCount: 0 } });
        }
        return route.fulfill({ json: [] });
      }
      const file = resolve(root, req.isNavigationRequest() ? 'index.html' : path.slice(1));
      if (!file.startsWith(root + '/') || !existsSync(file)) return route.abort();
      return route.fulfill({ path: file });
    });
    await page.goto(origin);
    await page.waitForURL('**/dentists');
    await page.locator('h1').first().waitFor();
    await page.getByText('We couldn’t load the directory.').waitFor();
    const city = page.locator('#dentist-locality');
    assert.equal(await page.evaluate(() => window.locationRequests), 0);
    await page.getByRole('button', {name:'Find dentists near my location'}).click();
    await page.getByText(/^Location unavailable/).waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.id), 'dentist-locality');
    await city.fill('Example City');
    await page.locator('#dentist-search').fill('Checkup');
    await page.evaluate(() => document.documentElement.toggleAttribute('data-ime', true));
    await page.locator('.patient-tab-bar').waitFor({ state: 'hidden' });
    await page.evaluate(() => document.documentElement.toggleAttribute('data-ime', false));
    await page.locator('.patient-tab-bar').waitFor();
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
    const initialAuth = authRequests;
    await page.context().setOffline(true);
    await page.getByText(/^Offline\./).waitFor();
    await page.getByText('Waiting for a connection').waitFor();
    await page.context().setOffline(false);
    await page.getByText(/^Offline\./).waitFor({state:'hidden'});
    await page.locator('.result-summary').filter({hasText: '0 verified'}).waitFor();
    assert.equal(reads, 2);
    assert.equal(authRequests, initialAuth);
    assert.equal(await city.inputValue(), 'Example City');
    assert.equal(await page.locator('#dentist-search').inputValue(), 'Checkup');
    const filters = page.locator('[aria-controls="advanced-filters"]');
    const sheet = page.locator('#advanced-filters');
    const fee = sheet.locator('#filter-fee');
    const video = page.getByRole('button', {name:'Video consultation', exact:true});
    await video.click();
    await filters.click();
    await fee.selectOption('500');
    await page.evaluate(() => window.simulateBack({canGoBack: true}));
    await sheet.waitFor({state:'hidden'});
    assert.ok(await filters.evaluate(el => document.activeElement === el));
    await filters.click();
    assert.equal(await fee.inputValue(), '0');
    await fee.selectOption('500');
    const apply = sheet.getByRole('button', {name:/View results/});
    await apply.click();
    await filters.click();
    assert.equal(await fee.inputValue(), '500');
    // Cancel in the very same frame as a native option change.
    await fee.evaluate(el => {
      el.value = '1000';
      el.dispatchEvent(new Event('change', {bubbles:true}));
      window.simulateBack({canGoBack:true});
    });
    await sheet.waitFor({state:'hidden'});
    await filters.click();
    assert.equal(await fee.inputValue(), '500');
    await fee.selectOption('1000');
    await page.keyboard.press('Escape');
    await sheet.waitFor({state:'hidden'});
    await filters.click();
    assert.equal(await fee.inputValue(), '500');
    await sheet.getByRole('button', {name:'Reset', exact:true}).click();
    await page.waitForFunction(() => document.querySelector('#filter-fee').value === '0');
    assert.equal(await city.inputValue(), 'Example City');
    assert.equal(await page.locator('#dentist-search').inputValue(), 'Checkup');
    assert.equal(await video.getAttribute('aria-pressed'), 'true');
    assert.match(await apply.innerText(), /\(0\)/);
    for (const size of [{width,height:820},{width:640,height:320},{width:320,height:568}]) {
      await page.setViewportSize(size);
      assert.ok(await apply.evaluate(el => {
        const r = el.getBoundingClientRect();
        return r.bottom <= innerHeight + 1 && r.right <= innerWidth + 1 && r.height >= 44;
      }));
      assert.ok(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    }
    await page.setViewportSize({width,height:820});
    await sheet.getByRole('button',{name:'Close filters'}).click();
    await filters.click();
    assert.equal(await fee.inputValue(), '500');
    await sheet.getByRole('button', {name:'Reset', exact:true}).click();
    await apply.click();
    await filters.click();
    assert.equal(await fee.inputValue(), '0');
    await page.keyboard.press('Escape');
    await sheet.waitFor({state:'hidden'});
    console.log('PASS', width, 'video filters, apply, cancel, reset, phone and landscape bounds');
    await page.getByRole('button', { name: 'Open navigation menu' }).click();
    await page.locator('#platform-mobile-menu').waitFor();
    await page.evaluate(() => window.simulateBack({canGoBack: true}));
    await page.locator('#platform-mobile-menu').waitFor({state:'detached'});
    assert.equal(new URL(page.url()).pathname, '/dentists');
    await page.goto(origin + '/account');
    await page.getByLabel('Email address').fill('demo@example.test');
    await page.getByLabel('Password', { exact: true }).fill('fixture-only');
    await page.getByRole('button', { name: 'Sign in', exact: true }).press('Enter');
    const label = page.getByText('Synthetic patient', { exact: true });
    await label.waitFor();
    const account = page.locator('.patient-visits-heading summary');
    await account.click();
    await page.evaluate(() => window.simulateBack({canGoBack: true}));
    assert.ok(await account.evaluate(el => !el.parentElement.open && document.activeElement === el));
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
    console.log('PASS', width, 'directory retry, retained search, denied location, IME state, Back, patient login, strict refresh, role guard and expiry');
    await page.close();
  }
} finally { await browser.close(); }
