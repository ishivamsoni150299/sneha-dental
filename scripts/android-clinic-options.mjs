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
    const role='clinic-admin';
    const errors=[],writes=[];
    let fail=false,ready=true,reads=0;
    const videos=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(()=>window.Capacitor={Plugins:{App:{addListener(n,f){if(n==='backButton')window.backPress=f;}}}});
    await page.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url()),p=url.pathname;
      if(url.origin!==origin)return route.abort();
      if(p==='/api/auth/refresh')return route.fulfill({json:{user:{id:'staff',role,email:'staff@example.test',clinicId:role==='clinic-admin'?'clinic':null},accessToken:'fixture',expiresIn:3600}});
      if(p==='/api/clinics/current/settings'&&req.method()==='PATCH'){
        writes.push(req.postDataJSON());
        return route.fulfill({status:writes.length===1?503:200,json:{}});
      }
      if(p==='/api/clinics/current/video-settings'){
        if(req.method()==='GET'){reads++;await new Promise(resolve=>setTimeout(resolve,180));return route.fulfill({status:fail?503:200,json:{enabled:false,providerReady:ready,fee:500}});}
        assert.equal(req.method(),'PUT');videos.push(req.postDataJSON());
        return route.fulfill({status:videos.length===1?503:200,json:{message:'Fixture unavailable'}});
      }
      if(req.method()!=='GET'){errors.push(p);return route.abort();}
      if(p==='/api/clinics/current')return route.fulfill({json:{id:'clinic',clinicId:'clinic',name:'Example Dental',hours:[{days:'Mon – Sat',time:'9:00 AM – 8:00 PM'},{days:'Sun',time:'Closed'}],services:Array.from({length:8},(_,i)=>({name:'Example '+i})),testimonials:[],doctorBio:[],subscriptionPlan:'pro',subscriptionStatus:'active'}});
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
    await page.goto(origin+'/business/clinic/settings?tab=hours');
    if(!process.env.NORMAL_TEXT)await page.addStyleTag({content:'html{font-size:200%!important}'});
    const days=page.locator('input[formcontrolname=days]');
    const times=page.locator('input[formcontrolname=time]');
    await snap('hours',days.first());
    console.log('time',await times.first().boundingBox());
    await button('+ Add Row').press('Enter');
    await page.waitForTimeout(300);
    console.log('new row',Math.round((await days.last().boundingBox()).y),await days.last().evaluate(e=>e===document.activeElement));
    if(check){
      assert.ok(await focused(days.last()));
      for(const el of [days.first(),times.first(),button('Remove row 3'),button('+ Add Row'),button('Save Hours')])await reachable(el);
      await contrast(button('Save Hours'));
      await contrast(button('Remove row 3'));
      await days.last().press('Tab');
      assert.ok(await focused(times.last()));
      await button('Remove row 3').press('Enter');
      await page.waitForFunction(()=>document.activeElement.getAttribute('aria-label')==='Days, row 2');
      await times.first().fill('10 AM – 5 PM');
      await button('Save Hours').press('Enter');
      await page.getByText('Failed to save clinic hours.',{exact:true}).first().waitFor();
      assert.equal(await times.first().inputValue(),'10 AM – 5 PM');
      await button('Save Hours').press('Enter');
      await page.getByText('Clinic hours saved.',{exact:true}).first().waitFor();
      assert.deepEqual(writes,[{hours:[{days:'Mon – Sat',time:'10 AM – 5 PM'},{days:'Sun',time:'Closed'}]},writes[0]]);
    }
    if(width>=768)await page.locator('nav.settings-tab-bar button').filter({hasText:'Services'}).click();
    else await page.locator('#settings-section').selectOption('services');
    const fee=page.locator('#video-fee');
    await snap('video',page.locator('#video-settings-title'));
    await snap('fee',fee);
    const save=button('Save video settings');
    if(check){
      await reachable(fee);
      await reachable(save);
      await contrast(save);
      await contrast(page.locator('#video-fee-help'));
      for(const v of ['-1','100001','1.5']){
        await fee.fill(v);
        await save.press('Enter');
        await page.getByText(/Enter a whole-number fee/).waitFor();
        assert.ok(await focused(fee));
        assert.equal(await fee.getAttribute('aria-invalid'),'true');
      }
      assert.equal(videos.length,0);
      await fee.fill('0');
      await save.press('Enter');
      await page.getByText('Fixture unavailable').first().waitFor();
      assert.equal(await fee.inputValue(),'0');
      await save.press('Enter');
      await page.getByText('Video consultation settings saved.').waitFor();
      assert.deepEqual(videos,[{enabled:false,fee:0},{enabled:false,fee:0}]);
    }
    fail=true;
    await page.reload();
    if(!process.env.NORMAL_TEXT)await page.addStyleTag({content:'html{font-size:200%!important}'});
    await snap('error',page.locator('app-video-settings [role=alert]'));
    if(check){
      assert.equal(await fee.count(),0);
      const retry=button('Try again');
      await reachable(retry);
      const service=page.getByLabel('Service Name',{exact:true}).first();
      await service.fill('Unsaved example');
      const start=reads;
      await retry.press('Enter');
      await page.getByText('Loading video settings…').waitFor();
      await page.waitForFunction(()=>document.activeElement.textContent.trim()==='Try again');
      fail=false;ready=false;
      await retry.press('Enter');
      await fee.waitFor();
      await page.waitForFunction(()=>document.activeElement.id==='video-fee');
      assert.ok(await focused(fee));
      assert.equal(reads,start+2);
      assert.equal(await fee.inputValue(),'500');
      assert.ok(await page.getByRole('checkbox',{name:/Accept video/}).isDisabled());
      assert.equal(await service.inputValue(),'Unsaved example');
      assert.equal(videos.length,2);
      await service.fill('Example 0');
      await page.goto(origin+'/business/clinic/settings?tab=hours');
      await days.first().waitFor();
      await times.first().fill('Draft');
      if(width>=768)await page.locator('nav.settings-tab-bar button').filter({hasText:'Contact'}).click();
      else await page.locator('#settings-section').selectOption('contact');
      await page.getByLabel('Phone Number',{exact:true}).waitFor();
      await page.evaluate(()=>window.backPress({canGoBack:true}));
      await times.first().waitFor();
      assert.equal(await times.first().inputValue(),'Draft');
      await button('Remove row 2').click();
      await days.nth(1).waitFor({state:'detached'});
      await button('Remove row 1').click();
      await days.first().waitFor({state:'detached'});
      assert.equal(await days.count(),0);
      await button('+ Add Row').press('Enter');
      await page.waitForFunction(()=>document.activeElement.getAttribute('aria-label')==='Days, row 1');
      assert.equal(writes.length,2);
    }
    assert.deepEqual(errors,[]);
    console.log('PASS settings',width);
    await page.close();
  }
}finally{await browser.close()}
