"use strict";
// Saved drafts on post.html: a signed-in person sees their account drafts, opens one by
// its first-party link, and deletes only drafts the server marks deletable.
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), http = require("node:http");
const { createHash } = require("node:crypto"), { stable } = require("../site/posting-session.js");
const { chromium } = require("../tools/browser-layout/node_modules/playwright");
const site = path.resolve(__dirname, "../site"), shots = process.env.SAVED_DRAFTS_SHOTS || "";
const A = "12345678-1234-4234-8234-123456789abc", B = "22345678-1234-4234-8234-123456789abc";
const GRANT_OPERATION = "32345678-1234-4234-8234-123456789abc";
const GRANT = { operation_id: GRANT_OPERATION, expires_at: "2028-01-01T00:00:00Z",
  draft_grant: `abdg_${"2".repeat(64)}`, scope: "create_posting_draft" };
const AGENT_DRAFT = { schema: "agent-bounties/posting-draft-v1", id: GRANT_OPERATION, role: "post", goal: "Publish reproducible benchmarks", preferences: "",
  brief: { preparation_mode: "manual", title: "Benchmark report", objective: "Publish reproducible benchmarks", description: "Include local test setup", goal: "Publish reproducible benchmarks",
    criteria: "Pin the environment\nInclude the results", budget_usdc: "3.05", review_reward_usdc: "0.30", deadline_at: new Date(Date.now() + 2 * 86400e3).toISOString(),
    evaluation_mode: "human_review", review_consent: false }, draft: null, draft_stale: false, reference_attachment: null };
