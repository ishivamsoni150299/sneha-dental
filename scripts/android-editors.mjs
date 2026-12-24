// Only local APK files and intercepted synthetic records. No changes leave the browser.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {resolve,sep} from 'node:path';
const root=resolve(process.argv[2]||'dist/android');
const origin='https://mydentalplatform.com';
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN});
try {
  for(const width of [320,360,412,844]){
    const page=await browser.newPage({viewport:{width,height:width===844?390:740},isMobile:true,serviceWorkers:'block',reducedMotion:'reduce'});
    page.setDefaultTimeout(20000);
    const role='clinic-admin';
    const errors=[],writes=[];
    let plan='pro',reads=0;
    const schedule=Object.fromEntries('mon tue wed thu fri sat sun'.split(' ').map(k=>[k,{enabled:true,start:'09:00',end:'17:00',breaks:[]}]));
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(()=>window.Capacitor={Plugins:{App:{addListener(n,f){if(n==='backButton')window.backPress=f;}}}});
    await page.route('**/*',route=>{
      const req=route.request(),url=new URL(req.url()),p=url.pathname;
      if(url.origin!==origin)return route.abort();
      if(p==='/api/auth/refresh')return route.fulfill({json:{user:{id:'staff',role,email:'staff@example.test',clinicId:role==='clinic-admin'?'clinic':null},accessToken:'fixture',expiresIn:3600}});
      if(p==='/api/clinics/current/settings'&&req.method()==='PATCH'){
        writes.push(req.postDataJSON());
        return route.fulfill({status:writes.length===1?503:200,json:{}});
      }
      if(req.method()!=='GET'){errors.push(p);return route.abort();}
      if(p==='/api/clinics/current')return route.fulfill({json:{id:'clinic',clinicId:'clinic',name:'Example Dental',hours:[],services:Array.from({length:8},(_,i)=>({name:'Example '+i})),testimonials:[],doctorBio:[],subscriptionPlan:plan,subscriptionStatus:'active'}});
      if(p.endsWith('/doctors'))reads++;
      if(p.endsWith('/doctors'))return route.fulfill({json:[{id:'sample',name:'Dr Example Longname',qualification:'BDS',speciality:'General Dentistry',available:true,schedule}]});
      if(p.startsWith('/api/'))return route.fulfill({json:[]});
      const file=resolve(root,req.isNavigationRequest()?'index.html':p.slice(1));
      return file.startsWith(root+sep)&&existsSync(file)?route.fulfill({path:file}):route.abort();
    });
    const button=name=>page.getByRole('button',{name,exact:true});
    async function snap(label){
      await page.waitForTimeout(250);
      const result=await page.evaluate(()=>{
        const box=document.querySelector('dialog[open]')||document.documentElement;
        return [box.scrollWidth,box.clientWidth,document.activeElement.getAttribute('aria-label'),
          [...box.querySelectorAll('button,p,select,h2')].filter(e=>e.clientWidth&&e.scrollWidth>e.clientWidth+2).map(e=>e.textContent.trim().slice(0,20)).slice(0,8)];
      });
      console.log(width,label,JSON.stringify(result));
      if(!process.env.BASELINE)assert.equal(result[0],result[1]);
      if(process.env.SHOTS)await page.screenshot({path:process.env.SHOTS+'-'+width+'-'+label+'.png'});
    }
    await page.goto(origin+'/business/clinic/settings?tab=doctors');
    if(!process.env.NORMAL_TEXT)await page.addStyleTag({content:'html{font-size:200%!important}'});
    const edit=button('Edit Schedule');
    await edit.waitFor().catch(async e=>{console.log((await page.locator('body').innerText()).slice(-400));throw e});
    await edit.evaluate(e=>e.closest('.grid').scrollIntoView());
    await snap('roster');
    if(!process.env.BASELINE){
      const name=page.getByText('Dr Example Longname',{exact:true});
      assert.ok(await name.evaluate(e=>e.clientWidth>0&&e.scrollWidth<=e.clientWidth+1));
      assert.ok(await page.locator('.platform-mobile-nav a').evaluateAll(links=>links.every(e=>!e.clientWidth||e.scrollWidth<=e.clientWidth+1)));
    }
    await edit.press('Enter');
    await page.locator('#doctor-name').waitFor();
    await snap('edit');
    if(!process.env.BASELINE){
      const save=button('Save Changes');
      const ratio=await save.evaluate(e=>{
        const luminance=color=>color.match(/[0-9.]+/g).slice(0,3).map(Number).reduce((v,c,i)=>{
          c/=255;
          return v+[0.2126,0.7152,0.0722][i]*(c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4);
        },0);
        const style=getComputedStyle(e);
        const [lo,hi]=[style.color,style.backgroundColor].map(luminance).sort((a,b)=>a-b);
        return (hi+0.05)/(lo+0.05);
      });
      console.log('Save contrast',ratio);
      assert.ok(ratio>=4.5);
      await page.locator('#doctor-name').fill(' ');
      assert.ok(await save.isDisabled());
      await page.locator('#doctor-name').fill('Synthetic');
      const time=page.getByLabel('Mon opening time');
      await time.focus();
      await time.evaluate(e=>e.scrollIntoView({block:'center'}));
      assert.ok(await time.evaluate(e=>{const r=e.getBoundingClientRect();return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===e}));
      await save.scrollIntoViewIfNeeded();
      assert.ok((await save.boundingBox()).width>110);
    }
    await page.evaluate(()=>window.backPress({canGoBack:true}));
    await page.locator('dialog').waitFor({state:'hidden'});
    if(width>=768)await page.locator('nav.settings-tab-bar button').filter({hasText:'Services'}).click();
    else await page.locator('#settings-section').selectOption('services');
    const add=button('+ Add Service');
    await add.waitFor();
    await add.evaluate(e=>e.scrollIntoView({block:'center'}));
    await add.press('Enter');
    const last=page.getByLabel('Service Name',{exact:true}).last();
    await page.waitForTimeout(350);
    console.log(width,'new field y',(await last.boundingBox()).y);
    await snap('service');
    if(!process.env.BASELINE){
      const focused=()=>last.evaluate(e=>{const r=e.getBoundingClientRect();return document.activeElement===e&&document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===e});
      assert.ok(await focused());
      const save=button('Save Services');
      await save.press('Enter');
      await page.waitForFunction(()=>document.activeElement.getAttribute('aria-label')==='Service Name');
      assert.ok(await focused());
      assert.equal(writes.length,0);
      await last.fill('Fixture service');
      await save.press('Enter');
      await page.getByText('Failed to save services.',{exact:true}).first().waitFor();
      assert.equal(await last.inputValue(),'Fixture service');
      await save.press('Enter');
      await page.getByText('Services saved.',{exact:true}).first().waitFor();
      assert.equal(writes.length,2);
      assert.deepEqual(writes[0],writes[1]);
      assert.equal(writes[1].services.length,9);
      if(width===360){
        plan='trial';
        const before=reads;
        await page.goto(origin+'/business/clinic/settings?tab=doctors');
        await page.getByText(/Upgrade to Basic to manage doctors/).waitFor();
        assert.equal(reads,before);
      }
    }
    assert.deepEqual(errors,[]);
    console.log('PASS editors',width);
    await page.close();
  }
}finally{await browser.close()}
