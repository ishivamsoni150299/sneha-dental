// Synthetic protocol fixtures. No network traffic leaves the browser.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {resolve,sep} from 'node:path';

const root=resolve(process.argv[2] || 'dist/android');
const origin='https://mydentalplatform.com';
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN});
try {
  for(const width of [320,360,412,740]){
    const page=await browser.newPage({viewport:{width,height:width===740?360:740},isMobile:true,serviceWorkers:'block',reducedMotion:'reduce'});
    page.setDefaultTimeout(6500);
    const errors=[];
    let registration=false, starts=0, checks=0;
    const phone='+919000000009',challengeId='10000000-1111-2222-3333-444444444444';
    page.on('pageerror',err=>errors.push(err.message));
    await page.addInitScript(()=>window.Capacitor={Plugins:{App:{addListener(n,fn){if(n==='backButton') window.backPress=fn;}}}});
    await page.route('**/*',route=>{
      const req=route.request(),{origin:host,pathname:path}=new URL(req.url());
      if(host!==origin)return route.abort();
      if(path==='/api/auth/refresh')return route.fulfill({status:401,json:{},headers:{
        'X-MDP-Phone-Login':'patient-in-v1',...(registration?{'X-MDP-Phone-Registration':'patient-v1'}:{})
      }});
      if(registration && path==='/api/auth/phone-registration/start' && req.method()==='POST'){
        starts++;
        assert.deepEqual(req.postDataJSON(),{phone,consentVersion:'patient-v1'});
        return route.fulfill({status:202,json:{challengeId,expiresInSeconds:300,resendAfterSeconds:60}});
      }
      if(registration && path==='/api/auth/phone-registration/verify' && req.method()==='POST'){
        checks++;
        assert.deepEqual(req.postDataJSON(),{phone,consentVersion:'patient-v1',challengeId,code:'123456'});
        return checks===1?route.fulfill({status:400,json:{detail:'private account state'}}):route.fulfill({status:204});
      }
      if(req.method()!=='GET'){errors.push(path);return route.abort();}
      if(path.startsWith('/api/'))return route.fulfill({json:[]});
      const file=resolve(root,req.isNavigationRequest()?'index.html':path.slice(1));
      return file.startsWith(root+sep)&&existsSync(file)?route.fulfill({path:file}):route.abort();
    });
    const snap=async name=>{
      await page.waitForTimeout(150);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),name);
      if(process.env.SHOTS)await page.screenshot({path:process.env.SHOTS+'-'+width+'-'+name+'.png'});
    };
    const number=page.locator('#mobile-login'), code=page.locator('#mobile-code');
    const consent=page.locator('[data-registration-consent]');
    const email=page.getByLabel('Email address');
    await page.goto(origin+'/account?mode=signup');
    await email.waitFor();
    assert.equal(await number.count(),0);
    await snap('legacy');
    registration=true;
    await page.reload();
    await number.waitFor();
    await snap('registration');
    for(const role of ['Dentist','Clinic','Patient']){
      await page.locator('.account-type-choice').getByText(role,{exact:true}).click();
      if(role!=='Patient'){await email.waitFor();assert.equal(await consent.count(),0);}
    }
    await number.fill(phone.slice(3));
    await number.press('Enter');
    await page.waitForFunction(()=>document.activeElement.hasAttribute('data-registration-consent'));
    assert.equal(starts,0);
    await consent.press('Space');
    await number.press('Enter');
    await code.waitFor();
    await page.waitForFunction(()=>document.activeElement.id==='mobile-code');
    await code.fill('123456');
    await code.press('Enter');
    await page.getByRole('alert').filter({hasText:'Could not verify'}).waitFor();
    assert.equal(await code.inputValue(),'');
    assert.doesNotMatch(await page.locator('body').innerText(),/private account state/);
    await code.fill('123456');
    await code.press('Enter');
    await page.locator('[data-proof]').waitFor();
    assert.equal(new URL(page.url()).pathname,'/account');
    await page.getByRole('button',{name:'Sign in',exact:true}).click();
    await number.waitFor();
    assert.equal(await number.inputValue(),'');
    await page.reload();
    await number.waitFor();
    await page.getByRole('button',{name:'Create account',exact:true}).click();
    await consent.waitFor();
    await number.fill(phone.slice(3));await consent.check();await number.press('Enter');
    await code.waitFor();
    await page.evaluate(()=>window.backPress({canGoBack:true}));
    await consent.waitFor();
    assert.equal(await consent.isChecked(),false);
    await page.evaluate(()=>document.documentElement.style.fontSize='200%');
    await snap('large');
    await page.getByRole('button',{name:'Continue with email'}).click();
    await email.waitFor();
    assert.deepEqual(errors,[]);
    assert.equal(starts,2);assert.equal(checks,2);
    console.log('PASS registration',width);
    await page.close();
  }
} finally {await browser.close();}
