// Extracted APK only. No request can leave Chromium for a public host.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {existsSync,readFileSync,writeFileSync} from 'node:fs';
import {resolve,sep} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
const origin='https://mydentalplatform.com';
const root=resolve(process.argv[2]);
const dir=process.env.LAB_BRIDGE;
const port=dir && Number(readFileSync(dir+'/port','utf8'));
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN});
try {
  for(const width of [360]){
    const page=await browser.newPage({viewport:{width,height:width===740?360:740},isMobile:true,serviceWorkers:'block',reducedMotion:'reduce'});
    page.setDefaultTimeout(9000);
    await page.addInitScript(()=>{
      const now=Date.now;
      window.advance=()=>{Date.now=()=>now()+301000;document.dispatchEvent(new Event('visibilitychange'));};
      window.Capacitor={Plugins:{MobileCheck:{verify:async()=>({token:window.deny?'denied':'synthetic'+crypto.randomUUID()})},App:{addListener(event,handler){if(event==='backButton')window.backPress=handler;}}}};
    });
    assert.ok(dir);let sessions=0;
    const errors=[];
    page.on('pageerror',()=>errors.push('browser exception'));
    await page.route('**/*',async route=>{
      const req=route.request();
      const {origin:host,pathname:path}=new URL(req.url());
      if(host!==origin)return route.abort();
      if(path.startsWith('/api/auth/')||path==='/api/patient/account/session'){
        {
          const headers=await req.allHeaders();
          const response=await fetch('http://127.0.0.1:'+port+path,{method:req.method(),redirect:'error',
            headers:Object.fromEntries(Object.entries(headers).filter(([key])=>['content-type','origin','authorization','cookie'].includes(key))),
            body:req.postData()??undefined});
          console.log(req.method(),path,response.status,response.headers.get('allow')??'');
          if(path.endsWith("/session")){if(response.ok)sessions++;else errors.push("session");}
          const out=Object.fromEntries(response.headers.entries());
          delete out['content-length'];
          delete out['transfer-encoding'];
          if(response.headers.has('set-cookie'))out['set-cookie']=response.headers.getSetCookie().join('\n');
          const data=Buffer.from(await response.arrayBuffer());
          if((path.endsWith("/verify")||path.endsWith("/redeem"))&&response.ok){
            const replay=await fetch('http://127.0.0.1:'+port+path,{method:'POST',redirect:'error',headers:{
              origin,'content-type':'application/json',cookie:headers.cookie??'',authorization:headers.authorization??''},body:req.postData()});
            if(replay.status!==400)errors.push('replay');
          }
          return route.fulfill({status:response.status,headers:out,body:data});
        }
      }
      if(path.startsWith('/api/'))return route.fulfill({json:[]});
      const file=resolve(root,req.isNavigationRequest()?'index.html':path.slice(1));
      return file.startsWith(root+sep)&&existsSync(file)?route.fulfill({path:file}):route.abort();
    });
    const menu=page.locator('.patient-visits-heading summary');
    const out=async()=>{
      await menu.press('Enter');
      await page.locator('.patient-visits-heading').getByRole('button',{name:'Sign out'}).click();
      await page.locator('#mobile-login').waitFor();
    };
    const type=async(id,value)=>{
      await page.locator('#'+id).fill(value);
      await page.locator('#'+id).press('Enter');
    };
    await page.goto(origin+'/account?mode=signup');
    const phone=page.locator('#mobile-login');
    await phone.fill('9000000000');
    for(const w of [320,412,740,360]){
      await page.setViewportSize({width:w,height:w===740?360:740});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    }
    await phone.press('Enter');
    await page.waitForFunction(()=>document.activeElement.hasAttribute('data-registration-consent'));
    await page.locator('[data-registration-consent]').check();
    await page.evaluate(()=>window.deny=true);
    const refused=page.waitForResponse(r=>r.url().endsWith('/signup/start'));
    await phone.press('Enter');
    assert.equal((await refused).status(),400);
    await page.evaluate(()=>window.deny=false);
    await phone.press('Enter');
    await page.locator('#patient-name').fill('Sample Patient');
    await pause(350);
    const wrong=page.waitForResponse(r=>r.url().endsWith('/signup/verify'));
    await type('mobile-code','111111');
    assert.equal((await wrong).status(),400);
    await type('mobile-code','123456');
    await menu.waitFor();
    await pause(350);
    await page.reload();
    await menu.waitFor();
    await pause(350);
    assert.ok(sessions>=2);
    assert.equal(await page.locator('.patient-visits-heading a[href*=recovery]').count(),0);
    assert.equal(await page.getByText(/Mobile only. You need/).count(),1);
    writeFileSync(dir+'/advance','1');
    for(let n=0;n<25&&!existsSync(dir+'/advanced');n++)await pause(200);
    await out();
    await type('mobile-login','9000000000');
    await page.locator('#mobile-code').waitFor();
    await pause(350);
    await type('mobile-code','123456');
    await menu.waitFor();
    await pause(350);
    await menu.press('Enter');
    await page.getByRole('button',{name:'Create backup code'}).click();
    const secret=await page.locator('[data-backup]').textContent();
    assert.ok(secret?.length===64);
    await page.getByRole('button',{name:'Hide code'}).click();
    const fixture=async (name,done)=>{
      writeFileSync(dir+'/'+name,'1');
      for(let n=0;n<25&&!existsSync(dir+'/'+done);n++)await pause(200);
      assert.ok(existsSync(dir+'/'+done));
    };
    await fixture('cap','capped');
    await menu.press('Enter');
    await page.locator('.patient-visits-heading').getByRole('button',{name:'Sign out'}).click();
    await page.getByText(/Texts are paused/).waitFor();
    await page.getByText('Use a mobile backup code').click();
    const saved=page.getByLabel('One-use backup code');
    await saved.fill(secret);
    await saved.press('Enter');
    await menu.press('Enter');
    await page.getByRole('button',{name:'Create backup code'}).click();
    await page.getByText(/confirm creation/).waitFor();
    await fixture('resetFixture','resetDone');
    await menu.press('Enter');
    await page.reload();
    await menu.waitFor();
    await out();
    await page.getByRole('button',{name:'Continue with email'}).click();
    await page.getByLabel('Email address').fill('lab@example.test');
    await type('auth-password','OnlyFixture123!');
    await menu.press('Enter');
    await page.getByRole('button',{name:'Mobile sign-in'}).click();
    await page.locator('#link-phone').fill('9000000001');
    await page.locator('#link-password').fill('OnlyFixture123!');
    await page.locator('dialog[open] input[type=checkbox]').check();
    await page.getByRole('button',{name:'Send verification code'}).click();
    await page.locator('#link-code').waitFor();
    await pause(350);
    await type('link-code','123456');
    await page.getByText(/Number linked/).waitFor();
    assert.deepEqual(errors,[]);
    console.log('PASS public patient signup, refresh, login, email link, replay protection');
  }
} finally {await browser.close();}
