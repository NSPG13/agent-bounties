"use strict";
// Real layout/interaction gate. No remote requests, real wallets, or transactions.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
let playwright;
try { playwright = require("../tools/browser-layout/node_modules/playwright"); }
catch { playwright = require("playwright"); }
const root = path.resolve(__dirname, "..");
const baseline = process.env.POSTING_LAYOUT_BASELINE;
const mime = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml", ".webp": "image/webp" };
const server = http.createServer((req, res) => {
  const relative = decodeURIComponent(new URL(req.url, "http://localhost").pathname).replace(/^\/+/, "") || "index.html";
  const filename = path.resolve(root, "site", relative);
  if (!filename.startsWith(path.join(root, "site") + path.sep)) { res.writeHead(403).end(); return; }
  try {
    const source = baseline ? execFileSync("git", ["show", baseline + ":site/" + relative], { cwd: root, stdio: ["ignore", "pipe", "ignore"] }) : fs.readFileSync(filename);
    res.writeHead(200, { "Content-Type": mime[path.extname(filename)] || "application/octet-stream" }).end(source);
  } catch { res.writeHead(404).end(); }
});
const fixture = {
  title: "An editable product model with assembly instructions",
  goal: "Create an editable concept model and clear assembly drawings that another person can open, measure, and use.",
  acceptance_criteria: [
    "Deliver editable source plus STEP and STL exports that open without errors.",
    "Include dimensioned drawings, an adjustable adapter, and a list of measurements needed before fabrication.",
    "Include assembly instructions and a bill of materials with each part clearly identified."
  ],
  solver_reward_usdc: "18.00", verifier_reward_usdc: "2.00", task_window_days: 7,
  review_mode: "creator", delivery_deadline: new Date(Date.now() + 7 * 86400000).toISOString()
};
const wallet = { address: "0x1111111111111111111111111111111111111111", label: "Test wallet", provider_id: "metamask", wallet_type: "browser", chain_ids: [8453], linked_at: "2026-01-01T00:00:00Z", last_verified_at: "2026-01-01T00:00:00Z" };
function sortedJson(value) {
  if (Array.isArray(value)) return value.map(sortedJson);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(key => [key, sortedJson(value[key])]));
  return value;
}
async function fixtures(context, origin, options = {}) {
  const mock = { authenticated: options.authenticated !== false, wallets: options.wallets || [], drafts: options.drafts || new Map(), rpcRequests: [], draftRequests: [], events: [], inventory: [], usdcBalance: "0x5f5e100", ethBalance: "0x2386f26fc10000" };
  await context.route("**/*", async route => {
    const request = route.request(), url = new URL(request.url());
    const session = { authenticated: mock.authenticated, account_status: mock.authenticated ? "ready" : "signed_out", account_complete: mock.authenticated, providers: { github: true }, user: mock.authenticated ? { id: "layout-qa", name: "Posting QA", email: "posting-qa@example.test" } : null,
      posting_materials_enabled: mock.authenticated && options.postingMaterials === true };
    if (["/auth/session", "/v1/site-auth/session"].includes(url.pathname)) return route.fulfill(mock.sessionReadFailure
      ? { status: 503, json: { message: "Synthetic temporary session outage" } } : { json: session });
    if (["/auth/account", "/v1/site-auth/account"].includes(url.pathname)) return route.fulfill({ json: { ...session, wallets: mock.wallets, data_status: "unavailable", reason: "marketplace_evidence_unavailable" } });
    const operation = /^\/v1\/site-auth\/posting-drafts\/([0-9a-f-]{36})$/i.exec(url.pathname)?.[1];
    if (operation) {
      mock.draftRequests.push({ method: request.method(), operation });
      if (!mock.authenticated) return route.fulfill({ status: 401, json: { message: "Sign in to access this draft." } });
      const existing = mock.drafts.get(operation);
      if (request.method() === "GET") {
        await options.beforeDraftRead?.();
        if (mock.draftReadFailure) return route.fulfill({ status: 503, json: { message: "Synthetic temporary draft outage" } });
        return route.fulfill(existing ? { json: existing } : { status: 404, json: { message: "Draft not found." } });
      }
      assert.equal(request.method(), "POST");
      const body = request.postDataJSON();
      if (body.expected_revision !== (existing?.revision || 0)) return route.fulfill({ status: 409, json: { message: "Draft changed on another device." } });
      assert.equal(body.draft.id, operation);
      assert.equal(body.draft.schema, "agent-bounties/posting-draft-v1");
      const hash = createHash("sha256").update(JSON.stringify(sortedJson(body.draft))).digest("hex");
      assert.ok(!body.approved_draft_hash || body.approved_draft_hash === hash, "Only the exact approved envelope can be stored");
      const saved = { operation_id: operation, draft: body.draft, draft_hash: hash, approved_draft_hash: body.approved_draft_hash, recovery_state: body.recovery_state, revision: (existing?.revision || 0) + 1, updated_at: new Date().toISOString() };
      mock.drafts.set(operation, saved);
      return route.fulfill({ json: saved });
    }
    if (url.pathname === "/v1/base/gas-sponsorship") return route.fulfill({ json: { schema: "agent-bounties/gas-sponsorship-v1", network: "base-mainnet", creation: { available: mock.sponsorAvailable !== false } } });
    if (url.pathname === "/v1/base/autonomous-bounties/events") return route.fulfill({ json: mock.events });
    if (url.pathname === "/v1/opportunities") return route.fulfill({ json: {
      schema_version: "agent-bounties/opportunity-projection-v1", coverage_scope: "inventory_page",
      coverage: "complete", degraded: false, items: mock.inventory,
      source_statuses: [{
        source_type: "canonical_base", coverage: "complete", available: true, item_count: mock.inventory.length,
        protocol_statuses: ["autonomous-v1", "open-competition-v1", "open-competition-v2-beta3", "autonomous-v2"]
          .map(protocol => ({ protocol, coverage: "complete", item_count: 0, error: null }))
      }]
    } });
    if (url.origin === "https://mainnet.base.org") {
      const call = request.postDataJSON(); mock.rpcRequests.push(call);
      if (mock.rpcFailure) return route.fulfill({ status: 503, json: { error: { message: "Synthetic outage" } } });
      const result = ({ eth_chainId: "0x2105", eth_blockNumber: "0x64", eth_call: mock.usdcBalance, eth_getBalance: mock.ethBalance })[call.method];
      assert.ok(result, "Public balance RPC must remain read only: " + call.method);
      return route.fulfill({ json: { jsonrpc: "2.0", id: call.id, result } });
    }
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/phone-wallet-config.js") return route.fulfill({ contentType: "text/javascript", body: 'window.agentBountiesPhoneWalletConfig={projectId:"00000000000000000000000000000000"};' });
    // Synthetic pairing only: this provider has no relay, signing or payment.
    if (url.pathname === "/vendor/phone-wallet.bundle.js") return route.fulfill({ contentType: "text/javascript", body: `
      export async function createProvider(config) {
        const listeners = {};
        const address = "0x1111111111111111111111111111111111111111";
        const restored = ${Boolean(options.phoneRestored)};
        const session = () => ({ expiry: Date.now() / 1000 + 3600, namespaces: { eip155: { accounts: ["eip155:8453:" + address], methods: config.optionalMethods } } });
        const calls = window.__phoneCalls = []; let approve;
        const provider = { accounts: restored ? [address] : [], session: restored ? session() : null, chainId: 8453, on: (name, fn) => listeners[name] = fn,
          signer: { cleanupPendingPairings: async () => {} },
          connect: () => { calls.push("connect"); listeners.display_uri?.("wc:" + "0".repeat(64) + "@2?relay-protocol=irn&symKey=" + "0".repeat(64)); return new Promise(resolve => { approve = resolve; }); },
          disconnect: async () => { calls.push("disconnect"); provider.accounts = []; provider.session = null; listeners.disconnect?.(); },
          request: async ({ method }) => { calls.push(method); if (method === "eth_chainId") return 8453; throw new Error("Unexpected phone request: " + method); }
        };
        window.__approvePhoneFixture = () => { provider.accounts = [address]; provider.session = session(); approve?.(); };
        return provider;
      }
      export async function qrDataUrl() { return "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="290" height="290"><rect width="290" height="290" fill="white"/><path d="M20 20h80v80H20zM190 20h80v80h-80zM20 190h80v80H20z" fill="black"/></svg>'); }
    ` });
    return route.continue();
  });
  if (options.withoutWallet) return mock;
  if (options.phoneRestored) await context.addInitScript(() => localStorage.setItem("agent-bounties-phone-connected-v1", "ab-phone-11111111-1111-4111-8111-111111111111"));
  await context.addInitScript(() => {
    window.__walletWrites = []; window.__walletRequests = [];
    window.ethereum = { isMetaMask: true, request: async ({ method }) => {
      window.__walletRequests.push(method);
      if (method === "eth_requestAccounts" || method === "eth_accounts") return ["0x1111111111111111111111111111111111111111"];
      // No USDC in the injected layout wallet keeps the add-funds details
      // visible even when creation gas is sponsored; no wallet write is permitted.
      const result = ({ eth_chainId: "0x2105", eth_blockNumber: "0x64", eth_call: "0x0", eth_getBalance: "0x0" })[method];
      if (result) return result;
      window.__walletWrites.push(method); throw new Error("Layout test prohibits wallet writes: " + method);
    } };
  });
  return mock;
}
async function awaitPosting(page) {
  await page.waitForFunction(() => window.AgentBountiesComposer && window.AgentBountiesPostingSession);
}
async function recoveryRegressions(browser, origin) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
  const mock = await fixtures(context, origin, { wallets: [wallet], phoneRestored: true });
  const page = await context.newPage(), errors = [];
  page.on("pageerror", error => { errors.push(error.message); console.error(error.stack); });
  try {
    await page.goto(origin + "/post.html?from=webmcp&analytics=off");
    await awaitPosting(page);
    await page.evaluate(draft => window.AgentBountiesComposer.stage(draft), fixture);
    await page.evaluate(draft => window.AgentBountiesComposer.stage(draft), fixture);
    await page.waitForFunction(() => document.querySelector("[data-approve-card]").dataset.nextAction === "approve");
    await page.locator("[data-approve-card]").click();
    await page.locator("#funding-dialog[open]").waitFor();
    await page.waitForFunction(() => {
      const state = document.querySelector("[data-wallet-state]").textContent;
      return state.includes("Balance checks only") && state.includes("USDC available");
    });
    assert.equal(await page.locator("[data-fund-now]").isDisabled(), true, "Verified ownership must not authorize funding");
    assert.equal(await page.evaluate(() => window.__walletRequests.includes("eth_requestAccounts")), false, "Linked wallet balances are checked without requesting connection");
    assert.ok(mock.rpcRequests.some(call => call.method === "eth_getBalance"));
    assert.ok(mock.rpcRequests.some(call => call.method === "eth_call"));
    await page.getByRole("button", { name: /Test wallet .*Saved to your account/ }).click();
    await page.getByRole("button", { name: "Use this wallet", exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.__walletRequests.includes("eth_requestAccounts")), false, "Selecting verified ownership remains a public balance read");
    await page.locator("[data-close-funding]").click();
    const approved = await page.evaluate(async () => {
      const session = window.AgentBountiesPostingSession.create(window);
      await session.flush({ requireServer: true });
      return { review: window.AgentBountiesComposer.review(), journey: window.AgentBountiesWorkflow.createClient(window).load(), approval: JSON.parse(sessionStorage.getItem("agent-bounties.posting-approval.v1")), continuation: session.snapshot().continuation_url };
    });
    assert.equal(approved.review.explicitly_approved, true);
    assert.equal(approved.review.next_required_action, "fund_with_wallet", "Approved terms lead to the wallet step");
    assert.equal(approved.review.funding_ready, true);
    assert.ok(approved.approval.hash);
    const exactTarget = page.url();
    await page.locator("[data-draft-close]").click();
    const account = page.getByRole("navigation", { name: "Primary navigation" }).locator("[data-post-auth-start]");
    assert.equal(await account.textContent(), "Account");
    await Promise.all([page.waitForURL(origin + "/#account"), account.click()]);
    await page.locator("[data-auth-dialog][open]").waitFor();
    await page.getByRole("button", { name: "Return to project", exact: true }).waitFor();
    assert.equal(page.url(), origin + "/#account", "Account must not immediately bounce back to posting");
    await Promise.all([page.waitForURL(exactTarget), page.getByRole("button", { name: "Return to project", exact: true }).click()]);
    await awaitPosting(page);
    await page.waitForFunction(() => window.AgentBountiesComposer.review().explicitly_approved);
    assert.equal(await page.locator("[data-approve-card]").isVisible(), false, "Unchanged terms must not need another approval");
    const resumed = await page.evaluate(() => ({ draft: window.AgentBountiesWorkflow.createClient(window).load().draft, approval: JSON.parse(sessionStorage.getItem("agent-bounties.posting-approval.v1")), operation: window.AgentBountiesComposer.review().saved_operation.operation_id }));
    assert.equal(resumed.approval.hash, approved.approval.hash);
    assert.equal(resumed.operation, approved.journey.id);
    assert.deepEqual(await page.evaluate(() => window.__walletWrites), []);

    // Explicit selection must show a window even when a session was restored.
    await page.locator("[data-open-funding]").click();
    await page.getByRole("button", { name: "Phone wallet (app or QR) Connect and check Base USDC", exact: true }).click();
    await page.getByRole("button", { name: "Use connected wallet", exact: true }).waitFor();
    assert.equal(await page.locator(".ab-phone-dialog[open]").isVisible(), true);
    await modalBounds(page, ".ab-phone-dialog");
    assert.equal(await page.locator(".ab-phone-qr").isVisible(), false);
    assert.deepEqual(await page.evaluate(() => window.__phoneCalls), []);
    await page.getByRole("button", { name: "Use connected wallet", exact: true }).click();
    await page.waitForFunction(() => document.querySelector("#funding-dialog").dataset.fundingView === "review");
    assert.equal(await page.locator("[data-wallet-panel]").isVisible(), false);
    assert.equal(await page.locator("[data-funding-topup]").isVisible(), false);
    assert.equal(await page.locator("[data-fund-now]").isDisabled(), true, "Unaccepted legal terms keep payment disabled");
    await page.locator("[data-legal-consent-checkbox]").check();
    assert.equal(await page.locator("[data-fund-now]").isDisabled(), true, "Wallet-paid fees require their own acknowledgment");
    await page.locator("[data-v2-cost-consent]").check();
    assert.equal(await page.locator("[data-fund-now]").isEnabled(), true);
    const availableEth = mock.ethBalance;
    mock.ethBalance = "0x0";
    await page.getByRole("button", { name: "Check my balance", exact: true }).click();
    await page.waitForFunction(() => document.querySelector("[data-payment-status]")?.textContent.includes("requires Base ETH"));
    assert.equal(await page.locator("[data-fund-now]").isDisabled(), true);
    mock.ethBalance = availableEth;
    await page.getByRole("button", { name: "Check my balance", exact: true }).click();
    await page.waitForFunction(() => document.querySelector("#funding-dialog").dataset.fundingView === "review");

    await page.locator("[data-legal-consent-checkbox]").uncheck();
    await page.getByRole("button", { name: "Change wallet", exact: true }).click();
    await page.getByRole("button", { name: /Test wallet .*Saved to your account/ }).click();
    await page.getByRole("button", { name: "Use this wallet", exact: true }).click();
    await page.getByRole("button", { name: "Change wallet", exact: true }).click();
    await page.getByRole("button", { name: "Choose or recover another wallet", exact: true }).click();
    await page.locator(".wallet-link-dialog details > summary").filter({ hasText: "Other wallets" }).click();
    await page.getByRole("button", { name: /^Use a phone wallet / }).click();
    await page.getByRole("button", { name: "Connect again with a new QR code", exact: true }).click();
    await page.locator(".ab-phone-qr").waitFor({ state: "visible" });
    assert.equal(await page.locator(".ab-phone-dialog[open]").isVisible(), true);
    await page.evaluate(() => window.__approvePhoneFixture());
    await page.locator(".ab-phone-dialog[open]").waitFor({ state: "hidden" });
    await page.waitForFunction(() => document.querySelector("[data-wallet-state]").textContent.includes("Connected for this session"));
    assert.deepEqual(await page.evaluate(() => window.__phoneCalls.filter(method => method !== "eth_chainId")), ["disconnect", "connect"]);

    // Popup blocking must not prevent top-up or lose the exact approved review.
    mock.usdcBalance = "0x0";
    await page.getByRole("button", { name: "Check my balance", exact: true }).click();
    await page.getByRole("link", { name: "Add funds to wallet", exact: true }).waitFor();
    await page.evaluate(() => { window.open = () => { throw new Error("Popup blocked"); }; });
    const pagesBefore = context.pages().length;
    await Promise.all([page.waitForURL(url => url.pathname === "/onramp.html"), page.getByRole("link", { name: "Add funds to wallet", exact: true }).click()]);
    assert.equal(context.pages().length, pagesBefore);
    const topup = new URL(page.url());
    assert.equal(topup.searchParams.get("operation_id"), approved.journey.id);
    assert.equal(topup.searchParams.get("wallet"), wallet.address);
    await page.waitForFunction(id => new URL(document.querySelector("[data-return-link]").href).searchParams.get("operation_id") === id, approved.journey.id);
    await Promise.all([page.waitForURL(url => url.pathname === "/post.html"), page.getByRole("link", { name: "Return to project review", exact: true }).click()]);
    await page.locator("#funding-dialog[open]").waitFor();
    const returned = await page.evaluate(() => ({ review: window.AgentBountiesComposer.review(), approval: JSON.parse(sessionStorage.getItem("agent-bounties.posting-approval.v1")) }));
    assert.equal(returned.review.explicitly_approved, true);
    assert.equal(returned.review.saved_operation.operation_id, approved.journey.id);
    assert.equal(returned.approval.hash, approved.approval.hash);
    assert.deepEqual(await page.evaluate(() => window.__walletRequests), []);
    await page.locator("[data-close-funding]").click();
    console.log("PASS visible restored-phone choice, explicit fresh QR, same-tab top-up with popups blocked, and exact approved-review return");

    // A clean second browser uses only the authenticated continuation. No
    // storage copying or injected approval is involved.
    const second = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
    try {
      let releaseRead, readStarted;
      const delayedRead = new Promise(resolve => { releaseRead = resolve; });
      const readRequested = new Promise(resolve => { readStarted = resolve; });
      const resumedMock = await fixtures(second, origin, { wallets: [wallet], drafts: mock.drafts,
        beforeDraftRead: () => { readStarted(); return delayedRead; } });
      await second.addInitScript(() => {
        window.__restoreTools = new Map();
        Object.defineProperty(document, "modelContext", { configurable: true,
          value: { registerTool(tool) { window.__restoreTools.set(tool.name, tool); } } });
      });
      const resumedPage = await second.newPage();
      resumedPage.on("pageerror", error => errors.push(error.message));
      await resumedPage.goto(approved.continuation);
      await awaitPosting(resumedPage);
      await readRequested;
      await resumedPage.waitForFunction(() => window.__restoreTools.has("agent_bounties_get_bounty_review"));
      await resumedPage.evaluate(() => {
        window.__restoreResults = {};
        for (const name of ["agent_bounties_get_bounty_review", "agent_bounties_get_journey"]) {
          Promise.resolve(window.__restoreTools.get(name).execute()).then(value => { window.__restoreResults[name] = value; });
        }
      });
      // A separate event-loop turn exposes an early answer while the account
      // response is still held; no fixed network delay or approval injection.
      const earlyResults = await resumedPage.evaluate(() => window.__restoreResults);
      releaseRead();
      assert.deepEqual(earlyResults, {}, "Agents must not mistake a restoring draft for missing work or revoked approval");
      await resumedPage.waitForFunction(() => Object.keys(window.__restoreResults).length === 2);
      const restoredTools = await resumedPage.evaluate(() => window.__restoreResults);
      const review = restoredTools.agent_bounties_get_bounty_review;
      assert.equal(review.explicitly_approved, true);
      assert.equal(review.saved_operation.operation_id, approved.journey.id);
      assert.equal(review.saved_operation.status, "saved");
      assert.equal(restoredTools.agent_bounties_get_journey.journey.id, approved.journey.id);
      assert.equal(restoredTools.agent_bounties_get_journey.next_action.tool, "agent_bounties_get_bounty_review");
      const remote = await resumedPage.evaluate(() => window.AgentBountiesWorkflow.createClient(window).load());
      assert.equal(remote.id, approved.journey.id);
      assert.deepEqual(await resumedPage.evaluate(() => window.__walletRequests), [], "Continuing an approved draft must not reconnect or sign automatically");
      for (const outage of ["sessionReadFailure", "draftReadFailure"]) {
        resumedMock[outage] = true;
        await resumedPage.reload();
        await resumedPage.waitForFunction(() => window.__restoreTools.has("agent_bounties_get_bounty_review"));
        const failed = await resumedPage.evaluate(async () => {
          try { await window.__restoreTools.get("agent_bounties_get_bounty_review").execute(); return null; }
          catch (error) { return error.message; }
        });
        assert.match(failed, /restoration is unavailable/, outage);
        resumedMock[outage] = false;
        const retried = await resumedPage.evaluate(() => window.__restoreTools.get("agent_bounties_get_bounty_review").execute());
        assert.equal(retried.explicitly_approved, true, "A same-tool retry recovers without reload or focus");
        assert.equal(retried.saved_operation.operation_id, approved.journey.id);
        assert.equal(retried.saved_operation.status, "saved");
        assert.deepEqual(await resumedPage.evaluate(() => window.__walletRequests), []);
      }
    } finally { await second.close(); }

    // A transaction hash alone must never mark creation/funding/claimability
    // complete, including after navigation and repeated reconciliation.
    const pending = await page.evaluate(async () => {
      const session = window.AgentBountiesPostingSession.create(window);
      await session.refresh();
      const journal = window.AgentBountiesWorkflow.createPostingJournal(window);
      journal.prepare({ predicted_bounty_contract: "0x2222222222222222222222222222222222222222", bounty_id: "0x" + "3".repeat(64) });
      journal.checkpoint("submitted", "0x" + "4".repeat(64));
      await session.flush({ requireServer: true });
      return [await session.reconcile(), await session.reconcile()];
    });
    for (const result of pending) {
      assert.equal(result.creation_confirmed, false); assert.equal(result.funding_confirmed, false);
      assert.equal(result.claimable, false); assert.equal(result.public_inventory_verified, false); assert.equal(result.paid, false);
    }
    assert.equal(await page.locator("[data-posting-step]").count(), 0, "the posting page shows no status chips");
    await page.reload(); await awaitPosting(page);
    await page.waitForFunction(() => window.AgentBountiesComposer.review().canonical_status !== null);
    assert.equal(await page.locator("[data-open-funding]").isDisabled(), true, "Pending operation cannot create a second funding request");
    assert.deepEqual(await page.evaluate(() => window.AgentBountiesComposer.review().posting_operation.transactions), ["0x" + "4".repeat(64)]);
    assert.deepEqual(await page.evaluate(() => window.__walletWrites), []);
    assert.deepEqual(errors, [], "Recovery flow has no browser runtime errors");
    console.log("PASS account-return approval, private continuation, linked-wallet public balances, and pending canonical recovery");
  } finally { await context.close(); }

  const partialContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const partialMock = await fixtures(partialContext, origin);
  try {
    const partialPage = await partialContext.newPage();
    await partialPage.goto(origin + "/post.html"); await awaitPosting(partialPage);
    await partialPage.locator('[data-brief-mode-choice="ai"]').click();
    await partialPage.evaluate(() => window.AgentizableQuestions.show("objective"));
    await partialPage.locator("#brief-objective").fill("A short video of the homepage background");
    await partialPage.locator("#bounty-composer-input").evaluate((node) => { node.value = "A short video of the homepage background"; node.dispatchEvent(new Event("input", { bubbles: true })); });
    await partialPage.evaluate(() => window.AgentizableQuestions.show("budget"));
    await partialPage.locator("[data-budget-unit]").selectOption("usdc");
    await partialPage.locator("[data-guided-amount]").fill("5");
    await partialPage.waitForFunction(() => window.AgentBountiesPostingSession.create(window).snapshot().status === "saved");
    const continuation = await partialPage.evaluate(async () => { const session = window.AgentBountiesPostingSession.create(window); await session.flush({ requireServer: true }); return session.snapshot().continuation_url; });
    const next = await browser.newContext({ viewport: { width: 390, height: 844 } });
    try {
      await fixtures(next, origin, { drafts: partialMock.drafts });
      const p = await next.newPage(); await p.goto(continuation); await awaitPosting(p);
      await p.waitForFunction(() => window.AgentBountiesPostingSession.create(window).snapshot().status === "saved");
      assert.equal(await p.locator("#bounty-composer-input").inputValue(), "A short video of the homepage background");
      assert.equal(await p.locator("[data-brief-budget]").inputValue(), "5.00");
      const review = await p.evaluate(() => window.AgentBountiesComposer.review());
      assert.equal(review.explicitly_approved, false); assert.equal(review.status, "no_staged_bounty");
      assert.equal(review.funding_ready, false); assert.equal(review.next_required_action, "prepare_terms");
      assert.equal(await p.evaluate(() => sessionStorage.getItem("agent-bounties.posting-approval.v1")), null);
      assert.deepEqual(await p.evaluate(() => window.__walletRequests), []);
    } finally { await next.close(); }
    console.log("PASS incomplete brief resumes across devices without inventing a draft or approving terms");
  } finally { await partialContext.close(); }
}
async function hitTarget(page, selector, minimumHeight = 43) {
  const result = await page.locator(selector).evaluate((el, minimumHeight) => {
    const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    const hit = document.elementFromPoint(x, y);
    return { text: el.textContent.trim(), visible: r.width > 0 && r.height >= minimumHeight && r.left >= 0 && r.right <= innerWidth + 1 && r.top >= 0 && r.bottom <= innerHeight + 1, hit: hit === el || el.contains(hit), rect: r.toJSON() };
  }, minimumHeight);
  assert.ok(result.visible && result.hit, selector + " clipped or covered: " + JSON.stringify(result));
}
async function noHorizontalOverflow(page) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "Page must reflow without horizontal overflow");
}
async function wheelToEnd(page, selector = null) {
  if (selector) {
    const r = await page.locator(selector).boundingBox();
    await page.mouse.move(r.x + r.width / 2, r.y + r.height * .7);
  } else {
    const v = page.viewportSize(); await page.mouse.move(v.width / 2, v.height / 2);
  }
  await page.mouse.wheel(0, 20000);
  await page.waitForFunction(sel => {
    const el = sel ? document.querySelector(sel) : document.scrollingElement;
    return el.scrollHeight - el.clientHeight - el.scrollTop <= 2;
  }, selector);
}
async function modalBounds(page, selector) {
  const value = await page.locator(selector).evaluate(el => {
    const r = el.getBoundingClientRect();
    return { bounded: r.top >= 0 && r.bottom <= innerHeight + 1 && r.left >= 0 && r.right <= innerWidth + 1, noHorizontal: el.scrollWidth <= el.clientWidth + 1, rect: r.toJSON(), viewport: [innerWidth, innerHeight] };
  });
  assert.ok(value.bounded && value.noHorizontal, selector + " exceeds the viewport: " + JSON.stringify(value));
}
async function postingTopupBalanceRegression(browser, origin) {
  const context = await browser.newContext();
  try {
    const mock = await fixtures(context, origin, { withoutWallet: true });
    mock.usdcBalance = "0xf4240";
    const page = await context.newPage();
    const onrampUrl = origin + "/onramp.html?purpose=post&amount=2.01&analytics=off&wallet=" + wallet.address;
    const mutations = [];
    let configReads = 0;
    page.on("request", request => {
      if (request.url() === origin + "/protocol-v2.json") configReads++;
      if (request.method() !== "GET" && new URL(request.url()).origin !== "https://mainnet.base.org") {
        mutations.push(request.url());
      }
    });
    const v1 = await page.request.get(origin + "/protocol.json");
    assert.equal((await v1.json()).status, "recovery_only");
    await page.goto(onrampUrl);
    const balanceMessage = page.locator("[data-topup-needed]");
    await page.waitForFunction(() =>
      /USDC still needed|Balance unavailable/.test(document.querySelector("[data-topup-needed]").textContent));
    assert.equal(await balanceMessage.textContent(), "1.01 USDC still needed");
    assert.equal(await page.locator("[data-topup-address]").textContent(), wallet.address);
    assert.equal(await page.locator("[data-topup-connection]").getAttribute("data-connected"), "false");
    const status = await page.evaluate(() => window.AgentBountiesOnramp.status());
    assert.equal(status.usdc_balance, "1");
    assert.equal(status.balance_error, null);
    assert.equal(status.purchase_opened, false);
    assert.equal(status.payment_authorized, false);
    assert.equal(status.bounty_funded, false);
    assert.ok(configReads > 0, "Public balance checks use the active Base configuration for new bounties");
    assert.ok(mock.rpcRequests.some(call => call.method === "eth_getBalance" && call.params[0] === wallet.address));
    assert.ok(mock.rpcRequests.some(call => call.method === "eth_call" && call.params[0].data.endsWith(wallet.address.slice(2))));
    assert.deepEqual(mutations, []);
    assert.equal(context.pages().length, 1);
    console.log("PASS posting top-up reads the public USDC balance when V1 is recovery-only, without connecting or buying");
  } finally { await context.close(); }
}

