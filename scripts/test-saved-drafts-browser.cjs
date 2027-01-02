"use strict";
// "Post a project" starts empty; a saved draft opens only by its own first-party link.
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), http = require("node:http");
const { createHash } = require("node:crypto"), { stable } = require("../site/posting-session.js");
const { chromium } = require("../tools/browser-layout/node_modules/playwright");
const site = path.resolve(__dirname, "../site");
const A = "12345678-1234-4234-8234-123456789abc", B = "22345678-1234-4234-8234-123456789abc";
const GRANT_OPERATION = "32345678-1234-4234-8234-123456789abc";
const GRANT = { operation_id: GRANT_OPERATION, expires_at: "2028-01-01T00:00:00Z",
  draft_grant: `abdg_${"2".repeat(64)}`, scope: "create_posting_draft" };
const AGENT_DRAFT = { schema: "agent-bounties/posting-draft-v1", id: GRANT_OPERATION, role: "post", goal: "Publish reproducible benchmarks", preferences: "",
  brief: { preparation_mode: "manual", title: "Benchmark report", objective: "Publish reproducible benchmarks", description: "Include local test setup", goal: "Publish reproducible benchmarks",
    criteria: "Pin the environment\nInclude the results", budget_usdc: "3.05", review_reward_usdc: "0.30", deadline_at: new Date(Date.now() + 2 * 86400e3).toISOString(),
    evaluation_mode: "human_review", review_consent: false }, draft: null, draft_stale: false, reference_attachment: null };
