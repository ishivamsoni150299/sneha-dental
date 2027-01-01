// Local APK assets only. No room connection, production API or physical devices.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve, sep } from 'node:path';

const root = resolve(process.argv[2] || 'dist/android');
const origin = 'https://mydentalplatform.com';
const browser = await chromium.launch({ executablePath:process.env.CHROME_BIN,
  args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'] });
try {
  for (const [width,height] of [[360,740],[320,568],[412,840],[844,390]]) {
    const page = await browser.newPage({viewport:{width,height},serviceWorkers:'block'});
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
      window.Capacitor = {Plugins:{App:{addListener(name,fn){ if(name==='backButton') window.backPress=fn; }}}};
      window.media = [];
      window.tracks = [];
      const get = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async options => {
        window.media.push([!!options.audio,!!options.video]);
        if(window.denial) throw new DOMException('Fixture',window.denial);
        const stream = await get(options);
        window.tracks.push(...stream.getTracks());
        return stream;
      };
    });
    let sessions = 0;
    await page.routeWebSocket('**/*', ws => { errors.push('Unexpected socket'); ws.close(); });
    await page.route('**/*', route => {
      const req = route.request();
      const url = new URL(req.url());
      if(url.origin !== origin) return route.abort();
      if(url.pathname === '/api/public/video-tests/join') {
        sessions++;
        return route.fulfill({json:{provider:'livekit',url:'wss://fixture.invalid',token:'fixture',expiresAt:new Date(Date.now()+3600000).toISOString()}});
      }
      if(url.pathname.startsWith('/api/')) return route.fulfill({status:401,json:{}});
      const file = resolve(root,req.isNavigationRequest()?'index.html':url.pathname.slice(1));
      return file.startsWith(root+sep) && existsSync(file) ? route.fulfill({path:file}) : route.abort();
    });
    await page.goto(origin+'/video-test#layout-fixture');
    const button = name => page.getByRole('button',{name,exact:true});
    await button('Join test call').click();
    await page.locator('.prejoin').waitFor();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    if(process.env.SHOTS) await page.screenshot({path:process.env.SHOTS+'-'+width+'.png'});
    if(process.env.BASELINE){ await page.close(); continue; }
    assert.equal(await button('Join call').count(),0);
    assert.deepEqual(await page.evaluate(()=>window.media),[]);
    for (const name of ['Preview camera and mic','Test mic only','Listen only']) {
      const b = button(name);
      await b.scrollIntoViewIfNeeded();
      const box = await b.boundingBox();
      assert.ok(box.height>=44 && box.y>=0 && box.y+box.height<=height+1, name);
    }
    await page.evaluate(()=>window.denial='NotAllowedError');
    await button('Preview camera and mic').click();
    await page.getByText(/Access denied.*Android Settings/).waitFor();
    assert.deepEqual(await page.evaluate(()=>window.media),[[true,true]]);
    assert.ok(await page.locator('.call-alert').evaluate(el=>el.scrollHeight <= el.clientHeight + 1));
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    if(process.env.SHOTS) await page.screenshot({path:process.env.SHOTS+'-denied-'+width+'.png'});
    await page.evaluate(()=>window.denial='NotFoundError');
    await button('Retry camera and mic').click();
    await page.getByText(/No camera or microphone/).waitFor();
    await page.evaluate(()=>window.denial='');
    await button('Test mic only').click();
    await button('Stop preview').waitFor();
    assert.deepEqual(await page.evaluate(()=>window.media.at(-1)),[true,false]);
    await button('Stop preview').click();
    const stopped = () => page.waitForFunction(()=>window.tracks.length && window.tracks.every(t=>t.readyState==='ended'));
    await stopped();
    await button('Preview camera and mic').click();
    await button('Join call').waitFor();
    await page.context().setOffline(true);
    await stopped();
    await page.context().setOffline(false);
    await button('Preview camera and mic').waitFor();
    assert.equal(await button('Join call').count(),0);
    assert.equal(await page.evaluate(()=>window.media.length),4);
    await button('Preview camera and mic').click();
    await button('Stop preview').waitFor();
    await page.evaluate(()=>{
      Object.defineProperty(document,'hidden',{configurable:true,value:true});
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await stopped();
    await page.evaluate(()=>{
      delete document.hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await button('Preview camera and mic').waitFor();
    assert.equal(await page.evaluate(()=>window.media.length),5);
    await button('Preview camera and mic').click();
    await button('Stop preview').waitFor();
    await page.evaluate(()=>window.backPress({canGoBack:true}));
    await stopped();
    await button('Join test call').waitFor();
    assert.equal(sessions,1);
    assert.deepEqual(errors,[]);
    console.log('PASS',width,height,'combined permission, denial, missing devices, mic only, stop, offline, Back');
    await page.close();
  }
} finally { await browser.close(); }