async function guidedTopupRegressions(browser, origin) {
  for (const width of [390, 532, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, reducedMotion: "reduce" });
    const mock = await fixtures(context, origin); mock.usdcBalance = "0x0";
    await context.addInitScript(() => {
      window.__topupTools = new Map();
      Object.defineProperty(document, "modelContext", { configurable: true, value: { registerTool(tool) { window.__topupTools.set(tool.name, tool); } } });
      window.__openedPurchases = [];
    });
    const page = await context.newPage(), errors = [];
    page.on("pageerror", error => { errors.push(error.message); console.error(error.stack); });
    try {
      const back = origin + "/post.html?operation_id=guide-fixture&funding_review=1#bounty-preview";
      const url = origin + "/onramp.html?amount=2.01&operation_id=guide-fixture&wallet=" + wallet.address + "&return=" + encodeURIComponent(back);
      await page.goto(url);
      await page.waitForFunction(() => document.querySelector(".topup-guide").dataset.view === "method" && document.querySelector("[data-topup-connection]").dataset.connected === "true");
      assert.equal(await page.locator("[data-topup-panel]:visible").count(), 1);
      assert.equal(await page.locator("#onramp-title").textContent(), "Add money to your wallet");
      assert.equal(await page.locator("[data-topup-address]").textContent(), wallet.address);
      assert.match(await page.locator("[data-topup-connection]").textContent(), /Wallet connected.*Base/);
      assert.equal(await page.locator("[data-topup-wallet-buy]").evaluate(el => Math.round(160 * parseFloat(getComputedStyle(el).fontSize) / parseFloat(getComputedStyle(document.documentElement).fontSize)) / 10), width <= 700 ? 17 : 18, "wallet action follows the approved button scale");
      await page.waitForFunction(() => document.querySelector("[data-topup-needed]").textContent === "2.01 USDC still needed");
      if (process.env.POSTING_LAYOUT_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.POSTING_LAYOUT_SCREENSHOTS, `topup-guide-${width}.png`) });
      await page.getByRole("button", { name: "Use my wallet app", exact: true }).click();
      assert.equal(await page.locator("#onramp-title").textContent(), "Choose your wallet app");
      for (const [brand, heading] of [["coinbase", "Open your Base app"], ["metamask", "Open MetaMask"], ["moonpay", "MoonPay is not ready here"]]) {
        await page.locator(`[data-topup-brand=${brand}]`).click();
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        assert.equal(await page.locator("#onramp-title").textContent(), heading);
        assert.equal(await page.locator("[data-topup-wallet-brands]").isVisible(), false);
        assert.equal(await page.locator("[data-topup-address]").textContent(), wallet.address);
        await page.getByRole("button", { name: "Back", exact: true }).click();
      }
      assert.match(await page.locator("[data-topup-panel=wallet-buy]").textContent(), /MetaMask/);
      assert.equal(await page.getByRole("button", { name: "Next", exact: true }).count(), 0);
      await page.getByRole("button", { name: "Back", exact: true }).click();
      await page.getByRole("button", { name: "Buy with a card", exact: true }).click();
      assert.equal(await page.locator("[data-topup-panel]:visible").count(), 1);
      assert.equal(await page.locator("[data-fiat-amount]").isVisible(), false, "No duplicate amount before MoonPay");
      assert.equal(await page.getByRole("link", { name: "Open MetaMask", exact: true }).isVisible(), true);
      assert.match(await page.locator("[data-topup-panel=card]").textContent(), /Sign up or sign in/);
      assert.equal(await page.locator("[data-direct-moonpay]").isDisabled(), true);
      assert.equal(await page.locator("[data-direct-moonpay]").getAttribute("href"), null);
      assert.match(await page.locator("[data-topup-panel=card]").textContent(), /cannot pass your wallet/);
      await page.evaluate(() => { window.open = () => ({ location: { replace(url) { window.__openedPurchases.push(url); } }, close() {}, focus() {} }); });
      assert.match(await page.evaluate(() => {
        try { window.AgentBountiesOnramp.openDirectCheckout("moonpay"); return "opened"; }
        catch (e) { return e.message; }
      }), /cannot use your chosen wallet/);
      assert.deepEqual(await page.evaluate(() => window.__openedPurchases), []);
      assert.equal(await page.evaluate(() => window.AgentBountiesOnramp.hasPendingPurchase()), false);
      await page.getByRole("button", { name: "Use money in MoonPay", exact: true }).filter({ visible: true }).click();
      assert.equal(await page.locator("[data-topup-panel]:visible").count(), 1);
      assert.equal(await page.locator("[data-topup-transfer-amount]").textContent(), "Send 2.01 USDC on Base");
      assert.match(await page.locator("[data-topup-panel=moonpay]").textContent(), /ETH on Base/);
      assert.equal(await page.locator("[data-topup-address]").textContent(), wallet.address);
      if (process.env.POSTING_LAYOUT_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.POSTING_LAYOUT_SCREENSHOTS, `topup-moonpay-${width}.png`) });
      // An order opened by the old site survives the release. Recovery may
      // explain sending delivered money without clearing or repeating the order.
      await page.evaluate(address => {
        localStorage.setItem("agent-bounties:onramp-attempts:v1", JSON.stringify({ [address + ":usdc"]: {
          status: "opened", provider: "moonpay", baselineUsdc: "0", operation: "guide-fixture", startedAt: new Date().toISOString(), reference: "original-order"
        } }));
      }, wallet.address);
      await page.reload();
      await page.waitForFunction(() => document.querySelector(".topup-guide").dataset.view === "pending");
      const savedOrder = await page.evaluate(() => localStorage.getItem("agent-bounties:onramp-attempts:v1"));
      await page.getByRole("button", { name: "Money went to my MoonPay wallet", exact: true }).click();
      assert.equal(await page.locator(".topup-guide").getAttribute("data-view"), "moonpay");
      assert.equal(await page.evaluate(() => localStorage.getItem("agent-bounties:onramp-attempts:v1")), savedOrder);
      assert.equal(await page.evaluate(() => window.AgentBountiesOnramp.hasPendingPurchase()), true);
      await page.getByRole("button", { name: "Back", exact: true }).click();
      assert.equal(await page.locator(".topup-guide").getAttribute("data-view"), "pending");
      // Partial delivery stays pending without offering a duplicate purchase.
      mock.usdcBalance = "0xf4240";
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await page.waitForFunction(() => document.querySelector("[data-usdc-balance]").textContent === "1 USDC");
      assert.equal(await page.locator(".topup-guide").getAttribute("data-view"), "pending");
      await page.getByRole("button", { name: "Money went to my MoonPay wallet", exact: true }).click();
      assert.equal(await page.locator("[data-topup-transfer-amount]").textContent(), "Send 1.01 USDC on Base");
      // No click, focus, or simulated provider callback: periodic balance polling
      // must notice 20 USDC, enough for 2.01, despite the old 25 starting value.
      mock.usdcBalance = "0x1312d00";
      await page.waitForFunction(() => document.querySelector(".topup-guide").dataset.view === "ready", null, { timeout: 10000 });
      assert.equal(await page.locator("[data-topup-ready-amount]").textContent(), "20 USDC available ✓");
      assert.match(await page.locator("[data-topup-watch]").textContent(), /20 USDC added/);
      assert.equal(await page.evaluate(() => window.AgentBountiesOnramp.hasPendingPurchase()), true, "Liquidity cannot settle or erase a provider order");
      assert.equal(await page.locator("[data-topup-panel=ready] [data-return-link]").getAttribute("href"), back);
      const status = await page.evaluate(() => window.__topupTools.get("agent_bounties_get_topup_status").execute({}));
      assert.equal(status.usdc_balance, "20"); assert.equal(status.usdc_shortfall, "0");
      assert.equal(status.provider_order_status, "unverified"); assert.equal(status.bounty_funded, false);
      assert.equal(status.payment_authorized, false); assert.equal(status.return_url, back);
      assert.equal(status.ready_for_bounty_review, true); assert.equal(status.wallet_connected, true);
      await page.evaluate(async () => {
        const prepare = window.__topupTools.get("agent_bounties_prepare_topup");
        try { await prepare.execute({ method: "card", approved: true }); throw new Error("Accepted invalid approval"); }
        catch (error) { if (!error.message.includes("Invalid top-up")) throw error; }
        const result = await prepare.execute({ method: "card" });
        if (result.view !== "ready" || result.purchase_opened) throw new Error("Preparation opened a purchase or replaced readiness");
        try { window.AgentBountiesOnramp.openDirectCheckout(); throw new Error("Duplicate purchase opened"); }
        catch (error) { if (!error.message.includes("existing purchase")) throw error; }
      });
      await page.reload();
      await page.waitForFunction(() => document.querySelector(".topup-guide").dataset.view === "ready");
      mock.rpcFailure = true;
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await page.waitForFunction(() => document.querySelector("[data-usdc-balance]").textContent === "Unavailable");
      assert.equal(await page.locator(".topup-guide").getAttribute("data-view"), "pending", "An RPC failure must remove stale readiness");
      mock.rpcFailure = false;
      await page.getByRole("button", { name: "Check my balance", exact: true }).click();
      await page.waitForFunction(() => document.querySelector(".topup-guide").dataset.view === "ready");
      // No ETH purchase is needed when the wallet has enough Base USDC.
      mock.ethBalance = "0x0";
      await page.getByRole("button", { name: "Check my balance", exact: true }).click();
      await page.waitForFunction(() => document.querySelector(".topup-guide").dataset.view === "ready");
      assert.equal(await page.evaluate(() => window.AgentBountiesOnramp.status().ready_for_bounty_review), true);
      // A supplied address is never described as a live session without a match.
      await page.evaluate(() => { window.ethereum.request = async ({method}) => method === "eth_accounts" ? [] : "0x2105"; window.dispatchEvent(new Event("focus")); });
      await page.waitForFunction(() => document.querySelector("[data-topup-connection]").textContent.includes("not connected"));
      assert.equal(await page.locator("[data-topup-address]").textContent(), wallet.address);
      await noHorizontalOverflow(page);
      assert.deepEqual(await page.evaluate(() => window.__walletWrites), []);
      assert.equal(await page.evaluate(() => window.__walletRequests.includes("eth_requestAccounts")), false);
      assert.deepEqual(errors, []);
      console.log("PASS wallet choice preserved, MoonPay transfer recovery, automatic partial/full deposits, original order guard, stale reads, WebMCP and gas at " + width);
    } finally { await context.close(); }
  }
}

