/* Real-browser tour behavior, including visibility changes and storage failures. */
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const { chromium } = require('../tools/browser-layout/node_modules/playwright');
const site = path.resolve(__dirname, '../site');
const server = http.createServer((req,res) => {
  const file = path.resolve(site, '.' + (new URL(req.url,'http://localhost').pathname === '/' ? '/index.html' : new URL(req.url,'http://localhost').pathname));
  if (!file.startsWith(site+path.sep)) return res.writeHead(403).end();
  try { const content = fs.readFileSync(file); res.writeHead(200, {'Content-Type': ({'.js':'text/javascript','.css':'text/css','.html':'text/html','.woff2':'font/woff2','.webp':'image/webp','.jpg':'image/jpeg','.png':'image/png'})[path.extname(file)] || 'application/octet-stream'}).end(content); }
  catch { res.writeHead(404).end(); }
});
(async () => {
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  const shots = process.env.TOUR_SHOTS;
  if (shots) fs.mkdirSync(shots,{recursive:true});
  try {
    for (const width of [390,1440]) for (const lang of ['es','en']) for (const theme of ['light','dark']) {
      const context = await browser.newContext({viewport:{width,height:900}, reducedMotion:'reduce'});
      const page = await context.newPage();
      const errors = []; page.on('pageerror',e=>errors.push(e.message));
      await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.fulfill({status:503,body:''}));
      await page.addInitScript(theme => localStorage.setItem('agent-bounties.theme',theme),theme);
      await page.goto(`${origin}/?lang=${lang}`);
      const deny = page.locator('[data-google-analytics-deny]');
      if (await deny.isVisible()) await deny.click();
      const tour = page.locator('.az-tour');
      // Owner review (Dec 17): the welcome waits until the "If it's definable" section scrolls into view.
      await page.waitForTimeout(600);
      assert.equal(await tour.isVisible(),false,'no welcome before the manifesto is seen');
      await page.locator('.ab-manifesto').scrollIntoViewIfNeeded();
      await tour.waitFor({state:'visible'});
      await page.evaluate(()=>scrollTo(0,0));
      assert.equal(await page.locator('html').getAttribute('lang'),lang);
      assert.equal(await page.evaluate(()=>document.documentElement.style.overflow),'hidden');
      if (shots) await page.screenshot({path:path.join(shots,`home-welcome-${width}-${lang}-${theme}.jpg`),type:'jpeg',quality:65});
      // Welcome: only the title and the replay reminder, no picture.
      assert.equal(await page.locator('.az-tour-art').count(),0);
      assert.equal(await page.locator('.az-tour-title').innerText(), lang==='es'?'Conoce la plataforma':'Get to know the platform');
      assert.equal(await page.locator('.az-tour-description').isVisible(),false);
      assert.match(await page.locator('.az-tour-reminder').innerText(), lang==='es'?/Puedes repetirlo cuando quieras desde Ayuda/:/replay it anytime from Help/);
      // Help is a round "?" floating in the bottom-left corner.
      const help = await page.locator('.az-tour-trigger').evaluate(el=>{const r=el.getBoundingClientRect(),s=getComputedStyle(el);return {text:el.textContent,label:el.getAttribute('aria-label'),position:s.position,left:r.left,bottom:innerHeight-r.bottom,round:Math.abs(r.width-r.height)<1&&s.borderRadius==='50%'};});
      assert.equal(help.text,'?'); assert.equal(help.label, lang==='es'?'Ayuda':'Help');
      assert.equal(help.position,'fixed'); assert.ok(help.left<=24 && help.bottom<=24 && help.round, JSON.stringify(help));
      await page.locator('.az-tour-next').click();
      const ids = [];
      for (let n=0;n<20 && await tour.isVisible();n++) {
        ids.push(await page.locator('.az-tour-spotlight').getAttribute('data-target'));
        const rect = await page.locator('.az-tour-card').boundingBox();
        assert.ok(rect.x>=0 && rect.y>=0 && rect.x+rect.width<=width+1 && rect.y+rect.height<=901,'tooltip fits viewport');
        assert.ok(await page.locator('.az-tour-spotlight').isVisible(),'a real visible target is highlighted');
        assert.equal(await page.evaluate(()=>document.activeElement.closest('.az-tour')!==null),true,'focus stays in native dialog');
        if (n===0) {
          // Step 1 is a single plain sentence: no heading and no second text.
          assert.equal(await page.locator('.az-tour-title').innerText(), lang==='es'?'Abre un formulario donde defines la entrega, el plazo y el pago.':'Open a form where you define the deliverable, deadline and reward.');
          assert.equal(await page.locator('.az-tour-description').isVisible(),false);
          if (shots) await page.screenshot({path:path.join(shots,`home-step-${width}-${lang}-${theme}.jpg`),type:'jpeg',quality:65});
          await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab');
        }
        await page.locator('.az-tour-next').click();
      }
      assert.deepEqual(ids,['post','examples','account','workspace','help']);
      assert.equal(await tour.isVisible(),false);
      assert.equal(await page.evaluate(()=>localStorage.getItem('agentizable.tour.home.v2')),'dismissed');
      await page.reload(); assert.equal(await tour.isVisible(),false,'dismissal survives reload');
      // The button under the manifesto starts the tour too.
      await page.locator('[data-home-tour-start]').click(); await tour.waitFor({state:'visible'});
      assert.equal(await page.locator('.az-tour-title').innerText(), lang==='es'?'Conoce la plataforma':'Get to know the platform');
      await page.keyboard.press('Escape'); await tour.waitFor({state:'hidden'});
      await page.locator('.az-tour-trigger').click(); await tour.waitFor({state:'visible'});
      await page.locator('.az-tour-next').click();
      // Remove the current target while open. The next visible step replaces it.
      await page.locator('#post-a-bounty').evaluate(el=>el.hidden=true);
      await page.waitForFunction(()=>document.querySelector('.az-tour-spotlight').dataset.target==='examples');
      await page.keyboard.press('Escape');
      assert.equal(await tour.isVisible(),false);
      assert.equal(await page.evaluate(()=>document.documentElement.style.overflow),'');
      assert.equal(await page.evaluate(()=>document.activeElement.classList.contains('az-tour-trigger')),true);
      assert.deepEqual(errors,[]);
      await context.close();
    }
    // Storage-disabled browsers can still dismiss and replay.
    const context = await browser.newContext(); const page = await context.newPage();
    await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.fulfill({status:503,body:''}));
    await page.addInitScript(()=>{ Storage.prototype.getItem=()=>{throw Error('blocked')}; Storage.prototype.setItem=()=>{throw Error('blocked')}; });
    await page.goto(origin+'/?lang=es');
    const deny=page.locator('[data-google-analytics-deny]'); if(await deny.isVisible())await deny.click();
    await page.locator('.ab-manifesto').scrollIntoViewIfNeeded();
    await page.locator('.az-tour').waitFor({state:'visible'}); await page.keyboard.press('Escape');
    await page.locator('.az-tour-trigger').click(); await page.locator('.az-tour').waitFor({state:'visible'});
    await context.close(); console.log('Feature tour passed — 8 viewport/language/theme combinations, dynamic targets, keyboard, persistence and blocked storage');
  } finally { await browser.close(); server.close(); }
})().catch(error=>{console.error(error);process.exitCode=1});
