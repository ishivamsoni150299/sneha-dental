import { chromium } from 'playwright';
import { existsSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import assert from 'node:assert/strict';
const root=resolve(process.argv[2]), origin='https://mydentalplatform.com';
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN});
try {
 for(const width of process.env.BASELINE?[320]:[320,360,412,740]){
  const page=await browser.newPage({viewport:{width,height:width===740?360:740},serviceWorkers:'block',reducedMotion:'reduce'});
  page.setDefaultTimeout(8000);
  let owner='First',mode='offline',refresh=0,logout=0;
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{
    window.Capacitor={Plugins:{App:{addListener(k,f){if(k==='backButton')window.backPress=f;},minimizeApp(){window.minimized=true;}}}};
    if(!sessionStorage.seeded){
      localStorage.setItem('patient-booking-references','["OLD"]');
      localStorage.setItem('patient-booking-phone','fixture');
      localStorage.setItem('public-pref','keep');
      sessionStorage.seeded='1';
    }
  });
  await page.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url()),path=url.pathname;
    if(url.origin!==origin)return route.abort();
    if(path==='/api/auth/refresh'){
      refresh++;
      return route.fulfill(owner?{json:{user:{id:owner,role:'patient',email:owner+'@example.test'},accessToken:'TOKEN_FIX',expiresIn:3600}}:{status:401,json:{}});
    }
    if(path==='/api/auth/logout'&&req.method()==='POST'){
      logout++;
      if(mode==='offline')return route.abort();
      owner=null;
      return mode==='lost'?route.abort():route.fulfill({status:204});
    }
    if(req.method()!=='GET'){errors.push(path);return route.abort();}
    if(path==='/api/patient/account/session')return route.fulfill({json:{profile:{accountLabel:owner+' private'},appointments:[]}});
    if(path.startsWith('/api/'))return route.fulfill({json:[]});
    const file=resolve(root,req.isNavigationRequest()?'index.html':path.slice(1));
    return file.startsWith(root+sep)&&existsSync(file)?route.fulfill({path:file}):route.abort();
  });
  const menu=page.locator('.patient-visits-heading summary');
  const out=async()=>{await menu.press('Enter');await page.getByRole('button',{name:'Sign out',exact:true}).click();};
  const first=page.getByText('First private',{exact:true});
  const retry=page.getByRole('button',{name:'Retry sign-out'});
  await page.goto(origin+'/account');await first.waitFor({state:'attached'});
  await out();
  if(process.env.BASELINE){
    await page.waitForTimeout(400);
    console.log('lost logout retained DOM',await first.count());
    await page.reload();await first.waitFor({state:'attached'});
    console.log('restored on reload',await first.count());break;
  }
  await retry.waitFor();assert.equal(await first.count(),0);
  const before=refresh;
  await page.evaluate(()=>window.backPress({canGoBack:true}));
  assert.ok(await page.evaluate(()=>window.minimized));
  await page.reload();await retry.waitFor();assert.equal(refresh,before);
  mode='lost';await retry.press('Enter');await retry.waitFor();assert.equal(refresh,before);
  mode='success';await retry.press('Enter');await page.waitForURL(origin+'/account');
  await page.waitForFunction(()=>!localStorage.getItem('mdp.staff-logout-pending')||localStorage.getItem('mdp.staff-logout-pending')==='0');
  assert.equal(logout,3);
  owner='Second';await page.goto(origin+'/account');await menu.waitFor();
  assert.equal(await first.count(),0);
  assert.ok(await page.evaluate(()=>localStorage.getItem('public-pref')==='keep' &&
    !/patient-booking|TOKEN_FIX|private/.test(JSON.stringify(localStorage)+JSON.stringify(sessionStorage))));
  await page.evaluate(()=>window.dispatchEvent(new Event('offline')));
  await page.getByRole('button',{name:'Check session'}).waitFor();
  assert.equal(await menu.count(),0);
  await page.getByRole('button',{name:'Check session'}).press('Enter');await menu.waitFor();
  await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));});
  await page.waitForFunction(()=>document.documentElement.classList.contains("patient-covered"));
  assert.equal(await menu.isVisible(),false);
  owner='Third';
  await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:false});document.dispatchEvent(new Event('visibilitychange'));});
  await page.getByRole("button",{name:"Check session"}).waitFor();
  assert.equal(await menu.count(),0);
  assert.deepEqual(errors,[]);
  console.log('PASS',width,'lost sign-out, reload, Back, offline, changed user on resume');
  await page.close();
 }
}finally{await browser.close();}
