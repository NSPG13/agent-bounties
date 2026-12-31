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
// Review of #2003: every /card-quotes answer has its own quote, as in the service. Back, a second click or a lost answer must
// still end in the first order.
async function oneOrder(browser,base) {
  const buyer='a'.repeat(64), uuid=n=>String(n).padStart(8,'0')+'-1111-4111-8111-111111111111';
  const digest=q=>require('node:crypto').createHash('sha256').update('agent-bounties:managed-service-quote:v2\0'+JSON.stringify(q)).digest('hex');
  const run=async (test)=>{
    const context=await browser.newContext({viewport:{width:1280,height:900}}), page=await context.newPage(), errors=[];
    page.setDefaultTimeout(8000); page.on('pageerror',e=>errors.push(e.message));
    const s={quotes:[],accepts:[],checkouts:[],orders:new Map(),owner:buyer,lose:0,status:'awaiting_payment',closed:false,expired:new Set()};
    await context.route('**/*',async route=>{
      const req=route.request(), url=new URL(req.url()), p=url.pathname;
      if(url.origin===base)return p==='/account.html'?route.fulfill({body:'Review order',contentType:'text/html'}):route.continue();
      if(url.origin==='https://checkout.stripe.com')return route.fulfill({body:'Synthetic Stripe',contentType:'text/html'});
      const headers={'access-control-allow-origin':base,'access-control-allow-credentials':'true','access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'content-type'};
      const reply=json=>route.fulfill({headers,json});
      if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
      if(p.endsWith('/release'))return reply({available:true,chain_id:8453,entry_policy_version:3,wallet:true,card:true,checks:false,default_posting:true,card_modes:{human:true,tests:false},test_profiles:[]});
      if(p.endsWith('/site-auth/session'))return reply({authenticated:true,user:{id:s.owner}});
      if(p.endsWith('/card-quotes')){
        const n=s.quotes.length+1, q=structuredClone(require('../site/fixtures/managed-service-quote.json').quote), i=q.input, now=Math.floor(Date.now()/1000), brief=req.postDataJSON().brief;
        Object.assign(i,{quote_id:uuid(n),buyer_principal:'account:'+s.owner,issued_at:now-1,expires_at:now+600,currency:'usd',solver_reward_micro_usdc:brief.reward_units,verifier_reserve_micro_usdc:0,additional_costs:[]});
        i.price_basis.valid_until=now+600;i.price_basis.minor_units_per_usdc_numerator=100;i.terms.delivery_deadline=now+7*86400;
        i.bounty={competition_calldata:'0x231968de0102',...i.bounty,verification_setup:'open-competition-v4',funding_deadline:now+3600};
        const fee=Math.ceil(brief.reward_units*.075);
        q.platform_fee_micro_usdc=fee;q.bounty_target_micro_usdc=brief.reward_units;
        q.lines=[['solver_reward','Solver reward',brief.reward_units],['platform_fee','Platform fee (7.5% of solver reward)',fee]].map(([code,label,v])=>({code,label,amount_minor:v/10000,amount_micro_usdc:v}));
        q.total_minor=(brief.reward_units+fee)/10000;
        s.quotes.push({brief,q,digest:digest(q)});return reply({quote_id:i.quote_id});
      }
      const id=p.split('/')[4], quote=s.quotes.find(x=>x.q.input.quote_id===id);
      const order=o=>({order_id:o.id,quote:o.quote.q,quote_digest:o.quote.digest,accepted_at:o.quote.q.input.issued_at+1,status:s.status});
      if(p.endsWith('/accept')){
        if(s.expired.has(id))return route.fulfill({status:410,headers,json:{}});
        s.accepts.push(req.postDataJSON().idempotency_key);
        const o=s.orders.get(id)||{id:'2222222'+(s.orders.size+1)+'-2222-4222-8222-222222222222',quote};s.orders.set(id,o);
        if(s.lose-->0)return route.abort(); // The service recorded it; the browser never heard back.
        return reply({order:order(o)});
      }
      const o=[...s.orders.values()].find(x=>x.id===id);
      if(p.endsWith('/checkout')){s.checkouts.push(id);return reply({order_id:id,checkout:{status:'bound',session_id:'cs_test_fixture',checkout_url:s.closed?null:'https://checkout.stripe.com/c/pay/cs_test_fixture'}});}
      if(p.includes('/managed-service/orders/')&&o)return reply({order:order(o)});
      if(p.includes('/managed-service/quotes/')&&quote)return reply({quote:quote.q,quote_digest:quote.digest});
      return route.fulfill({status:404,headers,json:{}});
    });
    const fill=async (goal='Validate an example')=>{
      await page.locator('#contest-form').waitFor();await page.selectOption('[name=funding]','card');await page.selectOption('[name=mode]','human');
      for(const [name,value] of [['objective',goal],['criteria','Include a report'],['reward','18.00'],['deadline','2030-06-01T12:00']])await page.fill('[name='+name+']',value);
    };
    const pay=async where=>{await page.click('#contest-next');await page.waitForURL(where);};
    await page.goto(base+'/open-contest.html');await fill();
    await test({page,s,fill,pay,stripe:'https://checkout.stripe.com/**'});
    assert.deepEqual(errors,[]);await context.close();
  };
  await run(async ({page,s,fill,pay,stripe})=>{
    await pay(stripe);await page.goBack();await fill();await pay(stripe);
    assert.deepEqual([s.quotes.length,s.accepts.length,s.orders.size,new Set(s.checkouts).size],[1,1,1,1],'Back and a second click open the first order');
    s.closed=true;await page.goBack();await fill();await pay('**/account.html?managed_order='+s.checkouts[0]);
    assert.equal(s.quotes.length,1,'a closed Checkout may be paid already, so it never makes another order');
    s.closed=false;await page.goBack();await fill('A different project');await pay(stripe);
    assert.deepEqual([s.quotes.length,s.orders.size],[2,2],'a changed brief is a new order');
    s.owner='b'.repeat(64);await page.goBack();await fill('A different project');await pay(stripe);
    assert.equal(s.quotes.length,3,'another account never continues this order');
    s.status='payment_expired';await page.goBack();await fill('A different project');await page.click('#contest-next');await page.waitForURL('**/account.html?managed_order=*');
    assert.equal(s.quotes.length,4,'a payment recorded as expired gets a new price');
  });
  await run(async ({page,s,fill,pay,stripe})=>{
    s.lose=1;await pay('**/account.html?managed_quote='+uuid(1));await page.goBack();await fill();await pay(stripe);
    assert.deepEqual([s.quotes.length,s.orders.size,new Set(s.accepts).size],[1,1,1],'a lost answer repeats the same acceptance');
  });
  await run(async ({page,s,fill,pay,stripe})=>{
    s.expired.add(uuid(1));await pay('**/account.html?managed_quote='+uuid(1));await page.goBack();await fill();await pay(stripe);
    assert.deepEqual([s.quotes.length,s.orders.size],[2,1],'a quote that expired without an order is replaced');
  });
}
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
    await oneOrder(browser,base);
    console.log('PASS: release gate, existing draft, default fiat, wallet option, human limit, uncapped tests, quote and Workspace link');
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>server.close());
