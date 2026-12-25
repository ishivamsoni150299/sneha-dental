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
    let role='clinic-admin';
    const errors=[],writes=[];
    let reads=0,status='active';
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
      if(p==='/api/billing/subscriptions/current'&&req.method()==='GET'){reads++;return route.fulfill({status:status==='error'?503:200,json:{plan:'pro',status,payments:[]}});}
      if(req.method()!=='GET'){errors.push(p);return route.abort();}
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
    await page.goto(origin+'/business/clinic/settings?tab=contact');
    if(!process.env.NORMAL_TEXT)await page.addStyleTag({content:'html{font-size:200%!important}'});
    const phone=page.getByLabel('Phone Number',{exact:true});
    const save=button('Save Contact Details');
    await snap('contact',phone);
    await phone.fill('12');
    await save.press('Enter');
    await page.waitForTimeout(300);
    console.log('invalid',await focused(phone),Math.round((await phone.boundingBox()).y));
    await snap('invalid',phone);
    if(check){
      assert.ok(await focused(phone));
      assert.equal(await phone.getAttribute('aria-describedby'),'contact-phone-error');
      await contrast(page.locator('#contact-phone-error'));
      await contrast(save);
      await reachable(phone);
      await reachable(save);
      assert.equal(writes.length,0);
      await phone.fill('9000000001');
      await page.locator('#contact-phone-error').waitFor({state:'detached'});
      await save.press('Enter');
      await page.getByText('Failed to save contact details.',{exact:true}).first().waitFor();
      assert.equal(await phone.inputValue(),'9000000001');
      await save.press('Enter');
      await page.getByText('Contact details saved.',{exact:true}).first().waitFor();
      assert.equal(writes.length,2);
      assert.deepEqual(writes[1],writes[0]);
      assert.equal(writes[1].phone,'9000000001');
    }else await phone.fill('9000000000');
    const tab=async(value,label)=>{
      if(width>=768)await page.locator('nav.settings-tab-bar button').filter({hasText:label}).click();
      else await page.locator('#settings-section').selectOption(value);
    };
    await tab('subscription','Plan');
    const prices=page.locator('app-billing-status + div p.text-2xl');
    await prices.last().waitFor();
    console.log('prices',await prices.allTextContents());
    await snap('plan',prices.last());
    await snap('billing',page.locator('app-billing-status button'));
    assert.deepEqual((await prices.allTextContents()).map(t=>t.trim()),['₹0forever','₹999/month','₹2,499/month']);
    if(check){
      for(const price of await prices.all()){
        assert.ok(await price.evaluate(e=>e.scrollWidth<=e.clientWidth+1&&e.clientHeight<=parseFloat(getComputedStyle(e).lineHeight)+1));
        await contrast(price);
      }
      await page.getByText(/Paid plans renew monthly/).waitFor();
      await reachable(page.locator('app-billing-status button'));
      await page.getByText('Your paid plan is active.').waitFor();
      await button('Switch to Basic - ₹999/month').waitFor();
    }
    await tab('services','Services');
    await snap('mili',page.locator('#video-settings-title'));
    console.log('launcher',await page.locator('.mili-launcher').boundingBox());
    if(check){
      assert.equal(await page.locator('.mili-launcher').isVisible(),false);
      const toggle=page.getByLabel('Open account menu');
      await toggle.press('Enter');
      const link=page.locator('.clinic-account-sheet').getByRole('link',{name:'Mili home'});
      await link.waitFor();
      await reachable(link);
      await page.evaluate(()=>window.backPress({canGoBack:true}));
      await link.waitFor({state:'hidden'});
      assert.ok(await focused(toggle));
      if(width<768)await toggle.press('Enter');
      const entry=width>=768?page.locator('.clinic-mili'):link;
      await reachable(entry);
      await contrast(entry);
      await entry.focus();
      if(process.env.SHOTS)await snap('entry',entry);
      await entry.press('Enter');
      await page.waitForURL(u=>u.pathname==='/mili');
      await page.locator('#mili-title').waitFor();
      await page.evaluate(()=>window.backPress({canGoBack:true}));
      await page.waitForURL(u=>u.searchParams.get('tab')==='services');
      if(width===360){
        await page.locator('#video-settings-title').waitFor();
        status='pending';
        await page.goto(origin+'/business/clinic/settings?tab=subscription');
        await page.getByText('Pro pending payment',{exact:true}).waitFor();
        await page.getByText(/Payment or renewal is awaiting confirmation/).waitFor();
        await page.getByRole('button',{name:'Complete Pro - ₹2,499/month'}).first().waitFor();
        status='error';
        await page.reload();
        await page.locator('app-billing-status [role=alert]').waitFor();
        role='patient';
        const before=reads;
        await page.goto(origin+'/business/clinic/settings?tab=subscription');
        await page.waitForURL(u=>u.pathname!=='/business/clinic/settings');
        assert.equal(reads,before);
      }
    }
    assert.deepEqual(errors,[]);
    console.log('PASS contact',width);
    await page.close();
  }
}finally{await browser.close()}
