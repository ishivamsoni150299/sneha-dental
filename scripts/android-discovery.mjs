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
    const checkContrast=async locator=>{
      const colors=await locator.evaluate(el=>[getComputedStyle(el).color,getComputedStyle(el).backgroundColor]);
      const [lo,hi]=colors.map(value=>value.match(/\d+/g).slice(0,3).reduce((sum,n,i)=>{
        const v=Number(n)/255;
        return sum+[.2126,.7152,.0722][i]*(v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
      },0)).sort((a,b)=>a-b);
      const ratio=(hi+.05)/(lo+.05);
      console.log(width,colors,ratio.toFixed(2));
      assert.ok(ratio>=4.5);
    };
    await page.goto(origin);
    await page.locator('#dentist-locality').waitFor();
    await snap('home');
    await page.getByRole('button',{name:'Video consultation',exact:true}).click();
    await page.locator('.video-identity').first().waitFor();
    await snap('card');
    if(!process.env.BASELINE){
      const first=page.locator('.video-options .slot-options a').first();
      await checkContrast(first);
      await checkContrast(page.locator('.video-options .more-times').first());
      assert.ok(await page.locator('.video-price').evaluateAll(nodes=>nodes.every(el=>el.offsetHeight<40)));
      assert.ok(await page.locator('.video-options .slot-options a').evaluateAll(nodes=>nodes.length===6&&nodes.every(el=>el.offsetHeight>=44&&el.offsetWidth>=44)));
    }
    await page.locator('.video-identity').filter({hasText:doctorName}).click();
    await page.locator('#dentist-name').waitFor();
    await snap('profile');
    if(!process.env.BASELINE){
      assert.equal(await page.locator('[aria-labelledby="dentist-name"] span[aria-hidden]').first().innerText(),'TE');
      assert.ok((await page.locator('.profile-primary-booking').boundingBox()).height>=48);
    }
    await page.locator('.profile-primary-booking').click();
    await page.locator('app-slot-picker button').first().waitFor();
    await snap('booking');
    assert.ok((await page.locator('.booking-intro').innerText()).includes('₹400'));
    await page.goto(origin);
    await page.getByRole('button',{name:'Video consultation',exact:true}).click();
    const card=page.locator('.video-row').filter({hasText:doctorName});
    await card.locator('summary').waitFor();
    assert.ok((await page.locator('.video-price').allTextContents()).includes('₹0'));
    if(process.env.BASELINE)await card.locator('summary').click();
    const direct=card.locator('.slot-options a').first();
    assert.ok((await direct.boundingBox()).height>=44);
    await direct.press('Enter');
    await page.getByRole('region',{name:'Sign in to continue'}).waitFor();
    assert.match(await page.locator('.selected-time').innerText(),/10:00/);
    assert.deepEqual(errors,[]);
    console.log('PASS discovery',width);
    await page.close();
  }
}finally{await browser.close();}
