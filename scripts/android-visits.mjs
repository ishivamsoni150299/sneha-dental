// Only extracted files and synthetic API responses. Never send a change or join a room.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {resolve,sep} from 'node:path';

const root=resolve(process.argv[2] || 'dist/android');
const origin='https://mydentalplatform.com';
const clinicDay=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata'});
const date=offset=>clinicDay.format(new Date(Date.now()+offset*86400000));
const visit={id:'v1',bookingRef:'FIXTURE-01',clinicName:'Example Dental',doctorName:'Dr. Example',
  doctorId:'d1',clinicId:'c1',clinicPhone:'+910000000000',clinicAddress:'Test Avenue',
  consultationMode:'video',date:date(3),time:'10:00',status:'confirmed',service:'Checkup'};
const records=[{...visit,id:'v3',status:'completed',date:date(-2),clinicName:'Past Clinic'},
  {...visit,id:'v2',status:'pending',date:date(5),clinicName:'Later Clinic',consultationMode:'in_person'},visit];
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN});
try {
  for(const width of [412,320,740,360]){
    const page=await browser.newPage({viewport:{width,height:width===740?360:740},serviceWorkers:'block',isMobile:true,reducedMotion:'reduce'});
    page.setDefaultTimeout(9000);
    let mode='visits',role='patient',sessions=0;
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(()=>{
      window.Capacitor={Plugins:{App:{addListener(n,fn){if(n==='backButton') window.backPress=fn;},
        minimizeApp(){window.minimized=true;}}}};
    });
    await page.route('**/*',route=>{
      const req=route.request();
      const {origin:host,pathname:path}=new URL(req.url());
      if(host!==origin)return route.abort();
      if(path==='/api/auth/refresh')return route.fulfill({json:{user:{id:'demo',role,email:'demo@example.test'},accessToken:'fixture',expiresIn:3600}});
      if(req.method()!=='GET'){errors.push(path);return route.abort();}
      if(path==='/api/patient/account/session'){
        sessions++;
        if(mode==='error')return route.fulfill({status:503,json:{message:'Unavailable'}});
        return route.fulfill({json:{profile:{accountLabel:'Synthetic patient'},appointments:mode==='empty'?[]:records}});
      }
      if(path.endsWith('/slots'))return route.fulfill({json:['11:00','11:30']});
      if(path.startsWith('/api/'))return route.fulfill({json:[]});
      const file=resolve(root,req.isNavigationRequest()?'index.html':path.slice(1));
      return file.startsWith(root+sep)&&existsSync(file)?route.fulfill({path:file}):route.abort();
    });
    await page.goto(origin+'/account');
    const cards=page.locator('.patient-visit-card');
    const first=cards.first();
    const join=first.getByRole('button',{name:'Join video call'});
    await join.waitFor();
    console.log(width,'time', (await first.locator('.patient-visit-time').boundingBox()).y,'join',(await join.boundingBox()).y);
    if(process.env.SHOTS)await page.screenshot({path:process.env.SHOTS+'-'+width+'.png'});
    const tabs=page.locator('.patient-tab-bar');
    if(!process.env.BASELINE){
      const action=await join.boundingBox();
      assert.ok(action.y>=0 && action.y+action.height<=(await tabs.boundingBox()).y);
    }
    const disclosure=first.locator('summary');
    await disclosure.evaluate(el=>el.scrollIntoView({block:'center'}));
    await disclosure.press('Enter');
    await first.getByText('FIXTURE-01').waitFor();
    await page.waitForTimeout(200);
    if(process.env.SHOTS)await page.screenshot({path:process.env.SHOTS+'-detail-'+width+'.png'});
    await page.evaluate(()=>window.backPress({canGoBack:true}));
    await page.evaluate(()=>window.scrollTo(0,0));
    const menu=page.getByRole('button',{name:'Open navigation menu'});
    const account=page.locator('.patient-visits-heading summary');
    for(const target of [menu,account,join]){
      const box=await target.boundingBox();
      assert.ok(box.height>=44 && box.width>=44);
    }
    await menu.press('Enter');
    await page.locator('#platform-mobile-menu').waitFor();
    await page.evaluate(()=>window.backPress({canGoBack:true}));
    await page.locator('#platform-mobile-menu').waitFor({state:'detached'});
    await page.evaluate(()=>document.documentElement.style.fontSize='200%');
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    if(process.env.SHOTS)await page.screenshot({path:process.env.SHOTS+'-text-'+width+'.png'});
    {
      await disclosure.focus();
      await page.keyboard.press('Tab');
      assert.ok(await join.evaluate(el=>document.activeElement===el));
      if(process.env.SHOTS){
        await page.waitForTimeout(400);
        await page.screenshot({path:process.env.SHOTS+'-focus-'+width+'.png'});
      }
      console.log('bounds',await join.boundingBox(),await tabs.boundingBox());
      if(!process.env.BASELINE)await page.waitForFunction(()=>{
        const rect=document.activeElement.getBoundingClientRect();
        return rect.top>=0 && rect.bottom<=document.querySelector('.patient-tab-bar').getBoundingClientRect().top;
      });
    }
    await account.press('Enter');
    await page.getByRole('button',{name:'Sign out',exact:true}).waitFor();
    if(process.env.SHOTS)await page.screenshot({path:process.env.SHOTS+'-large-'+width+'.png'});
    console.log(width,'large',await page.evaluate(()=>document.documentElement.scrollWidth));
    if(!process.env.BASELINE){
      const title=await page.locator('.patient-visits-heading h1').boundingBox();
      const explore=await menu.boundingBox();
      assert.ok(explore.x+explore.width<=title.x);
    }
    if(!process.env.BASELINE)assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await page.evaluate(()=>window.backPress({canGoBack:true}));
    assert.ok(await account.evaluate(el=>!el.parentElement.open && document.activeElement===el));
    await page.evaluate(async()=>{
      document.documentElement.style.fontSize='';
      await document.fonts.ready;
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
      window.scrollTo({top:0,behavior:'instant'});
    });
    if(process.env.BASELINE){await page.close();continue;}
    assert.match(await first.innerText(),/Example Dental/);
    assert.match(await first.innerText(),/Confirmed/);
    assert.match(await cards.nth(1).innerText(),/Awaiting clinic/);
    assert.equal(await cards.nth(1).locator('app-video-consultation').count(),0);
    assert.equal(await cards.last().locator('[data-visit-change]').count(),0);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    const back=()=>page.evaluate(()=>window.backPress({canGoBack:true}));
    const button=name=>first.getByRole('button',{name,exact:true});
    const cancel=button('Cancel'), change=button('Change time');
    // After resetting 200% text, wait for normal-size reflow before measuring.
    if(width!==740) await page.waitForFunction(el=>el.getBoundingClientRect().bottom<=document.querySelector(".patient-tab-bar").getBoundingClientRect().top,await cancel.elementHandle(),{timeout:2000});
    const box=await cancel.boundingBox();
    console.log(width,'cancel',box,await tabs.boundingBox());
    assert.ok(box.height>=44 && (width===740 || box.y+box.height<=(await page.locator('.patient-tab-bar').boundingBox()).y));
    await first.locator('summary').press('Enter');
    await first.getByText('FIXTURE-01').waitFor();
    await cards.nth(1).locator('summary').press('Enter');
    await back();
    assert.ok(await cards.nth(1).locator('summary').evaluate(el=>!el.parentElement.open && document.activeElement===el));
    await back();
    await first.getByText('FIXTURE-01').waitFor({state:'hidden'});
    await cancel.press('Enter');
    await button('Yes, cancel').waitFor();
    await page.waitForFunction(()=>document.activeElement.hasAttribute('data-visit-keep'));
    await back();
    await page.waitForFunction(()=>document.activeElement.hasAttribute('data-visit-cancel'));
    await change.press('Enter');
    await page.waitForFunction(()=>document.activeElement.type==='date');
    await first.getByText('11:00 AM',{exact:true}).waitFor();
    assert.ok(await button('Save request').isDisabled());
    await first.getByText('11:00 AM',{exact:true}).click();
    await button('Save request').and(page.locator('button:enabled')).waitFor({timeout:2000});
    assert.ok(await button('Save request').isEnabled());
    await page.keyboard.press('Escape');
    await page.waitForFunction(()=>document.activeElement.hasAttribute('data-visit-change'));
    await change.click();
    await button('Keep current time').waitFor();
    await back();
    await change.waitFor();
    assert.ok(!await page.evaluate(()=>window.minimized));
    const refresh=page.getByRole('button',{name:'Refresh',exact:true});
    records[2]={...visit,consultationMode:'in_person',date:date(0)};
    await refresh.click();
    await first.getByText('Test Avenue').waitFor();
    assert.equal(await cancel.count(),0);
    await page.getByRole('heading',{name:'Today',exact:true}).waitFor();
    records[2]=visit;
    mode='error';
    await refresh.click();
    await page.getByRole('alert').first().waitFor();
    assert.equal(await cards.count(),3);
    mode='empty';
    await refresh.click();
    await page.getByText('No linked appointments yet').waitFor();
    assert.equal(await cards.count(),0);
    mode='error';
    await page.goto(origin+'/appointments');
    const retry=page.getByRole('button',{name:'Try again',exact:true});
    await retry.waitFor();
    mode='visits';
    await retry.press('Enter');
    await join.waitFor();
    const reads=sessions;
    role='dentist';
    await page.goto(origin+'/appointments');
    await page.getByText('Use a separate patient session').waitFor();
    assert.equal(sessions,reads);
    assert.equal(await cards.count(),0);
    assert.deepEqual(errors,[]);
    console.log('PASS visits',width,'order, Back, keyboard, change, cancel, 24h cutoff, errors, empty, role');
    await page.close();
  }
} finally {await browser.close();}
