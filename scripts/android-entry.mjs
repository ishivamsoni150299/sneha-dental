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
    let signed=false;
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
      window.Capacitor = {Plugins:{App:{
        addListener(name, listener) { if (name === 'backButton') window.backPress = listener; },
        minimizeApp() { window.minimized = true; }
      }}};
    });
    await page.route('**/*',route=>{
      const req=route.request();
      const url=new URL(req.url()), path=url.pathname;
      if(url.origin!==origin)return route.abort();
      if(path==='/api/auth/refresh')return route.fulfill(signed ? {json:{user:{id:'demo',role:'patient'},accessToken:'fixture',expiresIn:3600}} : {status:401,json:{}});
      if(req.method()!=='GET'){ errors.push(path); return route.abort(); }
      if(path.startsWith('/api/'))return route.fulfill({json:path==='/api/v1/providers'?{providers:[],totalCount:0}:[]});
      const file=resolve(root,req.isNavigationRequest()?'index.html':path.slice(1));
      return file.startsWith(root+sep)&&existsSync(file)?route.fulfill({path:file}):route.abort();
    });
    const shot=async label=>{
      await page.evaluate(()=>document.fonts.ready);
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
      if(process.env.SHOTS)await page.screenshot({path:process.env.SHOTS+'-'+width+'-'+label+'.png'});
    };
    if(process.env.LAUNCH){
      await page.addInitScript(()=>Object.defineProperty(navigator,'onLine',{get:()=>!!window.connected}));
      const ready=Promise.withResolvers();
      await page.route('**/main-*.js',async route=>{
        await ready.promise;
        return route.fallback();
      });
      await page.goto(origin,{waitUntil:'commit'});
      await page.locator('#app-splash img').waitFor();
      await page.waitForFunction(()=>document.querySelector('#app-splash img')?.naturalWidth);
      await shot('splash');
      const moving=await page.locator('#app-splash > div').evaluate(el=>el.getAnimations().some(a=>a.playState==='running'));
      assert.equal(moving,false);
      ready.resolve();
      await page.getByText('Waiting for a connection',{exact:true}).waitFor();
      await shot('offline');
      await page.locator('#dentist-locality').fill('Example City');
      await page.evaluate(()=>{window.connected=true;window.dispatchEvent(new Event('online'));});
      await page.getByText('Waiting for a connection',{exact:true}).waitFor({state:'hidden'});
      assert.equal(await page.locator('#dentist-locality').inputValue(),'Example City');
      await page.locator('#app-offline').waitFor({state:'hidden'});
      assert.deepEqual(errors,[]);
      console.log('PASS launch',width);
      await page.close();
      continue;
    }
    await page.goto(origin);
    await page.locator('#dentist-search').waitFor();
    const menu=page.getByRole('button',{name:'Open navigation menu'});
    await shot('home');
    for(const [area,label] of [['professional','For dentists'],['business','For clinics']]){
      await menu.press('Enter');
      const sheet=page.locator('#platform-mobile-menu');
      await sheet.waitFor();
      await shot('menu');
      const staff=area==='professional'?'Sign in as a dentist':'Sign in to a clinic';
      const expected=area==='professional'?'/professional/workspace':'/business/clinic/dashboard';
      const direct=sheet.getByRole('link',{name:staff,exact:true});
      if(!process.env.BASELINE){
        const bounds=await direct.boundingBox();
        assert.ok(bounds.height>=48 && bounds.y>=0 && bounds.y+bounds.height<=page.viewportSize().height);
        assert.ok(await sheet.locator('a').evaluateAll(links=>links.every(link=>link.getBoundingClientRect().height>=48)));
        const register=sheet.getByRole('link',{name:area==='professional'?'Join as a dentist':'Register a clinic',exact:true});
        const signup=new URL(await register.evaluate(a=>a.href));
        assert.equal(signup.searchParams.get('type'),area==='professional'?'dentist':'clinic');
        assert.equal(signup.searchParams.get('mode'),'signup');
        assert.equal(new URL(await direct.evaluate(a=>a.href)).searchParams.get('returnUrl'),expected);
        await direct.press('Enter');
        await page.locator('app-login').waitFor();
        assert.equal(new URL(page.url()).searchParams.get('returnUrl'),expected);
        await page.getByLabel('Email address').focus();
        await page.evaluate(()=>document.documentElement.toggleAttribute('data-ime',true));
        await page.locator('.patient-tab-bar').waitFor({state:'hidden'});
        await page.evaluate(()=>document.documentElement.removeAttribute('data-ime'));
        await page.evaluate(()=>window.backPress({canGoBack:true}));
        await page.locator('#dentist-search').waitFor();
        await menu.press('Enter');
        await sheet.waitFor();
        await page.evaluate(()=>document.documentElement.style.fontSize='200%');
        await direct.focus();
        await shot('menu-'+area+'-large');
        assert.ok(await sheet.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
        await page.evaluate(()=>document.documentElement.style.fontSize='');
      }
      await sheet.getByRole('link',{name:label,exact:true}).click();
      const entry=page.locator('app-professional-entry');
      await entry.waitFor();
      const sign=entry.getByRole('link',{name:'Sign in to your workspace'});
      await shot(area);
      console.log(width,area,await sign.boundingBox());
      await page.evaluate(()=>document.documentElement.style.fontSize='200%');
      await shot(area+'-large');
      if(!process.env.BASELINE)assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      await page.evaluate(()=>document.documentElement.style.fontSize='');
      if(process.env.BASELINE)await page.goBack();
      else {
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
        assert.equal(new URL(await sign.evaluate(a=>a.href)).searchParams.get('returnUrl'),expected);
        assert.ok((await sign.boundingBox()).height>=48);
        await page.locator('[data-screen-back]').press('Enter');
      }
      await page.locator('#dentist-search').waitFor();
    }
    signed=true;
    await page.reload();
    await page.locator('#dentist-search').waitFor();
    await menu.click();
    const signedSheet=page.locator('#platform-mobile-menu');
    await signedSheet.getByRole('link',{name:'Account security'}).waitFor();
    assert.equal(await signedSheet.locator('.team-links a[href*="returnUrl"]').count(),0);
    await page.evaluate(()=>window.backPress({canGoBack:true}));
    await signedSheet.waitFor({state:'detached'});
    assert.deepEqual(errors,[]);
    console.log('PASS entry',width);
    await page.close();
  }
} finally {await browser.close();}