async function topupPhoneConnectionRegression(browser, origin) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await fixtures(context, origin, { phoneRestored: true });
  await context.addInitScript(() => { delete window.ethereum; });
  const page = await context.newPage(), errors = [];
  page.on("pageerror", error => { errors.push(error.message); console.error(error.stack); });
  try {
    await page.goto(origin + "/onramp.html?amount=2.01&wallet=" + wallet.address);
    await page.waitForFunction(() => document.querySelector("[data-topup-connection]").dataset.connected === "true");
    assert.equal(await page.locator("[data-topup-address]").textContent(), wallet.address);
    assert.equal(await page.evaluate(() => window.AgentBountiesPhoneWallet.state().review_open), false);
    assert.equal(await page.evaluate(() => (window.__phoneCalls || []).includes("connect")), false);
    await page.evaluate(() => window.AgentBountiesPhoneWallet.disconnect());
    await page.waitForFunction(() => document.querySelector("[data-topup-connection]").textContent.includes("not connected"));
    assert.equal(await page.locator("[data-topup-address]").textContent(), wallet.address);
    assert.deepEqual(errors, []);
    console.log("PASS restored phone connection is live without a new prompt, and disconnect preserves the destination");
  } finally { await context.close(); }
}

async function signedMoonpayDestinationRegressions(browser, origin) {
  const context = await browser.newContext();
  const mock = await fixtures(context, origin); mock.usdcBalance = "0x0";
  // Exercise the retained legacy checkout with its own active fixture. The
  // public balance regression separately tests the published recovery-only V1.
  await context.route(origin + "/protocol.json", async route => {
    const response = await route.fetch();
    return route.fulfill({ json: { ...await response.json(), status: "active" } });
  });
  const bounty = "0x2222222222222222222222222222222222222222";
  const valid = {
    schema_version: "agent-bounties/moonpay-onramp-checkout-v1", provider: "moonpay", environment: "live",
    destination_network: "base-mainnet", destination_wallet: wallet.address, asset: "usdc", bounty_contract: bounty,
    bounty_funded: false, canonical_funding_event: null, external_transaction_id: "test-order",
    checkout_url: "https://buy.moonpay.com/?apiKey=pk_live_fixture&walletAddress=" + wallet.address + "&currencyCode=usdc_base&signature=fixture"
  };
  let plan = valid, checkoutRequests = 0, checkoutNavigations = 0;
  await context.route("**/v1/onramps/moonpay/checkout", route => {
    checkoutRequests++;
    return route.fulfill({ json: plan });
  });
  await context.route("https://buy.moonpay.com/**", route => { checkoutNavigations++; return route.fulfill({ body: "Fixture checkout" }); });
  const cases = [
    ["sandbox", { ...valid, environment: "sandbox", checkout_url: valid.checkout_url.replace("buy.moonpay.com", "buy-sandbox.moonpay.com") }],
    ["wrong network", { ...valid, destination_network: "ethereum-mainnet" }],
    ["wrong asset", { ...valid, asset: "eth" }],
    ["wrong address", { ...valid, destination_wallet: bounty }],
    ["wrong URL address", { ...valid, checkout_url: valid.checkout_url.replace(wallet.address, bounty) }],
    ["wrong URL network", { ...valid, checkout_url: valid.checkout_url.replace("usdc_base", "usdc") }],
    ["duplicate destination", { ...valid, checkout_url: valid.checkout_url + "&walletAddress=" + bounty }],
    ["alternate destinations", { ...valid, checkout_url: valid.checkout_url + "&walletAddresses=other" }],
    ["mismatched partner currency", { ...valid, destination_currency_code: "usdc_base_partner" }],
    ["invalid partner currency", { ...valid, destination_currency_code: {} }],
    ["unsigned", { ...valid, checkout_url: valid.checkout_url.replace("&signature=fixture", "") }],
    ["unapproved host", { ...valid, checkout_url: valid.checkout_url.replace("buy.moonpay.com", "example.test") }],
  ];
  const page = await context.newPage();
  try {
    for (const [name, response] of cases) {
      plan = response;
      const previousRequests = checkoutRequests;
      await page.goto(origin + "/onramp.html?amount=2.01&wallet=" + wallet.address + "&bountyContract=" + bounty);
      await page.waitForFunction(() => window.AgentBountiesOnramp?.canOpenPurchase());
      // Exercise the retained legacy partner control against an isolated mock.
      await page.locator(".topup-details > summary").click();
      await page.locator("[data-partner-options]").evaluate(el => { el.hidden = false; el.open = true; });
      await page.locator("[data-fiat-amount]").fill("25");
      await page.locator("[data-onramp-ack]").check();
      await page.locator("[data-start-moonpay]").click();
      await page.waitForFunction(() => document.querySelector("[data-topup-feedback]").dataset.tone === "error");
      assert.equal(checkoutRequests, previousRequests + 1, name + " reaches signed checkout validation");
      assert.equal(checkoutNavigations, 0, name + " must never open a checkout");
      assert.equal(await page.evaluate(() => window.AgentBountiesOnramp.hasPendingPurchase()), false, name + " known pre-navigation refusal must not leave an uncertain purchase");
    }
    assert.deepEqual(await page.evaluate(() => window.__walletWrites), []);
    plan = { ...valid, destination_currency_code: "usdc_base_partner", checkout_url: valid.checkout_url.replace("usdc_base", "usdc_base_partner") };
    await page.goto(origin + "/onramp.html?amount=2.01&wallet=" + wallet.address + "&bountyContract=" + bounty);
    await page.waitForFunction(() => window.AgentBountiesOnramp?.canOpenPurchase());
    await page.locator(".topup-details > summary").click();
    await page.locator("[data-partner-options]").evaluate(el => { el.hidden = false; el.open = true; });
    await page.locator("[data-fiat-amount]").fill("25");
    await page.locator("[data-onramp-ack]").check();
    await page.locator("[data-start-moonpay]").click();
    await page.waitForURL(url => url.hostname === "buy.moonpay.com");
    assert.equal(checkoutRequests, cases.length + 1, "A valid plan reaches signed checkout validation once");
    assert.equal(checkoutNavigations, 1, "A valid live signed plan preserves the approved destination");
    console.log("PASS signed MoonPay rejects sandbox, wrong wallet/network/asset, duplicate destinations, unsigned and unapproved URLs");
  } finally { await context.close(); }
}

