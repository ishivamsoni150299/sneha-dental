// Intercept all network traffic, including session refresh. No external contact actions.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {resolve,sep} from 'node:path';
const root=resolve(process.argv[2]||'dist/android');
const origin='https://mydentalplatform.com';
const path='/business/clinic/patients';
const records=Array.from({length:150},(_,i)=>({
  id:'fixture'+i, clinicId:'clinic', name:'Sample '+String(i).padStart(3,'0'),
  phone:'91000000'+String(i).padStart(4,'0'), email:'fixture'+i+'@example.test',
  amountCharged:550, amountPaid:250,service:'Fixture service',date:'2026-01-15',
  time:'10:00',status:'completed',bookingRef:'FIX'+i
}));
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN});
try {
  for(const width of [360,320,412,844]){
    const page=await browser.newPage({viewport:{width,height:width===844?390:740},isMobile:true,serviceWorkers:'block'});
    page.setDefaultTimeout(12000);
    const errors=[];
    let mode='list',role='clinic-admin',subscriptionPlan='starter',reads=0;
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(()=>window.Capacitor={Plugins:{App:{addListener(n,f){if(n==='backButton')window.backPress=f;}}}});
    await page.route('**/*',route=>{
      const req=route.request(),url=new URL(req.url()),p=url.pathname;
      if(url.origin!==origin)return route.abort();
      if(p==='/api/auth/refresh')return route.fulfill({json:{user:{role,id:'staff',email:'staff@example.test',clinicId:role==='clinic-admin'?'clinic':null},accessToken:'fixture',expiresIn:3600}});
      if(req.method()!=='GET'){errors.push(p);return route.abort();}
      if(p==='/api/clinics/current')return route.fulfill({json:{id:'clinic',clinicId:'clinic',name:'Example Dental',subscriptionPlan,subscriptionStatus:'active'}});
      if(p==='/api/clinics/current/appointments'){
        reads++;
        return route.fulfill({status:mode==='error'?503:200,json:mode==='list'?records:[]});
      }
      if(p.startsWith('/api/'))return route.fulfill({json:[]});
      const file=resolve(root,req.isNavigationRequest()?'index.html':p.slice(1));
      return file.startsWith(root+sep)&&existsSync(file)?route.fulfill({path:file}):route.abort();
    });
    await page.goto(origin+path);
    const search=page.getByRole('searchbox');
    await search.waitFor({timeout:8000}).catch(e=>{console.log(page.url(),errors);throw e;});
    const old=!!process.env.BASELINE;
    const rows=page.locator(old?(width>=768?'table tbody tr':'.patient-mobile-list button'):'.record-rows button');
    await rows.first().waitFor();
    await page.evaluate(()=>document.fonts.ready);
    console.log(width,'search',Math.round((await search.boundingBox()).y),'first row',Math.round((await rows.first().boundingBox()).y));
    if(process.env.SHOTS)await page.screenshot({path:process.env.SHOTS+'-'+width+'.png',animations:'disabled'});
    if(old){await page.close();continue;}
    const count=n=>page.waitForFunction(n=>document.querySelectorAll('.record-rows button').length===n,n);
    await count(150);
    assert.doesNotMatch(await page.locator('.record-rows').innerText(),/91000000|₹|@example/);
    await search.fill('+91 000000-0003');
    await count(1);
    await search.press('Enter');
    assert.equal(await page.locator("dialog[open]").count(),0);
    assert.ok(await rows.first().evaluate(el=>el===document.activeElement));
    await search.fill('fixture3@');
    await count(1);
    await search.fill('Sample 0');
    await count(100);
    const row=rows.nth(50);
    await row.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
    const pos=await page.evaluate(()=>scrollY);
    assert.ok(pos>500 && (await search.boundingBox()).y>=0);
    for(const close of ['Back','Escape','Close']){
      await row.press('Enter');
      const dialog=page.getByRole('dialog',{name:'Patient history'});
      await dialog.getByText('Sample 050',{exact:true}).waitFor();
      assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      if(close==='Back')await page.evaluate(()=>window.backPress({canGoBack:true}));
      else if(close==='Escape')await page.keyboard.press('Escape');
      else await dialog.getByRole('button',{name:'Close patient history'}).click();
      await dialog.waitFor({state:'detached'});
      assert.ok(await row.evaluate(el=>el===document.activeElement));
      assert.ok(Math.abs(await page.evaluate(()=>scrollY)-pos)<5);
      assert.equal(await search.inputValue(),'Sample 0');
    }
    assert.equal(reads,1);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await search.fill('missing');
    await page.getByText('No matching patients').waitFor();
    await page.getByText('Clear search').click();
    await count(150);
    if(width===360){
      mode='error';
      await page.reload();
      await page.getByText('Failed to load patients.').waitFor();
      mode='empty';
      await page.getByText('Retry',{exact:true}).click();
      await page.getByText('No patients yet').waitFor();
      const previous=reads;
      subscriptionPlan='trial';
      await page.reload();
      await page.waitForURL(u=>u.searchParams.get('requiredFeature')==='patientRecords');
      role='patient';
      subscriptionPlan='starter';
      await page.goto(origin+path);
      await page.waitForURL(u=>u.pathname!==path);
      assert.equal(reads,previous);
    }
    assert.deepEqual(errors,[]);
    console.log('PASS records',width);
    await page.close();
  }
} finally {await browser.close();}
