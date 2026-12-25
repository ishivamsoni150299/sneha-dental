// Local APK only, synthetic sessions, no outbound requests.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {resolve,sep} from 'node:path';
const root=resolve(process.argv[2]||'dist/android');
const origin='https://mydentalplatform.com';
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN});
try {
  for(const [role,path,nav] of [
    ['patient','/appointments','.patient-tab-bar'],
    ['dentist','/professional/workspace','.professional-workspace-tabs'],
    ['clinic-admin','/business/clinic/dashboard','.platform-mobile-nav'],
    ['platform-admin','/business/patient-requests','.platform-mobile-nav']
  ]){
    const page=await browser.newPage({viewport:{width:320,height:720},reducedMotion:'reduce',isMobile:true,serviceWorkers:'block'});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(()=>window.Capacitor={Plugins:{App:{addListener(n,f){if(n==='backButton')window.backPress=f;},minimizeApp(){window.minimized=true;}}}});
    await page.route('**/*',route=>{
      const req=route.request(),url=new URL(req.url()),p=url.pathname;
      if(url.origin!==origin)return route.abort();
      if(p==='/api/auth/refresh')return route.fulfill({json:{user:{id:'fixture',role,email:'staff@example.test',clinicId:role==='clinic-admin'?'clinic':null},accessToken:'fixture',expiresIn:3600}});
      if(req.method()!=='GET'){errors.push(p);return route.abort();}
      if(p==='/api/patient/account/session')return route.fulfill({json:{profile:{accountLabel:'Synthetic patient'},appointments:[]}});
      if(p==='/api/providers/me')return route.fulfill({json:{verificationStatus:'verified',locations:[]}});
      if(p==='/api/clinics/current')return route.fulfill({json:{id:'clinic',clinicId:'clinic',name:'Example Dental',plan:'free',subscriptionStatus:'active'}});
      if(p.startsWith('/api/'))return route.fulfill({json:[]});
      const file=resolve(root,req.isNavigationRequest()?'index.html':p.slice(1));
      return file.startsWith(root+sep)&&existsSync(file)?route.fulfill({path:file}):route.abort();
    });
    await page.goto(origin+path);
    await page.locator(nav).waitFor({timeout:8000});
    for(const [width,height] of [[320,720],[360,740],[412,840],[740,360]]){
      await page.setViewportSize({width,height});
      for(const scale of [1,2]){
        await page.evaluate(scale=>document.documentElement.style.setProperty('font-size',scale*100+'%','important'),scale);
        await page.waitForTimeout(350);
        const metrics=await page.locator(nav).evaluate(n=>({overflow:document.documentElement.scrollWidth-innerWidth,
          pos:getComputedStyle(n).position,buttons:[...n.querySelectorAll('a,button')].filter(b=>b.offsetWidth).map(b=>[b.innerText,b.offsetWidth,b.offsetHeight,b.scrollWidth-b.clientWidth])}));
        console.log(role,width,scale,JSON.stringify(metrics));
        if(!process.env.BASELINE){
          assert.equal(metrics.overflow,0);
          assert.equal(metrics.buttons.length,role==='dentist'?3:4);
          for(const [label,w,h,overflow] of metrics.buttons){
            assert.ok(w>=48&&h>=48&&overflow<=1,label+' bounds');
          }
          assert.equal(await page.locator(nav+' [aria-current=page],'+nav+' [aria-pressed=true]').count(),1);
          await page.evaluate(()=>document.documentElement.toggleAttribute('data-ime',true));
          assert.ok(await page.locator(nav).isHidden());
          await page.evaluate(()=>document.documentElement.removeAttribute('data-ime'));
          assert.ok(await page.locator(nav).isVisible());
        }
        if(process.env.SHOTS)await page.screenshot({path:process.env.SHOTS+'-'+role+'-'+width+'-'+scale+'.png'});
      }
    }
    if(!process.env.BASELINE){
      const active=page.locator(nav+' [aria-current=page],'+nav+' [aria-pressed=true]');
      await active.focus();
      assert.ok(await active.evaluate(e=>document.activeElement===e));
      if(role==='platform-admin'){
        assert.equal(await active.innerText(),'Requests');
        const more=page.locator('[aria-controls=platform-more-menu]');
        await more.press('Enter');
        await page.locator('dialog[open] a[href="/business/leads"]').waitFor();
        await page.evaluate(()=>window.backPress({canGoBack:true}));
        await page.locator('dialog[open]').waitFor({state:'hidden'});
        await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-controls')==='platform-more-menu');
      }
      await page.evaluate(()=>window.backPress({canGoBack:false}));
      assert.equal(await page.evaluate(()=>window.minimized),true);
    }
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('PASS navigation',role);
  }
}finally{await browser.close();}
