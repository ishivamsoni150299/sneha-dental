// Run against extracted assets. All services are intercepted, including authentication.
import { chromium } from 'playwright';
import { existsSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import assert from 'node:assert/strict';

const root = resolve(process.argv[2] || 'dist/android');
const origin = 'https://mydentalplatform.com';
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
try {
  for (const width of [320,360,412,740]) {
    const page = await browser.newPage({ viewport: {width,height:width===740?360:740}, isMobile:true, serviceWorkers:'block', reducedMotion:'reduce' });
    page.setDefaultTimeout(14000);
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
    let role='patient', enabled=false, starts=0, checks=0, outcome=400;
    const handle='33333333-4444-5555-9999-888888888888';
    const fixture='9000000000';
    await page.addInitScript(()=>{
      const real=performance.now.bind(performance);
      window.shift=0;
      performance.now=()=>real()+window.shift;
    });
    await page.route('**/*', route => {
      const req = route.request();
      const { origin: host, pathname: path } = new URL(req.url());
      if (host !== origin) return route.abort();
      if(path==='/api/auth/refresh')return route.fulfill({status:401,json:{},headers:enabled?{'X-MDP-Phone-Login':'patient-in-v1'}:{}});
      if(path==='/api/auth/phone-login/start' && enabled && req.method()==='POST'){
        starts++;
        assert.deepEqual(req.postDataJSON(),{phone:'+91'+fixture});
        return route.fulfill({status:202,json:{challengeId:handle,expiresInSeconds:300,resendAfterSeconds:60}});
      }
      if(path==='/api/auth/phone-login/retry' && enabled && req.method()==='POST'){
        starts++;
        assert.deepEqual(req.postDataJSON(),{phone:'+91'+fixture,challengeId:handle});
        return route.fulfill({status:202});
      }
      if(path==='/api/auth/phone-login/verify' && enabled && req.method()==='POST'){
        checks++;
        assert.deepEqual(req.postDataJSON(),{phone:'+91'+fixture,code:'123456',challengeId:handle});
        return route.fulfill({status:outcome,headers:{'Retry-After':'90'},json:outcome===200?
          {user:{id:'fixture',role,email:null,clinicId:null},accessToken:'fixture',expiresIn:3600}:{detail:'private server detail'}});
      }
      if(path==='/api/patient/account/session')return route.fulfill({json:{profile:{accountLabel:'Synthetic patient'},appointments:[]}});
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
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      console.log(width,label,await page.evaluate(()=>[scrollY, document.documentElement.scrollHeight,document.documentElement.scrollWidth]));
      if (process.env.SHOTS) await page.screenshot({path:process.env.SHOTS+'-'+width+'-'+label+'.png',fullPage:false});
    };
    const number=page.locator('#mobile-login'), code=page.locator('#mobile-code');
    const email=page.getByLabel('Email address');
    const btn=name=>page.getByRole('button',{name,exact:true});
    const tick=ms=>page.evaluate(ms=>{window.shift+=ms;document.dispatchEvent(new Event('visibilitychange'));},ms);
    const enter=async()=>{
      await number.fill(fixture);
      await number.press('Enter');
      await code.waitFor();
      await page.waitForFunction(()=>document.activeElement?.id==='mobile-code');
    };
    const verify=async()=>{
      await code.fill('123456'); await code.press('Enter');
    };
    await page.goto(origin+'/account');
    await email.waitFor();
    assert.equal(await number.count(),0);
    assert.equal(starts,0);
    await snap('email');
    enabled=!process.env.BASELINE;
    if(enabled){
      for(const path of ['/business/clinics','/business/clinic/dashboard','/professional/workspace']){
        await page.goto(origin+'/account?returnUrl='+encodeURIComponent(path));
        await email.waitFor();
        assert.equal(await number.count(),0);
      }
      await page.goto(origin+'/account');
      await number.waitFor();
      await snap('phone');
      await page.evaluate(()=>document.documentElement.style.setProperty('font-size','200%','important'));
      await snap('large');
      await page.evaluate(()=>document.documentElement.style.removeProperty('font-size'));
      const prefix=page.locator('.phone-number span');
      assert.ok(await prefix.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      for(const el of [number,btn('Send code'),btn('Continue with email')]){
        const box=await el.boundingBox();
        assert.ok(box.height>=48&&box.width>=48);
      }
      await btn('Continue with email').click();
      await email.waitFor();
      await btn('Use mobile number').click();
      await number.fill('123'); await number.press('Enter');
      await page.locator('.phone-login [role=alert]').waitFor();
      assert.equal(starts,0);
      await enter();
      await snap('code');
      await page.evaluate(()=>document.documentElement.style.setProperty('font-size','200%','important'));
      await snap('large-code');
      await page.evaluate(()=>document.documentElement.style.removeProperty('font-size'));
      assert.equal(await code.getAttribute('autocomplete'),'one-time-code');
      assert.ok(await page.locator('[data-resend]').isDisabled());
      await tick(61000);
      await btn('Resend code').click();
      await page.waitForFunction(()=>document.querySelector('[data-resend]')?.disabled);
      await page.waitForFunction(()=>document.activeElement?.id==='mobile-code');
      assert.equal(starts,2);
      assert.ok(Number((await page.locator('#code-help').innerText()).match(/(\d+)s/)[1])<=239);
      await verify();
      const alert=page.locator('.phone-login [role=alert]');
      await alert.waitFor();
      assert.ok(!(await alert.innerText()).includes('private'));
      outcome=429; await verify();
      await page.getByText(/Too many attempts/).waitFor();
      assert.ok(await btn('Verify and sign in').isDisabled());
      await tick(91000);
      await btn('Verify and sign in').waitFor();
      await tick(301000);
      await page.getByText(/Code expired/).waitFor();
      assert.equal(checks,2);
      await page.evaluate(()=>window.backPress({canGoBack:true}));
      await page.waitForFunction(()=>document.activeElement?.id==='mobile-login');
      await enter();
      role='platform-admin'; outcome=200;
      await verify(); await alert.waitFor();
      assert.equal(new URL(page.url()).pathname,'/account');
      role='patient';
      await verify();
      await page.waitForURL(u=>u.pathname==='/appointments');
      assert.ok(await page.evaluate(([phone,id])=>[location.href,JSON.stringify(localStorage),JSON.stringify(sessionStorage)].every(s=>![phone,id,'123456'].some(v=>s.includes(v))),[fixture,handle]));
    }
    release();
    await page.goto(url);
    await time.waitFor(); await time.press('Enter');
    await (enabled?number:email).waitFor();
    await snap('checkout');
    if(!enabled) assert.equal(starts,0);
    if(enabled){
      const before=await page.locator('.selected-time p').innerText();
      await enter();
      await page.evaluate(()=>document.documentElement.setAttribute('data-ime',''));
      assert.ok(await page.locator('.patient-tab-bar').isHidden());
      await page.evaluate(()=>document.documentElement.removeAttribute('data-ime'));
      await page.evaluate(()=>window.backPress({canGoBack:true}));
      await number.waitFor();
      assert.equal(await page.locator('.selected-time p').innerText(),before);
      await tick(61000);
      await enter(); await verify();
      await page.locator('#appointment-name').waitFor();
      assert.equal(await page.locator('.selected-time p').innerText(),before);
      const consent=page.locator('#appointment-privacyAccepted');
      assert.ok(!await consent.isChecked() && await consent.evaluate(el=>el.required));
      assert.equal(starts,5); assert.equal(checks,5);
    }
    assert.deepEqual(errors,[]);
    console.log('PASS phone',width);
    await page.close();
  }
}finally{await browser.close();}
