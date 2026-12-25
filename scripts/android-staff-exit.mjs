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
    const baseline=!!process.env.BASELINE;
    const shot=async label=>{
      await page.evaluate(()=>document.fonts.ready);
      if(process.env.SHOTS)await page.screenshot({path:process.env.SHOTS+'-'+width+'-'+label+'.png'});
    };
    let role='platform-admin', owner='First', mode='offline', refresh=0,logout=0,queue=0;
    await page.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url()),p=url.pathname;
      if(url.origin!==origin)return route.abort();
      if(p==='/api/auth/refresh'){
        refresh++;
        return route.fulfill(role?{json:{user:{id:owner,role,email:owner+'@example.test',clinicId:role==='clinic-admin'?owner:null},accessToken:'test',expiresIn:3600}}:{status:401,json:{}});
      }
      if(p==='/api/auth/logout'&&req.method()==='POST'){
        logout++;
        if(mode==='offline')return route.abort();
        if(mode==='error')return route.fulfill({status:503,json:{}});
        role=null;
        return mode==='lost'?route.abort():route.fulfill({status:204});
      }
      if(p==='/api/auth/login' && !role && mode==='success'){
        owner='Second'; role='clinic-admin';
        return route.fulfill({json:{user:{id:owner,role,email:'second@example.test',clinicId:owner},accessToken:'second',expiresIn:3600}});
      }
      if(req.method()!=='GET'){errors.push(p);return route.abort();}
      if(p==='/api/admin/providers/pending'){
        queue++;
        return route.fulfill({json:Array.from({length:6},(_,i)=>({id:'test'+i,full_name:owner+' Example '+i,
          qualification:'BDS',registration_number:'Fixture '+i,registration_council:'Example Council',
          biography:'Synthetic description. '.repeat(8),locations:'Sample location',updated_at:'2026-01-01T00:00:00Z'}))});
      }
      if(p==='/api/clinics/current')return route.fulfill({json:{id:owner,clinicId:owner,name:owner+' Clinic',plan:'free',subscriptionStatus:'active'}});
      if(p.startsWith('/api/'))return route.fulfill({json:[]});
      const file=resolve(root,req.isNavigationRequest()?'index.html':p.slice(1));
      return file.startsWith(root+sep)&&existsSync(file)?route.fulfill({path:file}):route.abort();
    });
    const url=origin+'/business/dentists/verification';
    await page.goto(url);
    const list=page.locator('app-dentist-verification');
    await list.getByText('First Example 0',{exact:true}).first().waitFor();
    await shot('queue');
    console.log(width,'second y',(await list.getByText('First Example 1',{exact:true}).first().boundingBox()).y);
    await page.evaluate(()=>document.documentElement.style.fontSize='200%');
    await shot('large');
    await page.evaluate(()=>document.documentElement.style.fontSize='');
    if(baseline){
      await page.locator('#reason-test0').fill('Synthetic private draft');
      await page.getByRole('button',{name:'Sign out'}).click();
      await page.waitForTimeout(500);
      console.log(width,'offline',logout,await list.isVisible(),await page.locator('#reason-test0').count(),errors.length);
      await shot('offline');
      await page.reload();
      await list.waitFor();
      console.log(width,'restored',queue);
    }
    if(!baseline){
      const first=list.locator('summary').first();
      const reason=page.locator('#reason-test0');
      const back=()=>page.evaluate(()=>window.backPress({canGoBack:true}));
      await first.press('Enter');
      assert.ok(await reason.isVisible());
      await page.getByRole('button',{name:'Reject',exact:true}).first().press('Enter');
      assert.ok(await reason.evaluate(el=>document.activeElement===el));
      await reason.fill('Synthetic private draft');
      await back();
      assert.ok(await first.evaluate(el=>document.activeElement===el && !el.parentElement.open));
      await first.press('Enter');
      assert.equal(await reason.inputValue(),'Synthetic private draft');
      await page.getByRole('button',{name:'Sign out'}).click();
      const retry=page.getByRole('button',{name:'Retry sign-out'});
      await retry.waitFor();
      assert.equal(await list.count(),0);
      await shot('offline');
      const before=refresh;
      await back();
      assert.ok(await page.evaluate(()=>window.minimized));
      await page.reload();
      await retry.waitFor();
      assert.equal(refresh,before);
      assert.equal(queue,1);
      assert.ok(await page.evaluate(()=>localStorage.getItem('mdp.staff-logout-pending')==='1' &&
        !JSON.stringify([localStorage,sessionStorage]).includes('Synthetic private draft')));
      for(mode of ['error','lost']){
        const count=logout;
        await retry.press('Enter');
        await page.waitForTimeout(300);
        await retry.waitFor();
        assert.equal(logout,count+1);
        assert.equal(refresh,before);
      }
      mode='success';
      await retry.click();
      await page.locator('app-login').waitFor();
      assert.equal(logout,4);
      assert.equal(await page.evaluate(()=>localStorage.getItem('mdp.staff-logout-pending')),'0');
      await page.getByLabel('Email address').fill('second@example.test');
      await page.getByLabel('Password',{exact:true}).fill('fixture-only');
      await page.getByRole('button',{name:'Sign in',exact:true}).press('Enter');
      await page.locator('app-clinic-workspace').waitFor();
      assert.doesNotMatch(await page.locator('body').innerText(),/First Example|Synthetic private draft/);
      await page.goto(url);
      await page.waitForTimeout(450);
      assert.equal(await list.count(),0);
      assert.equal(queue,1);
      assert.deepEqual(errors,[]);
      console.log('PASS staff-exit',width);
    }
    await page.close();
  }
}finally{await browser.close();}
