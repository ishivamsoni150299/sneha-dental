// Only local APK files and intercepted synthetic records. No changes leave the browser.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {resolve,sep} from 'node:path';
const root=resolve(process.argv[2]||'dist/android');
const origin='https://mydentalplatform.com';
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN});
try {
  for(const width of [320,360,412,844]){
    const page=await browser.newPage({viewport:{width,height:width===844?390:740},isMobile:true,serviceWorkers:'block',reducedMotion:'reduce'});
    page.setDefaultTimeout(20000);
    let role='';
    const errors=[];
    let reads=0,status='expired',refresh=0;
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(()=>window.Capacitor={Plugins:{App:{addListener(n,f){if(n==='backButton')window.backPress=f;}}}});
    await page.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url()),p=url.pathname;
      if(url.origin!==origin)return route.abort();
      if(p==='/api/auth/refresh'&&!role)return route.fulfill({status:401,json:{}});
      if(p==='/api/auth/refresh')return route.fulfill({json:{user:{id:'staff',role,email:'staff@example.test',clinicId:role==='clinic-admin'?'clinic':null},accessToken:'fixture',expiresIn:3600}});
      if(p==='/api/billing/subscriptions/current/refresh'&&req.method()==='POST'){
        refresh++;
        await new Promise(r=>setTimeout(r,400));
        if(refresh===1)return route.fulfill({status:503,json:{detail:'private fixture'}});
        return route.fulfill({json:{plan:'pro',status,payments:[]}});
      }
      if(p==='/api/billing/subscriptions/current'&&req.method()==='GET'){reads++;return route.fulfill({status:status==='error'?503:200,json:{plan:'pro',status,payments:[]}});}
      if(req.method()!=='GET'){errors.push(p);return route.abort();}
      if(p==='/api/clinics/current')reads++;
      if(p==='/api/clinics/current')return route.fulfill({json:{id:'clinic',clinicId:'clinic',name:'Example Dental',phone:'9000000000',addressLine1:'Example Road',city:'Example',hours:[],services:[],testimonials:[],doctorBio:[],subscriptionPlan:'pro',subscriptionStatus:status==='error'?'pending':status}});
      if(p.startsWith('/api/'))return route.fulfill({json:[]});
      const file=resolve(root,req.isNavigationRequest()?'index.html':p.slice(1));
      return file.startsWith(root+sep)&&existsSync(file)?route.fulfill({path:file}):route.abort();
    });
    const check=!process.env.BASELINE;
    async function contrast(el){
      const ratio=await el.evaluate(e=>{
        const luminance=color=>color.match(/[0-9.]+/g).slice(0,3).map(Number).reduce((v,c,i)=>{
          c/=255;
          return v+[0.2126,0.7152,0.0722][i]*(c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4);
        },0);
        let parent=e;
        while(parent.parentElement&&getComputedStyle(parent).backgroundColor==='rgba(0, 0, 0, 0)')parent=parent.parentElement;
        const [lo,hi]=[getComputedStyle(e).color,getComputedStyle(parent).backgroundColor].map(luminance).sort((a,b)=>a-b);
        return (hi+0.05)/(lo+0.05);
      });
      console.log('Contrast',ratio.toFixed(2));
      assert.ok(ratio>=4.5);
    }
    const focused=el=>el.evaluate(e=>document.activeElement===e);
    async function reachable(el){
      const r=await el.boundingBox();
      assert.ok(r.x>=0&&r.x+r.width<=width+1&&r.height>=44,JSON.stringify(r));
    }
    const button=name=>page.getByRole('button',{name,exact:true});
    async function snap(label,elem){
      await elem.waitFor();
      await elem.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));
      await page.waitForTimeout(250);
      const rect=await elem.boundingBox();
      console.log(width,label,Math.round(rect.x),Math.round(rect.width),Math.round(rect.height),await page.evaluate(()=>document.documentElement.scrollWidth));
      if(check){
        assert.ok(rect.x>=0&&rect.x+rect.width<=width+1);
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      }
      if(process.env.SHOTS)await page.screenshot({path:process.env.SHOTS+'-'+width+'-'+label+'.png'});
    }
    async function visit(path){
      await page.goto(origin+path);
      if(!process.env.NORMAL_TEXT)await page.addStyleTag({content:'html{font-size:200%!important}'});
    }
    for(const path of ['forgot-password','reset-password']){
      await visit('/business/'+path+'?token=fixture-secret&email=example%40example.test');
      const reset=button('Reset password');
      await reset.waitFor();
      assert.equal(new URL(page.url()).pathname,'/account/recovery');
      await reset.press('Enter');
      await page.waitForTimeout(300);
      console.log(width,path,'focused',await page.evaluate(()=>document.activeElement.tagName),'query',!!new URL(page.url()).search);
      if(check){
        assert.ok(await focused(page.locator('input[formcontrolname=email]')));
        assert.ok(!new URL(page.url()).search);
      }
      if(path==='reset-password'&&process.env.SHOTS)await page.screenshot({path:process.env.SHOTS+'-'+width+'-form.png'});
      await page.locator('app-account-recovery summary').press('Enter');
      await page.evaluate(()=>window.backPress({canGoBack:true}));
      assert.ok(await focused(page.locator('app-account-recovery summary')));
    }
    role='clinic-admin';
    await visit('/business/clinic/dashboard');
    const verify=button('Check payment status');
    await verify.waitFor();
    await page.waitForTimeout(400);
    assert.equal(new URL(page.url()).pathname,'/business/clinic/expired');
    const basic=button('Reactivate with Basic');
    const pro=button('Reactivate with Pro');
    console.log(width,'check y',Math.round((await verify.boundingBox()).y));
    if(process.env.SHOTS)await page.screenshot({path:process.env.SHOTS+'-'+width+'-top.png'});
    await snap('basic',basic);
    await snap('pro',pro);
    await snap('check',verify);
    console.log('label',await page.locator('app-billing-status [role=status]').innerText());
    if(check){
      await reachable(verify);
      await reachable(basic);
      await reachable(pro);
      await reachable(button('Sign out'));
      await contrast(verify);
      await contrast(basic);
      await contrast(pro);
      assert.match(await page.locator('main').innerText(),/₹999\/month/);
      assert.match(await page.locator('main').innerText(),/₹2,499\/month/);
      assert.match(await page.locator('app-billing-status [role=status]').innerText(),/Subscription expired/);
    }
    await verify.press('Enter');
    if(check)await button('Checking…').waitFor();
    const error=page.locator('app-billing-status [role=alert]');
    await error.waitFor();
    await page.waitForTimeout(250);
    if(process.env.SHOTS)await page.screenshot({path:process.env.SHOTS+'-'+width+'-failed.png'});
    if(check){
      assert.ok(await focused(error));
      assert.match(await error.innerText(),/Status unavailable/);
      assert.equal(await page.locator('app-billing-status [role=status]').count(),0);
      await contrast(error);
      status='cancelled';
      await verify.press('Enter');
      const result=page.locator('app-billing-status [role=status]').filter({hasText:'Subscription cancelled'});
      await result.waitFor();
      await page.waitForFunction(()=>document.activeElement?.getAttribute('role')==='status');
      assert.equal(new URL(page.url()).pathname,'/business/clinic/expired');
      assert.equal(refresh,2);
      status='active';
      await verify.press('Enter');
      await page.waitForURL(u=>u.pathname==='/business/clinic/dashboard');
      assert.equal(refresh,3);
      role='patient';
      const before=reads;
      await visit('/business/clinic/expired');
      await page.waitForURL(u=>u.pathname!=='/business/clinic/expired');
      assert.equal(reads,before);
      assert.equal(refresh,3);
    }
    assert.deepEqual(errors,[]);
    console.log('PASS renewal',width);
    await page.close();
  }
}finally{await browser.close()}
