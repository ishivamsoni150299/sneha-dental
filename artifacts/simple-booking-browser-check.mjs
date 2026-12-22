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
const date = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
const clinic = { id: 'clinic-1', clinicId: 'clinic-1', name: 'Booking Fixture Clinic', doctorName: 'Dr Fixture', doctorBio: [],
  marketplaceSlug: 'fixture-clinic', marketplaceStatus: 'verified', marketplaceVerifiedDoctorIds: ['doctor-1'], phone: '', phoneE164: '', whatsappNumber: '', city: 'Noida', addressLine1: 'Fixture Road', addressLine2: '',
  hours: [], services: [], plans: [], testimonials: [], social: {}, bookingRefPrefix: 'TEST',
  marketplaceProfile: { region: 'delhi-ncr', locality: 'Central Noida', consultationFee: 500, acceptingNewPatients: true, serviceIds: ['root-canal'], languages: ['English'] } };
const browser = await chromium.launch({ headless: true });
try {
 for (const width of [390, 1440]) {
  const context = await browser.newContext({ viewport: { width, height: 900 } }); const page = await context.newPage();
  let submissions = 0; const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.route('**/api/**', route => {
   const url = new URL(route.request().url()); let data;
   if (url.pathname === '/api/marketplace/clinics/fixture-clinic') data = clinic;
   else if (url.pathname.endsWith('/doctors')) data = [{ id: 'doctor-1', name: 'Dr Fixture', qualification: 'BDS', speciality: 'General Dentistry', available: true, schedule: {} }];
   else if (url.pathname.endsWith('/availability')) data = { dentistSlug: 'fixture-clinic', timezone: 'Asia/Kolkata', days: [{ date, slots: [{ doctorId: 'doctor-1', doctorName: 'Dr Fixture', time: '10:00:00', startsAt: date + 'T10:00:00+05:30' }] }] };
   else if (url.pathname === '/api/public/booking-verification') data = { required: false, available: false };
   else if (url.pathname.endsWith('/hold-slot')) data = { holdToken: 'fixture-hold', expiresAt: new Date(Date.now()+600000).toISOString() };
   else if (url.pathname === '/api/public/appointments' && route.request().method() === 'POST') { submissions++; data = { bookingRef: 'TEST-123' };
    const request = route.request().postDataJSON(); assert.equal(request.doctorId, 'doctor-1'); assert.equal(request.holdToken, 'fixture-hold'); assert.equal(request.time, '10:00'); }
   else return route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
   return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
  });
  await page.goto(origin + '/dentists/fixture-clinic/book');
  await page.getByRole('button', { name: '10:00 AM · Dr Fixture', exact: true }).click();
  await page.getByLabel('Patient name', { exact: true }).fill('Test Patient');
  await page.getByLabel('Mobile number', { exact: true }).fill('9876543210');
  await page.getByRole('button', { name: 'Change time', exact: true }).click();
  await page.getByRole('button', { name: 'Keep this time', exact: true }).click();
  assert.equal(await page.getByLabel('Patient name', { exact: true }).inputValue(), 'Test Patient');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  assert.equal(await page.getByText('Review appointment', { exact: true }).count(), 0);
  await page.locator('#appointment-privacyAccepted').check();
  await page.getByRole('button', { name: 'Send appointment request', exact: true }).waitFor();
  await page.screenshot({ path: 'artifacts/simple-booking-' + width + '.png', fullPage: true });
  await page.getByRole('button', { name: 'Send appointment request', exact: true }).click();
  await page.getByRole('heading', { name: 'Your request was sent', exact: true }).waitFor();
  assert.equal(submissions, 1); assert.deepEqual(errors, []);
  console.log('PASS ' + width + 'px: time → details → submit; preserves details on time change; one request with real selected doctor/time/hold; no overflow (mock API)');
  await context.close();
 }
} finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