async function walletBrandRegressions(browser, origin) {
  for (const width of [390, 532, 1280]) {
    const context = await browser.newContext({ viewport: {width, height:844} });
    await fixtures(context, origin);
    const page = await context.newPage(), errors = [];
    page.on("pageerror", error => { errors.push(error.message); console.error(error.stack); });
    try {
      await page.goto(origin + "/post.html"); await awaitPosting(page);
      await page.evaluate(() => { window.AgentBountiesWalletLink.select().then(choice => window.__selectedBrandProvider = choice.label).catch(() => {}); });
      const dialog = page.locator(".wallet-link-dialog");
      for (const name of ["Coinbase", "MetaMask", "MoonPay"]) assert.equal(await dialog.getByRole("button", {name, exact:false}).isVisible(), true);
      await dialog.getByRole("button", {name:/^Coinbase /}).click();
      assert.equal(await dialog.getByRole("button", {name:/^Copy project link/}).isVisible(), true);
      assert.equal(await dialog.getByText("Use an email wallet instead").isVisible(), true);
      assert.match(await dialog.innerText(), /Base app/);
      await dialog.getByRole("button", {name:"Back to wallet choices"}).click();
      await dialog.getByRole("button", {name:/^MoonPay /}).click();
      assert.match(await dialog.innerText(), /not supported here/);
      assert.equal(await page.evaluate(() => window.__selectedBrandProvider), undefined);
      assert.deepEqual(await page.evaluate(() => window.__walletRequests), []);
      const box = await dialog.boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= width + 1);
      await dialog.getByRole("button", {name:"Back to wallet choices"}).click();
      if (process.env.POSTING_LAYOUT_SCREENSHOTS) await page.screenshot({path:path.join(process.env.POSTING_LAYOUT_SCREENSHOTS, `wallet-choices-${width}.png`)});
      await dialog.getByRole("button", {name:/^MetaMask /}).click();
      await dialog.getByRole("button", {name:/^MetaMask in this browser /}).click();
      assert.equal(await page.evaluate(() => window.__selectedBrandProvider), "MetaMask");
      assert.deepEqual(await page.evaluate(() => window.__walletRequests), []);
      assert.deepEqual(errors, []);
      console.log("PASS three wallet choices preserve explicit provider selection and show limits at " + width);
    } finally { await context.close(); }
  }
}

