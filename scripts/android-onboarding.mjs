// Intercept every request, including account refresh. Only synthetic forms.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {resolve,sep} from 'node:path';
const root=resolve(process.argv[2]||'dist/android');
async function expectVisible(locator){
  assert.ok(await locator.evaluate(el=>{const r=el.getBoundingClientRect();return r.top>=48&&r.bottom<=innerHeight-56;}));
}
const origin='https://mydentalplatform.com';
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN});
try {
  for(const width of [360,320,412]){
    const page=await browser.newPage({viewport:{width,height:740},isMobile:true,serviceWorkers:'block',reducedMotion:'reduce'});
    page.setDefaultTimeout(12000);
    await page.addInitScript(()=>window.Capacitor={Plugins:{App:{addListener(n,fn){if(n==='backButton')window.backPress=fn;}}}});
    const errors=[],requests=[];
    let role='dentist',providerReads=0;
    const patches=[],locations=[];
    let creates=0,checks=0,conflict=false;
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>{
      const req=route.request(),url=new URL(req.url()),path=url.pathname;
      if(url.origin!==origin)return route.abort();
      if(path==='/api/auth/refresh')return route.fulfill({json:{user:{id:'owner',role,email:'demo@example.test',emailVerified:true},accessToken:'fixture',expiresIn:3600}});
      if(path==='/api/clinics/onboarding'&&req.method()==='POST'&&role==='incomplete-signup'){
        requests.push(req.postDataJSON());
        return route.fulfill({status:requests.length===1?422:503,json:{error:'Fixture rejected'}});
      }
      if(path==='/api/providers/me'&&req.method()==='PATCH'&&role==='dentist'){
        patches.push(req.postDataJSON());
        return route.fulfill({status:patches.length===1?503:200,json:{}});
      }
      if(path==='/api/providers/me/locations'&&role==='dentist'&&req.method()==='POST'){
        creates++;
        const v=req.postDataJSON();
        locations.push({id:'rath',name:v.name,address_line1:v.addressLine1,city:v.city,locality:null,
          consultation_fee:v.consultationFee,status:'active',membership_role:'owner',schedule:'{}',accepting_new_patients:true});
        if(conflict){
          if(width===320)locations[0].consultation_fee=500;
          if(width===360)locations.push({...locations[0],id:'second'});
          if(width===412)locations[0].schedule='{"mon":{"start":"09:00"}}';
        }
        return route.abort();
      }
      if(req.method()!=='GET'){errors.push(path);return route.abort();}
      if(path==='/api/providers/me'){
        providerReads++;
        if(creates)checks++;
        if(role!=='dentist')errors.push('wrong role');
        return route.fulfill({json:{id:'demo',fullName:'Tara Example',...(patches.at(-1)||{}),verificationStatus:'draft',locations}});
      }
      if(path.endsWith('/slug-available'))return route.fulfill({json:{available:true}});
      if(path.startsWith('/api/'))return route.fulfill({json:[]});
      const file=resolve(root,req.isNavigationRequest()?'index.html':path.slice(1));
      return file.startsWith(root+sep)&&existsSync(file)?route.fulfill({path:file}):route.abort();
    });
    const snap=async(label,first,action)=>{
      await first.waitFor();
      await page.evaluate(()=>document.fonts.ready);
      await page.waitForTimeout(400);
      await page.evaluate(()=>scrollTo({top:0,behavior:'instant'}));
      console.log(width,label,'first',Math.round((await first.boundingBox()).y),'action',Math.round((await action.boundingBox()).y),await page.evaluate(()=>[document.documentElement.scrollWidth,document.documentElement.scrollHeight]));
      if(process.env.SHOTS)await page.screenshot({path:process.env.SHOTS+'-'+width+'-'+label+'.png',animations:'disabled'});
      if(!process.env.BASELINE)assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    };
    const button=name=>page.getByRole('button',{name,exact:true});
    await page.goto(origin+'/professional/profile');
    const degree=page.locator('[formcontrolname=qualification]');
    await snap('dentist',degree,button('Save details only'));
    if(!process.env.BASELINE){
      assert.equal(await degree.inputValue(),'');
      await button('BDS').press('Enter');
      await button('General dentistry').click();
      assert.equal(await degree.inputValue(),'BDS');
      assert.equal(await page.locator('#profile-speciality').inputValue(),'General dentistry');
      await degree.fill('Custom fixture');
      await button('Save details only').click();
      await page.waitForFunction(()=>document.activeElement.getAttribute('formcontrolname')==='registrationNumber');
      assert.equal(await degree.inputValue(),'Custom fixture');
      assert.equal(await button('MDS').count(),0);
      await page.locator('[formcontrolname=registrationNumber]').fill('TEST12345');
      await page.locator('[formcontrolname=registrationCouncil]').fill('Test Council');
      await button('Save details only').click();
      const feedback=page.getByText(/Could not save profile/);
      await feedback.waitFor();
      console.log(width,'error y',(await feedback.boundingBox()).y);
      await expectVisible(feedback);
      assert.ok(await feedback.evaluate(el=>el===document.activeElement));
      assert.equal(await degree.inputValue(),'Custom fixture');
      await button('Save details only').click();
      const saved=page.getByText('Professional details saved.');
      await saved.waitFor();
      assert.equal(patches.length,2);
      assert.deepEqual(patches[0],patches[1]);
      console.log(width,'saved y',(await saved.boundingBox()).y);
      await expectVisible(saved);
      await degree.fill('Updated fixture');
      for(const [field,value] of Object.entries({name:'Rath Dental',addressLine1:'Test Road',city:'Rath',consultationFee:'0'})){
        await page.locator('[formcontrolname='+field+']').fill(value);
      }
      await button('Save and set hours').evaluate(el=>{el.click();el.click()});
      await page.locator('form[data-practice=rath]').waitFor();
      console.log('combined',width,patches.length,creates,checks,await page.locator('form[data-practice=rath]').count());
      assert.equal(creates,1);
      assert.equal(patches.length,3);
      assert.ok(checks>0);
      await page.locator('form[data-practice=rath]').waitFor();
      await page.reload();
      await page.locator('form[data-practice=rath]').waitFor();
      assert.equal(creates,1);
      locations.length=0;
      conflict=true;
      await page.goto(origin+'/professional/profile');
      for(const [field,value] of Object.entries({name:'Rath Dental',addressLine1:'Test Road',city:'Rath',consultationFee:'0'})){
        await page.locator('[formcontrolname='+field+']').fill(value);
      }
      await button('Save and set hours').click();
      await page.getByText(/different settings or more than one match/).waitFor();
      assert.equal(await page.locator('[formcontrolname=addressLine1]').inputValue(),'Test Road');
      assert.equal(await page.locator('[data-practice]').count(),0);
      assert.equal(creates,2);
      await page.evaluate(()=>window.backPress({canGoBack:true}));
      assert.equal(creates,2);
    }
    role='incomplete-signup';
    await page.goto(origin+'/business/signup');
    const name=page.locator('#signup-clinic-name');
    const next=page.getByRole('button',{name:/^Continue/});
    await snap('clinic',name,next);
    await name.fill('Sample Dental');
    await page.locator('#signup-clinic-phone').fill('0000000000');
    await page.waitForTimeout(650);
    await next.click();
    const monday=page.locator('#hours-0-open');
    const create=button('Create free clinic');
    await snap('services',monday,create);
    await monday.evaluate(el=>el.closest('div.bg-white').scrollIntoView({behavior:'instant'}));
    if(process.env.SHOTS)await page.screenshot({path:process.env.SHOTS+'-'+width+'-hours.png',animations:'disabled'});
    if(!process.env.BASELINE){
      const serviceButtons=page.locator('#setup-services button');
      assert.equal(await serviceButtons.count(),4);
      await button('Show all services').press('Enter');
      await button('Tooth Filling').click();
      await button('Show fewer services').click();
      await page.waitForFunction(()=>document.querySelectorAll('#setup-services button').length===5);
      assert.equal(await button('Tooth Filling').getAttribute('aria-pressed'),'true');
      const time=(i,which)=>page.locator('#hours-'+i+'-'+which);
      const setTime=async(i,which,value)=>{
        await time(i,which).fill(value);
        await time(i,which).dispatchEvent('change');
      };
      await setTime(0,'open','10:00');
      await setTime(0,'close','17:00');
      const weekdays=page.locator('.setup-copy');
      await weekdays.waitFor();
      assert.match(await weekdays.innerText(),/Tue, Wed, Thu, Fri/);
      await weekdays.press('Enter');
      await button('Undo copied hours').waitFor();
      for (let day=0;day<5;day++){
        assert.equal(await time(day,'open').inputValue(),'10:00');
        assert.equal(await time(day,'close').inputValue(),'17:00');
      }
      assert.equal(await time(5,'close').inputValue(),'14:00');
      await button('Undo copied hours').click();
      await page.waitForFunction(()=>document.querySelector('#hours-4-close').value==='18:00');
      await button('Wednesday open').click();
      await button('Wednesday closed').waitFor();
      const copy=page.locator('.setup-copy');
      await copy.waitFor();
      assert.doesNotMatch(await copy.innerText(),/Wed|Sat|Sun/);
      await copy.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
      if(process.env.SHOTS)await page.screenshot({path:process.env.SHOTS+'-'+width+'-copy.png',animations:'disabled'});
      await copy.press('Enter');
      await button('Undo copied hours').waitFor();
      assert.equal(await time(4,'close').inputValue(),'17:00');
      assert.equal(await time(5,'close').inputValue(),'14:00');
      await button('Undo copied hours').press('Enter');
      await page.waitForFunction(()=>document.querySelector('#hours-4-close').value==='18:00');
      await copy.click();
      await button('Undo copied hours').waitFor();
      await setTime(1,'close','08:00');
      await create.click();
      await page.waitForFunction(()=>document.activeElement.id==='hours-1-close');
      assert.equal(requests.length,0);
      await setTime(1,'close','16:00');
      await page.evaluate(()=>window.backPress({canGoBack:true}));
      await name.waitFor();
      assert.equal(await name.inputValue(),'Sample Dental');
      await next.click();
      await monday.waitFor();
      assert.equal(await time(1,'close').inputValue(),'16:00');
      await create.click();
      await page.getByText('Fixture rejected').waitFor();
      assert.equal(requests.length,1);
      assert.equal(requests[0].plan,'trial');
      assert.equal(requests[0].services.length,5);
      assert.deepEqual(requests[0].hours.map(h=>h.days),['Monday','Tuesday','Thursday','Friday','Saturday']);
      assert.equal(await time(1,'close').inputValue(),'16:00');
      assert.equal(await time(5,'close').inputValue(),'14:00');
      await create.click();
      const check=button('Check workspace status');
      await check.waitFor();
      assert.ok(await create.isDisabled());
      await page.evaluate(()=>window.backPress({canGoBack:true}));
      assert.ok(await check.isVisible());
      await check.press('Enter');
      await page.getByText(/No workspace was found/).waitFor();
      assert.equal(requests.length,2);
      assert.equal(await time(1,'close').inputValue(),'16:00');
      assert.equal(await button('Tooth Filling').getAttribute('aria-pressed'),'true');
      if(width===360){
        const prior=providerReads;
        role='patient';
        await page.goto(origin+'/professional/profile');
        await page.waitForURL(u=>!u.pathname.startsWith('/professional/profile'));
        await page.goto(origin+'/business/signup');
        await page.waitForURL(u=>u.pathname==='/appointments');
        assert.equal(providerReads,prior);
        assert.equal(requests.length,2);
      }
      console.log('PASS onboarding',width);
    }
    assert.deepEqual(errors,[]);
    await page.close();
  }
}finally{await browser.close();}
