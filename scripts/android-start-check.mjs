// Run on extracted Lab assets only. Simulated failures never reach a provider.
import {chromium} from 'playwright';
import {resolve,sep} from 'node:path';
import {existsSync} from 'node:fs';
import assert from 'node:assert/strict';
const root=resolve(process.argv[2]), origin='https://mydentalplatform.com';
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN});
try {
 for (const width of [320,360,412,740]) {
  const page=await browser.newPage({viewport:{width,height:width===740?360:740},serviceWorkers:'block',reducedMotion:'reduce'});
  page.setDefaultTimeout(8000);
  let stage='config', starts=0;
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
    if(p==='/api/auth/refresh')return route.fulfill({status:401,headers:{'X-MDP-Phone-Login':'patient-in-v2','X-MDP-Mobile-Backup':'patient-v1'},json:{}});
    if(p==='/api/auth/mobile/config')return route.fulfill({status:stage==='config'?503:200,json:{version:2,site:'offline-fixture'}});
    if(p==='/api/auth/mobile/login/start'){
      starts++;
      assert.equal((await r.allHeaders()).origin,origin);
      assert.deepEqual(r.postDataJSON(),{phone:'+919000000000',proof:'isolated-fixture-only',consent:true});
      if(stage==='network')return route.abort();
      return route.fulfill({status:stage==='server'?400:202,json:{challengeId:'11111111-1111-4111-8111-111111111111',expiresInSeconds:300,resendAfterSeconds:60}});
    }
    if(p.startsWith('/api/'))return route.fulfill({json:[]});
    const file=resolve(root,r.isNavigationRequest()?'index.html':p.slice(1));
    return file.startsWith(root+sep)&&existsSync(file)?route.fulfill({path:file}):route.abort();
  });
  await page.goto(origin+'/account');
  const phone=page.locator('#mobile-login');
  if(process.env.SHOTS){await phone.waitFor();await page.waitForTimeout(350);await page.screenshot({path:process.env.SHOTS+'-'+width+'.png'});}
  await phone.fill('9000000000');
  for(const [s,label] of Object.entries({config:'M1',cancel:'M2',timeout:'M3',server:'M4',network:'M5'})){
    stage=s;await page.evaluate(s=>window.mode=s,s);
    await phone.press('Enter');
    const alert=page.locator('.phone-login [role=alert]');
    if(process.env.BASELINE){await page.waitForTimeout(250);await alert.waitFor();console.log('baseline',s,(await alert.innerText()).startsWith('Could not request a code'));continue;}
    await page.getByText(label,{exact:false}).first().waitFor();
    assert.doesNotMatch(await alert.innerText(),/9000000000|fixture/);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    assert.ok(await page.getByRole('button',{name:'Continue with email'}).isEnabled());
  }
  if(process.env.BASELINE){await page.close();continue;}assert.equal(starts,2);
  stage='accepted';await phone.press('Enter');await page.locator('#mobile-code').waitFor();
  assert.equal(starts,3);
  console.log('PASS',width);
  await page.close();

 }
}finally{await browser.close()}