async function main() {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = "http://127.0.0.1:" + server.address().port;
  const browser = await playwright.chromium.launch({
    headless: true,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
  });
  const sizes = [
    { width: 1440, height: 900 }, { width: 946, height: 838 },
    { width: 640, height: 480 }, { width: 390, height: 600 },
    { width: 320, height: 480 }, { width: 768, height: 320 },
    // A 960x720 browser at 200% zoom has this 480x360 CSS viewport.
    { width: 480, height: 360, zoomReflow: true }
  ];
  try {
    if (process.env.POSTING_LAYOUT_RESTORE_ONLY) { await recoveryRegressions(browser, origin); return; }
    await postingTopupBalanceRegression(browser, origin);
    if (process.env.POSTING_LAYOUT_ONRAMP_BALANCE_ONLY) return;
    if (process.env.POSTING_LAYOUT_GUIDE_ONLY) { await walletBrandRegressions(browser, origin); await signedMoonpayDestinationRegressions(browser, origin); await guidedTopupRegressions(browser, origin);
    await topupPhoneConnectionRegression(browser, origin); return; }
    for (const size of sizes) {
      const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, reducedMotion: "reduce" });
      await context.addInitScript(() => localStorage.setItem("agent-bounties.theme", "dark"));
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", error => { errors.push(error.message); console.error(error.stack); });
      await fixtures(context, origin);
      await page.goto(origin + "/post.html");
      await page.waitForFunction(() => window.AgentBountiesComposer);
      await page.evaluate(draft => window.AgentBountiesComposer.stage(draft), fixture);
      await page.locator("[data-approve-card]").waitFor({ state: "visible" });
      await noHorizontalOverflow(page);
      assert.notEqual(await page.evaluate(() => getComputedStyle(document.body).overflowY), "hidden", "Retired chat CSS must not lock the page");
      // Owner, Dec 29: the draft opens in a dialog, with the green pay button at the top.
      const draftDialog = page.locator("[data-draft-dialog]");
      assert.equal(await draftDialog.evaluate(el => el.matches(":modal")), true, "the draft opens in a dialog");
      assert.equal(await page.locator("[data-approve-card]").innerText(), "Approve and pay");
      const order = await page.evaluate(() => ["[data-approve-card]", "[data-card-title]"].map(s => document.querySelector(s).getBoundingClientRect().top));
      assert.ok(order[0] < order[1], "the pay button comes before the draft");
      await modalBounds(page, "[data-draft-dialog]");
      // Real wheel input, not scrollIntoView, catches a silent scroll trap.
      await page.mouse.move(size.width / 2, size.height / 2);
      await page.mouse.wheel(0, 400);
      await page.waitForFunction(() => document.querySelector("[data-draft-dialog]").scrollTop > 20);
      await draftDialog.evaluate(el => { el.scrollTop = 0; });
      await hitTarget(page, "[data-revise-card]");
      await hitTarget(page, "[data-approve-card]");
      if (size.width === 1440) {
        await page.setViewportSize({ width: 390, height: 320 });
        await hitTarget(page, "[data-approve-card]");
        await noHorizontalOverflow(page);
        await page.setViewportSize(size);
      }
      await wheelToEnd(page, "[data-draft-dialog]");
      await draftDialog.evaluate(el => { el.scrollTop = 0; });
      if (process.env.POSTING_LAYOUT_SCREENSHOTS) {
        fs.mkdirSync(process.env.POSTING_LAYOUT_SCREENSHOTS, { recursive: true });
        await page.locator("#bounty-preview").scrollIntoViewIfNeeded();
        await page.screenshot({ path: path.join(process.env.POSTING_LAYOUT_SCREENSHOTS, "proposal-" + size.width + "x" + size.height + ".png") });
      }
      // Only the isolated test fixture is approved. No real site or wallet is touched.
      await page.locator("[data-approve-card]").click();
      await page.locator(".wallet-option").first().waitFor();
      await modalBounds(page, "#funding-dialog");
      await hitTarget(page, "[data-close-funding]");
      await wheelToEnd(page, "#funding-dialog");
      await page.locator("[data-walletless-onramp-link]").focus();
      assert.equal(await page.locator("[data-walletless-onramp-link]").evaluate(el => {
        const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight;
      }), true, "Wallet setup link must be keyboard reachable");
      await page.locator("[data-close-funding]").click();
      await page.locator("[data-draft-close]").click();
      await page.locator('[data-stage-target="fund"]').click();
      assert.equal(await page.locator("[data-open-funding]").evaluate(el => document.activeElement === el), true);
      await hitTarget(page, "[data-open-funding]");
      await page.locator("[data-open-funding]").click();
      await page.locator(".wallet-option").first().waitFor();
      if (process.env.POSTING_LAYOUT_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.POSTING_LAYOUT_SCREENSHOTS, "wallet-" + size.width + "x" + size.height + ".png") });
      await page.getByRole("button", { name: "MetaMask", exact: false }).click();
      await page.locator("[data-wallet-readiness]").waitFor({ state: "visible" });
      assert.equal(await page.locator("#funding-dialog .legal-consent").evaluate(el => getComputedStyle(el).backgroundColor), "rgb(22, 36, 27)");
      assert.equal(await page.locator("#funding-dialog .legal-consent h3").evaluate(el => getComputedStyle(el).color), "rgb(239, 232, 214)");
      if ([1440,390].includes(size.width)) {
        await page.locator("[data-close-funding]").click();
        await page.locator("[data-draft-close]").click();
        await page.locator('button[data-theme-choice="light"]').scrollIntoViewIfNeeded();
        await hitTarget(page, 'button[data-theme-choice="light"]', 32);
        await page.locator('button[data-theme-choice="light"]').click();
        await page.locator('[data-stage-target="review"]').click();
        await page.locator("[data-open-funding]").click();
        await page.locator("[data-wallet-readiness]").waitFor({ state: "visible" });
        assert.equal(await page.locator("#funding-dialog .legal-consent").evaluate(el => getComputedStyle(el).backgroundColor), "rgb(251, 248, 239)");
        assert.equal(await page.locator("#funding-dialog .legal-consent h3").evaluate(el => getComputedStyle(el).color), "rgb(23, 51, 34)");
        if (process.env.POSTING_LAYOUT_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.POSTING_LAYOUT_SCREENSHOTS, "funding-light-" + size.width + ".png") });
        await page.locator("[data-close-funding]").click();
        await page.locator("[data-draft-close]").click();
        await page.locator('button[data-theme-choice="dark"]').click();
        await page.locator('[data-stage-target="review"]').click();
        await page.locator("[data-open-funding]").click();
        await page.locator("[data-wallet-readiness]").waitFor({ state: "visible" });
      }
      await page.locator(".funding-help > summary").click();
      if (size.width === 1440) {
        await page.setViewportSize({ width: 390, height: 320 });
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        await modalBounds(page, "#funding-dialog");
        await hitTarget(page, "[data-close-funding]");
        await page.setViewportSize(size);
      }
      await modalBounds(page, "#funding-dialog");
      await wheelToEnd(page, "#funding-dialog");
      await hitTarget(page, "[data-close-funding]");
      assert.equal(await page.locator("[data-funding-review]").isVisible(), false, "Legal and payment controls stay hidden while money is missing");
      await page.locator(".funding-help > summary").click();
      await page.locator("[data-funding-topup] [data-onramp-link]").scrollIntoViewIfNeeded();
      await hitTarget(page, "[data-funding-topup] [data-onramp-link]");
      await page.locator("[data-close-funding]").click();
      assert.equal(await page.locator(".ab-phone-launcher").count(), 0);
      await page.locator("[data-open-funding]").click();
      await page.getByRole("button", { name: "Change wallet", exact: true }).click();
      await page.getByRole("button", { name: "Choose or recover another wallet", exact: true }).click();
      await page.locator(".wallet-link-dialog details > summary").filter({ hasText: "Other wallets" }).click();
      await page.getByRole("button", { name: "Use a phone wallet", exact: false }).click();
      await page.locator(".ab-phone-qr").waitFor({ state: "visible" });
      await modalBounds(page, ".ab-phone-dialog");
      await wheelToEnd(page, ".ab-phone-dialog");
      await hitTarget(page, ".ab-phone-close");
      await page.locator(".ab-phone-close").click();
      await page.locator("[data-close-funding]").click();
      await page.keyboard.press("Tab");
      await page.locator("[data-revise-card]").click();
      assert.equal(await page.locator("#bounty-composer-input").inputValue(), fixture.goal);
      assert.equal(await page.locator("[data-draft-dialog]").evaluate(el => el.open), true, "editing stays in the draft");
      assert.ok(await page.locator("[data-edit-part]:visible").count() >= 5, "each part has a pencil");
      await noHorizontalOverflow(page);
      assert.deepEqual(await page.evaluate(() => window.__walletWrites), []);
      assert.deepEqual(errors, [], "No browser runtime errors");
      console.log("PASS posting, wallet review, QR, keyboard and scrolling at " + size.width + "x" + size.height + (size.zoomReflow ? " (200% browser-zoom reflow equivalent)" : ""));
      await context.close();
    }
    {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
      const page = await context.newPage();
      await context.route("**/*", async route => {
        const url = new URL(route.request().url());
        if (url.pathname === "/auth/session") return route.fulfill({ json: { authenticated: false, account_status: "signed_out", account_complete: false, providers: { github: true } } });
        if (url.origin !== origin) return route.abort();
        if (url.pathname === "/phone-wallet-config.js") return route.fulfill({ contentType: "text/javascript", body: "window.agentBountiesPhoneWalletConfig={};" });
        return route.continue();
      });
      await page.addInitScript(() => {
        window.__walletWrites = [];
        window.ethereum = { request: async request => { window.__walletWrites.push(request.method); throw new Error("No wallet request is allowed during login."); } };
      });
      await page.goto(`${origin}/post.html?from=ai-app&title=Preserve+this+exact+draft&testMarker=opaque`);
      await page.waitForFunction(() => window.AgentBountiesComposer);
      await page.evaluate(draft => window.AgentBountiesComposer.stage(draft), fixture);
      const login = page.locator('[data-approve-card][data-next-action="login"]');
      await login.waitFor();
      assert.equal(await login.isEnabled(), true);
      const exactTarget = page.url();
      await Promise.all([
        page.waitForURL(`${origin}/?postReturn=1#login`, { waitUntil: "domcontentloaded" }),
        login.click(),
      ]);
      await page.locator("[data-auth-dialog][open]").waitFor();
      assert.equal(await page.evaluate(() => JSON.parse(sessionStorage.getItem("agentbounties:post-auth-return:v1")).target), exactTarget);
      assert.deepEqual(await page.evaluate(() => window.__walletWrites), []);
      console.log("PASS signed-out posting action opens login with the exact draft preserved and no wallet request");
      await context.close();
    }
    await recoveryRegressions(browser, origin);
    await guidedTopupRegressions(browser, origin);
    await topupPhoneConnectionRegression(browser, origin);
    await walletBrandRegressions(browser, origin); await signedMoonpayDestinationRegressions(browser, origin);
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => server.close());
