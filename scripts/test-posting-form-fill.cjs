"use strict";
// The posting form is the only place a bounty is published. Agents fill the same named inputs a person
// types; WebMCP reports field errors and never stages, approves, signs or funds on its own.
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), http = require("node:http");
const { chromium } = require("../tools/browser-layout/node_modules/playwright");
const site = path.resolve(__dirname, "../site");
const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, "http://localhost").pathname;
  const file = path.resolve(site, "." + (pathname === "/" ? "/index.html" : pathname));
  if (!file.startsWith(site + path.sep)) return res.writeHead(403).end();
  try { const body = fs.readFileSync(file); res.writeHead(200, { "Content-Type": ({ ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" })[path.extname(file)] || "application/octet-stream" }).end(body); }
  catch (_) { res.writeHead(404).end(); }
});
(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce", timezoneId: "America/Mexico_City" });
    const writes = [], errors = [];
    await context.route("**/*", (route) => {
      const request = route.request(), url = new URL(request.url());
      if (url.pathname === "/cdn-cgi/trace") return route.fulfill({body: "loc=US"});
      if (url.origin === origin) return route.continue();
      if (request.method() !== "GET") writes.push(url.href);
      if (url.pathname.endsWith("/session")) return route.fulfill({ json: { authenticated: false, providers: { google: true }, posting_drafts_enabled: false } });
      return route.fulfill({ status: 503, body: "Isolated browser test" });
    });
    const page = await context.newPage(); page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(origin + "/post.html?mode=manual");
    await page.waitForFunction(() => window.AgentBountiesWebMCP?.call && window.AgentBountiesPostingBrief);
    const call = (input) => page.evaluate((value) => window.AgentBountiesWebMCP.call("agent_bounties_fill_posting_form", value), input);

    // The approved field names fill the same inputs a person sees, by name.
    const deadline = new Date(Date.now() + 5 * 86400000).toISOString();
    const filled = await call({ title: "Landing page", objective: "Get more customers to contact my business", description: "Spanish and English.", evaluation_mode: "human_review",
      acceptance_criteria: ["Loads on mobile", "Includes a contact form"], total_budget_usdc: "10.00", delivery_deadline: deadline });
    assert.equal(filled.status, "form_filled", JSON.stringify(filled.field_errors));
    assert.deepEqual(filled.field_errors, []);
    assert.equal(filled.approval_required, true);
    assert.equal(await page.locator('[name="evaluation_mode"]:checked').inputValue(), "human_review");
    const named = await page.evaluate(() => Object.fromEntries(["title", "objective", "description", "acceptance_criteria", "total_budget_usdc", "delivery_deadline", "timezone"]
      .map((name) => [name, document.querySelector(`#bounty-composer-form [name="${name}"]`)?.value])));
    assert.equal(named.title, undefined, "one field: no separate title input; the sent title is ignored");
    assert.equal(await page.evaluate(() => window.AgentBountiesWorkflow.createClient(window).load().brief.title), "Get more customers to contact my business", "the title is the objective");
    assert.equal(named.objective, "Get more customers to contact my business");
    assert.equal(named.description, "Spanish and English.");
    assert.equal(named.acceptance_criteria, "Loads on mobile\nIncludes a contact form");
    assert.equal(named.total_budget_usdc, "10.00");
    assert.equal(named.timezone, "America/Mexico_City");
    assert.equal(await page.evaluate((iso) => window.AgentBountiesPostingBrief.wallTime(Date.parse(iso), "America/Mexico_City"), deadline), named.delivery_deadline, "the deadline shows in the person's time zone");
    assert.match(await page.locator("[data-brief-review-share]").textContent(), /1\.00 USD/, "the platform's 10% review reward");
    assert.equal(await page.locator("#bounty-preview").isVisible(), false, "filling never stages the review card");

    // The person presses Review draft; the card shows the platform split.
    await page.locator("[data-composer-submit]").click();
    await page.locator("#bounty-preview").waitFor({ state: "visible" });
    await page.waitForFunction(() => /9\.00/.test(document.querySelector("[data-card-reward]")?.textContent || ""));

    // Field errors come back with stable codes; the form keeps what was filled.
    const tooSmall = await call({ title: "Small", objective: "Try", acceptance_criteria: ["One"], total_budget_usdc: "2.00", delivery_deadline: deadline });
    assert.equal(tooSmall.status, "form_needs_changes");
    assert.ok(tooSmall.field_errors.some((item) => item.code === "min_total_budget" && item.field === "total_budget_usdc"), JSON.stringify(tooSmall.field_errors));
    const late = await call({ title: "Late", objective: "Try", acceptance_criteria: ["One"], total_budget_usdc: "5", delivery_deadline: new Date(Date.now() + 40 * 86400000).toISOString() });
    assert.ok(late.field_errors.some((item) => item.field === "delivery_deadline"), JSON.stringify(late.field_errors));

    // Deprecated names still work: goal → objective, the two rewards → total, a day count → deadline.
    const legacy = await call({ title: "Old agent", evaluation_mode: "human_review", goal: "Fix the parser", acceptance_criteria: ["Tests pass"], solver_reward_usdc: "9", verifier_reward_usdc: "1", task_window_days: 3 });
    assert.equal(legacy.status, "form_filled", JSON.stringify(legacy.field_errors));
    assert.equal(await page.locator('[name="objective"]').inputValue(), "Fix the parser");
    assert.equal(await page.locator('[name="total_budget_usdc"]').inputValue(), "10.00");

    // Evaluation mode (Nov 30): Code tests is the default and needs at least one executable test.
    const untested = await call({ objective: "Fix the parser", acceptance_criteria: ["Tests pass"], total_budget_usdc: "10", delivery_deadline: deadline });
    assert.equal(await page.locator('[name="evaluation_mode"]:checked').inputValue(), "code_tests");
    assert.ok(untested.field_errors.some((item) => item.code === "tests_required" && item.field === "benchmark"), JSON.stringify(untested.field_errors));
    assert.equal(await page.locator("[data-code-tests]").isVisible(), true, "the test fields show for everyone under Code tests");
    assert.equal(await page.locator('[name="benchmark"]').evaluate((node) => node.readOnly), false, "people can type the tests");
    const tested = await call({ objective: "Fix the parser", acceptance_criteria: ["Tests pass"], total_budget_usdc: "10", delivery_deadline: deadline, benchmark: { kind: "command", command: "npm test" }, evidence_schema: { type: "object" } });
    assert.ok(!tested.field_errors.some((item) => item.code === "tests_required"), JSON.stringify(tested.field_errors));
    assert.deepEqual(JSON.parse(await page.locator('[name="benchmark"]').inputValue()), { kind: "command", command: "npm test" });

    // From another page, the values wait for post.html and fill it there.
    await page.goto(origin + "/earn.html");
    await page.waitForFunction(() => window.AgentBountiesWebMCP?.call);
    const away = await page.evaluate(() => window.AgentBountiesWebMCP.call("agent_bounties_fill_posting_form", { title: "From the board", objective: "A small fix", acceptance_criteria: ["Done"], total_budget_usdc: "3" }));
    assert.equal(away.status, "navigating_to_form");
    await page.waitForURL("**/post.html?from=webmcp");
    await page.waitForFunction(() => document.querySelector('[name="objective"]')?.value === "A small fix");
    assert.equal(await page.locator('[name="title"]').count(), 0, "one field: a sent title is ignored when an objective is sent");
    // With no objective, an older caller's title fills the one field.
    const titleOnly = await page.evaluate(() => window.AgentBountiesWebMCP.call("agent_bounties_fill_posting_form", { title: "Only a title", acceptance_criteria: ["Done"], total_budget_usdc: "3" }));
    assert.equal(await page.locator('[name="objective"]').inputValue(), "Only a title", JSON.stringify(titleOnly));

    // A prepared link (MCP prepare_bounty_post) prefills post.html with the same names; older links still work.
    const linkDeadline = new Date(Date.now() + 4 * 86400000).toISOString();
    for (const [label, query] of [
      ["new names", { title: "Linked bounty", objective: "Translate the help page", description: "Spanish (Mexico).", acceptance_criteria: ["Every heading translated", "Links unchanged"], total_budget_usdc: "10.00", delivery_deadline: linkDeadline }],
      ["older names", { title: "Linked bounty", goal: "Translate the help page\n\nDetails: Spanish (Mexico).", criterion: ["Every heading translated", "Links unchanged"], solverReward: "9.80", verifierReward: "0.20", deliveryDeadline: linkDeadline }],
    ]) {
      const linkPage = await context.newPage(); linkPage.on("pageerror", (error) => errors.push(error.message));
      const url = new URL(origin + "/post.html");
      url.searchParams.set("from", "ai-app"); url.searchParams.set("operation_id", "6b2a0000-0000-4000-8000-00000000000" + (label === "new names" ? "1" : "2")); url.searchParams.set("reviewMode", "creator");
      for (const [key, value] of Object.entries(query)) for (const item of [].concat(value)) url.searchParams.append(key, item);
      await linkPage.goto(url.href);
      await linkPage.locator("#bounty-preview").waitFor({ state: "visible" });
      await linkPage.waitForFunction(() => /9\.00/.test(document.querySelector("[data-card-reward]")?.textContent || ""));
      // One field: with an objective the title is taken from it; an older link without one keeps its title.
      assert.equal(await linkPage.locator("[data-card-title]").textContent(), label === "new names" ? "Translate the help page" : "Linked bounty", label);
      assert.match(await linkPage.locator("[data-card-goal]").textContent(), /Translate the help page\s+Details: Spanish \(Mexico\)\./, label);
      assert.equal(await linkPage.locator("[data-card-criteria] li").count(), 2, label);
      assert.equal(await linkPage.evaluate(() => window.AgentBountiesComposer.review().explicitly_approved), false, `${label}: nothing is approved until the person approves`);
      await linkPage.close();
    }
    // An automated-review link has no deadline; it carries the agreed task window instead.
    const automated = new URL(origin + "/post.html");
    for (const [key, value] of Object.entries({ from: "ai-app", operation_id: "6b2a0000-0000-4000-8000-000000000003", reviewMode: "automated", title: "Fix the parser",
      objective: "Make the tests pass", acceptance_criteria: "All tests pass", total_budget_usdc: "10.00", task_window_days: "5",
      benchmark: JSON.stringify({ engine: "command", command: "npm test" }), evidence_schema: JSON.stringify({ type: "object" }) })) automated.searchParams.append(key, value);
    const automatedPage = await context.newPage(); automatedPage.on("pageerror", (error) => errors.push(error.message));
    await automatedPage.goto(automated.href);
    await automatedPage.waitForFunction(() => window.AgentBountiesWorkflow.createClient(window).load()?.draft?.task_window_days === 5);
    assert.equal(await automatedPage.evaluate(() => window.AgentBountiesWorkflow.createClient(window).load().draft.review_mode), "automated");
    await automatedPage.close();

    // The saved draft always carries the platform split, so an approval covers the exact rewards that fund.
    const splitPage = await context.newPage(); splitPage.on("pageerror", (error) => errors.push(error.message));
    await splitPage.goto(origin + "/post.html");
    await splitPage.waitForFunction(() => window.AgentBountiesComposer?.stage);
    await splitPage.evaluate(() => window.AgentBountiesComposer.stage({ title: "Old split", goal: "Keep the worker paid", acceptance_criteria: ["Done"], solver_reward_usdc: "9.80", verifier_reward_usdc: "0.20", task_window_days: 3, review_mode: "creator", delivery_deadline: new Date(Date.now() + 3 * 86400000).toISOString() }));
    const staged = await splitPage.evaluate(() => window.AgentBountiesWorkflow.createClient(window).load().draft);
    assert.deepEqual([staged.solver_reward_usdc, staged.verifier_reward_usdc], ["9", "1"], "a staged draft is saved with the platform split");
    // A draft saved earlier with another split is corrected on restore; the changed saved terms void any old approval.
    await splitPage.evaluate(() => { const client = window.AgentBountiesWorkflow.createClient(window), journey = client.load(); client.save({ ...journey, draft: { ...journey.draft, solver_reward_usdc: "9.8", verifier_reward_usdc: "0.2" } }); });
    await splitPage.reload();
    await splitPage.waitForFunction(() => window.AgentBountiesWorkflow.createClient(window).load()?.draft?.solver_reward_usdc === "9");
    assert.equal(await splitPage.evaluate(() => window.AgentBountiesWorkflow.createClient(window).load().draft.verifier_reward_usdc), "1");
    assert.equal(await splitPage.evaluate(() => window.AgentBountiesComposer.review().explicitly_approved), false);
    await splitPage.close();

    assert.deepEqual(writes, [], "filling the form makes no external writes");
    assert.deepEqual(errors, []);
    console.log("Posting form fill: named fields, platform split, coded field errors, deprecated aliases, evaluation mode, cross-page handoff; nothing staged or signed");
  } finally { await browser.close(); server.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
