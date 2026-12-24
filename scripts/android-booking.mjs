// Run against extracted assets. All services are intercepted, including authentication.
import { chromium } from 'playwright';
import { existsSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import assert from 'node:assert/strict';

const root = resolve(process.argv[2] || 'dist/android');
const origin = 'https://mydentalplatform.com';
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
try {
  for (const width of [360, 320, 412]) {
    const page = await browser.newPage({ viewport: {width,height:740}, isMobile:true, serviceWorkers:'block', reducedMotion:'reduce' });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
      window.Capacitor = {Plugins:{App:{
        addListener(name, listener) { if (name === 'backButton') window.backPress = listener; },
        minimizeApp() { window.minimized = true; }
      }}};
    });
    const date = new Date(Date.now()+86400000).toISOString().slice(0,10);
    const later = new Date(Date.now()+2*86400000).toISOString().slice(0,10);
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    const doctorName = 'Dr. Test Dentist';
    let role = 'patient';
    await page.route('**/*', route => {
      const req = route.request();
      const { origin: host, pathname: path } = new URL(req.url());
      if (host !== origin) return route.abort();
      if (path === '/api/auth/refresh' && role === 'dentist') return route.fulfill({json:{
        user:{id:'work',role,email:'work@example.test'},accessToken:'fixture',expiresIn:3600
      }});
      if (path === '/api/auth/refresh') return route.fulfill({status:401,json:{}});
      if (path === '/api/auth/login') return route.fulfill({json:{
        user:{id:'demo',role,email:'demo@example.test'},accessToken:'fixture',expiresIn:3600
      }});
      if (path === '/api/public/appointments/hold-slot' && req.method() === 'POST') return route.fulfill({json:{holdToken:'fixture',expiresAt:new Date(Date.now()+600000).toISOString()}});
      if (path === '/api/public/appointments/hold-slot/fixture' && req.method() === 'DELETE') return route.fulfill({status:204});
      if (req.method() !== 'GET') { errors.push(path); return route.abort(); }
      if (path === '/api/marketplace/clinics/mobile-fixture') return route.fulfill({status:404,json:{}});
      if (path === '/api/v1/providers/mobile-fixture') return route.fulfill({json:{
        id:'fixture',slug:'mobile-fixture',fullName:doctorName,isIndependent:true,
        practiceLocations:[{consultationFee:400,acceptingNewPatients:true}]
      }});
      if (path.endsWith('/video-consultations/status')) return route.fulfill({json:{available:true}});
      if (path.endsWith('/availability')) return pending.then(() => route.fulfill({json:{days:[{date, slots:['10:00','10:30','11:00'].map(time=>({
        time, doctorName, doctorId:'fixture', startsAt:date+'T'+time+':00+05:30'
      }))},{date:later,slots:[{time:'11:30',doctorName,doctorId:'fixture',startsAt:later+'T11:30:00+05:30'}]}]}}));
      if (path.startsWith('/api/')) return route.fulfill({json:[]});
      const file = resolve(root,req.isNavigationRequest()?'index.html':path.slice(1));
      return file.startsWith(root+sep) && existsSync(file) ? route.fulfill({path:file}) : route.abort();
    });
    const url = origin+'/dentists/mobile-fixture/book?mode=video';
    await page.goto(url);
    const time = page.locator('app-slot-picker').getByRole('button',{name:/Test Dentist/}).first();
    const snap = async label => {
      await page.waitForTimeout(300);
      console.log(width,label,await page.evaluate(()=>[scrollY, document.documentElement.scrollHeight,document.documentElement.scrollWidth]));
      if (process.env.SHOTS) await page.screenshot({path:process.env.SHOTS+'-'+width+'-'+label+'.png',fullPage:false});
    };
    await page.getByText('Checking available times…').waitFor();
    release();
    await time.waitFor();
    const dates = page.getByRole('group',{name:'Appointment dates'});
    await dates.getByText('3 slots').waitFor();
    await dates.getByText('1 slot',{exact:true}).waitFor();
    await snap('time');
    const first = await time.boundingBox();
    assert.ok(first.height >= 44 && first.y + first.height <= 740);
    await time.press('Enter');
    const login = page.getByRole('region',{name:'Sign in to continue'});
    await login.waitFor();
    await snap('signin');
    const summary = page.locator('.selected-time p');
    const before = await summary.innerText();
    const change = page.getByRole('button',{name:'Change time',exact:true});
    const back = () => page.evaluate(() => window.backPress({canGoBack:false}));
    await change.click();
    await time.waitFor();
    await back();
    await login.waitFor();
    assert.equal(await summary.innerText(),before);
    await login.getByLabel('Email address').fill('demo@example.test');
    await login.getByLabel('Password',{exact:true}).fill('fixture-only');
    await login.getByRole('button',{name:'Sign in',exact:true}).click();
    const name = page.locator('#appointment-name');
    await name.waitFor();
    await snap('details');
    if (width >= 360) {
      const selected = await summary.boundingBox();
      const send = await page.locator('#appointment-booking-fields button[type=submit]').boundingBox();
      console.log("Time and submit bounds",selected.y,send.y+send.height);
      assert.ok(selected.y >= 56 && send.y + send.height <= 740);
    }
    const consent = page.locator('#appointment-privacyAccepted');
    assert.ok(!await consent.isChecked() && await consent.evaluate(el=>el.required));
    assert.match(await page.locator('.booking-intro').innerText(), /₹400/);
    // Reserve 60 CSS px for system bars by shrinking the usable WebView.
    await page.setViewportSize({width,height:680});
    await consent.scrollIntoViewIfNeeded();
    assert.ok(await consent.evaluate(el=>{const r=el.getBoundingClientRect(); return r.top>=56 && r.bottom<=innerHeight;}));
    await name.fill('Synthetic Patient');
    await page.setViewportSize({width, height:380});
    await page.evaluate(() => document.documentElement.toggleAttribute('data-ime', true));
    await page.locator('.patient-tab-bar').waitFor({state:'hidden'});
    await name.press('Tab');
    assert.equal(await page.evaluate(()=>document.activeElement.id),'appointment-phone');
    await page.evaluate(() => document.documentElement.toggleAttribute('data-ime', false));
    await page.setViewportSize({width,height:740});
    const optional = page.locator('#appointment-booking-fields details summary');
    await optional.press('Enter');
    await back();
    assert.ok(await optional.evaluate(el=>!el.parentElement.open && document.activeElement===el));
    await change.click();
    await time.waitFor();
    await dates.getByText('1 slot',{exact:true}).click();
    await page.locator('app-slot-picker').getByRole('button',{name:/11:30/}).waitFor();
    await back();
    await name.waitFor();
    assert.equal(await name.inputValue(),'Synthetic Patient');
    assert.equal(await summary.innerText(),before);
    assert.ok(!await consent.isChecked());
    assert.ok(!await page.evaluate(()=>window.minimized));
    await change.click();
    const other = page.locator('app-slot-picker').getByRole('button',{name:/Test Dentist/}).nth(1);
    await other.click();
    await name.waitFor();
    assert.notEqual(await summary.innerText(),before);
    assert.equal(await name.inputValue(),'Synthetic Patient');
    assert.ok(await page.evaluate(()=>{
      const nav = document.querySelector('.patient-tab-bar');
      const form = document.querySelector('#appointment-booking-fields');
      return nav.getBoundingClientRect().top >= form.getBoundingClientRect().bottom &&
        document.documentElement.scrollWidth <= innerWidth+1;
    }));
    role = 'dentist';
    await page.goto(url+'&date='+date+'&doctorId=fixture&time=12:00');
    await page.getByText('That time is no longer available.', {exact:false}).waitFor();
    await time.click();
    await page.getByRole('button',{name:'Switch account'}).waitFor();
    assert.equal(await name.count(),0);
    assert.deepEqual(errors,[]);
    console.log('PASS booking',width,'time, sign-in, Back, details, IME simulation, unavailable time and work account');
    await page.close();
  }
} finally { await browser.close(); }
