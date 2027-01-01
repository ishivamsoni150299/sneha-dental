// Run on extracted Lab assets only. Simulated failures never reach a provider.
import {chromium} from 'playwright';
import {resolve,sep} from 'node:path';
import {existsSync} from 'node:fs';
import assert from 'node:assert/strict';
const root=resolve(process.argv[2]), origin='https://mydentalplatform.com';
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN});
try {
 for (const width of [320,360,412]) {
  const page=await browser.newPage({viewport:{width,height:width===740?360:740},serviceWorkers:'block',reducedMotion:'reduce'});
  page.setDefaultTimeout(8000);
  const starts=[]; let enabled=true;
  await page.addInitScript(()=>{
    window.Capacitor={Plugins:{App:{addListener(){}},MobileCheck:{verify:async()=>{
      if(window.mode==='cancel')throw Error('Check cancelled');
      if(window.mode==='timeout')throw Error('Check timed out');
      return {token:'isolated-fixture-only'};
    }}}};
  });
  await page.route('**/*',async route=>{
    const r=route.request(), u=new URL(r.url()), p=u.pathname;
    if(u.origin!==origin)return route.abort();
    if(p==='/api/auth/refresh')return route.fulfill({status:401,headers:enabled?{'X-MDP-Phone-Login':'patient-in-v2','X-MDP-Mobile-Backup':'patient-v1'}:{},json:{}});
    if(p==='/api/auth/mobile/config')return route.fulfill({status:200,json:{version:2,site:'offline-fixture'}});
    if(p.endsWith("/start")){
      starts.push(p);
      assert.equal((await r.allHeaders()).origin,origin);
      assert.deepEqual(r.postDataJSON(),{phone:'+919000000000',proof:'isolated-fixture-only',consent:true});
      return route.fulfill({status:202,json:{challengeId:'11111111-1111-4111-8111-111111111111',expiresInSeconds:300,resendAfterSeconds:60}});
    }
    if(p.startsWith('/api/'))return route.fulfill({json:[]});
    const file=resolve(root,r.isNavigationRequest()?'index.html':p.slice(1));
    return file.startsWith(root+sep)&&existsSync(file)?route.fulfill({path:file}):route.abort();
  });
  await page.goto(origin+'/');
  await page.getByText('Visits',{exact:true}).last().click();
  const phone=page.locator('#mobile-login');
  await phone.waitFor();
  const entry=page.url();
  assert.equal(new URL(entry).searchParams.get('returnUrl'),'/appointments');
  const create=page.getByRole('button',{name:'Create account',exact:true});
  const box=await create.boundingBox();
  assert.ok(box.height>=48 && box.y+box.height<=(await phone.boundingBox()).y);
  await create.press('Enter');
  const consent=page.locator('[data-registration-consent]');
  await consent.waitFor();
  assert.equal(new URL(page.url()).searchParams.get('returnUrl'),'/appointments');
  await phone.fill('9000000000');
  const send=page.getByRole('button',{name:'Send code',exact:true});
  await send.click();
  await page.locator('app-phone-login [role=alert]').waitFor();
  assert.deepEqual(starts,[]);
  await consent.check();
  await send.click();
  await page.locator('#patient-name').waitFor();
  assert.deepEqual(starts,['/api/auth/mobile/signup/start']);
  await page.goto(entry);
  await phone.fill('9000000000');
  await phone.press('Enter');
  await page.locator('#mobile-code').waitFor();
  assert.equal(await page.locator('#patient-name').count(),0);
  await page.getByText('Continue with email',{exact:true}).click();
  await page.locator('input[type=email]').waitFor();
  enabled=false;
  await page.goto(entry);
  await page.locator('input[type=email]').waitFor();
  assert.equal(await phone.count(),0);
  assert.deepEqual(starts,['/api/auth/mobile/signup/start','/api/auth/mobile/login/start']);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  console.log('PASS',width,box.y);
  await page.close();
 }
} finally {await browser.close()}
