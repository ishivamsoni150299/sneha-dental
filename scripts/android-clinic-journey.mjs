// Run against extracted assets. All services are intercepted, including authentication.
import { chromium } from 'playwright';
import { existsSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import assert from 'node:assert/strict';

const root = resolve(process.argv[2] || 'dist/android');
const origin = 'https://mydentalplatform.com';
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
try {
  for (const width of [320, 360, 412, 740]) {
    const page = await browser.newPage({ viewport: {width,height:width===740?360:740}, isMobile:true, serviceWorkers:'block', reducedMotion:'reduce' });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
      window.Capacitor = {Plugins:{App:{
        addListener(name, listener) { if (name === 'backButton') window.backPress = listener; },
        minimizeApp() { window.minimized = true; }
      }}};
    });
    let staff=false,logouts=0;
    let email='clinic.staff.long.name@example.test';
    const clinic={id:'clinic',clinicId:'clinic',name:'Example Dental Centre',doctorName:'Dr. Example',doctorQualification:'BDS',
      addressLine1:'Test Road',addressLine2:'',city:'Noida',active:true,marketplaceStatus:'verified',marketplaceSlug:'sample',
      marketplaceProfile:{region:'delhi-ncr',locality:'Sector 18, Noida',serviceIds:['root-canal'],languages:['Hindi','English'],
        paymentMethods:['upi'],acceptingNewPatients:true,consultationFee:500,videoConsultationEnabled:true,videoConsultationFee:0},
      hours:[],services:[],plans:[],testimonials:[],social:{},doctorBio:[],rating:'',plan:'free',subscriptionStatus:'active'};
    await page.route('**/*',route=>{
      const req=route.request(),url=new URL(req.url()),p=url.pathname;
      if(url.origin!==origin)return route.abort();
      if(p==='/api/auth/refresh')return route.fulfill(staff?{json:{user:{id:'fixture'+logouts,role:'clinic-admin',email,clinicId:clinic.id},accessToken:'fixture',expiresIn:3600}}:{status:401,json:{}});
      if(p==='/api/auth/logout' && staff && req.method()==='POST'){staff=false;logouts++;return route.fulfill({status:204});}
      if(req.method()!=='GET'){errors.push(p);return route.abort();}
      if(p==='/api/marketplace/clinics/sample'||p==='/api/clinics/current'&&staff)return route.fulfill({json:clinic});
      if(p.startsWith('/api/'))return route.fulfill({json:[]});
      const file=resolve(root,req.isNavigationRequest()?'index.html':p.slice(1));
      return file.startsWith(root+sep)&&existsSync(file)?route.fulfill({path:file}):route.abort();
    });
    if(process.env.CHECK_HOST){
      for(const path of ['services','about','gallery','testimonials','contact','appointment/confirmed','my-appointment','privacy','terms']){
        await page.goto(origin+'/'+path);
        if(path==='my-appointment')await page.waitForURL(u=>u.pathname==='/account' && u.searchParams.get('returnUrl')==='/appointments');
        else await page.waitForURL(u=>u.pathname===(['privacy','terms'].includes(path)?'/business/'+path:'/mili'));
        console.log('Host guard',path,new URL(page.url()).pathname);
      }
      assert.deepEqual(errors,[]);
      await page.close();
      break;
    }
    const shot=async(label,el)=>{
      await page.evaluate(()=>document.fonts.ready);
      await page.waitForTimeout(250);
      console.log(width,label,await el.boundingBox(),await page.evaluate(()=>document.documentElement.scrollWidth));
      if(process.env.SHOTS)await page.screenshot({path:process.env.SHOTS+'-'+width+'-'+label+'.png'});
    };
    const scale=async value=>page.evaluate(v=>document.documentElement.style.fontSize=v,value);
    await page.goto(origin+'/clinic/sample');
    const baseline=!!process.env.BASELINE;
    const request=page.locator(baseline?'.profile-booking-bar':'.profile-overview').getByRole('link',{name:'Request appointment'});
    await request.waitFor();
    await shot('clinic',request);
    if(!baseline){
      const box=await request.boundingBox();
      assert.ok(box.y>=0 && box.y+box.height<=page.viewportSize().height);
    }
    await scale('200%');
    await shot('large',request);
    const back=()=>page.evaluate(()=>window.backPress({canGoBack:true}));
    if(!baseline){
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      const profile=page.locator('.profile-overview');
      const facts=await profile.innerText();
      assert.match(facts,/Example Dental Centre/);
      assert.match(facts,/Verified Clinic/i);
      assert.match(facts,/₹500/);
      assert.match(facts,/₹0/);
      assert.equal(await request.getAttribute('href'),'/dentists/sample/book');
      assert.equal(await profile.getByRole('link',{name:/Video consultation/}).getAttribute('href'),'/dentists/sample/book?mode=video');
      assert.ok((await request.boundingBox()).height>=48);
      await request.focus();
      await page.locator('[data-screen-back]').press('Enter');
      await page.waitForURL(u=>u.pathname==='/dentists');
      clinic.marketplaceProfile.acceptingNewPatients=false;
      clinic.marketplaceProfile.listingImageUrl='/icons/icon-192.png';
      await page.goto(origin+'/clinic/sample');
      await profile.waitFor();
      assert.equal(await profile.locator('a[href*="/book"]').count(),0);
      assert.match(await profile.innerText(),/Call first/);
      assert.ok(await profile.locator('img').isVisible());
      assert.equal(await page.locator('.profile-booking-bar').count(),0);
    }
    staff=true;
    await page.goto(origin+'/business/clinic/dashboard');
    const toggle=page.getByLabel('Open account menu').filter({visible:true}).first();
    await toggle.press('Enter');
    const logout=page.getByRole(baseline?'menuitem':'button',{name:'Sign out'});
    await logout.waitFor();
    await shot('staff',logout);
    await scale('200%');
    await shot('staff-large',logout);
    if(!baseline){
      const sheet=page.locator('dialog.clinic-account-sheet');
      assert.ok(await sheet.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      assert.ok(await sheet.locator('p').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      assert.ok((await logout.boundingBox()).height>=48);
      await logout.focus();
      await back();
      await sheet.waitFor({state:'detached'});
      assert.equal(logouts,0);
      assert.ok(await toggle.evaluate(el=>document.activeElement===el));
      await scale('');
      await toggle.click();
      await sheet.waitFor();
      await page.keyboard.press('Escape');
      await sheet.waitFor({state:'detached'});
      await toggle.click();
      await logout.click();
      await page.locator('app-login').waitFor();
      assert.equal(logouts,1);
      await back();
      await page.waitForTimeout(300);
      assert.equal(await page.locator('app-clinic-workspace').count(),0);
      assert.ok(!(await page.locator('body').innerText()).includes('clinic.staff.long.name'));
      staff=true;
      email='next@example.test';
      Object.assign(clinic,{name:'Second Clinic',id:'sample-two',clinicId:'sample-two'});
      await page.goto(origin+'/business/clinic/dashboard');
      await toggle.click();
      await sheet.getByText('Second Clinic').waitFor();
      assert.match(await sheet.innerText(),/next@example.test/);
      assert.doesNotMatch(await page.locator('body').innerText(),/Example Dental Centre|clinic.staff.long.name/);
    }
    assert.deepEqual(errors,[]);
    console.log('PASS clinic',width);
    await page.close();
  }
} finally {await browser.close();}
