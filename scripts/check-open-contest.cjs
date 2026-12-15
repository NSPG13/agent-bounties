// Local only. Neither a wallet provider nor Stripe receives a request.
const {chromium} = require('../tools/browser-layout/node_modules/playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const folder = path.resolve(__dirname,'../site');
const server = http.createServer((req,res)=>{
  const file=path.resolve(folder,'.'+new URL(req.url,'http://localhost').pathname);
  if (!file.startsWith(folder+path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return res.writeHead(404).end();
  res.setHeader('content-type', ({'.html':'text/html','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)] || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});
(async()=>{
  await new Promise(done=>server.listen(0,'127.0.0.1',done));
  const base='http://127.0.0.1:'+server.address().port;
  const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE});
  try {
    const page=await browser.newPage({viewport:{width:390,height:844}});
    page.setDefaultTimeout(6000);
    const errors=[],quotes=[];
    page.on('pageerror',e=>errors.push(e.message));
    const id='0x'+'a'.repeat(64);
    const quote='11111111-1111-4111-8111-111111111111';
    let policy=2;
    await page.route('**/*', async route=>{
      const req=route.request(), url=new URL(req.url());
      if (url.origin===base) {
        if(url.pathname==='/account.html')return route.fulfill({body:'Review order',contentType:'text/html'});
        return route.continue();
      }
      const headers={'access-control-allow-origin':base,'access-control-allow-credentials':'true','access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'content-type'};
      if (req.method()==='OPTIONS') return route.fulfill({status:204,headers});
      if (url.pathname.endsWith('/open-competition-v4/release')) return route.fulfill({headers,json:{
        available:true,chain_id:8453,entry_policy_version:policy,wallet:true,card:true,checks:true,default_posting:true,
        card_modes:{human:true,tests:true},test_profiles:[{id:'approved',benchmark:{engine:'fixture'},claim:'Approved checks',limitations:'Test scope'}]
      }});
      if(url.pathname.endsWith('/card-quotes')){
        quotes.push(req.postDataJSON());return route.fulfill({headers,json:{quote_id:quote}});
      }
      if(url.pathname.endsWith('/bounties/'+id))return route.fulfill({headers,json:{bounty_id:id,contract:'0x'+'3'.repeat(40),
        status:'open',funded_units:'25000000',terms:{brief:quotes[0].brief}}});
      return route.fulfill({status:404,headers,json:{}});
    });
    await page.goto(base+'/open-contest.html');
    await page.getByText('Open competitions are awaiting activation.').waitFor();
    assert.equal(await page.locator('#contest-form').isVisible(),false);
    policy=3;
    await page.goto(base+'/post.html?draft=fixture');
    await page.locator('#contest-link').waitFor();
    assert.match(page.url(),/draft=fixture/);
    await page.goto(base+'/post.html');
    await page.waitForURL('**/open-contest.html');
    await page.locator('#contest-form').waitFor();
    assert.equal(await page.locator('[name=funding]').inputValue(),'card');
    assert.match(await page.locator('#contest-policy').textContent(), /64/);
    await page.fill('[name=objective]','Validate an example');
    await page.fill('[name=criteria]','Include a report');
    await page.fill('[name=reward]','25.00');
    await page.fill('[name=deadline]','2030-06-01T12:00');
    await page.selectOption('[name=funding]','wallet');
    await page.selectOption('[name=mode]','tests');
    assert.match(await page.locator('#contest-policy').textContent(), /no submission count limit/);
    await page.selectOption('[name=funding]','card');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    if (process.env.CONTEST_PREVIEW) await page.screenshot({path:process.env.CONTEST_PREVIEW,fullPage:true});
    await page.click('#contest-next');
    await page.waitForURL('**/account.html?managed_quote='+quote);
    assert.equal(quotes.length,1);
    assert.equal(quotes[0].brief.reward_units,25000000);
    assert.equal(quotes[0].brief.winner_rule,'first_valid');
    assert.equal(quotes[0].brief.verification.kind,'tests');
    quotes[0].brief.verification.benchmark.source={subdirectory:'fixture'};
    await page.goto(base+'/open-contest.html?bounty='+id);
    await page.locator('#contest-enter').waitFor();
    assert.ok((await page.locator('#contest-enter').getAttribute('href')).endsWith('/competitions/'+id));
    assert.deepEqual(errors,[]);
    console.log('PASS: release gate, existing draft, default fiat, wallet option, human limit, uncapped tests, quote and Workspace link');
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>server.close());
