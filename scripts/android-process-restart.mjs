// Restart Chromium with the same disposable profile. No native lifecycle claims.
import {chromium} from 'playwright';
import {existsSync, mkdtempSync, rmSync} from 'node:fs';
import {resolve,sep} from 'node:path';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';

const root=resolve(process.argv[2]), origin='https://mydentalplatform.com';
const dir=mkdtempSync(resolve(tmpdir(),'mdp synthetic-'));
let context, owner='First', outage=true, reads=0, refresh=0;
const errors=[];
async function launch(){
  context=await chromium.launchPersistentContext(dir,{executablePath:process.env.CHROME_BIN,
    viewport:{width:360,height:740},serviceWorkers:'block',reducedMotion:'reduce'});
  await context.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url()),p=url.pathname;
    if(url.origin!==origin)return route.abort();
    if(p==='/api/auth/refresh'){
      refresh++;
      return route.fulfill(owner?{json:{user:{id:owner,role:'patient',email:owner+'@example.invalid'},
        accessToken:'fixture-only',expiresIn:900}}:{status:401,json:{}});
    }
    if(p==='/api/auth/logout' && req.method()==='POST'){
      if(outage)return route.abort();
      owner=null;
      return route.fulfill({status:204});
    }
    if(req.method()!=='GET'){errors.push('unexpected write');return route.abort();}
    if(p==='/api/patient/account/session'){
      reads++;
      return route.fulfill({json:{profile:{accountLabel:owner+' private'},appointments:[]}});
    }
    if(p.startsWith('/api/'))return route.fulfill({json:[]});
    const file=resolve(root,req.isNavigationRequest()?'index.html':p.slice(1));
    return file.startsWith(root+sep)&&existsSync(file)?route.fulfill({path:file}):route.abort();
  });
  const page=await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror',()=>errors.push('page exception'));
  await page.goto(origin+'/appointments');
  return page;
}
try{
  const a=await launch();
  await a.locator('.patient-visits-heading summary').press('Enter');
  await a.getByRole('button',{name:'Sign out',exact:true}).click();
  await a.getByRole('button',{name:'Retry sign-out'}).waitFor();
  const before=[reads,refresh];
  await context.close();
  const b=await launch();
  const retry=b.getByRole('button',{name:'Retry sign-out'});
  await retry.waitFor();
  assert.deepEqual([reads,refresh],before);
  assert.equal(await b.locator('.patient-visits-heading').count(),0);
  outage=false;
  await retry.press('Enter');
  await b.locator('app-login').waitFor();
  await context.close();
  owner='Second';
  const c=await launch();
  await c.getByText('Second private',{exact:true}).waitFor({state:'attached'});
  assert.doesNotMatch(await c.locator('body').textContent(),/First private/);
  assert.deepEqual(errors,[]);
  console.log('PASS fresh Chromium processes, failed logout, blocked restore, explicit retry, different patient');
}finally{
  await context?.close();
  rmSync(dir,{recursive:true,force:true});
}