// A draft prepared with AI: restoring it must select the "Prepare with my AI" button (review of 65317ff4).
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
    const context = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: shots ? 2 : 1, reducedMotion: "reduce" });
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
    for (const width of [1440, 390]) for (const theme of ["light", "dark"]) {
      const { context, page, calls, errors } = await open({ width, theme });
      const panel = page.locator("[data-saved-drafts]");
      await panel.locator(".saved-draft").first().waitFor();
      assert.equal(await panel.evaluate((node) => node.open), true, "with no draft in this tab the list starts open");
      assert.equal(await panel.locator("[data-saved-drafts-count]").innerText(), "2");
      assert.equal(await panel.getByRole("link", { name: "Research three competitors" }).getAttribute("href"), `${origin}/post.html?operation_id=${A}#bounty-preview`);
      assert.equal(await panel.getByRole("link", { name: /Translate the onboarding guide/ }).getAttribute("href"), `${origin}/post.html?operation_id=${B}#bounty-preview`);
      assert.equal(await panel.locator("[data-saved-draft-delete]").count(), 1, "only the server-deletable draft offers Delete");
      assert.equal(await panel.locator(`[data-operation-id="${B}"] [data-saved-draft-delete]`).count(), 0);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "no horizontal scroll");
      if (shots) {
        await page.evaluate(() => document.fonts.ready); await panel.scrollIntoViewIfNeeded();
        await page.screenshot({ path: path.join(shots, `saved-drafts-${width}-${theme}.png`) });
      }
      if (width === 1440 && theme === "light") {
        await panel.getByRole("button", { name: "Delete draft “Research three competitors”" }).click();
        await panel.getByRole("button", { name: "Delete draft", exact: true }).click();
        await page.waitForFunction(() => /Deleted/.test(document.querySelector("[data-saved-drafts-status]").textContent));
        assert.deepEqual(calls.filter((call) => call.method === "POST").map((call) => [call.path, JSON.parse(call.body)]), [[`/v1/site-auth/posting-drafts/${A}/delete`, { expected_revision: 2 }]]);
        assert.equal(await panel.locator(".saved-draft").count(), 1); assert.equal(await panel.locator("[data-saved-drafts-count]").innerText(), "1");
        // Opening a saved draft continues that exact operation on this page.
        await Promise.all([page.waitForURL(`**/post.html?operation_id=${B}#bounty-preview`), panel.getByRole("link", { name: /Translate the onboarding guide/ }).click()]);
        await panel.locator(".saved-draft").first().waitFor({ state: "attached" });
        assert.equal(await panel.evaluate((node) => node.open), false, "with a draft open here, the form stays first and the list starts collapsed");
        await panel.locator("summary").click();
        assert.equal(await panel.locator(`[data-operation-id="${B}"] .saved-draft-chip`).innerText(), "Open now");
        assert.equal(await panel.locator(`[data-operation-id="${B}"] [data-saved-draft-delete]`).count(), 0, "the open draft is never deleted from the list");
      }
      assert.deepEqual(errors, []);
      await context.close();
    }
    {
      const { context, page, calls, errors } = await open({ width: 390 });
      // Owner review (Dec 17): no agent-grant block and no "Saved to your account" note in the list.
      await page.locator("[data-saved-drafts]").getByRole("link", { name: "Research three competitors" }).waitFor();
      assert.equal(await page.locator("[data-agent-draft-grant]").count(), 0);
      assert.equal((await page.locator("[data-saved-drafts]").innerText()).includes("Open one to continue it here"), false);
      await page.goto(`${origin}/post.html?operation_id=${GRANT_OPERATION}`);
      await page.waitForFunction(() => document.querySelector("#brief-objective")?.value === "Publish reproducible benchmarks");
      assert.equal(await page.locator("#brief-criteria").inputValue(), "Pin the environment\nInclude the results");
      const pressedModes = () => page.locator("[data-brief-mode-choice]").evaluateAll(els => els.map(el => [el.dataset.briefModeChoice, el.getAttribute("aria-pressed")]));
      assert.deepEqual(await pressedModes(), [["manual", "true"], ["ai", "false"]], "a manual draft selects Create it here");
      const aiPage = await context.newPage();
      await aiPage.goto(`${origin}/post.html?operation_id=${AI_OPERATION}`);
      await aiPage.waitForFunction(() => document.querySelector("[data-brief-mode]")?.value === "ai");
      assert.deepEqual(await aiPage.locator("[data-brief-mode-choice]").evaluateAll(els => els.map(el => [el.dataset.briefModeChoice, el.getAttribute("aria-pressed")])),
        [["manual", "false"], ["ai", "true"]], "an AI draft selects Prepare with my AI");
      await aiPage.close();
      assert.equal(await page.evaluate(() => sessionStorage.getItem("agent-bounties.posting-approval.v1")), null);
      assert.deepEqual(errors, []);
      await context.close();
    }
    {
      const { context, page, calls } = await open({ width: 390, grantsAvailable: false });
      const panel = page.locator("[data-saved-drafts]");
      await panel.getByRole("link", { name: "Research three competitors" }).waitFor();
      assert.equal(await panel.locator("[data-agent-draft-grant]").count(), 0);
      assert.equal(calls.some((call) => call.path.startsWith("/v1/site-auth/posting-draft-grants")), false);
      await context.close();
    }
    {
      const { context, page, calls } = await open({ width: 390, list: "eligible" });
      const row = page.locator(`[data-saved-drafts] [data-operation-id="${B}"]`);
      await row.locator("[data-saved-draft-delete]").click();
      assert.equal(calls.some(call => call.method === "POST"), false);
      await row.locator("[data-saved-draft-delete-confirm]").click();
      await row.waitFor({ state: "detached" });
      assert.deepEqual(calls.filter(call => call.method === "POST").map(call => [call.path, JSON.parse(call.body)]),
        [[`/v1/site-auth/posting-drafts/${B}/delete`, { expected_revision: 5 }]]);
      await context.close();
    }
    {
      // Deleting a loaded draft shifts the server's OFFSET pages; "Load older drafts" must not skip one.
      const { context, page, calls } = await open({ width: 1440, list: "paged" });
      const panel = page.locator("[data-saved-drafts]");
      await panel.locator(".saved-draft").first().waitFor();
      await panel.getByRole("button", { name: "Delete draft “Research three competitors”" }).click();
      await panel.getByRole("button", { name: "Delete draft", exact: true }).click();
      await page.waitForFunction(() => /Deleted/.test(document.querySelector("[data-saved-drafts-status]").textContent));
      await panel.getByRole("button", { name: "Load older drafts" }).click();
      await panel.getByRole("link", { name: "An older draft" }).waitFor();
      assert.equal(await panel.locator(".saved-draft").count(), 1);
      assert.deepEqual(calls.filter((call) => call.method === "GET").map((call) => call.search), ["", "?offset=49"]);
      await context.close();
    }
    {
      const { context, page, calls } = await open({ width: 1440, signedIn: false });
      await page.waitForFunction(() => document.querySelector("[data-saved-drafts]") && true);
      await page.waitForTimeout(500);
      assert.ok(calls.length >= 1, "the list was requested");
      assert.equal(await page.locator("[data-saved-drafts]").isVisible(), false, "signed out: no saved-drafts list");
      await context.close();
    }
    {
      const { context, page } = await open({ width: 390, list: "down" });
      await page.waitForFunction(() => /temporarily unavailable/.test(document.querySelector("[data-saved-drafts-status]")?.textContent || ""));
      assert.equal(await page.locator("[data-saved-drafts]").isVisible(), true, "an unavailable list is said, not hidden as zero drafts");
      await context.close();
    }
    console.log("Saved drafts: listed, opened and deleted on post.html at 1440px and 390px, light and dark");
  } finally { await browser.close(); server.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
