// Run on extracted Lab assets only. Simulated failures never reach a provider.
import {chromium} from 'playwright';
import {resolve,sep} from 'node:path';
import {existsSync} from 'node:fs';
import assert from 'node:assert/strict';
const root=resolve(process.argv[2]), origin='https://mydentalplatform.com';
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN});
try {
 for (const scenario of ['slow','drop','503','down','cancel','limit']) {
  const width=({slow:412,drop:320,'503':360,down:320,cancel:360,limit:412})[scenario];
  const page=await browser.newPage({viewport:{width,height:740},serviceWorkers:'block',reducedMotion:'reduce'});
  page.setDefaultTimeout(8000);
  const starts=[]; let configs=0;
  await page.addInitScript(()=>{
    window.Capacitor={Plugins:{App:{addListener(){}},MobileCheck:{verify:async()=>{
      if(window.slow && window.proofs)await new Promise(done=>setTimeout(done,4000));

      window.proofs=(window.proofs||0)+1;return {token:'fixture-'+window.proofs};
    }}}};
  });
  await page.route('**/*',async route=>{
    const r=route.request(), u=new URL(r.url()), p=u.pathname;
    if(u.origin!==origin)return route.abort();
    if(p==='/api/auth/refresh')return route.fulfill({status:401,headers:{'X-MDP-Phone-Login':'patient-in-v2','X-MDP-Mobile-Backup':'patient-v1'},json:{}});
    if(p==='/api/auth/mobile/config'){
      configs++;
      assert.equal(r.method(),'GET');
      if(configs===2) {
        if(scenario==='drop')return route.abort();
        if(scenario==='503')return route.fulfill({status:503,json:{}});
        if(scenario==='limit')return route.fulfill({status:429,json:{}});
        if(scenario==='slow' && process.env.SLOW)await new Promise(done=>setTimeout(done,100000));
        if(scenario==='cancel')await new Promise(done=>setTimeout(done,700));
      }
      if(scenario==='down' && [2,3].includes(configs))return route.fulfill({status:503,json:{}});
      return route.fulfill({status:200,json:{version:2,site:'offline-fixture'}});
    }
    if(p.endsWith("/start")){
      starts.push(p);
      assert.equal((await r.allHeaders()).origin,origin);
      assert.deepEqual(r.postDataJSON(),{phone:'+919000000000',proof:'fixture-'+starts.length,consent:true});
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
  await phone.fill('9000000000');
  await phone.press('Enter');
  await page.locator('#mobile-code').waitFor();
  assert.deepEqual(starts,['/api/auth/mobile/login/start']);
  await create.press('Enter');
  const consent=page.locator('[data-registration-consent]');
  await consent.waitFor();
  assert.equal(new URL(page.url()).searchParams.get('returnUrl'),'/appointments');
  await phone.fill('9000000000');
  const send=page.getByRole('button',{name:'Send code',exact:true});
  await send.click();
  await page.locator('app-phone-login [role=alert]').waitFor();
  assert.equal(starts.length,1);
  await consent.check();
  if(scenario==='slow')await page.evaluate(()=>window.slow=true);
  await send.click();
  if(scenario==='cancel'){
    await page.getByText('Cancel connection').click();
    await page.getByText('Cancelled. No code requested.').waitFor();
    await page.waitForTimeout(1400);
  }
  if(['down','limit'].includes(scenario))await page.getByText('(M1)',{exact:false}).waitFor();
  if(['down','limit','cancel'].includes(scenario)){
    assert.equal(await phone.inputValue(),'9000000000');
    assert.ok(await consent.isChecked());
    assert.equal(starts.length,1);
    assert.equal(await page.evaluate(()=>window.proofs),1);
    assert.equal(configs,scenario==='down'?3:2);
    await send.click();
  }
  await page.locator('#patient-name').waitFor({timeout:120000});
  assert.deepEqual(starts,['/api/auth/mobile/login/start','/api/auth/mobile/signup/start']);
  assert.equal(configs,scenario==='slow'?2:scenario==='down'?4:3);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  console.log('PASS',scenario,width,configs,starts.length);
  await page.close();
 }
} finally {await browser.close()}
