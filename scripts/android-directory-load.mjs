// All requests intercepted. Model cold discovery with fixed 80 ms per enrichment.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {resolve,sep} from 'node:path';
const root=resolve(process.argv[2]),origin='https://mydentalplatform.com';
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN});
try{
 for(const n of [10,50,100])for(const video of [false,true]){
  const page=await browser.newPage({viewport:{width:360,height:740},serviceWorkers:'block',reducedMotion:'reduce'});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(20000);
  const clinics=Array.from({length:n},(_,i)=>({
    id:'clinic-'+i,name:'Clinic '+i,city:'Delhi',doctorName:'Dr Fixture '+i,doctorQualification:'BDS',
    active:true,marketplaceSlug:'clinic-'+i,marketplaceStatus:'verified',averageRating:4.75,ratingCount:4,
    marketplaceProfile:{acceptingNewPatients:true,videoConsultationEnabled:true,consultationFee:0,videoConsultationFee:0,
      serviceIds:['root-canal'],languages:['Hindi'],locality:'Delhi',region:'india'}}));
  let reviews=0,slots=0,peak=0,active=0,lists=0;
  const hits=new Map(),date=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata'}).format(new Date());
  await page.route('**/*',async r=>{
    const u=new URL(r.request().url()),p=u.pathname;
    if(u.origin!==origin)return r.abort();
    if(p==='/api/auth/refresh')return r.fulfill({status:401,json:{}});
    if(r.request().method()!=='GET')return r.abort();
    if(p==='/api/marketplace/clinics'){
      lists++;
      const start=Number(u.searchParams.get('offset'));
      return r.fulfill({json:clinics.slice(start,start+50)});
    }
    if(p==='/api/v1/providers'){lists++;return r.fulfill({json:{providers:[],totalCount:0}});}
    if(p.endsWith('/reviews')||p.endsWith('/availability')){
      const review=p.endsWith('/reviews');
      if(review) reviews++;else slots++;
      peak=Math.max(peak,++active);
      hits.set(p,(hits.get(p)||0)+1);
      await new Promise(done=>setTimeout(done,80));
      active--;
      if(p.includes('/clinic-9/')&&!review&&hits.get(p)===1)return r.fulfill({status:503,json:{}});
      const times=[{doctorId:'doc',doctorName:'Dr Fixture',time:'23:59',startsAt:date+'T23:59:00+05:30'}];
      return r.fulfill({json:review?[5,5,5,4].map(rating=>({rating})):{days:[{date,slots:times}]}});
    }
    if(p.startsWith('/api/'))return r.fulfill({json:[]});
    const file=resolve(root,r.request().isNavigationRequest()?'index.html':p.slice(1));
    return file.startsWith(root+sep)&&existsSync(file)?r.fulfill({path:file}):r.abort();
  });
  const start=performance.now();
  await page.goto(origin+'/dentists'+(video?'?mode=video':''));
  await page.locator('.slot-options a').first().waitFor();
  const ms=Math.round(performance.now()-start);
  await page.waitForTimeout(450);
  console.log(n,video?'video':'clinic',{lists,reviews,slots,peak,ms});
  if(!process.env.BASELINE){
    assert.equal(reviews,0);assert.ok(slots<=5 && peak<=4);
    assert.equal(await page.locator('app-dentist-listing-card').count(),n);
    assert.match(await page.locator('app-dentist-listing-card').first().innerText(),/₹\s*0/);
    if(!video)assert.match(await page.locator('.listing-facts').first().innerText(),/4 verified reviews/);
    if(n===50){
      await page.locator('app-dentist-listing-card').last().scrollIntoViewIfNeeded();
      await page.locator('[data-listing="clinic-49"] .slot-options a').first().waitFor();
    }
    await page.locator('#dentist-search').fill('Fixture '+(n-1));
    if(n===10){
      await page.getByText('Times could not be loaded.').first().waitFor();
      if(!video)await page.getByRole('button',{name:'Retry times'}).click();
    }
    if(!video||n>10)await page.locator('.slot-options a').first().waitFor();
    if(n===10 && !video){
      await page.locator('#dentist-search').fill('');
      await page.locator('.today-filter').click();
      await page.waitForFunction(()=>document.querySelectorAll('.slot-options a').length===10);
      assert.ok(peak<=4);assert.equal(slots,11);
    }
    if(n===100 && video){
      await page.locator('#dentist-search').fill('');
      await page.locator('.result-sort select').selectOption('earliest');
      await page.getByText('Checking matching appointment times…').waitFor();
      await page.locator('#dentist-search').fill('Fixture 99');
      await page.getByText('Checking matching appointment times…').waitFor({state:'detached'});
      await page.waitForTimeout(250);
      assert.equal(await page.locator('app-dentist-listing-card').count(),1);
      assert.ok(slots<50);
    }
    assert.deepEqual(errors,[]);
  }
  await page.close();
 }
}finally{await browser.close();}
