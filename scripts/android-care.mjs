// Only extracted files and synthetic API responses. Never send a change or join a room.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {resolve,sep} from 'node:path';

const root=resolve(process.argv[2] || 'dist/android');
const origin='https://mydentalplatform.com';
const clinicDay=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata'});
const boundary=!!process.env.IST_BOUNDARY;
const instant=Date.parse("2027-12-31T18:29:00Z");
const date=offset=>clinicDay.format(new Date((boundary?instant:Date.now())+offset*86400000));
const visit={id:'v1',bookingRef:'FIXTURE-01',clinicName:'Example Dental',doctorName:'Dr. Example',
  doctorId:'d1',clinicId:'c1',clinicPhone:'+910000000000',clinicAddress:'Test Avenue',
  consultationMode:'video',date:date(3),time:'10:00',status:'confirmed',service:'Checkup'};
const records=[{...visit,id:'v3',status:'completed',date:date(-2),clinicName:'Past Clinic'},
  {...visit,id:'v2',status:'pending',date:date(5),clinicName:'Later Clinic',consultationMode:'in_person'},visit];
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN});
try {
  for(const width of boundary?[360]:[412,320,740,360]){
    const page=await browser.newPage({timezoneId:boundary?"UTC":undefined,viewport:{width,height:width===740?360:740},serviceWorkers:'block',isMobile:true,reducedMotion:'reduce'});
    page.setDefaultTimeout(9000);
    let mode='visits',role='patient',sessions=0;
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(()=>{
      Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia:async()=>{throw new DOMException('Denied','NotAllowedError');}}});
      window.Capacitor={Plugins:{App:{addListener(n,fn){if(n==='backButton') window.backPress=fn;},
        minimizeApp(){window.minimized=true;}}}};
    });
    let joins=0,lookups=0, search, stale=false;
    let from;
    await page.route('**/*',route=>{
      const req=route.request();
      const {origin:host,pathname:path}=new URL(req.url());
      if(host!==origin)return route.abort();
      if(path==='/api/auth/refresh' && role==='guest')return route.fulfill({status:401,json:{}});
      if(path==='/api/auth/refresh')return route.fulfill({json:{user:{id:'demo',role,email:'demo@example.test'},accessToken:'fixture',expiresIn:3600}});
      if(path==='/api/patient/account/appointments/v1/video/join'){
        joins++;
        return route.fulfill({status:joins===1?503:403,json:{message:'Room unavailable'}});
      }
      if(boundary && path==='/api/public/appointments/hold-slot' && req.method()==='POST'){
        assert.equal(req.postDataJSON().date,date(1));
        assert.equal(req.postDataJSON().time,'19:00');
        return route.fulfill({headers:{Date:new Date(instant).toUTCString()},json:{holdToken:'fixture',expiresAt:new Date(instant+600000).toISOString()}});
      }
      if(boundary && path==='/api/public/appointments/hold-slot/fixture' && req.method()==='DELETE')return route.fulfill({status:204});
      if(req.method()!=='GET'){errors.push(path);return route.abort();}
      if(path==='/api/patient/account/session'){
        sessions++;
        if(mode==='error')return route.fulfill({status:503,json:{message:'Unavailable'}});
        return route.fulfill({json:{profile:{accountLabel:'Synthetic patient'},appointments:mode==='unassigned' ? [{...visit,doctorId:null,doctorName:null,consultationMode:'in_person'}] : mode==='empty'?[]:records}});
      }
      if(path==='/api/agent/status')return route.fulfill({json:{available:mode!=='down'}});
      if(path==='/api/v1/providers')return route.fulfill({json:{providers:[],totalCount:0}});
      if(path==='/api/public/video-consultations/status')return route.fulfill({json:{available:true}});
      if(path==='/api/marketplace/clinics')return route.fulfill({json:[{
        id:'c1',name:'Example Dental',doctorName:'Dr. Example',city:'Noida',marketplaceSlug:'free',
        marketplaceProfile:{acceptingNewPatients:true,videoConsultationEnabled:true,videoConsultationFee:400,serviceIds:['root-canal']}
      }]});
      if(path==='/api/marketplace/clinics/free')return route.fulfill({json:{
        id:'c1',name:'Example Dental',marketplaceSlug:'free',marketplaceVerifiedDoctorIds:['d1'],
        marketplaceProfile:{acceptingNewPatients:true,consultationFee:0,videoConsultationEnabled:true,videoConsultationFee:400,serviceIds:['root-canal']}
      }});
      if(path==='/api/public/clinics/c1/doctors')return route.fulfill({json:[{id:'d1',name:'Dr. Example',available:true}]});
      if(path==='/api/v1/dentists'){
        search=new URL(req.url()).searchParams;
        return route.fulfill({json:{totalCount:3,dentists:['free','none','offline'].map((slug,i)=>({
          id:slug,slug,clinicName:'Example Dental',dentistName:'Dr. Example '+i,city:'Noida',consultationFee:i*300,acceptingNewPatients:true
        }))}});
      }
      if(path.endsWith('/availability')){
        lookups++;
        from=new URL(req.url()).searchParams.get('from');
        const slug=path.split('/').at(-2);
        if(slug==='offline')return route.fulfill({status:503,json:{}});
        return route.fulfill({json:{dentistSlug:slug,timezone:'Asia/Kolkata',days:[{date:date(1),slots:stale||slug==='none'?[]:[
          {time:'18:00',startsAt:date(-1)+'T18:00:00+05:30'},{doctorId:'d1',doctorName:'Dr. Example',time:'19:00',startsAt:date(1)+'T19:00:00+05:30'}
        ]}]}});
      }
      if(path.endsWith('/slots') && mode==='slotsError')return route.fulfill({status:503,json:{}});
      if(path.endsWith('/slots') && mode==='retry')return route.fulfill({json:['10:00','11:30']});
      if(path.endsWith('/slots'))return route.fulfill({json:['11:00','11:30']});
      if(path.startsWith('/api/'))return route.fulfill({json:[]});
      const file=resolve(root,req.isNavigationRequest()?'index.html':path.slice(1));
      return file.startsWith(root+sep)&&existsSync(file)?route.fulfill({path:file}):route.abort();
    });
    const baseline=!!process.env.BASELINE;
    const snap=async name=>{
      await page.waitForTimeout(250);
      if(process.env.SHOTS)await page.screenshot({path:process.env.SHOTS+'-'+width+'-'+name+'.png'});
      if(!baseline)assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),name);
    };
    const back=()=>page.evaluate(()=>window.backPress({canGoBack:true}));
    role='guest'; mode='down';
    await page.goto(origin+'/mili');
    await page.locator('#mili-command').waitFor();
    await snap('guest');
    const direct=page.locator('#mili-command');
    if(boundary){
      for(const [when,offset,elapsed] of [['2028-01-01',1,0],['tomorrow',1,0],['today',1,120000],['02/01/2028',2,120000]]){
        await page.clock.setFixedTime(new Date(instant+elapsed));
        await page.goto(origin+'/mili');
        from=undefined;
        const video=when!=='tomorrow';
        await direct.fill('Book a '+(video?'video':'in-clinic')+' appointment with Dr Example on '+when+' at 7 pm in Noida');
        const read=page.waitForResponse(r=>r.url().includes('/availability?'));
        await direct.press('Enter');
        await read;
        console.log(when,from);
        assert.equal(from,date(offset));
        if(offset===1){
          await page.locator('.care-time').filter({hasText:video?/Video.*7:00/:/7:00/}).waitFor();
          await page.getByRole('button',{name:'Continue with this time'}).click();
          await page.locator('app-mili-booking .selected-time').waitFor();
          assert.match(await page.locator('.selected-time').innerText(),/1 Jan.*7:00/);
          if(!video){await page.getByText('Your details',{exact:true}).first().waitFor();continue;}
          await page.getByRole('region',{name:'Sign in to continue'}).waitFor();
        }else assert.equal(await page.locator('.selected-time').count(),0);
      }
      for(const invalid of ['2027-12-31','31/02/2028']){
        await page.goto(origin+'/mili');
        const before=lookups;
        await direct.fill('Book a dentist in Noida on '+invalid);
        await direct.press('Enter');
        await page.getByText(/Choose today or a future date/).waitFor();
        assert.equal(lookups,before);
      }
      assert.deepEqual(errors,[]);
      await page.close();
      continue;
    }
    if(baseline) {
      assert.equal(await direct.count(),0);
      await page.close();
      continue;
    }
    await direct.waitFor();
    assert.equal(await page.getByRole('button',{name:'Start talking'}).count(),0);
    assert.ok(await direct.evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight &&
      !document.querySelector('.task-menu,.guest-sign-in')));
    await page.evaluate(()=>document.documentElement.style.fontSize='200%');
    await snap('guest-large');
    await page.evaluate(()=>document.documentElement.style.fontSize='');
    await direct.fill('I want to book an appointment for tomorrow');
    await direct.press('Enter');
    await page.getByText('Which city or area?').waitFor();
    assert.equal(lookups,0);
    await direct.fill('Noida');
    await direct.press('Enter');
    await page.locator('.care-time').filter({hasText:/7:00/}).waitFor();
    assert.equal(search.get('locality'),'noida');
    await snap('tomorrow');
    await page.goto(origin+'/mili');
    await direct.fill('Book a video appointment with Dr Example tomorrow at 7 pm in Noida');
    await direct.press('Enter');
    await page.locator('.care-time').filter({hasText:/Video.*7:00/}).waitFor();
    const options=page.locator('app-mili-booking .choices');
    assert.match(await options.innerText(),/₹400/);
    const priorCalls=lookups;
    await options.getByRole('button',{name:'Continue with this time'}).click();
    await page.locator('app-mili-booking .selected-time').waitFor();
    assert.ok(lookups>priorCalls);
    await page.getByRole('region',{name:'Sign in to continue'}).waitFor();
    await snap('video');
    await page.goto(origin+'/mili');
    lookups=0;
    await direct.fill('राठ में आज शाम dentist चाहिए');
    await direct.press('Enter');
    await page.locator('.care-time').filter({hasText:'No matching times'}).first().waitFor();
    assert.equal(search.get('locality'),'Rath');
    assert.ok(lookups>0&&lookups<=3);
    await back();
    await direct.fill('My appointments'); await direct.press('Enter');
    await page.waitForURL(u=>u.pathname==='/account' && u.searchParams.get('returnUrl')==='/appointments');
    await page.getByLabel('Email address').waitFor();
    assert.equal(sessions,0);
    role='patient';
    await page.goto(origin+'/mili');
    await direct.fill('कल शाम Noida में root canal चाहिए');
    await direct.press('Enter');
    await page.locator('.care-time').filter({hasText:/7:00/}).waitFor();
    assert.equal(search.get('serviceId'),'root-canal');
    mode='visits'; lookups=0;
    await page.goto(origin+'/mili');
    search=undefined;
    await direct.fill('मुझे कल शाम 7 pm अपॉइंटमेंट बुक करनी है');
    await direct.press('Enter');
    await page.getByText('Which city or area?').waitFor();
    assert.equal(search,undefined);
    await direct.fill('नोएडा'); await direct.press('Enter');
    await page.locator('.care-time').filter({hasText:/7:00/}).waitFor();
    assert.equal(search.get('locality'),'Noida');
    assert.match(await page.locator('.search-chips').innerText(),/19:00/);
    lookups=0;
    await page.goto(origin+'/dentists');
    const field=page.locator('#dentist-locality');
    await field.waitFor();
    const before=await field.boundingBox();
    await page.getByRole('button',{name:'Video consultation',exact:true}).click();
    await snap('search');
    if(!baseline)assert.equal((await field.boundingBox()).width,before.width);
    await page.goto(origin+'/appointments');
    const menu=page.locator('.patient-visits-heading summary');
    await menu.waitFor();
    for(const zoom of [100,200]){
      await page.evaluate(zoom=>document.documentElement.style.fontSize=zoom+'%',zoom);
      await page.waitForTimeout(200);
      const heading=page.locator('.patient-visits-heading h1');
      const initial=await heading.boundingBox();
      await menu.press('Enter');
      await snap('menu'+zoom);
      if(!baseline)assert.deepEqual(await heading.boundingBox(),initial);
      await back();
      assert.ok(await menu.evaluate(el=>!el.parentElement.open && el===document.activeElement));
    }
    await page.evaluate(()=>document.documentElement.style.fontSize='');
    await menu.click();
    await page.getByRole('link',{name:'Account recovery',exact:true}).click();
    await page.locator('app-account-recovery').waitFor();
    await snap('security');
    if(!baseline){
      const bar=page.locator('.patient-tab-bar');
      await page.evaluate(()=>window.scrollTo(0,9999));
      await page.waitForTimeout(250);
      assert.ok(await bar.evaluate(el=>Math.abs(el.getBoundingClientRect().bottom-innerHeight)<2));
      await page.evaluate(()=>document.documentElement.setAttribute('data-ime',''));
      assert.equal(await bar.isVisible(),false);
      await page.evaluate(()=>document.documentElement.removeAttribute('data-ime'));
      await back();
      await menu.waitFor();
    }
    if(!baseline){
      const join=page.getByRole('button',{name:'Join video call',exact:true});
      await join.click();
      const retryJoin=page.getByRole('button',{name:'Try again',exact:true});
      await retryJoin.waitFor();
      assert.equal(joins,1);
      assert.ok(await retryJoin.evaluate(el=>el.closest('dialog').scrollWidth<=el.closest('dialog').clientWidth+1));
      await retryJoin.click();
      await page.waitForFunction(()=>document.querySelector('dialog[open] [role=alert]'));
      assert.equal(joins,2);
      await page.locator('dialog[open] [role=alert] button').first().click();
      await join.waitFor();
      mode='unassigned';
      await page.goto(origin+'/appointments');
      await page.locator('[data-visit-change]').click();
      await page.getByText('Preferred time · IST').waitFor();
      await page.getByText(/Availability is unverified/).waitFor();
      const times=page.locator('input[type=radio]');
      await times.first().waitFor({state:'attached'});
      assert.equal(await times.count(),20);
      await page.locator('[data-visit-keep]').click();
      mode='slotsError';
      await page.goto(origin+'/appointments');
      await page.locator('[data-visit-change]').first().click();
      const retry=page.getByText('Retry open times');
      await retry.waitFor();
      mode='retry';
      await retry.click();
      await times.first().waitFor({state:'attached'});
      assert.equal(await times.count(),1);
      assert.match(await times.first().evaluate(el=>el.closest('label').innerText),/11:30/);
      await page.locator('[data-visit-keep]').click();
      await page.locator('[data-visit-cancel]').first().click();
      await page.locator('[data-visit-keep]').click();
      mode='visits';
    }
    await page.goto(origin+'/mili');
    lookups=0; // exclude availability reads by the intervening directory
    await direct.focus();
    await snap('find');
    if(!baseline){
      const input=page.locator('#mili-command');
      assert.ok(await input.evaluate(el=>el===document.activeElement));
      assert.equal(lookups,0);
      await page.getByRole('button',{name:'Start talking'}).click();
      await page.getByText(/Microphone permission was denied/).waitFor();
      await input.fill('आज शाम dentist चाहिए');
      await input.press('Enter');
      await page.getByText('Which city or area?').waitFor();
      assert.equal(lookups,0);
      await input.fill('राठ में आज शाम dentist चाहिए');
      await input.press('Enter');
      await page.locator('.care-time').first().waitFor();
      assert.equal(search.get('locality'),'Rath');
      assert.equal(lookups<=3,true);
      await input.fill('कल शाम Noida में root canal चाहिए');
      await input.press('Enter');
      await page.locator('.care-time').filter({hasText:/7:00/}).waitFor();
      assert.equal(search.get('locality'),'noida');
      assert.equal(search.get('serviceId'),'root-canal');
      assert.ok(lookups<=6);
      const cards=page.locator('app-mili-booking .choices');
      assert.match(await cards.innerText(),/₹0/);
      assert.match(await cards.innerText(),/No matching times/);
      assert.match(await cards.innerText(),/Availability unverified/);
      await cards.scrollIntoViewIfNeeded();
      await snap('options');
      await page.evaluate(()=>document.documentElement.style.fontSize='200%');
      await snap('large');
      await page.evaluate(()=>document.documentElement.style.fontSize='');
      stale=true;
      const calls=lookups;
      await cards.locator('button').first().click();
      await page.getByText(/No slots match/).waitFor();
      assert.ok(lookups>calls);
      await back();
      await cards.waitFor();
      assert.doesNotMatch(await cards.innerText(),/7:00/);
      await back();
      await page.locator('#mili-command').waitFor();
    }
    assert.deepEqual(errors,[]);
    console.log('PASS care',width);
    await page.close();
  }
}finally{await browser.close();}
