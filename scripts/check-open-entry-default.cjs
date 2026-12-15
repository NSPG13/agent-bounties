// Loopback-only UI and routing checks, no transaction or wallet.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const base = process.env.CREATOR_OPEN_SITE_URL || "http://127.0.0.1:18680";
assert.equal(new URL(base).hostname, "127.0.0.1");
const protocol = "agent-bounties/creator-open-v1", network = "base-mainnet";
const release = { ...require("../site/fixtures/creator-open-preparations.json").release, network, protocol };
const entry = { protocol, network, bounty_contract:"0x"+"33".repeat(20), funded:true, status:"open", solver_paid:false,
  entries:[{id:1, entry:{status:"pending"}}], terms:{title:"Second solver welcome", solver_reward_micro_usdc:2000000,
    submission_deadline:Math.floor(Date.now()/1000)+3600, max_pending_entries:64} };
(async () => {
  const browser = await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,headless:true});
  try {
    const context = await browser.newContext({viewport:{width:390,height:844}});
    let enabled = true;
    await context.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin === base) return route.continue();
      if (url.hostname !== "127.0.0.1") return route.abort();
      const send = json => route.fulfill({json, headers:{"access-control-allow-origin":"*"}});
      if (url.pathname.endsWith("/creator-open/capabilities")) return send({protocol,customer_gas_wei:"0",networks:[{network,release,available:enabled,default_posting:enabled}]});
      if (url.pathname.endsWith("/creator-open/bounties")) return send({protocol,items:[entry,{...entry,solver_paid:true},{...entry,status:"settled"},
        {...entry,terms:{...entry.terms,max_pending_entries:1}},{...entry,terms:{...entry.terms,submission_deadline:1}}]});
      return send({});
    });
    const page = await context.newPage();
    page.setDefaultTimeout(7000);
    await page.addInitScript(() => {
      if (location.pathname === "/post.html" && !location.search.includes("single")) sessionStorage.setItem("agent-bounties.home-task","My original task");
    });
    await page.goto(base+"/post.html?mode=manual#bounty-composer-form",{waitUntil:"commit"});
    await page.waitForURL("**/creator-open.html");
    assert.equal(await page.inputValue("[name=goal]"),"My original task");
    assert.ok(Number(await page.inputValue("[name=queue]")) >= 2);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (process.env.OPEN_SCREENSHOT) await page.screenshot({path:process.env.OPEN_SCREENSHOT});
    await page.click("#open-alternative a:first-child");
    await page.waitForSelector("[data-open-post]:visible");
    assert.equal(new URL(page.url()).search,"?entry=single");
    const fresh = await context.newPage();
    fresh.setDefaultTimeout(7000);
    await fresh.goto(base+"/post.html",{waitUntil:"commit"});
    await fresh.waitForURL("**/creator-open.html");
    const saved = await context.newPage();
    await saved.addInitScript(() => sessionStorage.setItem("agent-bounties.posting-operation.v1",'{"id":"saved"}'));
    await saved.goto(base+"/post.html");
    await saved.waitForSelector("[data-open-post]:visible",{timeout:5000});
    assert.equal(new URL(saved.url()).pathname,"/post.html");
    await fresh.goto(base+"/post.html?operation_id=saved");
    await fresh.waitForSelector("[data-open-post]:visible");
    assert.equal(new URL(fresh.url()).search,"?operation_id=saved");
    enabled=false;
    const paused=await context.newPage();
    await paused.goto(base+"/post.html");
    assert.equal(new URL(paused.url()).pathname,"/post.html");
    assert.equal(await paused.isVisible("[data-open-post]"),false);
    enabled=true;
    await page.goto(base+"/earn.html");
    const cards = page.locator("[data-open-entries] li");
    await cards.first().waitFor();
    assert.equal(await cards.count(),1);
    assert.match(await cards.innerText(),/Second solver welcome/);
    assert.match(await cards.locator("a").getAttribute("href"),/bounty=0x33/);
    await page.selectOption("[data-market-timing]","completed");
    assert.equal(await cards.count(),0);
    await page.selectOption("[data-market-timing]","now");
    await page.selectOption("[data-market-kind]","child_funding");
    assert.equal(await cards.count(),0);
    await page.selectOption("[data-market-kind]","direct");
    assert.equal(await cards.count(),1);
    await page.fill("[data-market-search]","unrelated");
    assert.equal(await cards.count(),0);
    console.log("Open-entry default, mobile layout, home task, saved draft, card path, paused mode and filtered listings passed.");
  } finally { await browser.close(); }
})().catch(error => {console.error(error); process.exitCode=1;});
