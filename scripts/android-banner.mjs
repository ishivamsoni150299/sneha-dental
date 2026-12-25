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
    const page = await browser.newPage({ viewport: {width,height:width===740?360:740}, hasTouch:true,isMobile:true, serviceWorkers:'block', reducedMotion:'reduce' });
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

    await page.goto(origin);
    await page.locator('#dentist-locality').waitFor();
    const banner=page.locator('.care-banner');
    const shot=async label=>{
      await page.waitForTimeout(300);
      await page.screenshot({path:process.env.SHOTS+'-'+width+'-'+label+'.png'});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    };
    const tab=page.getByRole('button',{name:'Video consultation',exact:true});
    await shot('clinic');
    const y=(await tab.boundingBox()).y;
    await tab.click();
    await page.locator('.video-options a').first().waitFor();
    await shot('video');
    console.log(width,y,(await tab.boundingBox()).y,(await page.locator('.video-identity').first().boundingBox()).y,(await page.locator('.video-options a').first().boundingBox()).y);
    if(!process.env.BASELINE){
      assert.ok(Math.abs(y-(await tab.boundingBox()).y)<2);
      const next=banner.getByRole('button');
      assert.ok((await next.boundingBox()).height>=48);
      await next.focus();
      await page.keyboard.press('ArrowRight');
      await banner.getByText('Check your camera and mic').waitFor();
      await page.keyboard.press('ArrowLeft');
      const box=await banner.boundingBox();
      const cdp=await page.context().newCDPSession(page);
      for(const [type,x] of [['touchStart',180],['touchMove',88],['touchEnd',0]]){
        await cdp.send('Input.dispatchTouchEvent',{type,touchPoints:x?[{x,y:box.y+24}]:[]});
      }
      await banner.getByText('Check your camera and mic').waitFor();
      await shot('swipe');
      await next.click();
      await banner.getByText('Join from Visits').waitFor();
      assert.equal(await tab.getAttribute('aria-pressed'),'true');
    }
    await page.addStyleTag({content:'html{font-size:200%!important}'});
    await shot('large');
    const largeY=await tab.evaluate(el=>el.getBoundingClientRect().top+scrollY);
    await page.getByRole('button',{name:'In-clinic visit',exact:true}).click();
    await shot('large-clinic');
    if(!process.env.BASELINE) assert.ok(Math.abs(largeY-await tab.evaluate(el=>el.getBoundingClientRect().top+scrollY))<3);
    if(!process.env.BASELINE){
      await page.locator("#dentist-search").fill("Tara");
      await tab.click();
      await banner.getByRole("button").click();
      assert.equal(await page.locator("#dentist-search").inputValue(),"Tara");
      assert.equal(await banner.locator(".care-tips > .active").evaluate(el=>getComputedStyle(el).animationName),"none");
    }
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('PASS banner',width);
  }
} finally {await browser.close();}
