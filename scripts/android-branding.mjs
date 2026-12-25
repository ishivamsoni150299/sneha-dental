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
    let reads=0,status='active',plan='pro';
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(()=>window.Capacitor={Plugins:{App:{addListener(n,f){if(n==='backButton')window.backPress=f;}}}});
    await page.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url()),p=url.pathname;
      if(url.origin!==origin)return route.abort();
      if(p==='/api/auth/refresh')return route.fulfill({json:{user:{id:'staff',role,email:'staff@example.test',clinicId:role==='clinic-admin'?'clinic':null},accessToken:'fixture',expiresIn:3600}});
      if(p==='/api/clinics/current/settings'&&req.method()==='PATCH'){
        writes.push(req.postDataJSON());
        await new Promise(resolve=>setTimeout(resolve,400));
        return route.fulfill({status:writes.length%2===1?503:200,json:{}});
      }
      if(p==='/api/billing/subscriptions/current'&&req.method()==='GET'){reads++;return route.fulfill({status:status==='error'?503:200,json:{plan:'pro',status,payments:[]}});}
      if(req.method()!=='GET'){errors.push(p);return route.abort();}
      if(p==='/api/clinics/current')return route.fulfill({json:{id:'clinic',clinicId:'clinic',name:'Example Dental',phone:'9000000000',addressLine1:'Example Road',city:'Example',hours:[],services:[],testimonials:Array.from({length:4},(_,i)=>({name:'Example '+i,rating:3,review:'Synthetic sample'})),doctorBio:[],subscriptionPlan:plan,subscriptionStatus:status==='error'?'pending':status}});
      if(p==='/api/providers/me')return route.fulfill({json:{verificationStatus:'verified',locations:[{id:'test',name:'Fixture',city:'Example',status:'active',schedule:{}}]}});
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
    await page.goto(origin+'/business/clinic/settings?tab=logo');
    if(!process.env.NORMAL_TEXT)await page.addStyleTag({content:'html{font-size:200%!important}'});
    const tab=async(value,label)=>{
      if(width>=768)await page.locator('nav.settings-tab-bar button').filter({hasText:label}).click();
      else await page.locator('#settings-section').selectOption(value);
    };
    const file=page.locator('input[type=file]');
    const logo=page.getByRole('heading',{name:'Clinic Logo'});
    await logo.waitFor();
    await snap('logo',page.locator('label:has(input[type=file])'));
    await file.setInputFiles({name:'sample.txt',mimeType:'text/plain',buffer:Buffer.from('sample')});
    await snap('invalid',page.getByText(/Use PNG/));
    if(check){
      const input=page.getByLabel('Choose logo',{exact:true});
      await input.focus();
      const alert=page.locator('#logo-error');
      await contrast(alert);
      assert.ok(await focused(input));
      await input.setInputFiles({name:'broken.png',mimeType:'image/png',buffer:Buffer.from('broken')});
      await alert.getByText(/Could not read/).waitFor();
      if(width===320){
        await input.setInputFiles({name:'oversize.png',mimeType:'image/png',buffer:Buffer.alloc(5*1024*1024+1)});
        await alert.getByText(/File too large/).waitFor();
      }
      assert.equal(writes.length,0);
      const png=await page.evaluate(()=>{
        const canvas=document.createElement('canvas');
        const ctx=canvas.getContext('2d');
        ctx.fillStyle='#1e56dc';ctx.fillRect(0,0,300,150);
        return canvas.toDataURL().split(',')[1];
      });
      const sample={name:'fixture.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')};
      const chooser=page.waitForEvent('filechooser');
      await input.press('Enter');
      await (await chooser).setFiles(sample);
      const save=button('Save & go live');
      await save.waitFor();
      await reachable(save);
      await contrast(save);
      await button('Cancel').press('Enter');
      await input.waitFor({state:'attached'});
      await page.waitForFunction(()=>document.activeElement.type==='file');
      await input.setInputFiles(sample);
      await save.waitFor();
      assert.equal(writes.length,0);
      await save.press('Enter');
      await page.waitForFunction(()=>document.querySelector('.brand-logo button:disabled'));
      assert.ok(await button('Cancel').isDisabled());
      await alert.getByText(/ready to retry/).waitFor();
      await snap('retry',save);
      await save.press('Enter');
      await page.getByText(/Logo saved - now live/).first().waitFor();
      assert.equal(writes.length,2);
      assert.deepEqual(writes[1],writes[0]);
      assert.ok(writes[1].logoDataUrl.startsWith('data:image/png;base64,'));
    }
    await tab('theme','Theme');
    const options=page.locator('button:has-text("Book Now")');
    await snap('theme',options.first());
    if(check){
      const choice=options.nth(1);
      await choice.press('Enter');
      await page.waitForFunction(()=>document.querySelectorAll('.brand-theme button[aria-pressed]')[1]?.getAttribute('aria-pressed')==='true');
      assert.equal(await choice.getAttribute('aria-pressed'),'true');
      const save=button('Save Theme');
      await save.press('Enter');
      await page.waitForFunction(()=>document.querySelector('.brand-theme button[aria-pressed]:disabled'));
      await page.getByText('Failed to save theme.',{exact:true}).first().waitFor();
      assert.equal(await choice.getAttribute('aria-pressed'),'true');
      await save.press('Enter');
      await page.getByText('Theme saved.',{exact:true}).first().waitFor();
      assert.equal(writes.length,4);
      assert.deepEqual(writes[3],writes[2]);
    }
    await tab('testimonials','Testimonials');
    const star=button('Rate 5 stars').first();
    await snap('stars',star);
    const names=page.getByLabel('Patient Name',{exact:true});
    await button('+ Add Review').press('Enter');
    await page.waitForTimeout(350);
    console.log('added',Math.round((await names.last().boundingBox()).y),await focused(names.last()));
    if(check){
      assert.ok(await focused(names.last()));
      for(const rating of await page.locator('.brand-stars').last().getByRole('button').all())await reachable(rating);
      const save=button('Save Testimonials');
      await save.press('Enter');
      await page.getByText('Name is required').first().waitFor();
      assert.equal(writes.length,4);
      await names.last().fill('Fixture');
      await page.getByLabel('Review Text',{exact:true}).last().fill('Synthetic text');
      const fourth=button('Rate 4 stars').last();
      await fourth.press('Enter');
      await page.waitForFunction(()=>Array.from(document.querySelectorAll('.brand-stars')).at(-1)?.querySelector('button:nth-child(4)')?.getAttribute('aria-pressed')==='true');
      assert.equal(await fourth.getAttribute('aria-pressed'),'true');
      await tab('social','Social');
      await page.waitForURL(u=>u.searchParams.get('tab')==='social');
      await page.evaluate(()=>window.backPress({canGoBack:true}));
      await names.last().waitFor();
      assert.equal(await names.last().inputValue(),'Fixture');
      await save.press('Enter');
      await page.waitForFunction(()=>document.querySelector('.brand-reviews fieldset:disabled'));
      await page.getByText('Failed to save testimonials.',{exact:true}).first().waitFor();
      assert.equal(await names.last().inputValue(),'Fixture');
      await save.press('Enter');
      await page.getByText('Testimonials saved.',{exact:true}).first().waitFor();
      assert.equal(writes.length,6);
      assert.deepEqual(writes[5],writes[4]);
      assert.equal(writes[5].testimonials.at(-1).rating,4);
      assert.deepEqual(writes[5].testimonials.map(item=>item.rating),[3,3,3,3,4]);
      if(width===360){
        plan='trial';status='trial';
        await page.goto(origin+'/business/clinic/settings?tab=logo');
        await page.getByText('Unlock your clinic logo').waitFor();
        assert.equal(await file.count(),0);
        await tab('theme','Theme');
        await page.getByText('Unlock custom dental theme controls').waitFor();
        assert.equal(await options.count(),0);
      }
    }
    role='dentist';
    await page.goto(origin+'/professional/workspace?tab=availability');
    if(!process.env.NORMAL_TEXT)await page.addStyleTag({content:'html{font-size:200%!important}'});
    await snap('dentist',page.getByRole('heading',{name:'Practice hours'}));
    console.log('launcher',await page.locator('.mili-launcher').boundingBox());
    if(check){
      assert.equal(await page.locator('.mili-launcher').isVisible(),false);
      if(width<768)await page.locator('.professional-account summary').press('Enter');
      const entry=page.getByRole('link',{name:'Mili home',exact:true}).first();
      await reachable(entry);
      await snap('entry',entry);
      await entry.press('Enter');
      await page.waitForURL(u=>u.pathname==='/mili');
      await page.locator('#mili-title').waitFor();
      await page.evaluate(()=>window.backPress({canGoBack:true}));
      await page.waitForURL(u=>u.pathname==='/professional/workspace');
    }
    assert.deepEqual(errors,[]);
    console.log('PASS branding',width);
    await page.close();
  }
}finally{await browser.close()}