// A draft prepared with AI: restoring it must select the "Use my AI app" button (review of 65317ff4).
const AI_OPERATION = "42345678-1234-4234-8234-123456789abc";
const AI_DRAFT = { ...AGENT_DRAFT, id: AI_OPERATION, brief: { ...AGENT_DRAFT.brief, preparation_mode: "ai" } };
const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, "http://localhost").pathname;
  const file = path.resolve(site, "." + (pathname === "/" ? "/index.html" : pathname));
  if (!file.startsWith(site + path.sep)) return res.writeHead(403).end();
  try { const body = fs.readFileSync(file); res.writeHead(200, { "Content-Type": ({ ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2" })[path.extname(file)] || "application/octet-stream" }).end(body); }
  catch (_) { res.writeHead(404).end(); }
});
const drafts = (origin) => ({ schema_version: "agent-bounties/account-drafts-v1", status: "available", next_offset: null, items: [
  { id: `draft:${A}`, operation_id: A, title: "Research three competitors", group: "drafts", status: "Saved draft", next_action: "Continue reviewing this saved draft.",
    continuation_url: `${origin}/post.html?operation_id=${A}#bounty-preview`, updated_at: new Date(Date.now() - 3600e3).toISOString(), revision: 2, can_delete: true },
  { id: `draft:${B}`, operation_id: B, title: "Translate the onboarding guide into Spanish", group: "needs_action", status: "Check posting status", next_action: "Resume this operation.",
    continuation_url: `${origin}/post.html?operation_id=${B}#bounty-preview`, updated_at: new Date(Date.now() - 86400e3).toISOString(), revision: 5, can_delete: false },
] });

(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined });
  async function open({ width, theme = "light", signedIn = true, list = "ok", grantsAvailable = true }) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: "reduce" });
    await context.addInitScript((value) => { try { localStorage.setItem("agent-bounties.theme", value); } catch (_) {} }, theme);
    const calls = [];
    await context.route("**/*", (route) => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin === origin && url.pathname === "/auth/session") return route.fulfill({ json: signedIn
        ? { authenticated: true, user: { id: "owner-a" }, account_status: "ready", account_complete: true, posting_drafts_enabled: true }
        : { authenticated: false, providers: { google: true } } });
      if (url.origin === origin) return route.continue();
      if (url.origin === "http://127.0.0.1:3000" && url.pathname.startsWith("/v1/site-auth/posting-draft-grants")) {
        calls.push({ method: request.method(), path: url.pathname, search: url.search, body: request.postData() });
        if (request.method() !== "POST" || !signedIn) return route.fulfill({ status: 401 });
        if (url.pathname === "/v1/site-auth/posting-draft-grants") return route.fulfill({ status: 201, json: GRANT });
        if (url.pathname === `/v1/site-auth/posting-draft-grants/${GRANT_OPERATION}/revoke`) return route.fulfill({ status: 204 });
      }
      if (url.origin === "http://127.0.0.1:3000" && url.pathname.startsWith("/v1/site-auth/posting-drafts")) {
        calls.push({ method: request.method(), path: url.pathname, search: url.search, body: request.postData() });
        if (!signedIn) return route.fulfill({ status: 401, json: { error: "authentication_required" } });
        if (request.method() === "GET" && url.pathname === `/v1/site-auth/posting-drafts/${GRANT_OPERATION}`) {
          return route.fulfill({ json: { operation_id: GRANT_OPERATION, draft: AGENT_DRAFT,
            draft_hash: createHash("sha256").update(stable(AGENT_DRAFT)).digest("hex"), approved_draft_hash: null,
            revision: 1, updated_at: new Date().toISOString(), recovery_state: { display_context: { timezone: "America/Mexico_City" } } } });
        }
        if (request.method() === "GET" && url.pathname === `/v1/site-auth/posting-drafts/${AI_OPERATION}`) {
          return route.fulfill({ json: { operation_id: AI_OPERATION, draft: AI_DRAFT,
            draft_hash: createHash("sha256").update(stable(AI_DRAFT)).digest("hex"), approved_draft_hash: null,
            revision: 1, updated_at: new Date().toISOString(), recovery_state: { display_context: { timezone: "America/Mexico_City" } } } });
        }
        if (request.method() === "POST" && [A, B].some(id => url.pathname === `/v1/site-auth/posting-drafts/${id}/delete`)) return route.fulfill({ json: { deleted: true } });
        if (url.pathname === "/v1/site-auth/posting-drafts") {
          const all = drafts(origin);
          if (grantsAvailable) all.agent_draft_grants_available = true;
          if (list === "eligible") { all.items[1].can_delete = true; return route.fulfill({ json: all }); }
          if (list === "paged") {
            return route.fulfill({ json: url.search === "?offset=49" ? { ...all, items: [{ ...all.items[1], id: "draft:older", title: "An older draft" }], next_offset: null } : { ...all, items: [all.items[0]], next_offset: 50 } });
          }
          return list === "ok" ? route.fulfill({ json: all }) : route.fulfill({ status: 503, json: { status: "unavailable", items: [] } });
        }
        return route.fulfill({ status: 404, json: { error: "draft_not_found" } });
      }
      return route.fulfill({ status: 503, body: "Isolated browser test" });
    });
    const page = await context.newPage(), errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`${origin}/post.html`);
    return { context, page, calls, errors };
  }
  try {
    // "Post a project" opens an empty form: no list of drafts, and nothing from an earlier draft (owner, Dec 30).
    const START = `${origin}/post.html?mode=manual#project`, objective = "#brief-objective";
    const settled = (page) => page.evaluate(() => window.AgentBountiesComposer.ready().catch(() => {}));
    const write = async (page, text) => {
      await page.locator('[data-brief-mode-choice="manual"]').click(); await page.evaluate(() => window.AgentizableQuestions.show("objective")); await page.locator(objective).fill(text);
    };
    for (const width of [1440, 390]) for (const signedIn of [true, false]) {
      const { context, page, calls, errors } = await open({ width, signedIn });
      assert.equal(await page.locator("[data-saved-drafts]").count(), 0, "no saved-drafts box");
      await page.goto(`${origin}/post.html?operation_id=${GRANT_OPERATION}`); await settled(page);
      if (signedIn) await page.waitForFunction(() => document.querySelector("#brief-objective").value === "Publish reproducible benchmarks");
      else await write(page, "An older idea");
      calls.length = 0;
      await page.goto("about:blank"); await page.goto(START); await settled(page);
      assert.equal(await page.locator(objective).inputValue(), "", "Post a project starts empty");
      assert.equal(await page.locator("#bounty-preview").isVisible(), false);
      assert.equal(await page.locator("[data-draft-dialog]").evaluate((el) => el.open), false);
      assert.equal(await page.locator('[data-brief-mode-choice="manual"]').isVisible(), true, "at the first question");
      assert.equal(new URL(page.url()).search, "", "the start marker is used once");
      assert.deepEqual(calls.filter((call) => /delete$/.test(call.path)), [], "saved drafts stay in the account");
      // A reload, or a return to this address after signing in or adding money, keeps the new work.
      await write(page, "A new idea");
      await page.reload(); await settled(page);
      assert.equal(await page.locator(objective).inputValue(), "A new idea", "a reload keeps the work");
      const here = page.url(); await page.goto("about:blank"); await page.goto(here); await settled(page);
      assert.equal(await page.locator(objective).inputValue(), "A new idea", "returning to the same address keeps the work");
      // A recorded wallet step is never set aside.
      await page.evaluate(() => window.AgentBountiesWorkflow.createPostingJournal(window).prepare({ predicted_bounty_contract: `0x${"2".repeat(40)}`, bounty_id: `0x${"1".repeat(64)}` }));
      await page.goto("about:blank"); await page.goto(START); await settled(page);
      assert.equal(await page.evaluate(() => Boolean(window.AgentBountiesWorkflow.createPostingJournal(window).load())), true);
      assert.equal(await page.evaluate(() => window.AgentBountiesWorkflow.createClient(window).load()?.brief?.objective), "A new idea");
      assert.deepEqual(errors, []);
      await context.close();
    }
    {
      const { context, page, errors } = await open({ width: 390 });
      await page.goto(`${origin}/post.html?operation_id=${GRANT_OPERATION}`);
      await page.waitForFunction(() => document.querySelector("#brief-objective")?.value === "Publish reproducible benchmarks");
      assert.equal(await page.locator("#brief-criteria").inputValue(), "Pin the environment\nInclude the results");
      const pressedModes = () => page.locator("[data-brief-mode-choice]").evaluateAll(els => els.map(el => [el.dataset.briefModeChoice, el.getAttribute("aria-pressed")]));
      assert.deepEqual(await pressedModes(), [["manual", "false"], ["ai", "false"]], "a manual draft marks neither AI option");
      const aiPage = await context.newPage();
      await aiPage.goto(`${origin}/post.html?operation_id=${AI_OPERATION}`);
      await aiPage.waitForFunction(() => document.querySelector("[data-brief-mode]")?.value === "ai");
      assert.deepEqual(await aiPage.locator("[data-brief-mode-choice]").evaluateAll(els => els.map(el => [el.dataset.briefModeChoice, el.getAttribute("aria-pressed")])),
        [["manual", "false"], ["ai", "true"]], "an AI draft selects Use my AI app");
      await aiPage.close();
      assert.equal(await page.evaluate(() => sessionStorage.getItem("agent-bounties.posting-approval.v1")), null);
      assert.deepEqual(errors, []);
      await context.close();
    }
    console.log("Posting entry: starts empty, keeps new work, opens a saved draft by its link, at 1440px and 390px");
  } finally { await browser.close(); server.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
