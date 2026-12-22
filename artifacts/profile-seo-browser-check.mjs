import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const root = path.resolve('dist/mydentalplatform/browser');
const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png' };
const server = http.createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    let file = path.resolve(root, '.' + pathname);
    if (!file.startsWith(root + path.sep)) file = path.join(root, 'index.html');
    if (!path.extname(file)) file = path.join(root, 'index.html');
    const data = await fs.readFile(file);
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' }); res.end(data);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + server.address().port;
const clinic = {
  id: 'clinic-1', clinicId: 'clinic-1', name: 'Browser Fixture Clinic', doctorName: 'Dr Browser Fixture', doctorBio: [],
  doctorQualification: 'BDS', marketplaceSlug: 'fixture-clinic', active: true, marketplaceStatus: 'verified',
  marketplaceVerifiedDoctorIds: [], phone: '', phoneE164: '', city: 'Pune', addressLine1: 'Fixture Road', addressLine2: '',
  hours: [], services: [], social: {}, plans: [], testimonials: [], subscriptionPlan: 'trial', subscriptionStatus: 'trial',
  marketplaceProfile: { region: 'delhi-ncr', locality: 'Central Pune', consultationFee: 500, acceptingNewPatients: true, serviceIds: ['root-canal'], languages: ['English'] },
};
const provider = {
  id: 'person-1', slug: 'fixture-dentist', fullName: 'Dr Browser Fixture', qualification: 'BDS', speciality: 'General Dentistry',
  biography: 'Public profile browser fixture.', experienceYears: 8, isIndependent: false, bookingSlug: 'fixture-clinic',
  services: ['root-canal'], languages: ['English'], practiceLocations: [
    { id: 'location-1', name: 'Browser Fixture Clinic', clinicSlug: 'fixture-clinic', city: 'Pune', locality: 'Central Pune', addressLine1: 'Fixture Road', consultationFee: 500, acceptingNewPatients: true, schedule: {} },
    { id: 'location-2', name: 'Second Practice', clinicSlug: 'second-clinic', city: 'Mumbai', locality: 'Central Mumbai', addressLine1: 'Second Road', consultationFee: 700, acceptingNewPatients: false, schedule: {} },
  ],
};
const browser = await chromium.launch({ headless: true });
try {
  for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage(); const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.route('**/api/**', route => {
      const url = new URL(route.request().url()); let data;
      if (url.pathname === '/api/v1/providers/fixture-dentist') data = provider;
      else if (url.pathname === '/api/marketplace/clinics/fixture-clinic') data = clinic;
      else if (url.pathname.endsWith('/dentists')) data = [{ name: provider.fullName, slug: provider.slug }];
      else if (url.pathname.endsWith('/reviews') || url.pathname.endsWith('/doctors')) data = [];
      else return route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
    });
    await page.goto(origin + '/dentist/fixture-dentist');
    await page.getByRole('heading', { level: 1, name: provider.fullName }).waitFor();
    assert.equal(await page.locator('link[rel="canonical"]').getAttribute('href'), 'https://mydentalplatform.com/dentist/fixture-dentist');
    assert.equal(await page.locator('#reviews-heading').count(), 0);
    await page.getByRole('heading', { name: 'Second Practice', exact: true }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'Profile horizontal overflow');
    await page.keyboard.press('Tab'); assert.equal(await page.evaluate(() => document.activeElement.tagName === 'BODY'), false);
    await page.screenshot({ path: `artifacts/profile-seo-${viewport.width}.png`, fullPage: true });
    await page.locator('a[href="/clinic/fixture-clinic"]').first().click();
    await page.getByRole('heading', { level: 1, name: clinic.name }).waitFor();
    assert.equal(await page.locator('link[rel="canonical"]').getAttribute('href'), 'https://mydentalplatform.com/clinic/fixture-clinic');
    assert.equal(await page.evaluate(() => JSON.parse(document.getElementById('seo-schema').textContent)['@graph'][0]['@type']), 'Dentist');
    await page.locator('a[href="/dentist/fixture-dentist"]').click();
    await page.getByRole('heading', { level: 1, name: provider.fullName }).waitFor();
    assert.equal(await page.evaluate(() => JSON.parse(document.getElementById('seo-schema').textContent)['@graph'][0]['@type']), 'Person');
    assert.deepEqual(errors, []);
    console.log(`PASS ${viewport.width}px: identity, canonical, team links, navigation, keyboard focus, no overflow or page errors (mock public API)`);
    await context.close();
  }
} finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
