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
  for(const width of (dir?[360]:[320,360,412,740])){
    const page=await browser.newPage({viewport:{width,height:width===740?360:740},isMobile:true,serviceWorkers:'block',reducedMotion:'reduce'});
    page.setDefaultTimeout(9000);
    await page.addInitScript(()=>{
      const now=Date.now;
      window.advance=()=>{Date.now=()=>now()+301000;document.dispatchEvent(new Event('visibilitychange'));};
      window.Capacitor={Plugins:{App:{addListener(event,handler){if(event==='backButton')window.backPress=handler;}}}};
    });
    let state='off',starts=0,checks=0;
    const errors=[];
    page.on('pageerror',()=>errors.push('browser exception'));
    await page.route('**/*',async route=>{
      const req=route.request();
      const {origin:host,pathname:path}=new URL(req.url());
      if(host!==origin)return route.abort();
      if(path.startsWith('/api/auth/')){
        if(path==='/api/auth/phone-enrollment/start'&&req.method()==='POST')starts++;
        if(path==='/api/auth/phone-enrollment/verify')checks++;
        if(dir){
          const headers=await req.allHeaders();
          const response=await fetch('http://127.0.0.1:'+port+path,{method:req.method(),redirect:'error',
            headers:Object.fromEntries(Object.entries(headers).filter(([key])=>['content-type','origin','authorization','cookie'].includes(key))),
            body:req.postData()??undefined});
          console.log(req.method(),path,response.status,response.headers.get('allow')??'');
          const out=Object.fromEntries(response.headers.entries());
          delete out['content-length'];
          delete out['transfer-encoding'];
          if(response.headers.has('set-cookie'))out['set-cookie']=response.headers.getSetCookie().join('\n');
          const data=Buffer.from(await response.arrayBuffer());
          if(path.endsWith('/verify')&&response.ok){
            const replay=await fetch('http://127.0.0.1:'+port+path,{method:'POST',redirect:'error',headers:{
              origin,'content-type':'application/json',cookie:headers.cookie??'',authorization:headers.authorization??''},body:req.postData()});
            if(replay.status!==400)errors.push('replay');
          }
          return route.fulfill({status:response.status,headers:out,body:data});
        }
        if(path==='/api/auth/refresh')return route.fulfill({json:{user:{role:'patient',id:'lab',email:'lab@example.test'},accessToken:'fixture',expiresIn:1800}});
        if(req.method()==='OPTIONS')return route.fulfill({status:200,headers:{Allow:state==='off'?'GET, HEAD, OPTIONS':'POST, OPTIONS'}});
        if(state==='expire')return route.fulfill({status:202,json:{challengeId:'12345678-1234-1234-1234-123456789012',expiresInSeconds:300,resendAfterSeconds:60}});
        return route.fulfill({status:400,json:{}});
      }
      if(path==='/api/patient/account/session')return route.fulfill({json:{profile:{accountLabel:'Synthetic patient'},appointments:[]}});
      if(path.startsWith('/api/'))return route.fulfill({json:[]});
      const file=resolve(root,req.isNavigationRequest()?'index.html':path.slice(1));
      return file.startsWith(root+sep)&&existsSync(file)?route.fulfill({path:file}):route.abort();
    });
    const menu=page.locator('.patient-visits-heading summary');
    const open=async()=>{await menu.press('Enter');await page.getByRole('button',{name:'Mobile sign-in'}).click();};
    const phone=page.locator('#link-phone'),password=page.locator('#link-password');
    const send=page.getByRole('button',{name:'Send verification code'});
    const snap=async title=>{
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1&&
        [...document.querySelectorAll('dialog[open]')].every(el=>el.scrollWidth<=el.clientWidth+1)));
      if(process.env.SHOTS)await page.screenshot({path:process.env.SHOTS+'-'+width+'-'+title+'.png'});
    };
    await page.goto(origin+(dir?'/account':'/appointments'));
    if(dir){
      await page.getByLabel('Email address').fill('lab@example.test');
      await page.locator('#auth-password').fill('OnlyFixture123!');
      await page.locator('#auth-password').press('Enter');
    }
    await open();
    if(!dir){
      await page.getByText(/Mobile setup is unavailable/).waitFor();
      assert.equal(await password.count(),0);
      await page.evaluate(()=>window.backPress({canGoBack:true}));
      await page.waitForFunction(()=>document.activeElement?.tagName==='SUMMARY');
      state='denied';
      await open();
      await phone.waitFor();
      await snap('form');
      await page.evaluate(()=>document.documentElement.style.fontSize='200%');
      await snap('large');
      await page.evaluate(()=>document.documentElement.style.fontSize='');
    }
    await phone.fill('9000000001');
    await password.fill('OnlyFixture123!');
    await send.click();
    assert.equal(starts,0);
    await page.locator('dialog[open] input[type=checkbox]').check();
    await send.click();
    await page.locator('dialog[open] [role=alert]').waitFor();
    assert.equal(await password.inputValue(),'');
    state='expire';
    await phone.fill('9000000000');
    await password.fill('OnlyFixture123!');
    await send.click();
    await page.locator('#link-code').waitFor();
    await snap('code');
    assert.equal(starts,2);
    if(!dir){
      await page.evaluate(()=>window.advance());
      await page.getByText(/Code expired/).waitFor();
      assert.equal(checks,0);
    }else{
      for(const value of ['111111','123456']){
        await page.locator('#link-code').fill(value);
        await page.locator('#link-code').press('Enter');
        if(value==='111111')await page.locator('dialog[open] [role=alert]').waitFor();
      }
      await page.getByText(/Number linked/).waitFor();
      await page.getByRole('button',{name:'Close',exact:true}).click();
      writeFileSync(dir+'/advance','1');
      for(let n=0;n<25&&!existsSync(dir+'/advanced');n++)await pause(200);
      await menu.press('Enter');
      await page.locator('.patient-visits-heading').getByRole('button',{name:'Sign out'}).click();
      await page.locator('#mobile-login').waitFor();
      await page.getByRole('button',{name:'Continue with email'}).click();
      await page.getByLabel('Email address').waitFor();
      await page.goto(origin+'/account');
      await page.locator('#mobile-login').fill('9000000000');
      await page.locator('#mobile-login').press('Enter');
      await page.locator('#mobile-code').fill('123456');
      await page.locator('#mobile-code').press('Enter');
      await menu.waitFor();
    }
    assert.deepEqual(errors,[]);
    assert.ok(await page.evaluate(()=>![location.href,JSON.stringify(localStorage),JSON.stringify(sessionStorage)]
      .some(s=>s.includes('OnlyFixture123!')||s.includes('9000000000')||s.includes('123456'))));
    console.log('PASS enrollment',width,dir?'Spring':'synthetic');
    await page.close();
  }
} finally {await browser.close();}
