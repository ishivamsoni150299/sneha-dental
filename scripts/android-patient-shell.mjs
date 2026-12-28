// Run against extracted assets. All services are intercepted, including authentication.
import { chromium } from 'playwright';
import { existsSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import assert from 'node:assert/strict';

const root = resolve(process.argv[2] || 'dist/android');
const origin = 'https://mydentalplatform.com';
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
try {
  for (const width of [320, 360, 412, 740]) {
    const page = await browser.newPage({ viewport: {width,height:width===740?360:740}, isMobile:true, serviceWorkers:'block', reducedMotion:'reduce' });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
      window.Capacitor = {Plugins:{App:{
        addListener(name, listener) { if (name === 'backButton') window.backPress = listener; },
        minimizeApp() { window.minimized = true; }
      }}};
    });
    const date = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata'}).format(new Date(Date.now()+86400000));
    const later = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata'}).format(new Date(Date.now()+2*86400000));

    const doctorName = 'Dr. Tara Example';
    const fixture={id:'fixture',slug:'mobile-fixture',fullName:doctorName,qualification:'BDS',speciality:'General dentistry',experienceYears:6,
      languages:['Hindi','English'],isIndependent:true,eligibleForVideo:true,consultationModes:['video'],locationId:'fixture-location',locationName:'Studio',
      city:'Delhi',consultationFee:400,acceptingNewPatients:true,practiceLocations:[{consultationFee:400,acceptingNewPatients:true,city:'Delhi'}]};

    await page.route('**/*', route => {
      const req = route.request();
      const { origin: host, pathname: path } = new URL(req.url());
      if (host !== origin) return route.abort();
      if (path === '/api/auth/refresh') return route.fulfill({status:401,json:{}});
      if (req.method() !== 'GET') { errors.push(path); return route.abort(); }
      if (path === '/api/marketplace/clinics/mobile-fixture') return route.fulfill({status:404,json:{}});
      if(path==='/api/v1/providers')return route.fulfill({json:{providers:[fixture,{...fixture,id:'second',slug:'second',fullName:'Dr. Mira Example',consultationFee:0}],totalCount:2}});
      if(path==='/api/v1/providers/mobile-fixture')return route.fulfill({json:fixture});
      if (path.endsWith('/video-consultations/status')) return route.fulfill({json:{available:true}});
      if (path.endsWith('/availability')) return route.fulfill({json:{days:[{date, slots:['10:00','10:30','11:00'].map(time=>({
        time, doctorName, doctorId:'fixture', startsAt:date+'T'+time+':00+05:30'
      }))},{date:later,slots:[{time:'11:30',doctorName,doctorId:'fixture',startsAt:later+'T11:30:00+05:30'}]}]}});
      if (path.startsWith('/api/')) return route.fulfill({json:[]});
      const file = resolve(root,req.isNavigationRequest()?'index.html':path.slice(1));
      return file.startsWith(root+sep) && existsSync(file) ? route.fulfill({path:file}) : route.abort();
    });

    const snap=async label=>{
      await page.evaluate(()=>document.fonts.ready);
      await page.waitForTimeout(350);
      console.log(width,label,await page.evaluate(()=>[document.documentElement.scrollWidth,...Array.from(document.querySelectorAll('.ui-btn-primary, .video-identity,app-slot-picker button')).filter(n=>n.offsetHeight).slice(0,6).map(n=>[n.innerText.trim().slice(0,22),Math.round(n.getBoundingClientRect().top),n.offsetHeight])]));
      if(process.env.SHOTS)await page.screenshot({path:process.env.SHOTS+'-'+width+'-'+label+'.png',animations:'disabled'});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    };
    await page.goto(origin);
    await page.locator('#dentist-locality').waitFor();
    await snap('home');
    await page.getByRole('button',{name:'Video consultation',exact:true}).click();
    const result=page.locator('.video-identity').filter({hasText:doctorName});
    await result.waitFor();
    await snap('video');
    await result.click();
    await page.locator('#dentist-name').waitFor();
    await snap('profile');
    console.log(width,'action y',Math.round((await page.locator('.profile-primary-booking').boundingBox()).y));
    if(!process.env.BASELINE){
      const primary=page.locator('.profile-primary-booking');
      assert.ok(await primary.evaluate(el=>{
        const box=el.getBoundingClientRect();
        return box.bottom<=innerHeight && [box.top+2,box.bottom-2].every(y=>
          el.contains(document.elementFromPoint(box.x+box.width/2,y)));
      }), 'entire profile action unobstructed');
      const back=page.locator('[data-screen-back]');
      assert.ok((await back.boundingBox()).height>=48);
      assert.equal(await page.getByText('All dentists',{exact:false}).filter({visible:true}).count(),0);
      await primary.click();
      await page.locator('[data-parent-profile]').waitFor({state:'attached'});
      assert.equal(await page.locator('[data-parent-profile]').isVisible(),false);
      await snap('booking');
      await back.press('Enter');
      await page.locator('#dentist-name').waitFor();
      await back.press('Enter');
      await result.waitFor();
      await result.click();
      await page.locator('#dentist-name').waitFor();
      await page.evaluate(()=>window.backPress({canGoBack:true}));
      await result.waitFor();
    }else await page.goto(origin);
    await page.locator('.patient-tab-bar a[href="/account"]').click();
    const email=page.getByLabel('Email address');
    await email.waitFor();
    await snap('login');
    console.log(width,'email y',Math.round((await email.boundingBox()).y));
    if(!process.env.BASELINE){
      const menu=page.getByRole('button',{name:'Open navigation menu'});
      const submit=page.getByRole('button',{name:'Sign in',exact:true});
      for(const el of [menu,submit,page.locator('[data-screen-back]')]){
        const box=await el.boundingBox();
        assert.ok(box.width>=48&&box.height>=48);
      }
      await email.focus();
      await page.evaluate(()=>document.documentElement.toggleAttribute('data-ime',true));
      assert.ok(await page.locator('.patient-tab-bar').isHidden());
      await page.evaluate(()=>document.documentElement.removeAttribute('data-ime'));
      await menu.press('Enter');
      for(const link of ['Privacy','Terms','Join as a dentist','Register a clinic']){
        await page.locator('dialog[open]').getByRole('link',{name:link,exact:true}).waitFor();
      }
      await page.evaluate(()=>window.backPress({canGoBack:true}));
      await page.locator('dialog[open]').waitFor({state:'hidden'});
      assert.equal(await page.locator('app-login').evaluate(el=>getComputedStyle(el).animationName),'none');
      await page.emulateMedia({reducedMotion:'no-preference'});
      assert.equal(await page.locator('app-login').evaluate(el=>getComputedStyle(el).animationName),'mdp-enter');
      await page.goto(origin+'/dentists/mobile-fixture/book');
      await page.locator('[data-parent-profile]').waitFor({state:'attached'});
      await page.locator('[data-screen-back]').click();
      await page.waitForURL(u=>u.pathname==='/dentist/mobile-fixture');
      await page.locator('#dentist-name').waitFor();
      await page.locator('[data-screen-back]').click();
      await page.waitForURL(u=>u.pathname==='/dentists');
    }
    assert.deepEqual(errors,[]);
    console.log('PASS shell',width);
    await page.close();
  }
}finally{await browser.close();}
