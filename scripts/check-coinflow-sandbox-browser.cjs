// Browser wiring test. The hosted provider and indexed testnet feed are HTTP fixtures.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { chromium } = require("playwright");

async function main() {
  const root = path.resolve(__dirname, "../site");
  const files = new Set(["card-sandbox.html", "card-sandbox.js", "card-sandbox.css", "managed-service.css", "marketplace-workflow.js"]);
  const server = http.createServer((req, res) => {
    const name = new URL(req.url, "http://localhost").pathname.slice(1);
    if (!files.has(name)) return res.writeHead(404).end();
    const ext = path.extname(name);
    res.writeHead(200, {"content-type": {".css":"text/css",".js":"text/javascript",".html":"text/html"}[ext]});
    res.end(fs.readFileSync(path.join(root, name)));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  let browser;
  try {
    browser = await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE});
    const page = await browser.newPage({viewport: {width:390, height:844}});
    const bounty = "0x" + "ab".repeat(20);
    const calls = [];
    let url = "https://sandbox.coinflow.cash/fixture", settled = false, errorStatus = 0;
    await page.route("**/v1/sandbox/bounty-card-checkouts", route => {
      const body = route.request().postDataJSON();
      assert.equal(body.bounty, bounty);
      assert.equal(body.accepts_sandbox_risk, true);
      calls.push(body.currency);
      if (errorStatus) return route.fulfill({status:errorStatus,body:""});
      return route.fulfill({json:{bounty,currency:body.currency,livemode:false,url,winner_mode:body.currency === "USD" ? "first_proven" : "best_score",reward_units:"100000000",
        verifier_units:"2000000",fee_units:"7500000",target_units:"109500000",usd_cents:10950}});
    });
    await page.route("https://sandbox.coinflow.cash/fixture", route => route.fulfill({body:"Sandbox card form"}));
    const factory = "0x" + "fe".repeat(20);
    const team = "0x" + "de".repeat(20);
    await page.route("**/v1/base/open-competition-v2-beta3/events?*", route => {
      const events = [
        {kind:"canonical_competition_created",contract_address:factory,bounty_id:"fixture",data:{competition:bounty}},
        {kind:"competition_activated",contract_address:bounty,bounty_id:"fixture"},
        {kind:"competition_settled",contract_address:team,bounty_id:"fixture",data:{solver:team}},
        {kind:"competition_settled",contract_address:bounty,bounty_id:"different",data:{solver:team}}
      ];
      if (settled) events.push({kind:"competition_settled",contract_address:bounty,bounty_id:"fixture",data:{solver:team}});
      return route.fulfill({json:{network:"base-sepolia",factory_contract:factory,protocol_version:"agent-bounties/open-competition-v2-beta3",events}});
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/card-sandbox.html?bountyContract=${bounty}`);
    await page.locator("#risk").check();
    for (const currency of ["USD","MXN"]) {
      await page.locator("#currency").selectOption(currency);
      await page.getByText("Review test payment").click();
      await page.locator("#review").waitFor();
      assert.equal(await page.locator("#fee").textContent(),"7.5 USDC");
      assert.match(await page.locator("#winner-rule").textContent(), currency === "USD" ? /First passing proof/ : /Best qualifying score/);
      assert.match(await page.locator("#subtotal").textContent(),new RegExp(currency));
      assert.equal(await page.locator("iframe").getAttribute("src"),null);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true);
      if (process.env.CHECKOUT_REVIEW_SCREENSHOT && currency === "MXN")
        await page.screenshot({path:process.env.CHECKOUT_REVIEW_SCREENSHOT, fullPage:true});
      await page.locator("#open").click();
      assert.equal(await page.locator("iframe").getAttribute("src"),url);
      assert.equal(await page.locator("#open").isDisabled(),true);
    }
    assert.deepEqual(calls,["USD","MXN"]);
    await page.locator("#refresh").click();
    await page.getByText(/Competition funded and open for proofs/).waitFor();
    settled = true;
    await page.locator("#refresh").click();
    await page.getByText(new RegExp("verified reward reached the winning entry " + team)).waitFor();
    url = "https://coinflow.cash/wrong-mode";
    await page.getByText("Review test payment").click();
    await page.getByText("Invalid sandbox checkout response.").waitFor();
    assert.equal(await page.locator("iframe").getAttribute("src"),null);
    errorStatus = 503;
    await page.getByText("Review test payment").click();
    await page.getByText("Coinflow sandbox checkout is awaiting configuration.").waitFor();
    console.log("Passed USD and MXN, fee breakdown, mobile layout, indexed settlement, live URL rejection and disabled intake.");
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}
main().catch(err => { console.error(err); process.exitCode = 1; });
