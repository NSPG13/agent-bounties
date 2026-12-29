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
    let policy=2, state='open', cardTests=true;
    const contract='0x'+'3'.repeat(40);
    const slot=n=>n.toString(16).padStart(64,'0');
    const distribution=n=>'0xb8cb31df'+slot(32)+slot(n)+Array.from({length:n},(_,i)=>slot(i+1)+slot(i+2)+slot(1)).join('');
    let data = distribution(1);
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
        card_modes:{human:true,tests:cardTests},test_profiles:[{id:'approved',benchmark:{engine:'fixture'},claim:'Approved checks',limitations:'Test scope'}]
      }});
      if(url.pathname.endsWith('/card-quotes')){
        quotes.push(req.postDataJSON());return route.fulfill({headers,json:{quote_id:quote}});
      }
      if(url.pathname.endsWith('/bounties/'+id+'/action')) {
        assert.equal(req.postDataJSON().action,'distribute_winner');
        return route.fulfill({headers,json:{chain_id:8453,transaction:{to:contract,data}}});
      }
      if(url.pathname.endsWith('/bounties/'+id))return route.fulfill({headers,json:{bounty_id:id,contract,
        status:state,paid_units:state==='paid'?'25000000':'0',funded_units:'25000000',terms:{brief:quotes[0].brief}}});
      return route.fulfill({status:404,headers,json:{}});
    });
    await page.goto(base+'/open-contest.html');
    await page.getByText('Open competitions are awaiting activation.').waitFor();
    assert.equal(await page.locator('#contest-form').isVisible(),false);
    policy=3;
    cardTests=false;
    await page.goto(base+'/open-contest.html');
    await page.locator('#contest-form').waitFor();
    await page.selectOption('[name=funding]','wallet');
    await page.selectOption('[name=mode]','tests');
    await page.selectOption('[name=funding]','card');
    assert.equal(await page.locator('[name=mode]').inputValue(),'');
    assert.equal(await page.locator('#contest-next').isDisabled(),true);
    assert.match(await page.locator('#contest-policy').textContent(), /Choose how/);
    await page.selectOption('[name=mode]','human');
    assert.equal(await page.locator('#contest-next').isEnabled(),true);
    cardTests=true;
    await page.goto(base+'/post.html?draft=fixture');
    await page.waitForFunction(()=>document.getElementById('contest-link').dataset.openDefault==='true');
    assert.match(page.url(),/draft=fixture/);
    await page.evaluate(()=>{
      document.getElementById('brief-objective').value='Review delivery';
      document.getElementById('brief-criteria').value='Include a test report';
    });
    await page.evaluate(()=>document.getElementById('contest-link').click()); // Fund project follows this hidden link.
    await page.waitForURL('**/open-contest.html#review-brief');
    await page.locator('#contest-form').waitFor();
    assert.equal(await page.locator('[name=objective]').inputValue(),'Review delivery');
    assert.equal(await page.locator('[name=criteria]').inputValue(),'Include a test report');
    assert.equal(await page.locator('[name=reward]').inputValue(),'');
    assert.equal(await page.locator('[name=funding]').inputValue(),'card');
    assert.equal(quotes.length,0);
    // An approved draft carries its own solver reward, days, review and payment method. It only continues by itself
    // when the draft names all of them: a draft without a currency or review mode stays on the form (#1996 review).
    const handoff=async change=>{
      await page.evaluate(()=>sessionStorage.clear());
      await page.goto(base+'/post.html?draft=fixture');
      await page.waitForFunction(()=>document.getElementById('contest-link').dataset.openDefault==='true');
      await page.evaluate(change=>{
        const flow=window.AgentBountiesWorkflow, client=flow.createClient(window);
        client.start({role:'post'});
        document.getElementById('brief-objective').value='Review delivery';
        document.getElementById('brief-criteria').value='Include a test report';
        const journey=JSON.parse(sessionStorage.getItem(flow.SESSION_KEY));
        const draft={title:'Review delivery',goal:'Review delivery',acceptance_criteria:['Include a test report'],solver_reward_usdc:'18.00',
          verifier_reward_usdc:'2.00',task_window_days:7,delivery_window_days:7,budget_currency:'usd',review_mode:'creator',...change};
        for(const key of Object.keys(draft)) if(draft[key]===null) delete draft[key];
        sessionStorage.setItem(flow.SESSION_KEY,JSON.stringify({...journey,draft,draft_stale:false}));
        if(!client.load()?.draft) throw Error('The fixture draft was not kept');
        document.getElementById('contest-link').click();
      },change);
    };
    await handoff({});
    await page.waitForURL('**/account.html?managed_quote='+quote);
    assert.equal(quotes.length,1);
    const carried=quotes.pop().brief;
    assert.equal(carried.reward_units,18000000);assert.equal(carried.verification.kind,'human');
    assert.ok(Math.abs(carried.submission_cutoff-Date.now()/1000-7*86400)<120);
    for(const change of [{budget_currency:null},{budget_currency:'btc'},{review_mode:null},{review_mode:'automated'}]) {
      await handoff(change);
      await page.waitForURL('**/open-contest.html#review-brief');
      await page.locator('#contest-form').waitFor();
      await page.waitForTimeout(300);
      assert.equal(quotes.length,0,JSON.stringify(change)+' must wait for the person');
      assert.match(page.url(),/open-contest\.html/);
    }
    await page.evaluate(()=>sessionStorage.clear());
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
    // A successful batch may only allocate shares or pay some recipients.
    state='awarded';
    await page.addInitScript(() => {
      window.sends=[];
      window.ethereum={request:async ({method,params})=>{
        if(method==='eth_chainId')return '0x2105';
        if(method==='eth_requestAccounts')return ['0x'+'4'.repeat(40)];
        if(method==='eth_estimateGas')return '0x'+(111602).toString(16);
        if(method==='eth_sendTransaction'){window.sends.push(params[0]);return '0x'+'1'.repeat(64);}
        if(method==='eth_getTransactionReceipt')return {status:'0x1',logs:window.logs||[]};
        throw Error(method);
      }};
    });
    const settle=page.locator('#contest-settle');
    const event='0xcb6b7953785a2a727cfe1a462df7e8d42a09cce8c6064331fd098573dd3aded1';
    const payout=async (address,expected)=>{
      await page.reload();
      await settle.waitFor();
      await page.evaluate(log=>{window.logs=[log];},{address,topics:[event]});
      await settle.click();
      await page.getByText(expected).waitFor();
      return page.evaluate(()=>window.sends);
    };
    let sends=await payout('0x'+'7'.repeat(40),/No prize transfer/);
    assert.equal(sends.length,1);
    assert.equal(Number(sends[0].gas),261602);
    assert.ok(await settle.isDisabled());
    data=distribution(2);
    sends=await payout(contract,/Transfer recorded/);
    assert.equal(Number(sends[0].gas),351602);
    data=distribution(1).slice(0,-2);
    assert.deepEqual(await payout(contract,/Could not verify the prize distribution/),[]);
    data=distribution(129);
    assert.deepEqual(await payout(contract,/Could not verify the prize distribution/),[]);
    state='paid';
    await page.reload();
    await page.getByText('Prize paid',{exact:true}).waitFor();
    assert.ok(await settle.isHidden());
    assert.deepEqual(errors,[]);
    console.log('PASS: release gate, existing draft, default fiat, wallet option, human limit, uncapped tests, quote and Workspace link');
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>server.close());
