import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {resolve,sep} from 'node:path';
import {existsSync} from 'node:fs';
const root=resolve(process.argv[2]),origin='https://mydentalplatform.com';
const b=await chromium.launch({executablePath:'/usr/bin/chromium'});
try{
await Promise.all(['/','/mili','/appointments'].map(async path=>{
const page=await b.newPage({viewport:{width:360,height:740},serviceWorkers:'block'});
let restored=false;const writes=[];const start=Date.now();
await page.route('**/*',async r=>{
 const url=new URL(r.request().url()),p=url.pathname;
 if(url.origin!==origin)return r.abort();
 if(p.startsWith('/api/')){
 if(r.request().method()!=='GET'&&p!='/api/auth/refresh'){writes.push(p);return r.abort()}
 if(!restored && Date.now()-start<50000){
 if(process.env.DOWN)return r.fulfill({status:503,json:{}});
 await new Promise(res=>setTimeout(res,Math.max(0,51000-(Date.now()-start))));
 }
 if(p==='/api/auth/refresh')return r.fulfill({status:401,headers:{'X-MDP-Phone-Login':'patient-in-v2'},json:{}});
 if(p==='/api/v1/providers')return r.fulfill({json:{providers:[],totalCount:0}});
 if(p==='/api/v1/dentists')return r.fulfill({json:{totalCount:1,dentists:[{id:'d1',slug:'fixture',clinicName:'Practice',dentistName:'Dr Fixture',city:'Noida',consultationFee:0,acceptingNewPatients:true}]}});
 if(p==='/api/marketplace/clinics')return r.fulfill({json:[{id:'c1',name:'Practice',city:'Noida',doctorName:'Dr Fixture',doctorQualification:'BDS',active:true,marketplaceSlug:'fixture',marketplaceStatus:'verified',marketplaceProfile:{acceptingNewPatients:true,consultationFee:0,serviceIds:['root-canal'],languages:['Hindi'],locality:'Noida',region:'india'}}]});
 return r.fulfill({json:[]});
 }
 const file=resolve(root,r.request().isNavigationRequest()?'index.html':p.slice(1));
 return file.startsWith(root+sep)&&existsSync(file)?r.fulfill({path:file}):r.abort();
});
await page.goto(origin+path,{waitUntil:'domcontentloaded'});
if(path==='/mili'){const field=page.locator('#mili-command');await field.fill('Find a dentist in Noida tomorrow');await field.press('Enter')}
for(const t of process.env.DOWN?[3500]:[5000,35000,54000]){
 await page.waitForTimeout(Math.max(1,start+t-Date.now()));
 console.log(path,t,(await page.locator('body').innerText()).replace(/\s+/g,' ').slice(-350),writes);
}
restored=true;
if(path==='/appointments'){
 await page.getByRole('button',{name:'Retry mobile sign-in check'}).click({timeout:5000});
 await page.locator('#mobile-login').waitFor({timeout:6000});
 assert.equal(new URL(page.url()).searchParams.get('returnUrl'),'/appointments');
}else{
 const retry=page.getByRole('button',{name:'Try again',exact:true}).first();
 if(await retry.isVisible())await retry.click();
 await page.getByText('Dr Fixture',{exact:false}).first().waitFor({timeout:6000});
}
assert.deepEqual(writes,[]);
console.log('RECOVERED',path);
}));
}finally{await b.close()}
