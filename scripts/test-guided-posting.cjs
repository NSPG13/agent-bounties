"use strict";
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), http = require("node:http");
const { chromium } = require("../tools/browser-layout/node_modules/playwright");
const site = path.resolve(__dirname, "../site");
const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, "http://localhost").pathname;
  const file = path.resolve(site, "." + (pathname === "/" ? "/index.html" : pathname));
  if (!file.startsWith(site + path.sep)) return res.writeHead(403).end();
  try { const body = fs.readFileSync(file); res.writeHead(200, {"Content-Type": ({".html":"text/html", ".js":"text/javascript", ".css":"text/css"})[path.extname(file)] || "application/octet-stream"}).end(body); }
  catch (_) { res.writeHead(404).end(); }
});
(async () => {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({headless:true, executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined});
  try {
    for (const [width,currency,competition] of [[1280,"usd",true],[390,"usd"],[1440,"mxn"],[390,"usdc"],[320,"eur"],[390,"jpy"],[390,"cad"],[1440,"cad"]]) {
      const context = await browser.newContext({viewport:{width,height:1000},reducedMotion:"reduce"});
      const externalWrites = [], errors = [];
      const quoteRequests=[], checkoutCalls=[], drafts=new Map(); let offer;
      const owner="a".repeat(64), orderId="22222222-2222-4222-8222-222222222222";
      await context.route("**/*", route => {
        const req = route.request(), url = new URL(req.url());
        if(url.pathname==="/auth/session" || url.pathname.endsWith("/site-auth/session")) return route.fulfill({json:{authenticated:true,user:{id:owner},account_status:"ready",account_complete:true,posting_drafts_enabled:true}});
        if(url.pathname.includes("/posting-drafts/")){
          const id=url.pathname.split("/").pop(), old=drafts.get(id);
          if(req.method()==="GET") return route.fulfill({status:old?200:404,json:old||{error:"draft_not_found"}});
          if(req.method()!=="POST")return route.fulfill({status:405,json:{}});
          const data=req.postDataJSON(), hash=require("node:crypto").createHash("sha256").update(require("../site/posting-session.js").stable(data.draft)).digest("hex");
          if(data.approved_draft_hash && hash!==data.approved_draft_hash) return route.fulfill({status:400,json:{error:"invalid_approval"}});
          if(data.expected_revision!==(old?.revision||0))return route.fulfill({status:409,json:{}});
          const row={...data,operation_id:id,draft_hash:hash,revision:(old?.revision||0)+1,updated_at:new Date().toISOString()};drafts.set(id,row);return route.fulfill({json:row});
        }
        if(url.pathname.includes("/budget-rate/"))return route.fulfill({json:{currency:url.pathname.split("/").pop(),digits:currency==="jpy"?0:2,increment:1,basis:{minor_units_per_usdc_numerator:currency==="mxn"?2000:currency==="jpy"?150:100,minor_units_per_usdc_denominator:1,valid_until:Math.floor(Date.now()/1000)+600}}});
        if(competition && url.pathname.endsWith("/open-competition-v4/release"))return route.fulfill({json:{available:true,chain_id:8453,entry_policy_version:3,wallet:true,card:true,checks:true,default_posting:true,card_modes:{human:true,tests:false},test_profiles:[]}});
        if(competition && url.pathname.endsWith("/open-competition-v4/card-quotes")){
          quoteRequests.push(req.postDataJSON());
          const q=structuredClone(require('../site/fixtures/managed-service-quote.json').quote), i=q.input, now=Math.floor(Date.now()/1000);
          Object.assign(i,{issued_at:now-1,expires_at:now+600,currency:"usd",solver_reward_micro_usdc:quoteRequests[0].brief.reward_units,verifier_reserve_micro_usdc:0,additional_costs:[]});
          i.price_basis.valid_until=now+600;i.price_basis.minor_units_per_usdc_numerator=100;i.terms.delivery_deadline=now+7*86400;
          i.bounty={competition_calldata:"0x231968de0102",...i.bounty,verification_setup:"open-competition-v4",funding_deadline:now+3600};
          q.platform_fee_micro_usdc=1350000;q.bounty_target_micro_usdc=18000000;
          q.lines=[["solver_reward","Solver reward",18000000],["platform_fee","Platform fee (7.5% of solver reward)",1350000]].map(([code,label,n])=>({code,label,amount_minor:n/10000,amount_micro_usdc:n}));
          q.total_minor=1935;
          offer={quote:q,quote_digest:require("node:crypto").createHash("sha256").update("agent-bounties:managed-service-quote:v2\0"+JSON.stringify(q)).digest("hex")};
          return route.fulfill({json:{quote_id:i.quote_id}});
        }
        if(offer && req.method()==="GET" && url.pathname.endsWith("/managed-service/orders/"+orderId))return route.fulfill({json:{order:{order_id:orderId,quote:offer.quote,quote_digest:offer.quote_digest,accepted_at:offer.quote.input.issued_at,status:"awaiting_payment"}}});
        if(competition && req.method()==="GET" && url.pathname.includes("/managed-service/quotes/"))return route.fulfill({json:{quote:offer.quote,quote_digest:offer.quote_digest}});
        if(url.pathname.endsWith("/funding-options"))return route.fulfill({json:{card_code_tests_configured:width===1440}});
        if(url.pathname.endsWith("/bounty-quotes")){
          const data=req.postDataJSON();quoteRequests.push(data);
          if(currency!=="usd" && currency!=="cad")return route.fulfill({status:422,json:{}});
          const q=structuredClone(require('../site/fixtures/managed-service-quote.json').quote), i=q.input;
          const now=Math.floor(Date.now()/1000),doc=data.document;
          Object.assign(i,{issued_at:now-1,expires_at:now+600,currency:"usd",solver_reward_micro_usdc:data.solver_reward_micro_usdc});
          if(currency==="cad")i.bounty.verification_setup="sandboxed_regression_v1";
          i.price_basis.valid_until=now+600;i.price_basis.minor_units_per_usdc_numerator=100;i.bounty.funding_deadline=now+3600;
          i.terms={deliverable:doc.title+"\n\n"+doc.goal,acceptance_criteria:doc.acceptance_criteria.map(c=>"- "+c).join("\n"),delivery_window_days:7,terms_version:"fixture-v1",remedies:"Fixture remedies."};
          q.platform_fee_micro_usdc=1350000;q.bounty_target_micro_usdc=24350000;
          [18000000,5000000,1350000].forEach((n,j)=>Object.assign(q.lines[j],{amount_micro_usdc:n,amount_minor:n/10000}));q.total_minor=q.lines.reduce((a,l)=>a+l.amount_minor,0);
          offer={quote:q,quote_digest:require("node:crypto").createHash("sha256").update("agent-bounties:managed-service-quote:v2\0"+JSON.stringify(q)).digest("hex"),terms_hash:i.bounty.terms_hash,predicted_bounty_contract:i.bounty.predicted_bounty};
          return route.fulfill({json:offer});
        }
        if(url.pathname.endsWith("/accept")){checkoutCalls.push("accept");assert.equal(req.postDataJSON().quote_digest,offer.quote_digest);return route.fulfill({json:{order:{order_id:orderId,quote:offer.quote,quote_digest:offer.quote_digest,accepted_at:offer.quote.input.issued_at,status:"awaiting_payment"}}});}
        if(url.pathname.endsWith("/checkout")){checkoutCalls.push("checkout");assert.ok(url.pathname.includes(orderId));return route.fulfill({json:{order_id:orderId,checkout:{status:"bound",session_id:"cs_test_fixture",checkout_url:"https://checkout.stripe.com/c/pay/cs_test_fixture"}}});}
        if(url.origin==="https://checkout.stripe.com")return route.fulfill({contentType:"text/html",body:"<h1>Synthetic Stripe Checkout</h1>"});
        if (url.origin === origin) return route.continue();
        if(url.pathname.endsWith("/wallet/challenge"))return route.fulfill({json:{challenge_id:orderId,message:"Link this wallet"}});
        if(url.pathname.endsWith("/wallet/verify")){const body=req.postDataJSON();assert.equal(body.signature,"0xsigned");return route.fulfill({json:{linked:true,wallets:[{address:body.address,wallet_type:"metamask"}]}});}
        if (req.method() !== "GET") externalWrites.push(url.href);
        if (url.pathname.endsWith("/session")) return route.fulfill({json:{authenticated:false,providers:{google:true,microsoft:true,github:true},posting_drafts_enabled:false}});
        return route.fulfill({status:503,body:"Isolated browser test"});
      });
      const page = await context.newPage(); page.on("pageerror", e => errors.push(e.message));
      page.setDefaultTimeout(5500);
      await page.goto(origin+'/post.html?mode=manual#project');const form=page.locator('#bounty-composer-form');
      if (width === 320) {
        const language = page.locator("select[data-lang-select]");
        await language.selectOption("es");
        await page.getByRole("button", {name: "Usar mi app de IA", exact: true}).waitFor();
        const step = page.locator('[data-stage-target="fund"]');
        assert.match(await step.innerText(), /Financiar/);
        assert.ok(await step.evaluate(el => el.getBoundingClientRect().right <= document.documentElement.clientWidth),
          "the Spanish funding step fits on narrow screens");
        await language.selectOption("en");
        await page.getByRole("button", {name: "Use my AI app", exact: true}).waitFor();
      }
      const next=()=>form.locator('[data-guided-next]').click();
      const user=page.locator('#brief-objective');
      assert.equal(await form.locator('[data-guided-next]').isVisible(),false,"choosing answers the first question");
      await form.locator('[data-brief-mode-choice="manual"]').click();assert.equal(await form.getByRole('button',{name:'Fill it in myself'}).count(),0);assert.equal(await form.locator('[data-question-count]').textContent(),'Question 2 of 2');await page.evaluate(()=>window.AgentizableQuestions.show("objective"));await user.fill('Map the streets walked in my neighborhood');await next();
      await page.locator('#bounty-composer-input').fill('An Android walking app');await next();
      if(currency==="cad"){
        const profile=require("../crates/verifier-sdk/regression-profiles-v1.json").profiles.find(p=>p.status==="approved");
        await page.locator('[value=code_tests]').check();await next();
        await page.locator('[data-test-file]').setInputFiles({name:"tests.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify({engine:"sandboxed_regression_v1",source:profile.sources[0],runner_manifest:profile.runner_manifest,
          evidence_schema:{type:"object",required:["source_snapshot_digest"],properties:{source_snapshot_digest:{type:"string",pattern:"^sha256:[0-9a-f]{64}$"}}}}))});await next();
        await page.locator('[data-test-check][data-state="passed"] [data-test-check-continue]').click();
        assert.equal(await page.locator('#brief-criteria').isVisible(),false,"code tests decide, so there are no criteria to write");
      }else{
        await page.locator('[value=human_review]').check();await next();
        await page.locator('#brief-criteria').fill('Show visited blocks on a map.');await next();
      }
      if(currency==="eur"){
        await page.route("**/budget-rate/gbp",r=>r.fulfill({status:503,json:{}}));
        await page.locator("#brief-currency").selectOption("gbp");
        await page.locator("[data-retry-budget]").waitFor({state:"visible"});await next();
        assert.equal(await page.locator("#brief-days").isVisible(),false);
        assert.equal(await page.locator("#brief-budget").inputValue(),"");
      }
      await page.locator('#brief-currency').selectOption(currency);await page.locator('#brief-local-amount').fill(currency==="mxn"?"400.00":currency==="jpy"?"3000":"20.00");await next();
      if(currency==="usdc"){
        // Owner, Dec 31: USDC does not go on without a wallet.
        const chooser=page.locator(".wallet-link-dialog[open]");await chooser.waitFor();await page.keyboard.press("Escape");
        await page.waitForFunction(()=>document.querySelector("[data-wallet-gate-status]").textContent==="Link a wallet to continue with USDC.");
        assert.equal(await page.locator("#brief-days").isVisible(),false,"no wallet, no next question");
        await page.evaluate(()=>{window.ethereum={isMetaMask:true,on(){},request:async({method})=>method==="eth_requestAccounts"||method==="eth_accounts"?["0x"+"a".repeat(40)]:method==="eth_chainId"?"0x2105":method==="personal_sign"?"0xsigned":Promise.reject(new Error("Unexpected "+method))};});
        await next();await chooser.waitFor();await chooser.getByRole("button",{name:/^MetaMask/}).click();await chooser.getByRole("button",{name:/^MetaMask in this browser/}).click();
        await page.locator("#brief-days").waitFor();
        assert.match(await page.locator("[data-wallet-linked-text]").textContent(),/0xaaaa…aaaa/);
      }
      await form.locator('[data-guided-back]').click();assert.equal(await page.locator('#brief-currency').inputValue(),currency);await next();
      await page.locator('#brief-days').fill('31');await form.locator('[data-composer-submit]').click();
      assert.equal(await page.locator('#brief-days').evaluate(e=>e.validity.rangeOverflow),true);
      await page.locator('#brief-days').fill('7');await form.locator('[data-composer-submit]').click();
      await page.waitForFunction(()=>!document.querySelector('#bounty-preview').hidden,{},{timeout:5000}).catch(async e=>{throw Error('Review missing: '+await page.locator('[data-brief-status]').innerText()+' '+errors.join(','));});
      const saved=await page.evaluate(()=>AgentBountiesWorkflow.createClient(window).load());
      assert.equal(saved.draft.delivery_window_days,7);assert.equal(saved.draft.budget_currency,currency);assert.equal(Number(saved.draft.solver_reward_usdc),18);
      assert.match(await page.locator('#bounty-preview').innerText(),/7 calendar days after publication/);
      assert.equal(await page.locator('[data-pay-card]').isVisible(),false);assert.equal(await page.locator('[data-open-funding]').isVisible(),false);
      assert.deepEqual(errors,[]);assert.deepEqual(externalWrites,[]);
      const fund=page.getByRole('button',{name:'Approve and pay',exact:true});assert.equal(await fund.count(),1);
      await fund.click();if(currency==="cad" && width===390){
        await page.waitForFunction(()=>document.querySelector('[data-card-payment-status]').textContent.includes('waiting for an authorized verifier'));
        assert.equal(quoteRequests.length,0);assert.deepEqual(checkoutCalls,[]);
      }else if(currency==="usd"||currency==="cad"){
        await page.waitForURL("https://checkout.stripe.com/c/pay/cs_test_fixture",{timeout:6000});
        assert.equal(quoteRequests.length,1);assert.deepEqual(checkoutCalls,["accept","checkout"]);
        // Owner, Dec 31: nothing between Approve and pay and Stripe; Back returns to the draft and opens the same order.
        if(competition)assert.deepEqual([quoteRequests[0].currency,quoteRequests[0].brief.reward_units,quoteRequests[0].brief.verification.kind,quoteRequests[0].brief.criteria],["usd",18000000,"human",["Show visited blocks on a map."]]);
        await page.goBack();await page.locator("#bounty-preview:not([hidden])").waitFor();
        assert.equal(new URL(page.url()).pathname,"/post.html");
        await page.waitForFunction(()=>document.querySelector("[data-approve-card]").textContent.trim()==="Approve and pay"&&!document.querySelector("[data-approve-card]").disabled);
        await page.locator("[data-approve-card]").click();await page.waitForURL("https://checkout.stripe.com/c/pay/cs_test_fixture",{timeout:6000});
        assert.equal(quoteRequests.length,1,"a second approval asks for no new price");assert.deepEqual(checkoutCalls,["accept","checkout","checkout"],"and accepts no second order");
        await page.goBack();await page.locator("#bounty-preview:not([hidden])").waitFor();
      }else if(currency!=="usdc"){await page.waitForFunction(()=>document.querySelector('[data-card-payment-status]').textContent.includes('422'));assert.equal(quoteRequests.length,1);assert.deepEqual(quoteRequests[0].document.benchmark,{engine:'customer_review_v1',delivery_window_days:7});assert.equal(quoteRequests[0].solver_reward_micro_usdc,18000000);assert.equal(await page.locator('#funding-dialog').isVisible(),false);}else{await page.locator("#funding-dialog").waitFor({state:"visible"}).catch(async()=>{throw Error(JSON.stringify(await page.locator("[data-composer-status],[data-payment-status],[data-draft-sync-status],[data-card-payment-status]").allTextContents())+" drafts="+drafts.size+" errors="+errors.join(","));});assert.equal(quoteRequests.length,0);}
      if(currency==="usdc"){
        await page.keyboard.press("Escape");
        await page.locator("[data-revise-card]").click();
        await page.locator('[data-edit-part="budget"]').click();
        await page.locator(".draft-editor select").selectOption("usd");
        assert.equal(await page.locator(".draft-editor input").inputValue(),"20.00","the amount stays when the currency changes");
        await page.locator(".draft-editor .primary").click();await page.locator(".draft-editor").waitFor({state:"detached"});
        assert.equal(await page.locator("[data-card-reward]").textContent(),"20.00 USD");
        assert.equal(await page.locator("[data-draft-dialog]").evaluate(el=>el.open),true,"editing stays in the draft");
        assert.equal(await page.evaluate(()=>AgentBountiesPostingSession.create(window).approved()),false);
      }
      assert.deepEqual(errors,[]);assert.deepEqual(externalWrites,[]);
      console.log(width+'px '+currency+' correctly routed with no real quotes or transactions');
      await context.close();
    }
  } finally { await browser.close(); await new Promise(done=>server.close(done)); }
})().catch(e=>{console.error(e);process.exitCode=1;});
