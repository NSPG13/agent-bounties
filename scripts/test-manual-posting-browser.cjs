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
    for (const width of [390, 1440]) {
      const context = await browser.newContext({viewport:{width,height:1000},reducedMotion:"reduce"});
      const externalWrites = [], errors = [];
      await context.route("**/*", route => {
        const req = route.request(), url = new URL(req.url());
        if (url.pathname === "/cdn-cgi/trace") return route.fulfill({body: width === 390 ? "loc=MX" : "loc=US"});
        if (url.pathname.includes("/budget-rate/")) {
          const currency = url.pathname.split("/").pop();
          const info = {mxn: [2000, 2, 1], jpy: [150, 0, 1], kwd: [300, 3, 10]}[currency];
          return info ? route.fulfill({json: {currency, digits: info[1], increment: info[2], basis: {
            minor_units_per_usdc_numerator: info[0], minor_units_per_usdc_denominator: 1,
            valid_until: Math.floor(Date.now()/1000) + 900
          }}}) : route.fulfill({status:406});
        }
        if (url.origin === origin) return route.continue();
        if (req.method() !== "GET") externalWrites.push(url.href);
        if (url.pathname.endsWith("/session")) return route.fulfill({json:{authenticated:false,providers:{google:true,microsoft:true,github:true},posting_drafts_enabled:false}});
        return route.fulfill({status:503,body:"Isolated browser test"});
      });
      const page = await context.newPage(); page.on("pageerror", e => errors.push(e.message));
      // A competition's qualifying bounty still opens the "Choose how to start" dialog in place.
      await page.goto(origin + "/?parentCompetition=0x" + "1".repeat(40) + "&network=base-mainnet");
      await page.locator("#post-a-bounty").click();
      await page.locator("[data-bounty-launcher][open]").waitFor();
      assert.equal(new URL(page.url()).pathname, "/", "the competition flow keeps its dialog");
      assert.equal(await page.locator("[data-bounty-manual]").isVisible(), false, "the competition dialog offers no unbound manual form");
      await page.waitForFunction(() => /parent competition|could not be verified/.test(document.querySelector("[data-bounty-launch-status]").textContent));
      // Older links to #post-a-bounty go straight to the form.
      await page.goto(origin + "/#post-a-bounty");
      await page.waitForURL("**/post.html?mode=manual#bounty-composer-form");
      // "Post a bounty" opens the posting form directly, with no chooser dialog.
      await page.goto(origin);
      assert.equal(await page.locator("#post-a-bounty").getAttribute("aria-haspopup"), null, "the button no longer announces a dialog");
      await page.locator("#post-a-bounty").click();
      await page.waitForURL("**/post.html?mode=manual#bounty-composer-form");
      // AI browser extensions are recommended beside the form (below it on narrow screens), linking to official pages.
      const help = page.locator(".posting-ai-help");
      assert.deepEqual(await help.locator("a").evaluateAll(links => links.map(link => [link.textContent.trim(), link.href, link.rel, link.target])), [
        ["ChatGPT (recommended)", "https://chromewebstore.google.com/detail/chatgpt/hehggadaopoacecdllhhajmbjkdcmajg", "noopener noreferrer", "_blank"],
        ["Claude", "https://chromewebstore.google.com/detail/claude/fcoeoabgfenejglbffodgkkbkcdhcgfn", "noopener noreferrer", "_blank"]]);
      const helpBox = await help.boundingBox(), formBox = await page.locator("#bounty-composer-form").boundingBox();
      if (width >= 1180) assert.ok(helpBox.x >= formBox.x + formBox.width && helpBox.y < formBox.y + formBox.height, "the help sits beside the form");
      else assert.ok(helpBox.y >= formBox.y + formBox.height - 1, "the help sits below the form");
      assert.equal(await page.locator("[data-brief-mode]").inputValue(), "manual");
      assert.equal(await page.locator('[name="title"]').count(), 0, "one field holds the title and the objective");
      const cardPayment = page.locator("[data-pay-card]");
      const checkCardInViewport = async () => {
        const box = await cardPayment.boundingBox();
        assert.ok(box && box.y >= 0 && box.y + box.height <= 1000, "card payment stays in view");
      };
      await checkCardInViewport();
      assert.equal(await cardPayment.isDisabled(), true);
      const budget = page.locator("[data-brief-budget]");
      const selected = page.locator("#budget-country");
      await page.waitForFunction(() => window.AgentizablePostingCurrency?.ready);
      assert.equal(await selected.inputValue(), width === 390 ? "MX" : "US");
      for (const [region, code, amount, step] of [["MX","MXN","200","0.01"],["JP","JPY","1500","1"],["KW","KWD","3.00","0.010"]]) {
        await selected.selectOption(region);
        await page.waitForFunction(code => window.AgentizablePostingCurrency.currency === code.toLowerCase(), code);
        assert.equal(await budget.getAttribute("step"), step);
        await page.getByLabel("Reward budget (" + code + ")", {exact:true}).fill(amount);
        assert.equal(await page.locator('[name="total_budget_usdc"]').inputValue(), "10.00");
      }
      await selected.selectOption("AR");
      await page.waitForFunction(() => document.querySelector("#budget-currency-note").textContent.includes("unavailable"));
      assert.equal(await budget.isDisabled(), true);
      await selected.selectOption("US");
      await page.waitForFunction(() => window.AgentizablePostingCurrency.currency === "usd");
      await page.locator("[data-brief-objective]").fill("Compare competitor prices");
      // Criteria are written in one box, one per line.
      await page.locator("[data-brief-criteria]").fill("Includes prices and services\nDelivered as a table\nInclude 20 competitors");
      await page.locator("[data-brief-budget]").fill("20.01");
      assert.equal(await page.locator("[data-brief-reserve]").count(), 0, "the review reward is not a form field");
      assert.match(await page.locator("[data-brief-review-share]").innerText(), /10% of the total \(2\.00 USD\)/);
      await page.locator("[data-brief-deadline]").fill(new Date(Date.now() + 7*86400000).toISOString().slice(0,16));
      // A fresh manual brief can reach card payment without changing the evaluation mode.
      assert.equal(await page.locator('[name="evaluation_mode"]:checked').inputValue(), "human_review");
      assert.equal(await page.locator("[data-code-tests]").isVisible(), false);
      const criteriaBox = await page.locator("[data-brief-criteria]").boundingBox(), evaluationBox = await page.locator("[data-evaluation-mode]").boundingBox();
      assert.ok(evaluationBox.y > criteriaBox.y, "the evaluation section comes after the acceptance criteria");
      await page.reload();
      await page.evaluate(() => window.AgentizablePostingCurrency.initialized);
      await selected.selectOption("US");
      assert.equal(await page.locator('[name="evaluation_mode"]:checked').inputValue(), "human_review", "the choice is saved with the brief");
      assert.equal(await page.locator("[data-brief-objective]").inputValue(), "Compare competitor prices");
      assert.equal(await page.locator("[data-manual-review-consent]").count(), 0, "no separate review checkbox");
      assert.equal(await page.locator("[data-posting-basics]").count(), 0, "the form opens without the explainer box");
      await page.locator("[data-composer-submit]").click();
      await page.locator("#bounty-preview:not([hidden])").waitFor();
      await page.waitForFunction(() => document.querySelector("[data-brief-status]").textContent.startsWith("Proposal prepared"));
      // Routine draft messages and the continuation link stay out of sight; only problems show.
      for (const quiet of ["[data-brief-status]", "[data-draft-sync-status]", "[data-copy-continuation]", "[data-continue-posting]"]) assert.equal(await page.locator(quiet).isVisible(), false, quiet);
      const draft = await page.evaluate(() => window.AgentBountiesWorkflow.createClient(window).load().draft);
      assert.equal(draft.title, "Compare competitor prices", "the title is the objective");
      assert.equal(await page.locator("[data-card-title]").textContent(), "Compare competitor prices", "the review card shows it");
      assert.equal(await page.locator("[data-card-evaluation-mode]").textContent(), "Evaluation mode: Human review", "the card shows the mode");
      assert.equal(draft.goal, "Compare competitor prices", "with no description the objective is the goal");
      assert.equal(await page.locator("#bounty-composer-input").inputValue(), "", "the description stays empty");
      assert.equal(draft.solver_reward_usdc, "18.01");
      assert.equal(draft.verifier_reward_usdc, "2.00", "10% of the total goes to the creator's review");
      assert.equal(draft.benchmark.engine, "creator_review_v1");
      await page.locator("[data-pay-card]:enabled").waitFor({ state: "visible" });
      await checkCardInViewport();
      assert.deepEqual(draft.acceptance_criteria, ["Includes prices and services", "Delivered as a table", "Include 20 competitors"]);
      assert.equal(await page.locator("[data-open-funding]").isDisabled(), true, "preparing does not approve or fund");
      await page.locator("[data-revise-card]").click();
      // "Edit brief" focuses the description on the next frame; wait for it before typing elsewhere.
      await page.waitForFunction(() => document.activeElement?.id === "bounty-composer-input");
      assert.equal(await page.locator("#bounty-composer-input").inputValue(), "");
      assert.equal(await page.locator("[data-composer-label]").innerText(), "Description");
      await page.locator("[data-brief-criteria]").fill("Includes prices and services\nDelivered as a table\nInclude 25 competitors");
      assert.equal(await page.evaluate(() => window.AgentBountiesWorkflow.createClient(window).load().draft_stale), true);
      await page.locator("[data-composer-submit]").click();
      await page.waitForFunction(() => document.querySelector("[data-card-criteria]").textContent.includes("25 competitors"));
      assert.equal(await page.evaluate(() => window.AgentBountiesWorkflow.createClient(window).load().draft.goal), "Compare competitor prices", "editing criteria does not copy them into the goal");
      await page.reload();
      await page.locator("#bounty-preview:not([hidden])").waitFor();
      assert.equal(await page.locator("[data-brief-mode]").inputValue(), "manual");
      assert.equal(await page.locator("[data-brief-criteria]").inputValue(), "Includes prices and services\nDelivered as a table\nInclude 25 competitors");
      assert.equal(await page.locator("[data-open-funding]").isDisabled(), true);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "no horizontal overflow");
      fs.mkdirSync("target/manual-posting", {recursive:true});
      await page.screenshot({path:`target/manual-posting/review-${width}.png`,fullPage:true});
      await page.locator('[name="evaluation_mode"][value="code_tests"]').check();
      await checkCardInViewport();
      assert.equal(await cardPayment.isDisabled(), true);
      await page.reload();
      assert.equal(await page.locator('[name="evaluation_mode"]:checked').inputValue(), "code_tests");
      assert.equal(await page.locator("[data-code-tests]").isVisible(), true);
      assert.equal(await page.locator("[data-brief-benchmark]").evaluate(field => field.required), true);
      await page.locator("[data-brief-mode]").selectOption("ai");
      assert.equal(await page.locator("[data-brief-objective]").isVisible(), false, "AI mode hides the manual fields");
      assert.equal(await page.locator("[data-ai-options] > summary").isVisible(), true, "AI mode shows the AI handoff");
      assert.deepEqual(externalWrites, [], "preparation never calls a model, publishes or requests payment");
      assert.deepEqual(errors, []);
      await context.close(); console.log(`Manual entry, validation, native review, editing and recovery pass at ${width}px`);
    }
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); server.close(); process.exitCode=1; });
