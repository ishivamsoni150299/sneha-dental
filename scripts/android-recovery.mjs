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
    const errors=[],writes=[];
    let reads=0,status='active',resetStatus=400,attempts=0,generated=0;
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(()=>window.Capacitor={Plugins:{App:{addListener(n,f){if(n==='backButton')window.backPress=f;}}}});
    await page.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url()),p=url.pathname;
      if(url.origin!==origin)return route.abort();
      if(p==='/api/auth/refresh'&&!role)return route.fulfill({status:401,json:{}});
      if(p==='/api/auth/password-reset/complete'&&req.method()==='POST'){attempts++;await new Promise(r=>setTimeout(r,350));return route.fulfill({status:resetStatus,json:{detail:'Synthetic private server detail '+resetStatus}});}
      if(p==='/api/auth/recovery-code'&&role==='patient'){generated++;return route.fulfill({json:{recoveryCode:'SYNTHETIC-FIXTURE-ONLY'}});}
      if(p==='/api/auth/logout')return route.fulfill({json:{}});
      if(p==='/api/auth/refresh')return route.fulfill({json:{user:{id:'staff',role,email:'staff@example.test',clinicId:role==='clinic-admin'?'clinic':null},accessToken:'fixture',expiresIn:3600}});
      if(p==='/api/clinics/current/settings'&&req.method()==='PATCH'){
        writes.push(req.postDataJSON());
        await new Promise(r=>setTimeout(r,400));
        return route.fulfill({status:writes.length===1?503:200,json:{}});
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
    await visit('/account/recovery');
    const email=page.locator('input[formcontrolname=email]');
    const code=page.locator('input[formcontrolname=code]');
    const password=page.locator('input[formcontrolname=password]');
    const confirm=page.locator('input[formcontrolname=confirm]');
    const reset=button('Reset password');
    await email.waitFor();
    await page.evaluate(()=>scrollTo(0,0));
    await page.waitForTimeout(300);
    console.log(width,'email',Math.round((await email.boundingBox()).y),'reset',Math.round((await reset.boundingBox()).y));
    if(process.env.SHOTS)await page.screenshot({path:process.env.SHOTS+'-'+width+'-start.png'});
    await snap('reset',reset);
    await email.fill('fixture@example.test');
    await code.fill('synthetic');
    await password.fill('Synthetic-Example-42');
    await confirm.fill('Synthetic-Example-42');
    await reset.press('Enter');
    const alert=page.locator('app-account-recovery [role=alert]').first();
    await alert.waitFor();
    console.log('raw detail', (await alert.innerText()).includes('Synthetic private'));
    if(check){
      const neutral=await alert.innerText();
      assert.ok(!neutral.includes('Synthetic private'));
      await reachable(reset);
      await contrast(reset);
      await email.fill('other@example.test');
      for(const item of [code,password,confirm])assert.equal(await item.inputValue(),'');
      await code.fill('synthetic');
      await password.fill('Synthetic-Example-42');
      await confirm.fill('Synthetic-Example-42');
      for(const next of [404,429,200]){
        resetStatus=next;
        await reset.press('Enter');
        await page.waitForFunction(()=>document.querySelector('app-account-recovery form button:disabled'));
        if(next===200)break;
        await alert.waitFor();
        if(next===404)assert.equal(await alert.innerText(),neutral);
        else assert.match(await alert.innerText(),/Too many attempts/);
        assert.ok(await focused(alert));
      }
      await page.getByText('Password updated',{exact:true}).waitFor();
      assert.equal(attempts,4);
      assert.equal(await code.count(),0);
      await visit('/account/recovery');
      await email.waitFor();
      assert.equal(await email.inputValue(),'');
      const summary=page.locator('app-account-recovery summary');
      await summary.press('Enter');
      await page.evaluate(()=>window.backPress({canGoBack:true}));
      assert.ok(await focused(summary));
      assert.equal(await page.locator('app-account-recovery details[open]').count(),0);
    }
    role='patient';
    await visit('/account/recovery');
    const generate=button('Generate recovery code');
    await snap('signed',generate);
    if(check){
      await reachable(generate);
      await password.fill('Synthetic-Example-42');
      await generate.press('Enter');
      const result=page.getByLabel('Recovery code',{exact:true});
      await result.waitFor();
      assert.equal(await result.inputValue(),'SYNTHETIC-FIXTURE-ONLY');
      assert.equal(await generate.count(),0);
      assert.equal(generated,1);
      await button('Close code').press('Enter');
      await generate.waitFor();
      assert.equal(await password.inputValue(),'');
      assert.equal(await result.count(),0);
      assert.ok(await page.evaluate(()=>![location.href,JSON.stringify(localStorage),JSON.stringify(sessionStorage)].some(x=>x.includes('SYNTHETIC-FIXTURE-ONLY'))));
      const count=reads;
      await page.goto(origin+'/business/clinic/settings?tab=social');
      await page.waitForURL(u=>u.pathname!=='/business/clinic/settings');
      assert.equal(reads,count);
    }
    role='clinic-admin';
    await visit('/business/clinic/settings?tab=social');
    const facebook=page.locator('#settings-facebook');
    const save=button('Save Links & Analytics');
    await facebook.fill('bad url');
    await save.press('Enter');
    await page.locator('#settings-facebook-error').waitFor();
    await snap('social',facebook);
    await snap('save',save);
    if(check){
      await reachable(facebook);
      await reachable(save);
      await contrast(save);
      await contrast(page.locator('#settings-facebook-error'));
      for(const bad of ['ftp://example.test/path','https://user:pass@example.test/']){
        await facebook.fill(bad);
        await save.press('Enter');
        await page.locator('#settings-facebook-error').waitFor();
      }
      await facebook.fill('https://example.test/clinic');
      const ga=page.locator('#settings-ga4');
      await ga.fill('invalid');
      await save.press('Enter');
      await page.locator('#settings-ga4-help[role=alert]').waitFor();
      assert.equal(writes.length,0);
      await ga.fill('G-EXAMPLE');
      await page.locator('#settings-linkedin').fill('http://example.test/profile');
      if(width>=768)await page.locator('nav.settings-tab-bar button').filter({hasText:'Contact'}).click();
      else await page.locator('#settings-section').selectOption('contact');
      await page.getByLabel('Phone Number',{exact:true}).waitFor();
      await page.evaluate(()=>window.backPress({canGoBack:true}));
      await facebook.waitFor();
      assert.equal(await facebook.inputValue(),'https://example.test/clinic');
      await save.press('Enter');
      await page.waitForFunction(()=>document.querySelector('#settings-facebook')?.readOnly);
      await page.getByText(/Your edits are still here/).waitFor();
      assert.equal(await ga.inputValue(),'G-EXAMPLE');
      await save.press('Enter');
      await page.getByText('Social links and analytics saved.',{exact:true}).first().waitFor();
      assert.equal(writes.length,2);
      assert.deepEqual(writes[0],writes[1]);
      assert.deepEqual(writes[0].social,{facebook:'https://example.test/clinic',linkedin:'http://example.test/profile'});
    }
    assert.deepEqual(errors,[]);
    console.log('PASS recovery',width);
    await page.close();
  }
}finally{await browser.close()}
