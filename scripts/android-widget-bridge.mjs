// Only the synthetic Spring test sends and receives messages on these pipes.
import { chromium } from 'playwright';
import { createInterface } from 'node:readline';
import { resolve, sep } from 'node:path';
import { existsSync } from 'node:fs';
import assert from 'node:assert/strict';

const root = resolve(process.argv[2]);
const origin = 'https://mydentalplatform.com';
const input = createInterface({input:process.stdin});
const replies = input[Symbol.asyncIterator]();
const browser = await chromium.launch({executablePath: process.env.CHROME_BIN});
try {
  const page = await browser.newPage({viewport:{width:360,height:740}, isMobile:true,
    serviceWorkers:'block', reducedMotion:'reduce'});
  page.setDefaultTimeout(15000);
  await page.addInitScript(() => {window.Capacitor={Plugins:{App:{addListener(){}}}};});
  let pilot=false;
  await page.route('**/*', async route => {
    const req=route.request();
    const url=new URL(req.url());
    if(url.origin!==origin)return route.abort();
    const path=url.pathname;
    if(path==='/api/auth/refresh')return route.fulfill({status:401,json:{},headers:pilot?{'X-MDP-Phone-Login':'patient-in-v1'}:{}});
    if(req.method()==='POST' && ['/api/auth/phone-login/start','/api/auth/phone-login/verify'].includes(path)){
      process.stdout.write(JSON.stringify({path,body:req.postDataJSON()})+'\n');
      const data=JSON.parse((await replies.next()).value);
      return route.fulfill({status:data.status,json:data.body});
    }
    if(path==='/api/patient/account/session')return route.fulfill({json:{profile:{accountLabel:'Synthetic patient'},appointments:[]}});
    if(path.startsWith('/api/'))return route.fulfill({json:[]});
    const file=resolve(root,req.isNavigationRequest()?'index.html':path.slice(1));
    return file.startsWith(root+sep)&&existsSync(file)?route.fulfill({path:file}):route.abort();
  });
  await page.goto(origin+'/account');
  await page.getByLabel('Email address').waitFor();
  assert.equal(await page.locator('#mobile-login').count(),0);
  pilot=true;
  await page.reload();
  await page.getByRole('button',{name:'Continue with email'}).click();
  await page.getByLabel('Email address').waitFor();
  await page.goto(origin+'/account');
  for(const [selector,value] of [['#mobile-login','9000000000'],['#mobile-code','123456']]){
    await page.locator(selector).fill(value);
    await page.locator(selector).press('Enter');
  }
  await page.waitForURL(u=>u.pathname==='/appointments');
  assert.ok(await page.evaluate(()=>![location.href,JSON.stringify(localStorage),JSON.stringify(sessionStorage)]
    .some(s=>s.includes('9000000000')||s.includes('123456'))));
} finally {
  input.close();
  process.stdin.pause();
  await browser.close();
}
