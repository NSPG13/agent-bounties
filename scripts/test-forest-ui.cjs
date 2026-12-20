"use strict";
// Browser journeys for the new presentation layer. All services are isolated fixtures.
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), http = require("node:http");
const { chromium } = require("../tools/browser-layout/node_modules/playwright");
const site = path.resolve(__dirname, "../site"), artifacts = process.env.FOREST_UI_ARTIFACTS;
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json", ".webp": "image/webp", ".mp4": "video/mp4", ".ttf": "font/ttf", ".woff2": "font/woff2" };
const server = http.createServer((req, res) => {
  let file = path.resolve(site, "." + decodeURIComponent(new URL(req.url, "http://localhost").pathname));
  if (file !== site && !file.startsWith(site + path.sep)) return res.writeHead(403).end();
  try { if (fs.statSync(file).isDirectory()) file = path.join(file, "index.html"); res.writeHead(200, { "Content-Type": mime[path.extname(file)] || "application/octet-stream" }).end(fs.readFileSync(file)); }
  catch { res.writeHead(404).end(); }
});
function leaderboard(populated) {
  const data = period => ({ reward_usdc: period === "daily" ? "3" : "26", reward_funding_status: "partially_funded", reward_payout_status: "not_paid", ranking: { period: { kind: period, starts_at: "2026-09-10T00:00:00Z", ends_at: period === "daily" ? "2026-09-11T00:00:00Z" : "2026-09-17T00:00:00Z" }, rules: ["Rank by qualifying confirmed completions."], entries: populated ? [3,1,2].map(rank => ({ rank, solver_wallet: `0x${String(rank).repeat(40)}`, prize_eligible_bounties: 10 - rank, eligible_solver_rewards_usdc_base_units: `${(10-rank)*1000000}` })) : [] } });
  return { schema_version: "agent-bounties/solver-leaderboard-v1", network: "base-mainnet", daily: data("daily"), weekly: data("weekly") };
}
async function capture(page, name) {
  if (!artifacts) return;
  fs.mkdirSync(artifacts, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(artifacts, name + ".png"), fullPage: !(await page.locator("dialog[open]").count()), animations: "disabled" });
  await page.screenshot({ path: path.join(artifacts, name + "-viewport.png"), fullPage: false, animations: "disabled" });
}
async function fits(page, selector) {
  const result = await page.locator(selector).evaluate(el => {
    const rect = el.getBoundingClientRect(), hit = document.elementFromPoint(rect.x + rect.width/2, rect.y + rect.height/2);
    return { fits: rect.x >= 0 && rect.right <= innerWidth && rect.height > 0, hit: el === hit || el.contains(hit) };
  });
  assert.ok(result.fits && result.hit, selector + JSON.stringify(result));
}
async function main() {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({
    headless:true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
    args:process.env.FOREST_GPU_TEST==="1" ? ["--enable-gpu","--use-gl=angle","--use-angle=gl"] : []
  });
  try {
    // Keep all responsive journeys in the normal gate. The focused pass
    // is useful when iterating on codec and browser motion policy.
    const widths=process.argv.includes("--motion-only")?[]:[320,390,701,768,900,1280,1440,1920];
    for (const width of widths) {
      const ctx = await browser.newContext({viewport:{width,height:900},reducedMotion:"reduce",colorScheme:"light",locale:"en-US",timezoneId:"America/Los_Angeles"});

      await ctx.addInitScript(() => localStorage.setItem("agentizable.tour.home.v2", "dismissed"));
      let mode = "empty", account = "signed_out", payout = "1000.25";
      await ctx.route("**/*", route => {
        const url = new URL(route.request().url());
        if (/^\/auth\/login\/(google|microsoft|github)$/.test(url.pathname)) return route.fulfill({contentType:"text/html",body:"<!doctype html><title>OAuth handoff fixture</title><p>Provider handoff reached.</p>"});
        if (url.pathname.includes("/auth/session") || url.pathname === "/v1/site-auth/session") return route.fulfill({json:{authenticated:account!=="signed_out",account_status:account,account_complete:account==="ready",providers:{google:true,microsoft:true,github:true},user:account!=="signed_out"?{id:"forest-qa",name:"Preview account",email:"preview@example.test"}:null,posting_drafts_enabled:false}});
        if (["/auth/account","/v1/site-auth/account"].includes(url.pathname)) return route.fulfill({json:{authenticated:true,account_status:account,account_complete:account==="ready",user:{id:"forest-qa",name:"Preview account",email:"preview@example.test"},wallets:account==="ready"?[{address:"0x"+"1".repeat(40),label:"Preview wallet",provider_id:"metamask",wallet_type:"browser",chain_ids:[8453],linked_at:"2026-09-10T00:00:00Z",last_verified_at:"2026-09-10T00:00:00Z"}]:[],data_status:"unavailable",reason:"marketplace_evidence_unavailable"}});
        if (url.pathname.endsWith("/leaderboard")) return route.fulfill({status:mode==="offline"?503:200,json:mode==="invalid"?{}:leaderboard(mode==="ready")});
        if (url.pathname === "/v1/metrics/platform") return route.fulfill({json:{marketplace_payout_volume:{lifetime:{usdc:payout},lifetime_settled_rounds:1234},daily:[]}});
        if (url.pathname === "/v1/opportunities") return route.fulfill({json:{schema_version:"agent-bounties/opportunity-projection-v1",network:"base-mainnet",applied_view:"ready_to_earn",degraded:false,source_statuses:[{source_type:"canonical_base",available:true}],items:[]}});
        if (url.pathname === "/phone-wallet-config.js") return route.fulfill({body:"window.agentBountiesPhoneWalletConfig={};",contentType:"text/javascript"});
        if (url.origin !== origin) return route.fulfill({status:503,body:"Isolated fixture"});
        return route.continue();
      });
      const page=await ctx.newPage(), errors=[];page.on("pageerror", e=>errors.push(e.message));
      await page.goto(origin);
      await page.evaluate(()=>document.fonts.ready);
      assert.equal(await page.locator("html").getAttribute("data-theme"),"light","a first visit follows the system preference");
      assert.equal(await page.evaluate(()=>localStorage.getItem("agent-bounties.theme")),"light","and saves it as the choice");
      assert.equal(await page.locator('button[data-theme-choice]').count(),2,"only Light and Dark are offered");
      assert.equal(await page.locator('button[data-theme-choice="auto"]').count(),0);
      await page.locator('button[data-theme-choice="dark"]').click();
      assert.equal(await page.locator('button[data-theme-choice="dark"]').getAttribute("aria-pressed"),"true");
      await page.evaluate(()=>scrollTo(0,0)); // The footer click scrolled away from the hero.
      assert.ok(await page.evaluate(()=>document.fonts.check('32px "Cal Sans"') && document.fonts.check('16px Satoshi')));
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),"home fits");
      await page.locator(".ab-forest-poster").evaluate(image => image.decode());
      assert.equal(await page.locator("[data-forest-scene]").getAttribute("data-media-state"),"artwork");
      assert.equal(await page.locator("[data-forest-video]").getAttribute("src"),null,"reduced motion does not fetch the background video");
      assert.equal(await page.locator("[data-forest-pause]").isVisible(),false,"reduced motion uses the static artwork");
      assert.ok(await page.locator(".ab-forest-poster").evaluate(image=>image.currentSrc.includes(innerWidth<=700?"agent-hall-loop-poster-small-v3.webp":"agent-hall-loop-poster-v3.webp")),"responsive forest artwork");
      assert.deepEqual(await page.locator(".ab-site-nav a").allTextContents(), ["Join", "Workspace"]);
      assert.equal(await page.locator(".ab-site-menu, [data-site-header] .ab-site-login").count(), 0);
      assert.equal(await page.locator("#hero-title mark:visible").innerText(), "To AI Agents");
      const titleLines = await page.locator("#hero-title .ab-title-line:visible").evaluateAll(els => els.map(el => ({ height: el.getBoundingClientRect().height, line: parseFloat(getComputedStyle(el).lineHeight), width: el.clientWidth, scroll: el.scrollWidth })));
      assert.equal(titleLines.length, 2);
      // The approved 40px phone and desktop scales let long localized lines wrap on narrow viewports.
      for (const line of titleLines) {
        const rows = line.height / line.line;
        assert.ok(Math.abs(rows - Math.round(rows)) < .03 && rows >= 1 && rows <= (width < 1100 ? 2 : 1) && line.scroll <= line.width + 1, "hero copy fits the approved scale without clipping");
      }
      assert.equal((await page.locator("#hero-title").innerText()).replace(/\s+/g, " ").trim(), "Outsource Tech Projects To AI Agents");
      assert.equal(await page.locator(".ab-hero textarea, .ab-hero input:not([type=hidden])").count(), 0, "hero has text instead of a task input");
      const subtitle = page.locator(".ab-hero-subtitle");
      assert.equal(await subtitle.innerText(), "Buy results, not tokens and payroll.");
      assert.ok(await subtitle.evaluate(el => el.scrollWidth <= el.clientWidth), "subtitle text fits");
      assert.equal(await page.locator("#hero-payment-note").innerText(), "AI's compete to get it done as fast and as cheap as possible");
      assert.equal(await page.locator("#integrations-title").innerText(), "Sync your backlog");
      assert.equal(await page.locator(".ab-integrations > p").innerText(), "Offload all the work you have that AI agents can do automatically.");
      assert.deepEqual(await page.locator(".ab-integration-group h3").allTextContents(), ["Choose a tool to see how to connect it and plan your budget."]);
      assert.deepEqual(await page.locator(".ab-integration-grid li").allTextContents(), ["GitHub", "Jira", "Linear", "Slack"]);
      assert.deepEqual(await page.locator(".ab-integration-grid a:has(img)").evaluateAll(links => links.map(a => a.getAttribute("href"))),
        ["github", "jira", "linear", "slack"].map(name => "integrations.html#" + name));
      const closingTitle = page.locator(".ab-closing h2:visible");
      // Owner review (Dec 17): the same closing line as in Spanish; only "Agentizable" is green.
      assert.equal((await closingTitle.innerText()).replace(/\s+/g, " ").trim(), "With Agentizable, you set the price and the terms");
      assert.equal(await closingTitle.locator("strong").innerText(), "Agentizable");
      assert.notEqual(await closingTitle.evaluate(el => getComputedStyle(el).color), await closingTitle.locator("strong").evaluate(el => getComputedStyle(el).color));
      assert.equal(await page.locator(".ab-closing p").count(), 0);
      assert.equal(await page.locator("#post-a-bounty").innerText(), "Post a project");
      const paymentNote = await page.locator("#hero-payment-note").boundingBox(), postButton = await page.locator("#post-a-bounty").boundingBox();
      assert.ok(paymentNote.y >= postButton.y + postButton.height, "payment note sits beneath the posting button");
      assert.equal(await page.locator(".ab-funding-note").count(), 0);
      const questions = page.locator(".ab-faq-list summary");
      const answers = page.locator(".ab-faq-list details p");
      assert.equal(await questions.count(), 3);
      assert.equal(await answers.count(), 3);
      assert.equal(await page.locator(".ab-faq-list p:visible").count(), 0);
      for (const [i, question] of (await questions.all()).entries()) {
        await question.click();
        assert.equal(await page.locator(".ab-faq-list p:visible").count(), 1);
        assert.ok(await answers.nth(i).isVisible());
        if (i === 0) assert.match(await answers.first().innerText(), /rejected result does not pay the solver.*another attempt.*refundable.*cancellation.*withdraw their refund/s);
        await question.click();
        assert.equal(await answers.nth(i).isVisible(), false);
      }
      await questions.first().press("Enter");
      await questions.last().press("Space");
      assert.equal(await page.locator(".ab-faq-list p:visible").count(), 2);
      await questions.first().press("Space");
      await questions.last().press("Enter");
      assert.equal(await page.locator(".ab-faq-list p:visible").count(), 0);
      if (width >= 1280) assert.ok(await page.locator("#hero-title").evaluate(el => parseFloat(getComputedStyle(el).fontSize) >= 64), "desktop headline is larger");
      const metrics = await page.locator(".ab-metric").evaluateAll(els => els.map(el => { const r = el.getBoundingClientRect(); return { x:r.x, y:r.y, background:getComputedStyle(el).backgroundColor, transform:getComputedStyle(el).transform }; }));
      assert.ok(metrics.every(metric => metric.background === "rgba(0, 0, 0, 0)" && metric.transform === "none"), "metrics share one frame, without separate card backgrounds");
      if (width < 1100) { assert.equal(new Set(metrics.map(metric => metric.x)).size, 2, "mobile and tablet metrics use two columns"); assert.equal(new Set(metrics.map(metric => metric.y)).size, 2, "mobile and tablet metrics use two rows"); }
      else assert.equal(new Set(metrics.map(metric => metric.y)).size, 1, "desktop metrics align horizontally");
      // Payout volume is a USD summary at $1 per USDC face value; the label must say so.
      await page.waitForFunction(() => document.querySelector("[data-market-volume]").textContent === "$1,000.25");
      assert.match(await page.locator(".ab-metric", { has: page.locator("[data-market-volume]") }).innerText(), /USD paid out.*USDC payouts at \$1 face value/s);
      assert.equal(await page.locator("[data-completed-bounties]").innerText(), "1,234");
      const metricValues = await page.locator(".ab-metric output, .ab-metric strong").evaluateAll(els => els.map(el => {
        const range = document.createRange(); range.selectNodeContents(el);
        const text = range.getBoundingClientRect(), cell = el.closest(".ab-metric").getBoundingClientRect();
        return { value: el.textContent, fits: text.left >= cell.left && text.right <= cell.right, width: text.width, available: cell.width };
      }));
      assert.ok(metricValues.every(value => value.fits), "populated metric values remain inside their own cell: " + JSON.stringify(metricValues));
      assert.ok(await page.locator(".ab-metrics").evaluate(el => el.scrollWidth <= el.clientWidth), "metrics never need horizontal scrolling");
      // Regression: a longer total once crossed the divider into the next statistic. Every value
      // must sit centred inside its cell's padding, at one shared size, however large the total grows.
      for (const [total, shown] of [["1000.25", "$1,000.25"], ["123456.78", "$123,456.78"], ["1000.25", "$1,000.25"]]) {
        payout = total;
        await page.evaluate(() => dispatchEvent(new Event("online")));
        await page.waitForFunction(value => document.querySelector("[data-market-volume]").textContent === value, shown);
        const fitted = await page.locator(".ab-metric output, .ab-metric strong").evaluateAll(els => els.map(el => {
          const range = document.createRange(); range.selectNodeContents(el);
          const text = range.getBoundingClientRect(), cell = el.closest(".ab-metric"), box = cell.getBoundingClientRect(), css = getComputedStyle(cell);
          const left = box.left + parseFloat(css.borderLeftWidth) + parseFloat(css.paddingLeft), right = box.right - parseFloat(css.borderRightWidth) - parseFloat(css.paddingRight);
          return { value: el.textContent, size: getComputedStyle(el).fontSize, inside: text.left >= left - .5 && text.right <= right + .5, centred: Math.abs((text.left + text.right) - (left + right)) <= 2 };
        }));
        assert.ok(fitted.every(value => value.inside && value.centred), `metric values stay centred inside their cell padding at ${width}px: ` + JSON.stringify(fitted));
        // The first cell has no divider border, so its size may differ by a fraction of a pixel.
        const sizes = fitted.map(value => parseFloat(value.size));
        assert.ok(Math.max(...sizes) - Math.min(...sizes) < 1, "metric values share one size: " + JSON.stringify(fitted));
        assert.ok(Math.min(...sizes) >= (width <= 700 ? 16 : 24), "metric values stay display-sized: " + JSON.stringify(fitted));
      }
      for(const selector of [".ab-site-signin", ".ab-site-workspace"]) await fits(page,selector);
      assert.equal(await page.locator(".ab-orbit-ring, .ab-orbit-sphere").count(),0);
      const manifesto = page.locator("#manifesto-title");
      assert.deepEqual((await manifesto.innerText()).trim().split(/\n+/), ["If it's verifiable,", "it's agentizable."]);
      assert.equal(await page.locator(".ab-ticker").count(), 0, "no moving examples");
      const examples = page.locator(".ab-manifesto + #projects");
      const tabs = examples.getByRole("tab"), panel = examples.getByRole("tabpanel");
      const note = examples.locator(".ab-project-note");
      assert.equal(await tabs.count(), 7);
      assert.equal(await examples.locator('[role="tabpanel"][hidden]').count(), 7);
      assert.equal(await examples.getByRole("tab", {selected:true}).count(), 0);
      assert.equal(await panel.count(), 0);
      assert.equal(await note.isVisible(), false);
      await tabs.first().focus();
      await page.keyboard.press("ArrowLeft");
      assert.equal(await page.locator(":focus").getAttribute("id"), "tab-writing");
      assert.equal(await panel.count(), 0, "focus alone keeps examples hidden");
      await page.keyboard.press("Enter");
      assert.equal(await panel.getAttribute("data-project"), "writing");
      assert.equal(await note.isVisible(), true);
      assert.match(await note.innerText(), /Payment approval is separate/);
      await page.keyboard.press("Home");
      assert.equal(await panel.getAttribute("data-project"), "writing");
      await page.keyboard.press("Space");
      assert.equal(await panel.getAttribute("data-project"), "web");
      for (const tab of await tabs.all()) {
        await tab.click();
        assert.equal(await panel.count(), 1);
        assert.equal(await panel.getAttribute("id"), await tab.getAttribute("aria-controls"));
        assert.equal(await tab.getAttribute("aria-selected"), "true");
      }
      const steps = page.locator("#how-it-works .ab-review-steps");
      assert.deepEqual(await steps.locator("h3").allInnerTexts(), ["Describe the result","Choose how to check it","Get the finished work"]);
      assert.match(await steps.innerText(), /Ask your AI to turn your requirements into a test/);
      assert.equal(await page.locator("[data-task-example], [data-example-deck]").count(), 0);
      assert.ok(await steps.evaluate(el => el.scrollWidth <= el.clientWidth + 1), "the review options fit");
      await page.evaluate(()=>scrollTo(0,0));
      await capture(page,`home-${width}`);
      await page.emulateMedia({reducedMotion:"no-preference"});
      await page.waitForFunction(()=>document.querySelector("[data-forest-scene]").dataset.mediaState==="video");
      assert.equal(await page.locator("[data-forest-video]").evaluate(el=>el.videoWidth),width<=700?1920:3840,"responsive video retains high resolution");
      const framing = await page.locator("[data-forest-video]").evaluate(el => {
        const bounds = el.getBoundingClientRect(), style = getComputedStyle(el);
        const scale = Math.max(bounds.width / el.videoWidth, bounds.height / el.videoHeight);
        const crop = el.videoHeight * scale - bounds.height;
        const y = parseFloat(style.objectPosition.split(" ")[1]) / 100;
        const heads = bounds.top - y * crop + .598 * el.videoHeight * scale;
        return {
          clear: document.querySelector(".ab-task-form").getBoundingClientRect().bottom < heads,
          filter: style.filter, opacity: style.opacity, overlay: getComputedStyle(el.parentElement, "::after").content,
          source: new URL(el.currentSrc).pathname
        };
      });
      assert.deepEqual(framing, {
        clear: true, filter: "none", opacity: "1", overlay: "none",
        source: "/assets/forest/agent-hall-blender" + (width<=700 ? "-small" : "") + "-v3.mp4"
      }, "the film stays clear of the controls, filters and full-screen gradients");
      await page.locator("[data-forest-pause]").click();
      await page.evaluate(()=>scrollTo(0,0));
      await capture(page,`home-video-${width}`);
      await page.locator("[data-forest-pause]").click();
      await page.emulateMedia({reducedMotion:"reduce"});
      await page.locator('button[data-theme-choice="light"]').click();
      assert.equal(await page.locator("html").getAttribute("data-theme"),"light");
      await capture(page,`home-light-${width}`);
      await page.reload();assert.equal(await page.locator("html").getAttribute("data-theme"),"light");
      // The saved choice wins over a later system change; an older saved "auto" becomes the system preference once.
      await page.emulateMedia({colorScheme:"dark"});await page.reload();
      assert.equal(await page.locator("html").getAttribute("data-theme"),"light","a saved choice is not overridden by the system");
      await page.evaluate(()=>localStorage.setItem("agent-bounties.theme","auto"));await page.reload();
      assert.equal(await page.locator("html").getAttribute("data-theme"),"dark");
      assert.equal(await page.evaluate(()=>localStorage.getItem("agent-bounties.theme")),"dark","a saved auto is replaced by a real choice");
      await page.emulateMedia({colorScheme:"light"});
      await page.locator('button[data-theme-choice="dark"]').click();
      await page.locator("#post-a-bounty").click();
      await page.waitForURL("**/post.html?mode=manual#project");
      assert.equal(await page.locator("[data-bounty-launcher][open]").count(), 0, "posting opens the form directly, without a chooser");
      await page.goto(origin);
      const task = "Check the delivery schedule against our order list.";
      await page.locator("#home-task").evaluate((el, text) => { el.value = text; el.dispatchEvent(new Event("input", {bubbles:true})); }, task);
      await page.locator("#how-it-works [data-bounty-open]").click();
      await page.waitForURL("**/post.html?mode=manual#project");
      assert.equal(await page.locator("#bounty-composer-input").inputValue(),task,"first task survives synchronous journey creation");
      await page.reload();assert.equal(await page.locator("#bounty-composer-input").inputValue(),task,"saved after reload");
      assert.equal(await page.locator('[data-stage-target="fund"]').isDisabled(),true);
      await page.goto(origin);
      await page.locator("#home-task").evaluate(el => { el.value = "Compare two price lists."; el.dispatchEvent(new Event("input", {bubbles:true})); });
      await page.locator("#how-it-works [data-bounty-open]").click();
      await page.waitForURL("**/post.html?mode=manual#project");
      await page.getByRole("button",{name:"Keep saved brief",exact:true}).click();assert.equal(await page.locator("#bounty-composer-input").inputValue(),task);
      await page.goto(origin+"/post.html?task=New%20review%20request");await page.getByRole("button",{name:"Use this new idea",exact:true}).click();assert.equal(await page.locator("#bounty-composer-input").inputValue(),"New review request");
      await page.evaluate(()=>scrollTo(0,0));await capture(page,`post-${width}`);
      await page.goto(origin+"/#login");await page.locator("[data-auth-dialog][open]").waitFor();
      // The #login address and the header Join link open the dialog for returning users.
      assert.equal(await page.locator("#auth-title").innerText(),"Sign in","the login address opens sign-in");
      assert.deepEqual(await page.locator("[data-auth-provider]").evaluateAll(els=>els.map(el=>el.dataset.authProvider)),["google","microsoft","github"]);
      assert.equal(await page.locator("[data-auth-form] input, [data-auth-unavailable]").count(),0,"no custom account credentials or dead recovery controls");
      assert.equal(await page.getByRole("button",{name:"Sign in with Google",exact:true}).count(),1);
      await capture(page,`signin-${width}`);
      await page.locator("[data-auth-mode-toggle]").click();assert.equal(await page.locator("#auth-title").innerText(),"Create an account");
      assert.equal(await page.getByRole("button",{name:"Sign up with Google",exact:true}).count(),1);
      await capture(page,`register-${width}`);
      await page.locator("[data-auth-close]").click();
      // The dialog's close event is queued; the login address is cleared when it runs.
      await page.waitForFunction(()=>location.hash==="");
      await page.locator(".ab-site-login").click();
      assert.equal(await page.locator("#auth-title").innerText(),"Create an account","the account button defaults to account creation");
      await page.locator("[data-auth-close]").click();
      await page.locator(".ab-site-signin").click();
      await page.locator("[data-auth-dialog][open]").waitFor();
      assert.equal(await page.locator("#auth-title").innerText(),"Sign in","the header Join link opens sign-in");
      await page.locator("[data-auth-close]").click();
      assert.ok(await page.locator(".ab-site-signin").evaluate(el=>el===document.activeElement),"focus returns to the header Join link");
      if(width===390) {
        for(const provider of ["google","microsoft","github"]) {
          // Force a fresh document; a late close event on the previous dialog
          // can otherwise remove the hash during same-document navigation.
          await page.goto(origin+`/?providerFixture=${provider}#login`);
          await page.locator("[data-auth-dialog][open]").waitFor();
          await page.waitForFunction(key=>document.querySelector(`[data-auth-provider="${key}"]`).getAttribute("aria-disabled")==="false",provider);
          await page.locator(`[data-auth-provider="${provider}"]`).click();
          await page.waitForURL(`**/auth/login/${provider}`);
        }
        // Sign-in started from the Workspace asks the API to finish at the Workspace (no home page in between).
        await page.goto(origin+`/?workspaceReturn=${encodeURIComponent("/workspace/")}&providerFixture=google#login`);
        await page.locator("[data-auth-dialog][open]").waitFor();
        await page.waitForFunction(()=>document.querySelector('[data-auth-provider="google"]').getAttribute("aria-disabled")==="false");
        await page.locator('[data-auth-provider="google"]').click();
        await page.waitForURL(url=>url.pathname==="/auth/login/google"&&url.searchParams.get("return_to")==="workspace");
      }
      await page.goto(origin+"/leaderboard.html?lang=en");
      await page.waitForFunction(()=>window.AgentBountiesI18n?.current()==="en");
      // The non-deferred ranking script may render before i18n initializes. Refresh after it is ready.
      await page.waitForFunction(()=>!document.querySelector("[data-leaderboard-refresh]").disabled);
      await page.locator("[data-leaderboard-refresh]").click();await page.getByText("No qualifying completions yet this period.",{exact:false}).waitFor();
      assert.equal(await page.locator("[data-leaderboard-table]").isVisible(),false);assert.match(await page.locator("[data-prize-title]").innerText(),/26 USDC weekly/);
      assert.equal(await page.locator("[data-prize-dates]").innerText(), "Sep 10 – Sep 16 · UTC");
      await capture(page,`leaderboard-empty-${width}`);
      await page.locator('[data-leaderboard-period="daily"]').click();assert.match(await page.locator("[data-prize-title]").innerText(),/3 USDC daily/);
      assert.equal(await page.locator("[data-prize-dates]").innerText(), "Sep 10 · UTC");
      mode="ready";await page.locator("[data-leaderboard-refresh]").click();await page.locator("[data-leaderboard-table]").waitFor();
      assert.deepEqual(await page.locator(".ab-podium-place").evaluateAll(els=>els.map(el=>el.dataset.rank)),["2","1","3"]);
      assert.deepEqual(await page.locator("tbody tr td:first-child").allTextContents(),["#1","#2","#3"]);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),"leaderboard fits");
      await capture(page,`leaderboard-populated-${width}`);
      mode="offline";await page.locator("[data-leaderboard-refresh]").click();await page.getByText("Rankings are temporarily unavailable.",{exact:false}).waitFor();assert.equal(await page.locator(".ab-prize").isVisible(),false);
      mode="invalid";await page.locator("[data-leaderboard-refresh]").click();await page.waitForFunction(()=>!document.querySelector("[data-leaderboard-refresh]").disabled);assert.equal(await page.locator("[data-leaderboard-table]").isVisible(),false);
      // Back from the sign-in provider: closing the account dialog keeps the top of the page in view
      // and returns focus to the header, never to the footer link at the bottom.
      account="ready";await page.goto(origin+"/?auth=success&provider=google");await page.locator("[data-auth-dialog][open]").waitFor();
      await page.locator("[data-auth-close]").click();
      // The dialog's close event runs after the click; wait for focus to leave the dialog.
      await page.waitForFunction(()=>!document.querySelector("[data-auth-dialog]").open && !document.activeElement?.closest("[data-auth-dialog]"));
      assert.equal(await page.evaluate(()=>Math.round(scrollY)),0,"sign-in return stays at the top of the page");
      assert.equal(new URL(page.url()).hash,"","sign-in return writes no #account");
      const focused = await page.evaluate(()=>({inHeader:Boolean(document.activeElement?.closest("[data-site-header]")),element:document.activeElement?.outerHTML.slice(0,120)}));
      assert.equal(focused.inHeader,true,`focus returns to the header, not ${focused.element}`);
      for(const state of ["wallet_required","ready"]) {
        account=state;await page.goto(origin+"/#account");await page.locator("[data-auth-dialog][open]").waitFor();
        // A wallet-less account is ready to post; only solver readiness waits for a wallet.
        await page.waitForFunction(expected=>{const d=document.querySelector("[data-auth-dialog]").dataset;return d.accountStatus==="ready"&&d.solverStatus===expected;},state);
        await capture(page,`account-${state}-${width}`);
        await page.locator("[data-auth-close]").click();
        await page.locator('button[data-theme-choice="light"]').click();
        await page.locator(".ab-site-login").click();await capture(page,`account-${state}-light-${width}`);
        await page.locator("[data-auth-close]").click();
        await page.locator('button[data-theme-choice="dark"]').click();
      }
      assert.deepEqual(errors,[]);await ctx.close();console.log(`PASS forest UI, themes, draft handoff, auth, leaderboard evidence at ${width}px`);
    }
    const motion = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "no-preference" });

    await motion.addInitScript(() => localStorage.setItem("agentizable.tour.home.v2", "dismissed"));
    await motion.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.fulfill({ status: 503, body: "Isolated motion check" }));
    const animated = await motion.newPage(); await animated.goto(origin);
    await animated.waitForFunction(()=>document.querySelector("[data-forest-scene]").dataset.forestMotion==="running");
    await animated.waitForFunction(()=>document.querySelector("[data-forest-scene]").dataset.mediaState==="video");
    const video = animated.locator("[data-forest-video]");
    const media = await video.evaluate(el=>({duration:el.duration,width:el.videoWidth,height:el.videoHeight,muted:el.muted,loop:el.loop}));
    assert.ok(Math.abs(media.duration-6)<.1,"delivered clip is six seconds");
    assert.equal(media.width,3840,"desktop delivers the 4K clip");
    assert.equal(media.height,2160);
    assert.ok(media.muted && media.loop,"background plays silently and loops");
    const initialSrc = await video.evaluate(el=>el.currentSrc);
    await animated.setViewportSize({width:390,height:900});
    await animated.setViewportSize({width:1280,height:900});
    assert.equal(await video.evaluate(el=>el.currentSrc),initialSrc,"resize keeps the selected movie");
    const frameTime = await video.evaluate(el=>el.currentTime);
    await animated.waitForFunction(before=>Math.abs(document.querySelector("[data-forest-video]").currentTime-before)>.1,frameTime);
    await video.evaluate(el=>{el.currentTime=el.duration-.25;});
    await animated.waitForFunction(()=>document.querySelector("[data-forest-video]").currentTime<1);
    assert.equal(await video.evaluate(el=>el.paused),false,"the actual media repeats across its loop boundary");
    // Pause is persistent, leaves the task intact, and never triggers wallet/account work.
    await animated.emulateMedia({reducedMotion:"reduce"});
    await animated.waitForFunction(()=>document.querySelector("[data-forest-scene]").dataset.mediaState==="artwork");
    assert.equal(await video.evaluate(el=>el.paused),true,"live reduced motion suspends playback");
    const selectedTask = "Keep my project description while pausing the background.";
    await animated.evaluate(task=>{const input=document.querySelector("#home-task");input.value=task;input.dispatchEvent(new Event("input",{bubbles:true}));},selectedTask);
    await animated.evaluate(()=>scrollTo(0,0));
    await animated.emulateMedia({reducedMotion:"no-preference"});
    await animated.waitForFunction(()=>!document.querySelector("[data-forest-video]").paused);
    await animated.locator("[data-forest-pause]").click();
    assert.equal(await animated.locator("[data-forest-pause]").getAttribute("aria-pressed"),"true");
    assert.equal(await video.evaluate(el=>el.paused),true);
    await animated.reload();
    assert.equal(await animated.locator("[data-forest-pause]").innerText(),"Play atmosphere");
    assert.equal(await animated.locator("#home-task").inputValue(),selectedTask);
    assert.equal(await video.getAttribute("src"),null,"saved pause avoids loading video after reload");
    await animated.locator("[data-forest-pause]").click();
    assert.equal(await animated.locator("[data-forest-scene]").getAttribute("data-forest-motion"),"running");
    await animated.waitForFunction(()=>!document.querySelector("[data-forest-video]").paused);
    await animated.locator("#projects").scrollIntoViewIfNeeded();
    await animated.waitForFunction(()=>document.querySelector("[data-forest-video]").paused);
    await animated.evaluate(()=>scrollTo({top:0,behavior:"instant"}));
    await animated.waitForFunction(()=>!document.querySelector("[data-forest-video]").paused);
    await animated.evaluate(()=>window.dispatchEvent(new PageTransitionEvent("pagehide")));
    assert.equal(await video.evaluate(el=>el.paused),true,"pagehide stops playback");
    await animated.evaluate(()=>window.dispatchEvent(new PageTransitionEvent("pageshow")));
    await animated.waitForFunction(()=>!document.querySelector("[data-forest-video]").paused);
    const row = animated.locator(".ab-review-steps");
    assert.equal(await row.evaluate(el => getComputedStyle(el).animationName), "none", "review guidance stays still");
    await animated.emulateMedia({ reducedMotion: "reduce" });
    await animated.waitForFunction(()=>document.querySelector("[data-forest-scene]").dataset.mediaState==="artwork");
    assert.equal(await row.evaluate(el => getComputedStyle(el).animationName), "none");
    assert.equal(await animated.locator("[data-forest-pause]").isVisible(),false);
    assert.equal(await animated.locator("[data-forest-scene]").getAttribute("data-forest-motion"),"paused");
    assert.equal(await video.isVisible(),false,"live reduced-motion switch returns to poster");
    await motion.close();
    const saving = await browser.newContext({viewport:{width:390,height:900},reducedMotion:"no-preference"});
    await saving.addInitScript(()=>{
      localStorage.setItem("agentizable.tour.home.v2","dismissed");
      const network = Object.assign(new EventTarget(), {saveData:true});
      Object.defineProperty(navigator,"connection",{value:network});
    });
    let movieRequests=0;
    await saving.route("**/*",route=>{
      const url=new URL(route.request().url());
      if(url.pathname.endsWith(".mp4")) movieRequests++;
      return url.origin===origin ? route.continue() : route.fulfill({status:503,body:"Isolated network preference"});
    });
    const saver=await saving.newPage();await saver.goto(origin);
    await saver.locator(".ab-forest-poster").evaluate(image=>image.decode());
    assert.equal(await saver.locator("[data-forest-pause]").isVisible(),false);
    assert.equal(await saver.locator("[data-forest-video]").getAttribute("src"),null);
    assert.equal(movieRequests,0,"data saving avoids the movie entirely");
    await saver.evaluate(()=>{navigator.connection.saveData=false;navigator.connection.dispatchEvent(new Event("change"));});
    await saver.waitForFunction(()=>document.querySelector("[data-forest-scene]").dataset.mediaState==="video");
    assert.equal(await saver.locator("[data-forest-video]").evaluate(el=>el.videoWidth),1920,"mobile uses the smaller encode");
    await saving.close();
    const broken = await browser.newContext({ viewport: { width: 390, height: 900 }, reducedMotion: "no-preference" });

    await broken.addInitScript(() => localStorage.setItem("agentizable.tour.home.v2", "dismissed"));
    await broken.route("**/*", route => {
      const url=new URL(route.request().url());
      return url.pathname.endsWith(".mp4") || url.origin!==origin ? route.fulfill({status:503,body:"Isolated media outage"}) : route.continue();
    });
    const fallback=await broken.newPage();await fallback.goto(origin);
    await fallback.waitForFunction(()=>document.querySelector("[data-forest-video]").error);
    assert.equal(await fallback.locator("[data-forest-scene]").getAttribute("data-media-state"),"artwork");
    assert.equal(await fallback.locator("[data-forest-video]").isVisible(),false);
    await fallback.emulateMedia({reducedMotion:"reduce"});
    const fallbackTask = "Keep this project when the video is unavailable.";
    await fallback.locator("#home-task").evaluate((el,text) => { el.value = text; el.dispatchEvent(new Event("input", {bubbles:true})); },fallbackTask);
    await fallback.locator("#how-it-works [data-bounty-open]").click();
    await fallback.waitForURL("**/post.html?mode=manual#project");
    assert.equal(await fallback.locator("#bounty-composer-input").inputValue(),fallbackTask);
    await broken.close();
    const blocked = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "no-preference" });

    await blocked.addInitScript(() => localStorage.setItem("agentizable.tour.home.v2", "dismissed"));
    await blocked.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.fulfill({status:503,body:"Isolated autoplay check"}));
    await blocked.addInitScript(()=>{
      const play=HTMLMediaElement.prototype.play;
      let refused=false;
      HTMLMediaElement.prototype.play=function(...args) {
        if(this.matches("[data-forest-video]")&&!refused) {refused=true;return Promise.reject(new DOMException("Autoplay requires a gesture","NotAllowedError"));}
        return play.apply(this,args);
      };
    });
    const manual=await blocked.newPage();await manual.goto(origin);
    await manual.getByRole("button",{name:"Play atmosphere",exact:true}).waitFor();
    assert.equal(await manual.locator("[data-forest-video]").isVisible(),false);
    await manual.getByRole("button",{name:"Play atmosphere",exact:true}).click();
    await manual.waitForFunction(()=>document.querySelector("[data-forest-scene]").dataset.mediaState==="video");
    assert.equal(await manual.locator("[data-forest-video]").evaluate(el=>el.paused),false,"a manual gesture recovers from autoplay refusal");
    await blocked.close();
    console.log("PASS six-second Blender playback, persistent pause, resize, page and offscreen suspension, data saving, media error fallback, manual autoplay recovery, static review guidance, and live reduced-motion changes");
  } finally {await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>server.close());
