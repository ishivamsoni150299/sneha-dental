// All users and responses are local fixtures. No traffic leaves the browser.
import {chromium} from 'playwright';
import {resolve,sep} from 'node:path';
import {existsSync} from 'node:fs';
import assert from 'node:assert/strict';
const root=resolve(process.argv[2]||'dist/android'), origin='https://mydentalplatform.com';
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN});
try{
 for(const scenario of ['changed','expired','same','success','left','dentist','logout','role']){
  const page=await browser.newPage({viewport:{width:360,height:740},serviceWorkers:'block'});
  page.setDefaultTimeout(5000);
  const dentist=['dentist','logout','role'].includes(scenario);
  let writes=0,refreshes=0,release;
  const hold=new Promise(r=>release=r);
  await page.addInitScript(()=>window.Capacitor={Plugins:{App:{addListener(){}}}});
  await page.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url()),path=url.pathname;
   if(url.origin!==origin)return route.abort();
   if(path==='/api/auth/refresh'){
    refreshes++;
    if(writes&&scenario==='expired')return route.fulfill({status:401,json:{}});
    return route.fulfill({json:{user:{id:writes&&scenario==='changed'?'second':'first',clinicId:writes&&scenario==='success'?'test':null,role:writes&&scenario==='success'?'clinic-admin':dentist?(writes&&scenario==='role'?'patient':'dentist'):'incomplete-signup',email:'demo@example.test',emailVerified:true},accessToken:'fixture',expiresIn:3600}});
   }
   if(path==='/api/auth/logout')return route.fulfill({status:503,json:{}});
   if(path==='/api/providers/me'){
    if(req.method()==='GET')return route.fulfill({json:{id:'fixture',fullName:'Demo Dentist',speciality:'General dentistry',qualification:'BDS',registrationNumber:'FIXTURE',registrationCouncil:'Test',verificationStatus:'draft',locations:[]}});
    writes++;
    if(scenario==='role')return route.fulfill({status:401,json:{}});
    await hold;
    return route.fulfill({status:204});
   }
   if(path==='/api/clinics/onboarding'){
    writes++;
    if(scenario==='success')return route.fulfill({json:{clinicId:'test',plan:'trial'}});
    if(scenario==='left'){await hold;return route.fulfill({json:{clinicId:'test',plan:'trial'}});}
    return route.fulfill({status:401,json:{}});
   }
   if(path.endsWith('/slug-available'))return route.fulfill({json:{available:true}});
   if(path.startsWith('/api/'))return route.fulfill({json:[]});
   const file=resolve(root,req.isNavigationRequest()?'index.html':path.slice(1));
   return file.startsWith(root+sep)&&existsSync(file)?route.fulfill({path:file}):route.abort();
  });
  if(dentist){
   await page.goto(origin+'/professional/profile');
   await page.fill('[formcontrolname=qualification]','Synthetic degree');
   await page.getByText('Save details only',{exact:true}).click();
  }else{
  await page.goto(origin+'/business/signup');
  await page.fill('#signup-clinic-name','Sample Dental');
  await page.fill('#signup-clinic-phone','0000000000');
  await page.waitForTimeout(650);
  await page.getByRole('button',{name:/^Continue/}).click();
  await page.getByRole('button',{name:'Create free clinic'}).click();
  }
  await page.waitForTimeout(350);
  if(scenario==='dentist'||scenario==='logout'||scenario==='left'){
   const before=refreshes;
   if(dentist){
    await page.locator('.professional-account summary').click();
    await page.locator('.professional-account').getByText(scenario==='logout'?'Sign out':'Mili home',{exact:true}).first().click();
   }else{
    await page.evaluate(()=>{history.pushState({},'', '/mili');dispatchEvent(new PopStateEvent('popstate'));});
   }
   if(scenario==='logout')await page.locator('.staff-exit').waitFor();
   else await page.locator('#hours-0-open,[formcontrolname=qualification]').waitFor({state:'detached'});
   release();
   await page.waitForTimeout(300);
   assert.equal(before,refreshes);
   assert.equal(await page.locator('#hours-0-open,[formcontrolname=qualification]').count(),0);
   if(scenario!=='logout')assert.equal(new URL(page.url()).pathname,'/mili');
  }else if(scenario==='success'){
   await page.getByText('Your clinic workspace is ready',{exact:true}).waitFor();
  }else if(scenario==='same'){
   await page.getByText('Check workspace status',{exact:true}).click();
   await page.getByText(/No workspace was found/).waitFor();
   assert.equal(await page.locator('#hours-0-open').count(),1);
  }else{
   await page.locator('.staff-exit').waitFor();
   assert.equal(await page.locator('#hours-0-open,[formcontrolname=qualification]').count(),0);
   assert.doesNotMatch(await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage])),/Sample Dental|Synthetic degree/);
  }
  console.log(scenario,writes,refreshes,await page.locator('#hours-0-open').count());
  assert.equal(writes,1);
  await page.close();
 }
}finally{await browser.close()}
