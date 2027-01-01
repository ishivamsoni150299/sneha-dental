// Use only local APK assets and synthetic workspace sessions.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {resolve,sep} from 'node:path';
const root = resolve(process.argv[2] || 'dist/android');
const origin = 'https://mydentalplatform.com';
const today = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata'}).format(new Date());
const records = ['confirmed','pending','confirmed','pending'].map((status,i)=>({
  id:'visit'+i,clinicId:'clinic',name:'Example '+i,phone:'0000000000',service:'Checkup',
  bookingRef:'TEST'+i,status,date:i===3?'2099-01-01':today,time:(10+i)+':00',
  patient_name:'Example '+i,phone_e164:'+910000000000',booking_ref:'TEST'+i,
  source:'marketplace',location_name:'Example Dental',consultation_mode:'in_person'
}));
const longQueue=Array.from({length:200},(_,i)=>{
  const minutes=480+i*5;
  const time=String(Math.floor(minutes/60)).padStart(2,'0')+':'+String(minutes%60).padStart(2,'0');
  const name='Fixture '+String(i).padStart(3,'0');
  return {...records[0],id:'q'+i,bookingRef:'Q'+i,booking_ref:'Q'+i,name,patient_name:name,
    status:i%3===1?'pending':'confirmed',date:i<120?today:'2099-01-01',time};
});
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN});
try {
  for(const width of [360,320,412]) for(const dentist of [true,false]){
    if((process.env.CLINIC_SYNC || process.env.STATUS_LOSS) && dentist)continue;
    const role=dentist?'dentist':'clinic-admin';
    const page=await browser.newPage({viewport:{width,height:740},isMobile:true,serviceWorkers:'block',reducedMotion:'reduce'});
    page.setDefaultTimeout(10000);
    const errors=[];
    const scenario=process.env.STATUS_LOSS;
    if(['role','unchanged'].includes(scenario) && width!==360)continue;
    const cancel=scenario && width===412;
    if(cancel)records[1].source='clinic_website';
    const version='2027-01-01T08:00:00.123456Z';
    if(scenario==='moved')Object.assign(records[1],{updatedAt:version,time:'11:00'});
    const moving=scenario==='reschedule';
    if(moving)Object.assign(records[1],{updatedAt:version,time:'11:00',doctorId:'first',doctorName:'Dr First',status:'pending'});
    const mutations=[];
    let release;
    const delayed=new Promise(resolve=>release=resolve);
    let contactMode='ok', writes=0;
    const contacts=Array.from({length:200},(_,i)=>({
      id:String(i),name:'Sample '+String(i).padStart(3,'0'),phone:'0000000000',
      email:'example@example.test',message:'Private fixture message '.repeat(5),
      createdAt:'2026-01-15T08:00:00Z',status:['read','responded','archived','unread'][i%4]
    }));
    let mode='normal', currentRole=role, reads=0;
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(()=>{
      window.Capacitor={Plugins:{App:{addListener(n,fn){if(n==='backButton')window.backPress=fn;},
        minimizeApp(){window.minimized=true;}}}};
    });
    await page.route('**/*',route=>{
      const req=route.request();
      const url=new URL(req.url());
      const path=url.pathname;
      if(url.origin!==origin)return route.abort();
      if(path==='/api/auth/refresh')return route.fulfill({json:{user:{email:'staff@example.test',id:'fixture',role:currentRole,clinicId:currentRole==='clinic-admin'?'clinic':null},accessToken:'fixture',expiresIn:3600}});
      if(path.startsWith('/api/clinics/current/contacts')){
        if(currentRole!=='clinic-admin')errors.push('unauthorized contacts request');
        if(req.method()==='GET')return route.fulfill({status:contactMode==='error'?503:200,json:contactMode==='ok'?contacts:[]});
        if(path==='/api/clinics/current/contacts/3/status'&&req.method()==='PATCH'&&req.postDataJSON().status==='read'){
          writes++;
          if(writes===1)return route.fulfill({status:503,json:{}});
          contacts[3].status='read';
          return route.fulfill({status:204});
        }
      }
      if(moving && path==='/api/public/clinics/clinic/doctors'){
        const schedule=Object.fromEntries('sun mon tue wed thu fri sat'.split(' ').map(day=>[day,{enabled:true,start:'09:00',end:'18:00'}]));
        return route.fulfill({json:[{id:'first',name:'Dr First',available:true,schedule}]});
      }
      if(moving && path.endsWith('/slots'))return route.fulfill({json:['16:00']});
      if(moving && req.method()==='PATCH' && path==='/api/clinics/current/appointments/visit1/reschedule'){
        mutations.push(req.postDataJSON());
        if(mutations.length===2 && width===360){
          Object.assign(records[1],{updatedAt:'2027-01-01T10:00:00Z',time:'16:00'});
          return route.abort();
        }
        Object.assign(records[1],{updatedAt:'2027-01-01T09:00:00Z'},width===320?{doctorId:'other',doctorName:'Dr Other'}:
          width===360?{time:'14:30'}:{status:'confirmed'});
        return route.fulfill({status:409,json:{}});
      }
      if(process.env.STATUS_LOSS && path==='/api/clinics/current/appointments/visit1/status' && req.method()==='PATCH'){
        const body=req.postDataJSON();
        mutations.push(body);
        if(scenario==='moved' && mutations.length===1){
          Object.assign(records[1],{updatedAt:'2027-01-01T08:01:00.456789Z',time:'14:30'});
          return route.fulfill({status:409,json:{}});
        }
        if(scenario==='role'){
          currentRole='patient';
          return route.fulfill({status:401,json:{}});
        }
        if(scenario!=='unchanged')records[1].status=body.status;
        return route.abort();
      }
      if(req.method()!=='GET'){errors.push(path);return route.abort();}
      if(path.endsWith('/video/waiting'))return route.fulfill({json:mode==='waiting'?[{appointmentId:'visit0',connectionId:'fixture',time:'10:00'}]:[]});
      if(path==='/api/providers/me')return route.fulfill({json:{verificationStatus:'verified',locations:[]}});
      if(path==='/api/clinics/current')return route.fulfill({json:{id:'clinic',clinicId:'clinic',name:'Example Dental',plan:'free',subscriptionStatus:'active'}});
      if(path==='/api/providers/me/appointments'||path==='/api/clinics/current/appointments'){
        reads++;
        if(dentist!==path.startsWith('/api/providers/'))errors.push('wrong role');
        if(mode==='error')return route.fulfill({status:503,json:{message:'Fixture error'}});
        if(process.env.STATUS_LOSS && reads===2){
          const previous=structuredClone(records);
          return delayed.then(()=>route.fulfill({json:previous}));
        }
        const pending=url.searchParams.get('view')==='pending';
        return route.fulfill({json:mode==='empty'?[]:(mode==='long'?longQueue:records).filter(v=>!pending||v.status==='pending')});
      }
      if(path.startsWith('/api/'))return route.fulfill({json:[]});
      const file=resolve(root,req.isNavigationRequest()?'index.html':path.slice(1));
      return file.startsWith(root+sep)&&existsSync(file)?route.fulfill({path:file}):route.abort();
    });
    if(process.env.CLINIC_SYNC || process.env.STATUS_LOSS)await page.clock.install();
    if(moving)await page.clock.setFixedTime(new Date(today+'T08:00:00'));
    await page.goto(origin+(dentist?'/professional/workspace':'/business/clinic/dashboard'));
    const target=dentist?page.getByRole('button',{name:'Confirm',exact:true}).first():page.getByRole('button',{name:'View appointment details for Example 1'}).first();
    await target.waitFor();
    await page.evaluate(()=>document.fonts.ready);
    if(process.env.STATUS_LOSS){
      const drawer=page.getByRole('dialog',{name:'Appointment details'});
      await page.locator('.review-request button').click();
      const confirm=drawer.getByRole('button',{name:'Confirm appointment'});
      await confirm.waitFor();
      const nextRead=page.waitForRequest(r=>new URL(r.url()).pathname==='/api/clinics/current/appointments');
      await page.clock.fastForward(16000);
      await nextRead;
      if(moving){
        await drawer.getByText('More actions').click();
        await drawer.getByText('Change date or time').click();
        await page.locator('input[name=reschedule-time] + span').click();
        await page.getByText('Save new time',{exact:true}).evaluate(el=>{el.click();el.click()});
        await drawer.getByText(/Move not verified/).waitFor();
        release();
        await page.waitForTimeout(250);
        assert.deepEqual(mutations,[{doctorId:'first',time:'16:00',date:today,expectedUpdatedAt:version}]);
        assert.match(await drawer.innerText(),width===320?/Dr Other/:width===360?/2:30|14:30/:/Confirmed/);
        assert.equal(await confirm.count(),0);
        assert.ok(await drawer.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
        await drawer.getByText('Review actions',{exact:true}).press('Enter');
        assert.equal(mutations.length,1);
        assert.deepEqual(errors,[]);
        if(width===360){
          const more=drawer.getByText('Change date or time');
          if(!await more.isVisible())await drawer.getByText('More actions').click();
          await more.click();
          await page.locator('input[name=reschedule-time] + span').click();
          await page.getByText('Save new time',{exact:true}).click();
          await drawer.getByText('Current time verified.').waitFor();
          assert.match(await drawer.innerText(),/4:00|16:00/);
          assert.equal(mutations.length,2);
          assert.equal(mutations[1].expectedUpdatedAt,'2027-01-01T09:00:00Z');
        }
        console.log('PASS move',width);
        await page.close();
        continue;
      }
      const decline=width===320;
      let submit=confirm;
      if(decline||cancel){
        const label=cancel?'Cancel appointment':'Decline request';
        await drawer.getByText('More actions').click();
        await drawer.getByText(label,{exact:true}).click();
        await page.locator('input[name=cancelReason]').first().check({force:true});
        submit=page.getByRole('dialog').filter({has:page.locator('[name=cancelReason]')}).getByRole('button',{name:label});
      }
      await submit.evaluate(el=>{el.click();el.click()});
      await page.waitForTimeout(500);
      release();
      await page.waitForTimeout(300);
      if(scenario==='role'){
        assert.equal(mutations.length,1);
        assert.equal(await drawer.isVisible(),false);
        assert.equal(await page.getByText('Example 1',{exact:true}).first().isVisible(),false);
        console.log('role change hidden');
        await page.close();
        continue;
      }
      const count=page.locator('.dashboard-views button').nth(1).locator('strong');
      console.log('status',width,mutations.length,reads,await confirm.count(),await count.innerText());
      assert.equal(mutations.length,1);
      assert.equal(mutations[0].status,decline?'declined':cancel?'cancelled':'confirmed');
      if(scenario==='moved'){
        assert.equal(mutations[0].expectedUpdatedAt,version);
        assert.equal(await count.innerText(),'2');
        assert.equal(await confirm.count(),0);
        assert.match(await drawer.innerText(),/2:30|14:30/);
        await drawer.getByText('Review actions',{exact:true}).press('Enter');
        await confirm.waitFor();
        assert.equal(mutations.length,1);
        assert.deepEqual(errors,[]);
        await page.close();
        continue;
      }
      if(scenario==='unchanged'){
        assert.equal(await count.innerText(),'2');
        assert.equal(await confirm.count(),1);
        assert.ok(await drawer.getByText(/Change not verified/).count());
        await page.close();
        continue;
      }
      if(decline||cancel)assert.ok(mutations[0].cancellationReason);
      assert.equal(await confirm.count(),0);
      assert.equal(await count.innerText(),'1');
      await drawer.getByText(decline?'Declined':cancel?'Cancelled':'Confirmed',{exact:true}).first().waitFor();
      assert.deepEqual(errors,[]);
      records[1].status='pending';
      await page.close();
      continue;
    }
    if(process.env.CLINIC_SYNC){
      const request=records[1];
      const initial={...request};
      await page.locator('.review-request button').click();
      const drawer=page.getByRole('dialog',{name:'Appointment details'});
      const confirm=drawer.getByRole('button',{name:'Confirm appointment'});
      await confirm.waitFor();
      const poll=async()=>{
        const read=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/clinics/current/appointments');
        await page.clock.fastForward(16000);
        await read;
      };
      mode='error';
      await poll();
      const refresh=drawer.getByText('Refresh visit',{exact:true});
      await refresh.waitFor();
      assert.equal(await confirm.count(),0);
      mode='normal';
      request.time='14:30';
      await refresh.click();
      const review=drawer.getByText('Review actions',{exact:true});
      await review.waitFor();
      assert.match(await drawer.innerText(),/2:30|14:30/);
      assert.equal(await confirm.count(),0);
      await review.press('Enter');
      await confirm.waitFor();
      request.status='cancelled';
      await poll();
      await drawer.getByText('Cancelled',{exact:true}).first().waitFor();
      assert.equal(await confirm.count(),0);
      assert.equal(await review.count(),0);
      assert.ok(await drawer.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      mode='empty';
      await poll();
      await drawer.waitFor({state:'hidden'});
      assert.deepEqual(errors,[]);
      Object.assign(request,initial);
      console.log('PASS sync',width,reads);
      await page.close();
      continue;
    }
    console.log(width,role,'action', (await target.boundingBox()).y,errors);
    const primary=dentist?target:page.locator('.review-request button');
    const box=await primary.boundingBox();
    assert.ok(box.height>=44 && box.y+box.height<=670);
    console.log('Primary action y',box.y);
    if(process.env.SHOTS)await page.screenshot({path:process.env.SHOTS+'-'+role+'-'+width+'.png'});
    const back=()=>page.evaluate(()=>window.backPress({canGoBack:true}));
    const button=name=>page.getByRole('button',{name,exact:true});
    if(process.env.ENQUIRY_BASELINE){
      if(!dentist){
        await page.locator('.dashboard-sections button').last().click();
        await page.getByText('Sample 003',{exact:true}).waitFor();
        console.log(width,'old first unread y',(await page.getByText('Sample 003',{exact:true}).boundingBox()).y);
        await page.screenshot({path:process.env.SHOTS+'-inbox-'+width+'.png'});
      }
      await page.close();
      continue;
    }
    const alerts=page.locator('.app-alert-options summary');
    await alerts.press('Enter');
    await page.locator('.app-alert-options button').first().waitFor();
    await back();
    assert.ok(await alerts.evaluate(el=>!el.parentElement.open && document.activeElement===el));
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    if(process.env.BASELINE) { // Compare with the previous APK before exercising new controls.
    }else if(dentist){
      const cards=page.locator('.professional-visit-card');
      assert.deepEqual(await cards.locator('h2').allTextContents(),['Example 0','Example 1','Example 2','Example 3']);
      const card=cards.nth(1);
      await card.locator('summary').press('Enter');
      await card.getByText('TEST1').waitFor();
      await back();
      await card.getByText('TEST1').waitFor({state:'hidden'});
      const decline=card.getByRole('button',{name:'Decline',exact:true});
      await decline.press('Enter');
      await page.waitForFunction(()=>document.activeElement.tagName==='TEXTAREA');
      assert.ok(await button('Decline request').isDisabled());
      await back();
      await page.waitForFunction(()=>document.activeElement.hasAttribute('data-open-decline'));
      await decline.click();
      await card.locator('textarea').fill('Fixture only');
      await back();
      assert.equal(await card.locator('textarea').inputValue(),'Fixture only');
      await button('Keep appointment').press('Enter');
      await decline.waitFor();
      await button('Pending').press('Enter');
      await page.waitForFunction(()=>document.querySelectorAll('.professional-visit-card').length===2);
      mode='error';
      await button('Refresh').click();
      await page.getByText('Fixture error').waitFor();
      mode='empty';
      await button('Refresh').click();
      await page.getByText('No pending requests').waitFor();
      mode='normal';
      await button('Upcoming').click();
      await target.waitFor();
    }else{
      const review=page.locator('.review-request button');
      await review.press('Enter');
      const drawer=page.getByRole('dialog',{name:'Appointment details'});
      await drawer.getByText('Example 1').first().waitFor();
      await drawer.getByRole('button',{name:'Confirm appointment'}).waitFor();
      await back();
      await drawer.waitFor({state:'hidden'});
      const filter=page.locator('[aria-controls="appointment-filters"]');
      await filter.click();
      await page.locator('#appointment-filters').waitFor();
      await back();
      await page.locator('#appointment-filters').waitFor({state:'hidden'});
      await page.locator('.dashboard-views button').nth(1).press('Enter');
      await page.waitForFunction(()=>document.querySelectorAll('.mobile-visit').length===2);
      mode='error';
      await button('Refresh appointments').click();
      await page.getByText(/Appointments couldn’t sync/).waitFor();
      mode='empty';
      await button('Refresh appointments').click();
      await page.getByText('No requests need confirmation').waitFor();
      mode='normal';
      await button('Refresh appointments').click();
      await target.waitFor();
    }
    mode='long';
    await page.reload();
    const rows=page.locator(dentist?'.professional-visit-card':'.mobile-visit');
    await rows.first().waitFor();
    const names=rows.locator(dentist?'h2':'.visit-name');
    console.log(width,role,'first on long list',await names.first().innerText());
    if(process.env.SHOTS)await page.screenshot({path:process.env.SHOTS+'-long-'+role+'-'+width+'.png'});
    if(process.env.BASELINE){await page.close();continue;}
    assert.equal(await names.first().innerText(),'Fixture 000');
    if(dentist)await page.getByText(/earliest 200/).waitFor();
    const daily=page.getByRole('group',{name:'Today in India'});
    const confirmed=daily.getByRole('button',{name:'Confirmed 80'});
    const pending=daily.getByRole('button',{name:'Pending 40'});
    await confirmed.press('Enter');
    const expectRows=async count=>page.waitForFunction(args=>document.querySelectorAll(args.selector).length===args.count,
        {selector:dentist?'.professional-visit-card':'.mobile-visit',count});
    await expectRows(80);
    const search=page.locator(dentist?'.professional-visit-toolbar input':'.dashboard-queue input[type=search]');
    await search.fill('Fixture 0');
    await expectRows(67);
    const opener=rows.nth(35).locator(dentist?'summary':'.mobile-visit-summary');
    await opener.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
    const pos=await page.evaluate(()=>scrollY);
    await opener.press('Enter');
    if(dentist)await rows.nth(35).locator('details[open]').waitFor();
    else await page.getByRole('dialog',{name:'Appointment details'}).waitFor();
    await back();
    await page.waitForFunction(()=>!document.querySelector('dialog[open], .professional-visit-card details[open]'));
    await page.waitForFunction(()=>document.activeElement.matches('.mobile-visit-summary,.professional-visit-card summary'));
    assert.ok(await opener.evaluate(el=>el===document.activeElement));
    assert.ok(Math.abs(await page.evaluate(()=>scrollY)-pos)<5);
    assert.equal(await search.inputValue(),'Fixture 0');
    assert.equal(await confirmed.getAttribute('aria-pressed'),'true');
    await search.fill('');
    await pending.click();
    await expectRows(40);
    assert.equal(await names.first().innerText(),'Fixture 001');
    await page.locator('.queue-reset').click();
    await expectRows(dentist?200:120);
    await (dentist?button('Pending'):page.locator('.dashboard-views button').nth(1)).click();
    await expectRows(67);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    if(!dentist){
      await page.locator('.dashboard-sections button').last().press('Enter');
      const inbox=page.locator('.clinic-inbox');
      await inbox.getByText(/latest 200/).waitFor();
      await button('Unread 50').press('Enter');
      const summaries=inbox.locator('summary');
      await page.waitForFunction(()=>document.querySelectorAll(".clinic-inbox summary").length===50);
      assert.equal(await summaries.count(),50);
      console.log(width,'new first unread y',(await summaries.first().boundingBox()).y);
      assert.equal(await button('Unread 50').getAttribute('aria-pressed'),'true');
      if(process.env.SHOTS)await page.screenshot({animations:'disabled',path:process.env.SHOTS+'-inbox-'+width+'.png'});
      const query=inbox.getByRole('searchbox');
      await query.fill('Sample 0');
      await page.waitForFunction(()=>document.querySelectorAll(".clinic-inbox summary").length===25);
      assert.equal(await summaries.count(),25);
      const row=summaries.nth(13);
      await row.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
      const position=await page.evaluate(()=>scrollY);
      await row.press('Enter');
      await inbox.locator('details[open]').waitFor();
      assert.ok(!(await inbox.locator('details[open] a[target]').getAttribute('href')).includes('?'));
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      await back();
      assert.equal(await inbox.locator('details[open]').count(),0);
      assert.ok(await row.evaluate(el=>el===document.activeElement));
      assert.ok(Math.abs(await page.evaluate(()=>scrollY)-position)<5);
      assert.equal(await query.inputValue(),'Sample 0');
      assert.equal(writes,0);
      await summaries.first().press('Enter');
      await button('Mark read').press('Enter');
      await inbox.getByText(/confirm the change/).waitFor();
      await button('Mark read').press('Enter');
      await button('Unread 49').waitFor();
      assert.equal(writes,2);
      contactMode='error';
      await button('Refresh enquiries').click();
      await inbox.getByText(/previous results/).waitFor();
      contactMode='empty';
      await button('Retry').click();
      await inbox.getByText('No enquiries yet').waitFor();
      console.log('PASS inbox',width);
    }
    if(width===360){
      mode='waiting';
      await page.reload();
      await page.getByText('Patient waiting',{exact:true}).waitFor();
      await button('Dismiss').click();
      await target.waitFor();
      const previous=reads;
      currentRole='patient';
      await page.reload();
      await page.waitForURL(u=>!u.pathname.includes(dentist?'/professional/workspace':'/business/clinic/dashboard'));
      assert.equal(reads,previous);
      assert.equal(await target.count(),0);
    }
    assert.deepEqual(errors,[]);
    assert.ok(!await page.evaluate(()=>window.minimized));
    console.log('PASS',role,width,'keyboard, Back, pending, error, empty, retry, synthetic only');
    await page.close();
  }
}finally{await browser.close();}
