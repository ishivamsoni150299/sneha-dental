// Only local APK files and intercepted synthetic records. No reviews are published.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {resolve,sep} from 'node:path';
const root=resolve(process.argv[2]||'dist/android');
const origin='https://mydentalplatform.com';
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN});
try {
  for(const width of [360,320,412]){
    const page=await browser.newPage({viewport:{width,height:740},isMobile:true,serviceWorkers:'block',reducedMotion:'reduce'});
    page.setDefaultTimeout(10000);
    let role='dentist',mode='ok',reads=0;
    const writes=[],errors=[];
    const monday={enabled:true,start:'15:00',end:'20:00',breaks:[]};
    const locations=['North','South'].map((name,i)=>({name,id:name,city:'Example',status:'active',schedule:i?{}:{mon:monday,sat:{...monday,start:'09:00'}}}));
    const reviews=Array.from({length:40},(_,i)=>({id:'r'+i,patientAlias:'Sample '+i,rating:4,text:'The team explained the next steps clearly.',clinicResponse:i%5===4?'':'Thank you for your feedback.'}));
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(()=>window.Capacitor={Plugins:{App:{addListener(n,f){if(n==='backButton')window.backPress=f;}}}});
    await page.route('**/*',route=>{
      const req=route.request(),url=new URL(req.url()),p=url.pathname;
      if(url.origin!==origin)return route.abort();
      if(p==='/api/auth/refresh')return route.fulfill({json:{user:{id:'staff',role,email:'staff@example.test',clinicId:role==='clinic-admin'?'clinic':null},accessToken:'fixture',expiresIn:3600}});
      if(p==='/api/providers/me/locations/North/schedule'&&req.method()==='PATCH'&&role==='dentist'){
        writes.push(req.postDataJSON());
        return route.fulfill({status:writes.length===1?503:200,json:{message:'Fixture unavailable'}});
      }
      if(req.method()!=='GET'){errors.push(p);return route.abort();}
      if(p==='/api/providers/me'){reads++;return route.fulfill({json:{verificationStatus:'verified',locations}});}
      if(p==='/api/clinics/current')return route.fulfill({json:{id:'clinic',clinicId:'clinic',name:'Example Dental',hours:[],services:[],testimonials:[],doctorBio:[],subscriptionPlan:'trial',subscriptionStatus:'active'}});
      if(p==='/api/clinics/current/reviews'){
        reads++;
        return route.fulfill({status:mode==='error'?503:200,json:mode==='ok'?reviews:[]});
      }
      if(p.startsWith('/api/'))return route.fulfill({json:[]});
      const file=resolve(root,req.isNavigationRequest()?'index.html':p.slice(1));
      return file.startsWith(root+sep)&&existsSync(file)?route.fulfill({path:file}):route.abort();
    });
    const button=name=>page.getByRole('button',{name,exact:true});
    const snap=async(label,target)=>{
      await target.waitFor();
      await page.evaluate(()=>document.fonts.ready);
      await page.waitForTimeout(250);
      console.log(width,label,Math.round((await target.boundingBox()).y+await page.evaluate(()=>scrollY)),await page.evaluate(()=>document.documentElement.scrollHeight));
      if(process.env.SHOTS)await page.screenshot({path:process.env.SHOTS+'-'+width+'-'+label+'.png',animations:'disabled'});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    };
    await page.goto(origin+'/professional/workspace?tab=availability');
    const mon=page.getByRole('group',{name:'Monday',exact:true});
    const add=mon.getByRole('button',{name:/Add break/});
    await snap('hours',add);
    await add.click();
    await page.evaluate(()=>scrollTo({top:0,behavior:'instant'}));
    await snap('break',button('Save hours'));
    console.log('Break',await mon.locator('input[type=time]').evaluateAll(items=>items.map(el=>el.value)));
    if(!process.env.BASELINE){
      const field=mon.locator('input[type=time]');
      const values=()=>field.evaluateAll(items=>items.map(el=>el.value));
      assert.deepEqual(await values(),['15:00','20:00','17:00','18:00']);
      const selector=page.getByRole('combobox',{name:/Practice location/});
      await selector.selectOption('South');
      await page.locator('form[data-practice=South]').waitFor();
      assert.equal(await field.count(),0);
      await selector.selectOption('North');
      await page.locator('form[data-practice=North]').waitFor();
      await field.nth(3).waitFor();
      assert.deepEqual(await values(),['15:00','20:00','17:00','18:00']);
      await add.press('Enter');
      await field.nth(5).waitFor();
      assert.equal(await mon.getByRole('alert').count(),0);
      await field.nth(4).fill('17:00');
      await field.nth(5).fill('17:30');
      await mon.getByText(/overlaps/).waitFor();
      await button('Save hours').click();
      assert.equal(writes.length,0);
      await button('Remove Monday break 2').click();
      await field.nth(2).fill('14:00');
      await mon.getByText(/within working hours/).waitFor();
      await field.nth(2).fill('17:00');
      await mon.getByRole('button',{name:/Copy to Tue/}).click();
      await button('Save hours').click();
      await page.getByText('Fixture unavailable').first().waitFor();
      await button('Save hours').click();
      await page.getByText(/Hours saved for North/).waitFor();
      assert.equal(writes.length,2);
      assert.deepEqual(writes[0],writes[1]);
      assert.deepEqual(writes[1].schedule.tue,writes[1].schedule.mon);
      assert.equal(writes[1].schedule.sat.start,'09:00');
      assert.equal(writes[1].schedule.sun.enabled,false);
    }
    role='clinic-admin';
    await page.goto(origin+'/business/clinic/settings');
    await page.locator('#settings-section option').first().waitFor({state:'attached'});
    await snap('settings',page.locator('#settings-section'));
    if(!process.env.BASELINE){
      const picker=page.locator('#settings-section');
      assert.equal(await picker.locator('option').count(),10);
      const tabs=page.locator('.settings-tab-bar');
      const name=page.getByLabel('Clinic Name',{exact:true});
      await name.fill('Draft Dental');
      await tabs.getByRole('button',{name:'Hours',exact:true}).press('Enter');
      await page.getByRole('heading',{name:'Clinic Hours'}).waitFor();
      await page.evaluate(()=>window.backPress({canGoBack:true}));
      await name.waitFor();
      assert.equal(await name.inputValue(),'Draft Dental');
      await tabs.getByRole('button',{name:'Contact',exact:true}).click();
      await page.getByLabel('Phone Number',{exact:true}).waitFor();
      await picker.selectOption('theme');
      await page.waitForURL(u=>u.searchParams.get('tab')==='theme');
      await picker.selectOption('info');
      await name.fill('Example Dental');
      await page.waitForTimeout(150);
    }
    await page.goto(origin+'/business/clinic/reviews');
    const unanswered=button('Write response').first();
    if(!process.env.BASELINE)await button('Unanswered 8').press('Enter');
    await snap('reviews',unanswered);
    if(!process.env.BASELINE){
      assert.equal(await page.locator('article').count(),8);
      await unanswered.press('Enter');
      const textarea=page.locator('.clinic-reviews-page textarea');
      await page.waitForFunction(()=>document.activeElement.tagName==='TEXTAREA');
      await textarea.fill(' ');
      await button('Publish response').click();
      await page.getByRole('alert').getByText(/2–600/).waitFor();
      await textarea.fill('Synthetic note');
      await page.evaluate(()=>window.backPress({canGoBack:true}));
      await button('Resume draft').waitFor();
      await page.waitForFunction(()=>document.activeElement.textContent.includes('Resume draft'));
      await button('Resume draft').press('Enter');
      assert.equal(await textarea.inputValue(),'Synthetic note');
      await button('Discard').click();
      await button('All 40').click();
      await page.waitForFunction(()=>document.querySelectorAll('article').length===40);
      if(width===360){
        mode='error';
        await page.reload();
        await button('Try again').waitFor();
        mode='empty';
        await button('Try again').click();
        await page.getByText('No published appointment reviews yet.').waitFor();
        role='patient';
        const previous=reads;
        for(const path of ['/business/clinic/reviews','/business/clinic/settings','/professional/workspace']){
          await page.goto(origin+path);
          await page.waitForURL(u=>u.pathname!==path);
        }
        assert.equal(reads,previous);
      }
      console.log('PASS staff',width);
    }
    assert.deepEqual(errors,[]);
    await page.close();
  }
}finally{await browser.close();}
