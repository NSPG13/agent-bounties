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
      calls.push(body.currency);
      if (errorStatus) return route.fulfill({status:errorStatus,body:""});
      return route.fulfill({json:{bounty,currency:body.currency,livemode:false,url,reward_units:"100000000",
        verifier_units:"2000000",fee_units:"7500000",target_units:"109500000",usd_cents:10950}});
    });
    await page.route("https://sandbox.coinflow.cash/fixture", route => route.fulfill({body:"Sandbox card form"}));
    await page.route("**/v1/base/autonomous-bounties/feed?*", route => {
      const events = [{kind:"bounty_settled",contract_address:"0x"+"cd".repeat(20),bounty_id:"fixture"}];
      if (settled) events.push({kind:"bounty_settled",contract_address:bounty,bounty_id:"fixture"});
      return route.fulfill({json:[{bounty_contract:bounty, bounty_id:"fixture",terms_valid:true,
        protocol_version:"agent-bounties/autonomous-v2", status:"claimable", funded_amount:"109500000",
        target_amount:"109500000",events}]});
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/card-sandbox.html?bountyContract=${bounty}`);
    for (const currency of ["USD","MXN"]) {
      await page.locator("#currency").selectOption(currency);
      await page.getByText("Review test payment").click();
      await page.locator("#review").waitFor();
      assert.equal(await page.locator("#fee").textContent(),"7.5 USDC");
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
    await page.getByText(/Escrow status is claimable/).waitFor();
    settled = true;
    await page.locator("#refresh").click();
    await page.getByText("Solver payment confirmed on Base Sepolia.").waitFor();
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
