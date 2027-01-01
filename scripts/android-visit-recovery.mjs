// Synthetic only. Intercept every request including writes and auth.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {resolve,sep} from 'node:path';
const root=resolve(process.argv[2]||'dist/android');
const origin='https://mydentalplatform.com';
const date=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata'}).format(Date.now()+259200000);
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN});
try {
 for(const scenario of ['lost','lookup','oldLookup','offline','stale','cancel','unauthorized']){
  const page=await browser.newPage({viewport:{width:scenario==='offline'?320:360,height:740},serviceWorkers:'block'});
  page.setDefaultTimeout(4500);
  await page.addInitScript(()=>{
   window.Capacitor={Plugins:{App:{addListener(){}}}};
   const timeout=AbortSignal.timeout.bind(AbortSignal);
   AbortSignal.timeout=ms=>timeout(ms===20000?500:ms);
  });
  let reads=0,writes=0,second=false;
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const visit={id:'v1',clinicId:'c1',doctorId:'d1',bookingRef:'FIXTURE-01',clinicName:'Example Dental',doctorName:'Dr Example',date,time:'10:00',status:'confirmed',consultationMode:'in_person'};
  await page.route('**/*',route=>{
   const request=route.request();
   const url=new URL(request.url()),path=url.pathname;
   if(url.origin!==origin)return route.abort();
   if(path==='/api/auth/refresh')return route.fulfill({json:{user:{id:second?'other':'demo',role:'patient',email:'demo@example.test'},accessToken:'fixture',expiresIn:3600}});
   if(path==='/api/patient/account/session'){
    reads++;
    if(scenario==='stale'&&reads===3)return route.abort();
    if(reads===2&&scenario==='offline')return route.abort();
    if(reads>1&&scenario==='unauthorized')return route.fulfill({status:403,json:{}});
    return route.fulfill({json:{profile:{accountLabel:'Synthetic'},appointments:second?[]:[visit]}});
   }
   if(path.endsWith('/slots'))return route.fulfill({json:['11:30']});
   if(path==='/api/patient/account/lookup'&&scenario==='oldLookup')return route.fulfill({json:{...visit,time:'10:00',status:'confirmed'}});
   if(path==='/api/patient/account/lookup'&&scenario==='lookup')return route.abort();
   if(path==='/api/patient/account/appointments/v1'+(scenario==='cancel'?'/cancel':'')){
    writes++;
    if(scenario==='unauthorized')return route.fulfill({status:401,json:{}});
    if(scenario==='cancel')visit.status='cancelled';
    else if(scenario!=='stale')Object.assign(visit,{time:'11:30',status:scenario==='lookup'?'confirmed':'pending'});
    if(['lookup','oldLookup'].includes(scenario))return route.fulfill({status:204});
    if(scenario==='lost')return; // browser abort deadline
    return route.abort();
   }
   if(request.method()!=='GET'){errors.push(path);return route.abort();}
   if(path.startsWith('/api/'))return route.fulfill({json:[]});
   const file=resolve(root,request.isNavigationRequest()?'index.html':path.slice(1));
   return file.startsWith(root+sep)?route.fulfill({path:file}):route.abort();
  });
  await page.goto(origin+'/appointments');
  const cancel=scenario==='cancel';
  await page.locator(cancel?'[data-visit-cancel]':'[data-visit-change]').click();
  if(!cancel)await page.locator('label').filter({hasText:/11:30/}).last().click();
  const submit=cancel?page.locator('[data-visit-keep]').locator('..').locator('button').first():page.getByText('Save request');
  await submit.evaluate(el=>{el.click();el.click()});
  if(['offline','unauthorized'].includes(scenario)){
   await page.getByText(/Could not verify/).waitFor();
   assert.equal(await page.locator('[data-visit-change]').count(),0);
   if(scenario==='offline')await page.getByText('Refresh',{exact:true}).click();
  }
  if(scenario!=='unauthorized'){
   const message={cancel:'Cancellation verified.',lookup:'New time confirmed by the clinic.',stale:'Change unconfirmed.'}[scenario]||'New time requested.';
   await page.getByText(message,{exact:false}).first().waitFor();
   if(!cancel&&scenario!=='stale')assert.match(await page.locator('body').innerText(),/11:30/);
  }
  assert.equal(writes,1);
  assert.equal(reads,scenario==='offline'?3:2);
  if(scenario==='stale'){
   // The server finishes after the first status read. A failed refresh must not leave writable stale cards.
   Object.assign(visit,{time:'11:30',status:'pending'});
   await page.getByText('Refresh',{exact:true}).click();
   await page.locator('[role=alert]').first().waitFor();
   assert.equal(await page.locator('[data-visit-change]').count(),0);
   await page.reload();
   await page.locator('.patient-visit-card').waitFor();
   assert.match(await page.locator('.patient-visit-card').innerText(),/11:30/);
   second=true;
   await page.reload();
   await page.getByText('No linked appointments yet').waitFor();
   assert.doesNotMatch(await page.locator('body').innerText(),/Example Dental|11:30|Change unconfirmed/);
   assert.equal(writes,1);
  }
  assert.deepEqual(errors,[]);
  console.log('PASS',scenario);
  await page.close();
 }
}finally{await browser.close()}
