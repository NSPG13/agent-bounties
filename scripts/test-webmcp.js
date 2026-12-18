"use strict";
require("./test-creator-review.js");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { webcrypto } = require("node:crypto");
const flow = require("../site/marketplace-workflow.js");
test("browser and remote MCP publish the same posting choices", () => {
  assert.deepEqual(flow.POSTING_OPTIONS, JSON.parse(fs.readFileSync(require.resolve("../site/posting-options.json"), "utf8")));
});
const market = require("../site/marketplace.js");
const { validateCalls, validateSubmission, recoveryStatus, verifierReviewState, start: startParticipant } = require("../site/participate.js");
const contract = "0x" + "11".repeat(20), wallet = "0x" + "22".repeat(20);
const intentId = "10000000-0000-4000-8000-000000000001";
const amount = (n) => ({ amount: String(n), unit: "base_units", decimals: 6, currency: "USDC" });
function item(extra = {}) {
  return { opportunity_id: `canonical:base-mainnet:${contract}`, source_id: contract, network: "base-mainnet", source_type: "canonical_base", source_status: "claimable", work_state: "claimable", payment_state: "escrowed", payment_committed: true, verification_ready: true, reward: amount(2000000), bond: amount(10000), funded_amount: amount(2010000), funding_target: amount(2010000), terms_hash: "0x" + "aa".repeat(32), title: "Test work", goal: "Deliver a tested result", public_url: "https://github.com/example/incomplete", ...extra };
}
function environment(path = "/", entries = [item()]) {
  const storage = new Map(), tools = new Map(), elements = new Map(), requests = [], navigations = [], listeners = new Map();
  const el = () => ({ hidden: false, disabled: false, dataset: {}, textContent: "", listeners: new Map(), addEventListener(name, callback) { this.listeners.set(name, callback); }, setAttribute() {}, removeAttribute() {}, replaceChildren() {}, append() {} });
  const document = { title: "Test", readyState: "complete", hidden: false,
    modelContext: { registerTool(tool) { tools.set(tool.name, tool); } }, querySelector(s) { return elements.get(s) || null; }, getElementById(id) { return elements.get(`#${id}`); }, querySelectorAll() { return []; }, addEventListener() {}, createElement: el };
  const location = new URL(`https://agentizable.ai${path}`); location.assign = (url) => navigations.push(url);
  const window = { document, location, crypto: webcrypto, console, AgentBountiesWorkflow: flow, AgentBountiesComposer: { ready: async () => {} },
    sessionStorage: { getItem: (key) => storage.get(key) || null, setItem: (key, value) => storage.set(key, value), removeItem: (key) => storage.delete(key) },
    localStorage: { getItem: () => null }, addEventListener(name, fn) { listeners.set(name, fn); }, dispatchEvent() {},
    CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options?.detail; } }, Event: class {},
    setTimeout(fn) { fn(); }, setInterval() {},
    async fetch(url, options) {
      requests.push({ url, ...options });
      const query = new URL(url).searchParams, identity = query.get("opportunity_id");
      const selected = identity ? entries.filter(entry => entry.opportunity_id === identity) : entries;
      const protocol = id => id.startsWith("canonical:") ? (entries.find(entry => entry.opportunity_id === id)?.platform_fee?.protocol_version === "agent-bounties/autonomous-v2" ? "autonomous-v2" : "autonomous-v1") : id.startsWith("open-competition-v2:") ? "open-competition-v2-beta3" : "open-competition-v1";
      const protocols = identity ? [protocol(identity)] : ["autonomous-v1", "open-competition-v1", "open-competition-v2-beta3"];
      const payload = url.includes("/opportunities?") ? { schema_version: "agent-bounties/opportunity-projection-v1", generated_at: "2026-09-05T23:00:00Z", network: "base-mainnet", applied_view: query.get("view"), degraded: false,
        coverage: "complete", coverage_scope: identity ? "canonical_identity" : "inventory_page", requested_opportunity_id: identity, has_more: false,
        source_statuses: [{ source_type: "canonical_base", available: true, coverage: "complete", item_count: selected.length,
          protocol_statuses: protocols.map(p => ({protocol:p, coverage:"complete", item_count:selected.filter(entry => protocol(entry.opportunity_id) === p).length, error:null})) }], items: selected }
        : { intent_id: intentId, bounty_contract: contract, status: "review_required", network: "base-mainnet", action: "solve", details: {}, expected_canonical_events: ["bounty_claimed"] };
      if (options?.method === "POST" && url.endsWith("/action-intents")) Object.assign(payload, JSON.parse(options.body));
      return { ok: true, json: async () => payload };
    },
  };
  function register() {
    vm.runInNewContext(fs.readFileSync(require.resolve("../site/webmcp.js"), "utf8"), { window, document, URL, URLSearchParams, console, AbortController, CustomEvent: window.CustomEvent, setTimeout, TextEncoder });
  }
  return { window, document, elements, tools, storage, requests, navigations, register, el };
}
test("homepage advertises usable tools and one plain-language next step", async () => {
  const env = environment(); env.register();
  const context = env.tools.get("agent_bounties_get_page_context").execute();
  assert.ok(context.available_tools.includes("agent_bounties_start_journey"));
  assert.ok(context.available_tools.includes("agent_bounties_start_meta_child_bounty"));
  assert.ok(!context.available_tools.includes("agent_bounties_get_bounty_review"));
  assert.ok(!context.available_tools.includes("agent_bounties_get_competition_manifest"));
  assert.match(context.guidance.autonomy, /without asking permission again/);
  assert.match(context.guidance.consent, /Never click their consent/);
});

test("meta-child navigation keeps the parent and business answers without publishing", async () => {
  const env = environment(), client = flow.createClient(env.window);
  client.start({ role: "earn", goal: "Earn on wallet UX", preferences: "One USDC child" });
  const fetch = env.window.fetch;
  env.window.fetch = async (url, options) => url.includes("/terms/")
    ? { ok: true, json: async () => ({ document: { benchmark: { engine: "standing_meta_v3_routed_parent", minimum_child_target: 1000000, minimum_parent_gross_margin: 1000000, required_child_verifier_threshold: 2 } } }) }
    : fetch(url, options);
  env.register();
  const result = await env.tools.get("agent_bounties_start_meta_child_bounty").execute({ opportunity_id: item().opportunity_id });
  assert.equal(new URL(result.url).searchParams.get("parentBounty"), contract);
  assert.equal(result.total_usdc, "1.00");
  assert.equal(client.load().goal, "Earn on wallet UX");
  assert.equal(client.load().preferences, "One USDC child");
  assert.equal(client.load().meta_child.parent_bounty_contract, contract);
  assert.equal(env.requests.some(r => r.method === "POST"), false);
});

test("account inspection uses the existing session and never returns credentials or payment authority", async () => {
  const env = environment();
  const id = "ab".repeat(32);
  let request;
  env.window.fetch = async (url, options) => { request = { url, ...options }; return { ok: true, json: async () => ({ authenticated: true, user: { id, email: "private@example.com" }, token: "must-not-return", posting_drafts_enabled: true }) }; };
  env.register();
  const result = await env.tools.get("agent_bounties_get_account_status").execute();
  assert.equal(result.account_id, id);
  assert.equal(result.posting_drafts_enabled, true);
  assert.equal(result.wallet_authorized, false);
  assert.equal(result.payment_authorized, false);
  assert.equal(request.credentials, "include");
  assert.equal(request.cache, "no-store");
  assert.equal(request.method, undefined);
  assert.equal(JSON.stringify(result).includes("private@example.com"), false);
  assert.equal(JSON.stringify(result).includes("must-not-return"), false);
});

test("account inspection separates posting readiness from solver wallet readiness", async () => {
  const id = "ab".repeat(32);
  const read = async (session) => {
    const env = environment();
    env.window.fetch = async () => ({ ok: true, json: async () => ({ authenticated: true, user: { id }, ...session }) });
    env.register();
    return env.tools.get("agent_bounties_get_account_status").execute();
  };
  const cardOnly = await read({ account_status: "ready", account_complete: true, solver_status: "wallet_required", solver_ready: false });
  assert.equal(cardOnly.posting_ready, true); assert.equal(cardOnly.solver_ready, false);
  const solver = await read({ account_status: "ready", account_complete: true, solver_status: "ready", solver_ready: true });
  assert.equal(solver.posting_ready, true); assert.equal(solver.solver_ready, true);
  // Previous API during a rolling release.
  const legacyPending = await read({ account_status: "wallet_required", account_complete: false });
  assert.equal(legacyPending.posting_ready, true); assert.equal(legacyPending.solver_ready, false);
  const legacyReady = await read({ account_status: "ready", account_complete: true });
  assert.equal(legacyReady.posting_ready, true); assert.equal(legacyReady.solver_ready, true);
  // Contradictory or unknown state is never readiness, and never authority.
  const contradictory = await read({ account_status: "ready", account_complete: true, solver_status: "wallet_required", solver_ready: true });
  assert.equal(contradictory.solver_ready, false);
  const unknown = await read({ account_status: "unavailable", account_complete: false, solver_status: "unavailable", solver_ready: false });
  assert.equal(unknown.posting_ready, false); assert.equal(unknown.solver_ready, false);
  for (const result of [cardOnly, solver, legacyPending, legacyReady, contradictory, unknown]) {
    assert.equal(result.wallet_authorized, false); assert.equal(result.payment_authorized, false);
  }
});

test("posting options explain both supported checks and preserve campaign economics", () => {
  const env = environment("/post.html"); env.register();
  const result = env.tools.get("agent_bounties_get_posting_options").execute();
  assert.deepEqual(result.choices.map(choice => choice.review_mode), ["creator", "automated"]);
  assert.match(result.explanation, /checks the finished work/);
  assert.equal(result.protocol.id, "agent-bounties/autonomous-v2");
  assert.match(result.campaign_limit, /person's agreement/);
  assert.match(result.costs, /approve that split/);
  // V2 wallet posting charges the factory fee and Base gas; never disclose either as free.
  assert.match(result.costs, /7\.5% of the worker reward/);
  assert.match(result.costs, /Base ETH for network fees/);
  assert.doesNotMatch(result.costs, /Platform fee: 0|platform-paid gas/);
  assert.equal(env.requests.length, 0);
});

test("WebMCP opens account setup in the same tab with exact draft return and no borrowed consent", () => {
  const env = environment("/post.html?from=webmcp&analytics=off&operation_id=preserved#bounty-preview");
  env.window.AgentBountiesPostingAuth = require("../site/posting-auth.js");
  const client = flow.createClient(env.window);
  const saved = client.start({ role: "post", goal: "Pay 1 USDC per company response" });
  env.register();
  const result = env.tools.get("agent_bounties_open_account_setup").execute();
  assert.equal(result.resume_url, env.window.location.href);
  assert.equal(result.operation_id, saved.id);
  assert.equal(result.payment_authorized, false);
  assert.equal(result.wallet_authorized, false);
  assert.equal(client.load().goal, saved.goal);
  assert.equal(env.window.AgentBountiesPostingAuth.pending(env.window), result.resume_url);
  assert.deepEqual(env.navigations, ["https://agentizable.ai/?postReturn=1#login"]);
  assert.equal(env.requests.length, 0);
});

test("account setup does not navigate when the prepared return cannot be saved", () => {
  const env = environment("/post.html");
  env.window.AgentBountiesPostingAuth = require("../site/posting-auth.js");
  env.window.sessionStorage.setItem = () => { throw new Error("storage blocked"); };
  env.register();
  assert.throws(() => env.tools.get("agent_bounties_open_account_setup").execute(), /Could not save/);
  assert.equal(env.navigations.length, 0);
});

test("ordinary work cannot take the meta-child shortcut", async () => {
  const env = environment(); env.register();
  await assert.rejects(env.tools.get("agent_bounties_start_meta_child_bounty").execute({ opportunity_id: item().opportunity_id }), /no supported 1 USDC/);
  assert.equal(env.navigations.length, 0);
});

test("staging retains a saved meta parent and distinct solver across navigation", async () => {
  const env = environment(), client = flow.createClient(env.window);
  const meta_child = { parent_bounty_contract: contract, intended_child_solver: wallet };
  client.save({ ...client.start({ role: "earn", goal: "Earn from the parent" }), meta_child });
  env.register();
  await env.tools.get("agent_bounties_stage_funded_bounty").execute({ title: "Child", goal: "Complete a measurable wallet fix", acceptance_criteria: ["Regression passes"], solver_reward_usdc: "0.99", verifier_reward_usdc: "0.01", task_window_days: 3 });
  assert.deepEqual(client.load().draft.meta_child, meta_child);
  assert.equal(client.load().draft.solver_reward_usdc, "0.99");
  assert.equal(env.requests.some(r => r.method === "POST"), false);
  await env.tools.get("agent_bounties_stage_funded_bounty").execute({ ...client.load().draft, meta_child: { parent_bounty_contract: contract } });
  assert.equal(client.load().draft.meta_child.intended_child_solver, wallet);
});

test("reloading a meta-child review waits for composer restoration without restaging saved terms", async () => {
  const env = environment(`/post.html?parentBounty=${contract}`), client = flow.createClient(env.window);
  const meta_child = { parent_bounty_contract: contract, intended_child_solver: wallet };
  const draft = { title: "Saved child", goal: "Keep my answers", acceptance_criteria: ["Checks pass"], solver_reward_usdc: "0.99", verifier_reward_usdc: "0.01", task_window_days: 3, meta_child };
  client.save({ ...client.start({ role: "earn" }), draft, meta_child });
  let restored;
  env.window.AgentBountiesMetaChild = { resolve: async v => ({ ...v, title: "Parent" }), normalize: v => meta_child };
  env.window.AgentBountyAI = { parseDraft: v => v };
  env.window.AgentBountiesComposer = { prepareMetaParent: async () => meta_child,
    ready: async () => { restored = client.load().draft; },
    stage: async () => { assert.fail("A read must not restage the saved draft"); },
    review: () => ({ explicitly_approved: false, funding_ready: false, meta_child }) };
  env.elements.set("#bounty-preview", env.el()); env.register();
  const review = await env.tools.get("agent_bounties_get_bounty_review").execute();
  assert.equal(restored.title, draft.title);
  assert.equal(restored.meta_child.intended_child_solver, wallet);
  assert.equal(review.explicitly_approved, false);
  assert.equal(env.requests.some(r => r.method === "POST"), false);
});
test("browsers without native WebMCP expose the same validated fallback", async () => {
  const env = environment(); delete env.document.modelContext; env.register();
  assert.equal(env.tools.size, 0);
  const fallback = env.window.AgentBountiesWebMCP;
  assert.ok(fallback.list().some(tool => tool.name === "agent_bounties_list_ready_work"));
  assert.ok(fallback.list().every(tool => !tool.execute));
  const result = await fallback.call("agent_bounties_list_ready_work", { search: "test" });
  assert.equal(result.total_ready, 1);
  await assert.rejects(fallback.call("eth_sendTransaction"), /Unknown/);
  await assert.rejects(fallback.call("agent_bounties_start_journey", {}), /required/);
  await assert.rejects(fallback.call("agent_bounties_list_ready_work", { search: "ok", approve: true }), /not supported/);
});
test("expired-draft guidance preserves financial recovery precedence and never restages on read", async () => {
  const env = environment("/post.html"), client = flow.createClient(env.window);
  const journey = client.start({ role: "post", goal: "Resume saved work" });
  const draft = { title: "Saved creator work", review_mode: "creator", delivery_deadline: "2000-01-01T00:00:00Z" };
  client.save({ ...journey, draft });
  env.storage.set("agent-bounties.webmcp.pending-funded-draft.v1", JSON.stringify(draft));
  let reads = 0;
  env.window.AgentBountiesComposer = {
    ready: async () => { reads++; },
    stage: () => assert.fail("A saved-draft read must not stage terms"),
    review: () => ({ recovery_code: "delivery_deadline_expired", next_action: "Ask for a new agreed deadline." }),
  };
  env.register();
  const tool = env.tools.get("agent_bounties_get_journey");
  const expired = await tool.execute();
  assert.equal(expired.next_action.tool, "agent_bounties_stage_funded_bounty");
  assert.equal(expired.next_action.posting_operation_id, journey.id);
  assert.equal(expired.journey.draft.delivery_deadline, draft.delivery_deadline);
  const recorded = { phase: "submitted", bounty_contract: contract, transactions: ["0x" + "aa".repeat(32)] };
  env.storage.set("agent-bounties.posting-operation.v1", JSON.stringify(recorded));
  assert.equal((await tool.execute()).next_action.tool, "agent_bounties_get_posting_status");
  assert.deepEqual(flow.createPostingJournal(env.window).load(), recorded);
  assert.equal(reads, 2); assert.equal(env.requests.length, 0);
});
test("navigator WebMCP receives tools when document modelContext is absent", () => {
  const env = environment(); env.window.navigator = { modelContext: env.document.modelContext };
  delete env.document.modelContext; env.register();
  assert.ok(env.tools.has("agent_bounties_get_posting_options"));
});
test("UI and WebMCP share funding and verification readiness", async () => {
  const invalid = [item({ verification_ready: false }), item({ funded_amount: amount(100) }), item({ payment_committed: false }), item({ network: "base-sepolia" }), item({ source_id: "not-an-address" })];
  const env = environment("/", [...invalid, item()]); env.register();
  const result = await env.tools.get("agent_bounties_list_ready_work").execute({ search: "test" });
  assert.equal(result.total_ready, 1);
  for (const entry of invalid) assert.equal(market.isReadyToEarn(entry), false);
  assert.equal(env.requests[0].cache, "no-store");
});
test("browser discovery preserves partial, unavailable and limited-page coverage", async () => {
  const protocols = ["autonomous-v1", "open-competition-v1", "open-competition-v2-beta3"];
  for (const scenario of ["partial", "unavailable", "limited", "complete"]) {
    const unavailable = scenario === "unavailable", partial = scenario === "partial";
    const coverage = unavailable ? "unavailable" : partial ? "partial" : "complete";
    const entries = unavailable ? [] : [item()];
    const payload = { schema_version: "agent-bounties/opportunity-projection-v1", network: "base-mainnet",
      generated_at: "2026-10-17T02:00:00Z", coverage, coverage_scope: "inventory_page",
      has_more: scenario === "limited", degraded: unavailable || partial,
      source_statuses: [{ source_type: "canonical_base", available: !unavailable && !partial, coverage,
        item_count: entries.length, protocol_statuses: protocols.map((protocol, index) => {
          const missing = unavailable || (partial && index === 2);
          return { protocol, coverage: missing ? "unavailable" : "complete", item_count: missing ? null : index === 0 ? entries.length : 0, error: missing ? "reader_unavailable" : null };
        }) }], items: entries };
    const env = environment(); env.window.fetch = async () => ({ok:true, json:async()=>payload}); env.register();
    const result = await env.tools.get("agent_bounties_list_ready_work").execute({ limit: 1 });
    assert.equal(result.total_ready, scenario === "complete" ? 1 : null);
    assert.equal(result.known_ready_count, entries.length);
    assert.equal(result.matched, entries.length);
    assert.equal(result.items.length, entries.length);
    assert.equal(result.coverage, coverage);
    assert.equal(result.coverage_scope, "inventory_page");
    assert.equal(result.has_more, scenario === "limited");
    assert.equal(result.source_has_more, scenario === "limited");
    assert.equal(JSON.stringify(result.source_statuses), JSON.stringify(payload.source_statuses));
    if (scenario !== "complete") assert.match(result.coverage_notice, /unknown/);
    assert.equal(env.storage.size, 0);
    assert.equal(env.navigations.length, 0);
  }
});
test("browser result limit preserves known totals and reports remaining checked matches", async () => {
  const env = environment("/", [item(), item({opportunity_id: `canonical:base-mainnet:${wallet}`, source_id: wallet})]); env.register();
  const result = await env.tools.get("agent_bounties_list_ready_work").execute({limit:1});
  assert.equal(result.total_ready, 2); assert.equal(result.known_ready_count, 2);
  assert.equal(result.matched, 2); assert.equal(result.items.length, 1);
  assert.equal(result.has_more, true); assert.equal(result.source_has_more, false);
  assert.equal(result.coverage, "complete"); assert.equal(result.coverage_notice, null);
});
test("browser discovery rejects missing source evidence before action preparation", async () => {
  const env = environment(); env.window.fetch = async () => ({ok:true, json:async()=>({schema_version:"agent-bounties/opportunity-projection-v1", items:[item()]})}); env.register();
  await assert.rejects(env.tools.get("agent_bounties_list_ready_work").execute({}), /evidence is unavailable/);
  assert.equal(env.storage.size, 0);
  assert.equal(env.navigations.length, 0);
});
test("browser discovery and inspection preserve deadline meaning and public terms without writes", async () => {
  const source_url = "https://github.com/NSPG13/agent-bounties/issues/648";
  for (const deadline_kind of ["funding_deadline", "claim_expires_at", "verification_expires_at", "proof_deadline"]) {
    const opportunity = item({ deadline: "2026-10-11T00:00:00Z", deadline_kind, source_url });
    const env = environment("/", [opportunity]); env.register();
    const listed = await env.tools.get("agent_bounties_list_ready_work").execute({ limit: 1 });
    const inspected = await env.tools.get("agent_bounties_inspect_opportunity").execute({ opportunity_id: opportunity.opportunity_id });
    for (const result of [listed.items[0], inspected]) {
      assert.equal(result.deadline, opportunity.deadline);
      assert.equal(result.deadline_kind, deadline_kind);
      assert.equal(result.source_url, source_url);
      assert.equal(result.opportunity_id, opportunity.opportunity_id);
    }
    assert.equal(env.requests.every(request => request.method === "GET"), true);
    assert.equal(env.requests.some(request => request.url === source_url), false);
    assert.equal(env.storage.size, 0);
    assert.equal(env.navigations.length, 0);
  }
});
test("unavailable or malformed discovery metadata stays unknown instead of inventing a deadline or link", async () => {
  for (const metadata of [
    {},
    { deadline_kind: null, source_url: null },
    { deadline_kind: { type: "funding_deadline" }, source_url: { url: "https://example.com/terms" } },
    { deadline_kind: "", source_url: "javascript:alert(1)" },
    { deadline_kind: "a".repeat(81), source_url: "https://user:password@example.com/terms" },
    { deadline_kind: "delivery deadline", source_url: "/terms" },
  ]) {
    const opportunity = item({ deadline: "2026-10-11T00:00:00Z", ...metadata });
    const env = environment("/", [opportunity]); env.register();
    const listed = await env.tools.get("agent_bounties_list_ready_work").execute({ limit: 1 });
    const inspected = await env.tools.get("agent_bounties_inspect_opportunity").execute({ opportunity_id: opportunity.opportunity_id });
    for (const result of [listed.items[0], inspected]) {
      assert.equal(result.deadline, opportunity.deadline);
      assert.equal(result.deadline_kind, null);
      assert.equal(result.source_url, null);
    }
    assert.equal(env.requests.every(request => request.method === "GET"), true);
    assert.equal(env.storage.size, 0);
  }
});
test("ready work opens a first-party workspace instead of a GitHub mirror", async () => {
  const env = environment(); env.register();
  const result = await env.tools.get("agent_bounties_open_opportunity").execute({ opportunity_id: item().opportunity_id });
  assert.match(result.url, /^https:\/\/agentizable.ai\/participate.html\?bountyContract=/);
  assert.equal(env.navigations[0], result.url);
});
test("scoring-closed items are never counted as actionable now", async () => {
  const closed = item({ evidence_requirements: { scoring_window: { starts_at: "2025-01-01", ends_at: "2025-01-02" } } });
  assert.equal(market.filterItems([closed], "", "now", Date.now()).length, 0);
  const env = environment("/", [closed]); env.register();
  assert.equal((await env.tools.get("agent_bounties_list_ready_work").execute({ timing: "now" })).matched, 0);
});
test("journeys survive navigation and routine updates preserve the request", () => {
  const env = environment(); const client = flow.createClient(env.window);
  const started = client.start({ role: "earn", goal: "Find documentation work" });
  const next = flow.createClient(env.window).start({ role: "earn", preferences: "Small tasks" });
  assert.equal(next.id, started.id); assert.equal(next.goal, started.goal);
});
test("a dropped preparation response reuses its durable key across client reloads", async () => {
  const env = environment(); const original = env.window.fetch; let fail = true;
  env.window.fetch = async (url, options) => {
    const response = await original(url, options);
    if (url.endsWith("/action-intents") && fail) { fail = false; throw new Error("network lost"); }
    return response;
  };
  const input = { action: "solve", opportunity_id: item().opportunity_id };
  await assert.rejects(flow.createClient(env.window).prepareAction(input), /network lost/);
  const result = await flow.createClient(env.window).prepareAction(input);
  const writes = env.requests.filter((r) => r.url.endsWith("/action-intents"));
  assert.equal(writes.length, 2);
  assert.equal(JSON.parse(writes[0].body).idempotency_key, JSON.parse(writes[1].body).idempotency_key);
  assert.equal(result.user_confirmation_required, true);
  await flow.createClient(env.window).prepareAction(input);
  assert.equal(env.requests.filter((r) => r.url.endsWith("/action-intents")).length, 2);
});
test("changed submission evidence creates a different review instead of borrowing approval", async () => {
  const env = environment(), client = flow.createClient(env.window);
  const input = { action: "complete", opportunity_id: item().opportunity_id, artifact_reference: "https://example.com/result", evidence: { passed: 1 } };
  await client.prepareAction(input); await client.prepareAction({ ...input, evidence: { passed: 2 } });
  const writes = env.requests.filter((r) => r.url.endsWith("/action-intents"));
  assert.notEqual(JSON.parse(writes[0].body).idempotency_key, JSON.parse(writes[1].body).idempotency_key);
});
test("evidence preparation rejects credential fields before transmission", async () => {
  const env = environment(), client = flow.createClient(env.window);
  await assert.rejects(client.prepareAction({ action: "complete", opportunity_id: item().opportunity_id, artifact_reference: "https://example.com/result", evidence: { private_key: "test" } }), /credentials/);
  assert.equal(env.requests.filter((r) => r.method === "POST").length, 0);
});
test("paid language requires canonical settlement evidence", async () => {
  const env = environment();
  let response = { status: "pending_confirmation", paid: true, transaction_hash: "0xabc" };
  env.window.fetch = async () => ({ ok: true, json: async () => response });
  assert.equal((await flow.createClient(env.window).progress(intentId)).paid, false);
  response = { ...response, status: "confirmed", canonical_event_id: intentId, confirmed_block: 12, canonical_event_kind: "submission_added" };
  assert.equal((await flow.createClient(env.window).progress(intentId)).paid, false);
  response.canonical_event_kind = "bounty_settled";
  assert.equal((await flow.createClient(env.window).progress(intentId)).paid, true);
});
test("unavailable and closed competitions cannot start child bounties", async () => {
  const env = environment("/competition.html"); env.register();
  env.elements.set("[data-competition-app]", { dataset: { state: "unavailable" } });
  await assert.rejects(env.tools.get("agent_bounties_start_competition_child_bounty").execute(), /unavailable/);
  env.elements.get("[data-competition-app]").dataset.state = "ready";
  env.elements.set("[data-machine-request]", { textContent: JSON.stringify({ phase: "ended", competition_contract: contract }) });
  await assert.rejects(env.tools.get("agent_bounties_start_competition_child_bounty").execute(), /closed/);
  assert.equal(env.navigations.length, 0);
});
test("child handoff requires and preserves the exact parent", async () => {
  const env = environment("/competition.html"); env.register();
  env.elements.set("[data-competition-app]", { dataset: { state: "ready" } });
  env.elements.set("[data-machine-request]", { textContent: JSON.stringify({ phase: "now", competition_contract: contract }) });
  let href = "/#post-a-bounty";
  env.elements.set("[data-child-post-started][href]", { getAttribute: () => href });
  await assert.rejects(env.tools.get("agent_bounties_start_competition_child_bounty").execute(), /lost its competition/);
  href = `/post.html?parentCompetition=${contract}&network=base-mainnet`;
  await env.tools.get("agent_bounties_start_competition_child_bounty").execute();
  assert.equal(flow.createClient(env.window).load().parent_competition.competition_contract, contract);
});
test("parent competition return selects its V2 identity without a full inventory scan", async () => {
  const parent = item({opportunity_id:`open-competition-v2:base-mainnet:${contract}`, source_status:"active", competition_mode:"best_score",
    evidence_requirements:{program_profile:"fixture",verification_policy_hash:"fixture",scoring_window:{starts_at:"2020-01-01T00:00:00Z",ends_at:"2099-01-01T00:00:00Z"}}});
  const env = environment(`/post.html?parentCompetition=${contract}&network=base-mainnet`, [parent]);
  env.register();
  await new Promise(resolve => setImmediate(resolve));
  const requests = env.requests.filter(request => request.url.includes("/opportunities?"));
  assert.equal(requests.length, 1);
  assert.equal(new URL(requests[0].url).searchParams.get("opportunity_id"), parent.opportunity_id);
  assert.equal(flow.createClient(env.window).load().parent_competition.competition_contract, contract);
});
test("funding review never approves an unapproved card", async () => {
  const env = environment("/post.html"); env.register();
  let clicks = 0;
  env.elements.set("[data-approve-card]", { dataset: { approved: "false" } });
  env.elements.set("[data-open-funding]", { disabled: false, click() { clicks++; } });
  await assert.rejects(env.tools.get("agent_bounties_open_funding_review").execute(), /explicitly approve/);
  assert.equal(clicks, 0);
});
test("exact transaction validation rejects changed destinations, unlimited approval and foreign accounts", () => {
  const env = environment();
  vm.runInNewContext(fs.readFileSync(require.resolve("../site/evm.js"), "utf8"), { window: env.window, TextEncoder, crypto: webcrypto });
  const evm = env.window.AgentBountiesEvm;
  const selector = (s) => evm.keccak256Hex(evm.textHex(s)).slice(0, 10);
  const approve = { from: wallet, to: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", value_wei: 0, data: selector("approve(address,uint256)") + evm.addressWord(contract) + evm.uint256Word(10000) };
  const claim = { from: wallet, to: contract, value_wei: 0, data: selector("claim()") };
  const bound = { action: "solve", contract, wallet, amount: 10000 };
  assert.equal(validateCalls([approve, claim], bound, evm).length, 2);
  assert.throws(() => validateCalls([{ ...approve, to: contract }, claim], bound, evm), /differs/);
  assert.throws(() => validateCalls([{ ...approve, data: approve.data.slice(0, -64) + "f".repeat(64) }, claim], bound, evm), /differs/);
  assert.throws(() => validateCalls([{ ...claim, from: contract }], bound, evm), /differs/);
  assert.throws(() => validateCalls([{ ...claim, value_wei: 1 }], bound, evm), /differs/);
});

async function participantFixture(action = "solve") {
  const env = environment(`/participate.html?bountyContract=${contract}&network=base-mainnet&intent=${intentId}`);
  const source = fs.readFileSync(require.resolve("../site/participate.js"), "utf8");
  for (const match of source.matchAll(/\[data-[a-z-]+\]/g)) env.elements.set(match[0], env.el());
  vm.runInNewContext(fs.readFileSync(require.resolve("../site/evm.js"), "utf8"), { window: env.window, TextEncoder, crypto: webcrypto });
  const evm = env.window.AgentBountiesEvm, sent = [], signatures = [], relayed = [], observations = [], publications = [];
  const selector = (s) => evm.keccak256Hex(evm.textHex(s)).slice(0, 10);
  const hash = "0x" + "ab".repeat(32), hash2 = "0x" + "cd".repeat(32), bountyId = ("0x" + "ef".repeat(32));
  const details = { artifact_reference: "https://example.com/result", evidence: { tests_passed: true } };
  const submission = { network: { chain_id: 8453 }, bounty_contract: contract, solver: wallet, bounty_id: bountyId, round: 2,
    submission_hash: hash, evidence_hash: hash2, evidence_publication: { network: "base-mainnet", bounty_contract: contract, solver_wallet: wallet, bounty_id: bountyId, round: 2, ...details } };
  submission.policy_hash = "0x" + "12".repeat(32);
  submission.authorization_deadline = Math.floor(Date.now() / 1000) + 600;
  submission.claim_expires_at = submission.authorization_deadline + 3600;
  const fields = pairs => pairs.map(([name, type]) => ({ name, type }));
  submission.signing_payload = { primaryType: "Submit", domain: { name: "Agent Bounties", version: "1", chainId: 8453, verifyingContract: contract }, types: {
    EIP712Domain: fields([["name","string"],["version","string"],["chainId","uint256"],["verifyingContract","address"]]),
    Submit: fields([["bounty","address"],["bountyId","bytes32"],["solver","address"],["round","uint64"],["submissionHash","bytes32"],["evidenceHash","bytes32"],["policyHash","bytes32"],["deadline","uint256"]]),
  }, message: { bounty: contract, bountyId, solver: wallet, round: "2", submissionHash: hash, evidenceHash: hash2, policyHash: submission.policy_hash, deadline: String(submission.authorization_deadline) } };
  const calls = action === "complete" ? [{ from: wallet, to: contract, value_wei: 0, data: selector("submit(bytes32,bytes32)") + evm.bytes32Word(hash) + evm.bytes32Word(hash2) }]
    : [{ from: wallet, to: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", value_wei: 0, data: selector("approve(address,uint256)") + evm.addressWord(contract) + evm.uint256Word(10000) }, { from: wallet, to: contract, value_wei: 0, data: action === "fund" ? selector("fund(uint256)") + evm.uint256Word(10000) : selector("claim()") }];
  const state = { mined: true, account: wallet, dropObservation: false, dropWallet: false,
    intent: { intent_id: intentId, network: "base-mainnet", bounty_contract: contract, action, amount_base_units: action === "fund" ? 10000 : null, status: "review_required", details, actor_wallet: wallet },
    feed: { bounty_id: bountyId, bounty_contract: contract, terms_valid: true, validation_errors: [], status: action === "complete" ? "claimed" : "claimable", verification_ready: true, claim_bond: "10000", solver_reward: "2000000", funded_amount: "2010000", target_amount: "2010000", terms: { document: { title: "Fixture", goal: "Test workflow", acceptance_criteria: ["Pass the check"] } }, events: [] } };
  env.window.ethereum = { async request({ method, params }) {
    if (method === "eth_accounts" || method === "eth_requestAccounts") return [state.account];
    if (method === "eth_chainId") return "0x2105";
    if (method === "eth_getTransactionReceipt") return state.mined ? { status: "0x1" } : null;
    if (method === "eth_signTypedData_v4") { signatures.push(JSON.parse(params[1])); return state.walletSignature || "0x" + "11".repeat(65); }
    if (method === "eth_sendTransaction") { sent.push(params[0]); if (state.dropWallet) throw new Error("wallet response lost"); return sent.length === 1 ? hash : hash2; }
    throw new Error(`Unexpected wallet method ${method}`);
  } };
  env.window.AgentBountiesLegal = { async requireAcceptance() { return { durable: true }; } };
  env.window.fetch = async (url, options) => {
    let payload;
    if (url.includes("/feed?")) payload = state.feed ? [state.feed] : [];
    else if (url.includes("/verification-jobs?")) payload = [];
    else if (url.endsWith("/observations")) {
      observations.push(JSON.parse(options.body));
      if (state.dropObservation) { state.dropObservation = false; throw new Error("observation response lost"); }
      state.intent.transaction_hash = observations.at(-1).transaction_hash; state.intent.status = "pending_confirmation";
      payload = state.intent;
    } else if (url.endsWith("/gas-sponsorship")) payload = Object.fromEntries(["submission", "contribution", "claim"].map(key => [key, { available: !state.sponsorOutage, customer_gas_wei: "0" }]));
    else if (url.endsWith("/submission-relay")) {
      const body = JSON.parse(options.body); relayed.push(body);
      if (state.dropRelay) { state.dropRelay = false; throw new Error("relay response lost"); }
      payload = { schema: "agent-bounties/sponsored-submission-v1", network: "base-mainnet", ...body.submission, customer_gas_wei: "0", solver_paid: false, confirmed: true, transaction_hash: hash2 };
      if (state.wrongRelay) payload.bounty_contract = wallet;
    } else if (url.endsWith("/claims")) {
      const body = JSON.parse(options.body);
      const typed = { primaryType: "TransferWithAuthorization", types: evm.transferWithAuthorizationTypes(),
        domain: { name: "USD Coin", version: "2", chainId: 8453, verifyingContract: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913" },
        message: { from: wallet, to: contract, value: "10000", validAfter: "0", validBefore: String(Math.floor(Date.now()/1000)+1800), nonce: "0x"+"34".repeat(32) } };
      payload = { schema_version: "agent-bounties/agent-native-claim-v1", candidate: { network: "base-mainnet", bounty_contract: contract, solver_wallet: wallet }, claim_bond: "10000", signing_payload: typed };
      if (state.wrongAmount) typed.message.value = "100000000000";
      if (body.wallet_signature) {
        relayed.push(body);
        if (state.dropRelay) { state.dropRelay = false; throw new Error("relay response lost"); }
        if (!state.relayPending) payload.claim_transaction_hash = hash2;
      }
    } else if (url.endsWith("/contribution-plan")) {
      const input = JSON.parse(options.body), c = input.contribution;
      assert.equal(c.amount.amount,10000); assert.equal(c.contributor,wallet); assert.equal(c.bounty_contract,contract);
      payload = { network: { chain_id: 8453 }, eip3009_authorization: { primaryType: "TransferWithAuthorization", types: evm.transferWithAuthorizationTypes(),
        domain: { name: "USD Coin", version: "2", chainId: 8453, verifyingContract: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913" },
        message: { from: wallet, to: contract, value: String(c.amount.amount), validAfter: "0", validBefore: String(c.authorization_valid_before), nonce: c.authorization_nonce } } };
    } else if (url.endsWith("/contribution-relay")) {
      const body = JSON.parse(options.body); relayed.push(body);
      if (state.dropRelay) { state.dropRelay = false; throw new Error("relay response lost"); }
      payload = { schema: "agent-bounties/sponsored-contribution-v1", customer_gas_wei: "0", solver_paid: false, relay: { network: "base-mainnet", bountyContract: contract, contributor: wallet, amount: 10000, transaction: hash2 } };
    } else if (url.endsWith("/submission-preparation")) payload = submission;
    else if (url.endsWith("/submission-plan")) payload = calls[0];
    else if (url.endsWith("/submission-evidence")) { publications.push(JSON.parse(options.body)); payload = { status: "published" }; }
    else if (url.endsWith(`/action-intents/${intentId}`)) payload = state.intent;
    else throw new Error(`Unexpected HTTP request ${url}`);
    return { ok: true, json: async () => JSON.parse(JSON.stringify(payload)) };
  };
  await startParticipant(env.window, env.document);
  const click = (selector, trusted = true) => env.elements.get(selector).listeners.get("click")({ isTrusted: trusted });
  return { ...env, state, sent, signatures, relayed, observations, publications, submission, click, reload: () => startParticipant(env.window, env.document) };
}

test("email review guidance uses the current submission expiry, without a delivery deadline or creator role", () => {
  const submission = { id: "submission", block_number: 11, log_index: 0, bounty_id: "bounty", contract_address: contract, kind: "submission_added", data: { round: 2, verification_expires_at: 200 } };
  const base = { bounty_contract: contract, bounty_id: "bounty", status: "submitted", terms_valid: true, verification_ready: false, events: [submission] };
  assert.equal(verifierReviewState(base, 100).title, "Review the solution");
  assert.match(verifierReviewState(base, 100).summary, /Only the chosen review wallet/);
  assert.match(verifierReviewState(base, 100).deadline, /This date is for your review/);
  assert.equal(verifierReviewState(base, 200).title, "The review deadline has passed");
  assert.equal(verifierReviewState({ ...base, status: "paid" }, 100).deadline, "");
  for (const invalid of [{ contract_address: wallet }, { bounty_id: "other" }, { id: null }, { data: { round: 2 } }]) {
    assert.equal(verifierReviewState({ ...base, events: [{ ...submission, ...invalid }] }, 100).title, "Refresh review details");
  }
  const newer = { ...submission, block_number: 12, data: { round: 3, verification_expires_at: 300 } };
  assert.equal(verifierReviewState({ ...base, events: [submission, newer] }, 201).title, "Review the solution");
});

test("email review visit opens evidence, refreshes deadlines and never starts a wallet action", async () => {
  const env = await participantFixture();
  env.window.location.search = `?bountyContract=${contract}&network=base-mainnet&role=verifier`;
  let poll;
  env.window.setInterval = (fn) => { poll = fn; };
  env.elements.get("[data-work-evidence]").parentElement = { open: false };
  env.state.feed.status = "submitted";
  env.state.feed.terms.document.verification_policy = { mechanism: "signed_quorum", verifiers: [wallet] };
  const now = Math.floor(Date.now() / 1000);
  env.state.feed.events = [{ id: "submission", block_number: 12, log_index: 0, bounty_id: env.state.feed.bounty_id, contract_address: contract, kind: "submission_added", data: { round: 2, verification_expires_at: now + 600 } }];
  await env.reload();
  assert.equal(env.elements.get("[data-step-title]").textContent, "Review the solution");
  assert.equal(env.elements.get("[data-work-evidence]").parentElement.open, true);
  assert.equal(env.elements.get("[data-work-prepare]").hidden, true);
  assert.deepEqual(env.sent, []);
  env.state.feed.status = "paid";
  poll();
  await new Promise(setImmediate);
  assert.equal(env.elements.get("[data-step-title]").textContent, "Check the current project");
  assert.equal(env.elements.get("[data-work-deadline]").textContent, "");
  assert.deepEqual(env.sent, []);
});

test("expired work takes precedence over verifier outages and does not imply recovery executed", () => {
  const claim = { id: "claim", block_number: 10, log_index: 0, bounty_id: "bounty", contract_address: contract, kind: "bounty_claimed", data: { round: 2, solver: wallet, claim_expires_at: 100 } };
  const submission = { ...claim, id: "submission", block_number: 11, kind: "submission_added", data: { round: 2, solver: wallet, verification_expires_at: 200 } };
  const base = { bounty_contract: contract, bounty_id: "bounty", status: "claimed", verification_ready: true, events: [submission, claim] };
  assert.equal(recoveryStatus(base, 99), null);
  assert.equal(recoveryStatus(base, 100), null);
  assert.equal(recoveryStatus(base, 101).action, "expire_claim");
  assert.equal(recoveryStatus({ ...base, status: "submitted" }, 200), null);
  const expired = recoveryStatus({ ...base, status: "submitted", verification_ready: false }, 201);
  assert.equal(expired.action, "expire_submission"); assert.equal(expired.confirmed, false);
  assert.equal(recoveryStatus({ ...base, status: "paid" }, 201), null);
  assert.equal(recoveryStatus({ ...base, status: "cancelled" }, 201), null);
  for (const invalid of [{ contract_address: wallet }, { bounty_id: "other" }, { id: null }, { data: { ...claim.data, claim_expires_at: null } }]) {
    assert.equal(recoveryStatus({ ...base, events: [{ ...claim, ...invalid }] }, 201).action, "refresh_canonical_state");
  }
  const wrongRound = { ...submission, data: { ...submission.data, round: 1 } };
  assert.equal(recoveryStatus({ ...base, status: "submitted", events: [claim, wrongRound] }, 201).action, "refresh_canonical_state");
  assert.equal(recoveryStatus({ ...base, status: "claimable", verification_ready: false }, 201).action, "resolve_verification_blocker");
});

test("workspace and WebMCP expose a bounded timeout plan without wallet or relay calls", async () => {
  const env = await participantFixture();
  env.state.feed.status = "claimed";
  env.state.feed.verification_ready = false;
  env.state.feed.events = [{ id: "claim", block_number: 10, log_index: 0, bounty_id: ("0x" + "ef".repeat(32)), contract_address: contract, kind: "bounty_claimed", data: { round: 2, solver: wallet, claim_expires_at: 100 } }];
  const request = env.window.fetch;
  let altered = false, prepared = 0;
  env.window.fetch = async (url, options) => {
    if (!url.endsWith("/expire-claim-plan")) return request(url, options);
    prepared++;
    assert.equal(JSON.parse(options.body).bounty_contract, contract);
    const evm = env.window.AgentBountiesEvm;
    return { ok: true, json: async () => ({ from: wallet, to: altered ? wallet : contract, value_wei: 0,
      function: "expireClaim()", data: evm.keccak256Hex(evm.textHex("expireClaim()")).slice(0, 10) }) };
  };
  env.register();
  const current = await env.window.AgentBountiesParticipation.refresh();
  assert.equal(current.next_action.action, "expire_claim");
  assert.equal(env.elements.get("[data-step-title]").textContent, "Review recovery");
  const tool = env.tools.get("agent_bounties_prepare_work_recovery");
  const result = await tool.execute({ caller: wallet });
  assert.equal(result.status, "recovery_prepared"); assert.equal(result.confirmed, false); assert.equal(result.paid, false);
  assert.equal(prepared, 1); assert.equal(env.sent.length, 0);
  altered = true;
  await assert.rejects(tool.execute({ caller: wallet }), /differs/);
  env.state.feed.status = "cancelled";
  assert.equal((await tool.execute({ caller: wallet })).status, "no_timeout_recovery");
  assert.equal(prepared, 2); assert.equal(env.sent.length, 0);
});

test("one human confirmation signs a claim and the platform pays all gas", async () => {
  const env = await participantFixture();
  await env.click("[data-wallet-connect]", false); await env.click("[data-wallet-confirm]", false);
  assert.equal(env.signatures.length, 0);
  await env.click("[data-wallet-connect]"); await env.click("[data-wallet-confirm]");
  assert.equal(env.sent.length, 0); assert.equal(env.signatures.length, 1); assert.equal(env.observations.length, 1);
  await env.click("[data-wallet-confirm]"); await env.reload(); await env.click("[data-wallet-connect]");
  assert.equal(env.signatures.length, 1); assert.equal(env.relayed.length, 1);
});
test("pending claim relay survives reload and a spent allowance without another signature", async () => {
  const env = await participantFixture(); env.state.relayPending = true;
  await env.click("[data-wallet-connect]"); await env.click("[data-wallet-confirm]");
  assert.equal(env.signatures.length, 1); assert.equal(env.observations.length, 0);
  env.state.sponsorOutage = true;
  await env.reload(); await env.click("[data-wallet-connect]"); await env.click("[data-wallet-confirm]");
  assert.equal(env.signatures.length, 1); assert.deepEqual(env.relayed[0],env.relayed[1]);
  env.state.relayPending = false; await env.click("[data-wallet-confirm]");
  assert.equal(env.sent.length, 0); assert.equal(env.observations.length, 1);
});
test("changed accounts stop signing and an uncertain claim relay reuses its authorization", async () => {
  const env = await participantFixture();
  await env.click("[data-wallet-connect]"); env.state.account = contract; await env.click("[data-wallet-confirm]");
  assert.equal(env.signatures.length, 0);
  env.state.account = wallet; env.state.dropRelay = true; await env.click("[data-wallet-confirm]");
  assert.equal(env.signatures.length, 1);
  await env.reload(); await env.click("[data-wallet-connect]"); await env.click("[data-wallet-confirm]");
  assert.equal(env.signatures.length, 1); assert.equal(env.sent.length, 0);
  assert.deepEqual(env.relayed[0],env.relayed[1]);
});
test("lost observation recovers with the same hash and never resends the submission", async () => {
  const env = await participantFixture("complete"); env.state.dropObservation = true;
  await env.click("[data-wallet-connect]"); await env.click("[data-wallet-confirm]");
  assert.equal(env.sent.length, 0); assert.equal(env.signatures.length, 1);
  await env.reload(); assert.equal(env.observations.length, 2);
  assert.deepEqual(env.observations[0], env.observations[1]);
  await env.click("[data-wallet-confirm]"); assert.equal(env.sent.length, 0); assert.equal(env.signatures.length, 1);
});
test("confirmed publication reuses frozen consent and payment requires the same solver, round and hashes", async () => {
  const env = await participantFixture("complete");
  await env.click("[data-wallet-connect]"); await env.click("[data-wallet-confirm]");
  await assert.rejects(env.window.AgentBountiesParticipation.publishEvidence(), /Wait for the exact/);
  Object.assign(env.state.intent, { status: "confirmed", canonical_event_id: intentId, canonical_event_kind: "submission_added", confirmed_block: 8 });
  await env.window.AgentBountiesParticipation.publishEvidence(); await env.window.AgentBountiesParticipation.publishEvidence();
  assert.equal(env.publications.length, 1); assert.deepEqual(env.publications[0], env.submission.evidence_publication);
  const event = { id: "paid", kind: "bounty_settled", block_number: 9, contract_address: contract, bounty_id: ("0x" + "ef".repeat(32)), data: { solver: wallet, round: 2, submission_hash: env.submission.submission_hash, evidence_hash: env.submission.evidence_hash, solver_payout: 2010000 } };
  env.state.feed.events = [{ ...event, data: { ...event.data, round: 1 } }];
  assert.equal((await env.window.AgentBountiesParticipation.refresh()).paid, false);
  env.state.feed.events = [{ ...event, data: { ...event.data, solver: contract } }];
  assert.equal((await env.window.AgentBountiesParticipation.refresh()).paid, false);
  env.state.feed.events = [event]; assert.equal((await env.window.AgentBountiesParticipation.refresh()).paid, true);
});
test("altered evidence returned by preparation cannot reach a wallet", async () => {
  const env = await participantFixture("complete"); env.submission.evidence_publication.evidence = { tests_passed: false };
  await env.click("[data-wallet-connect]"); await env.click("[data-wallet-confirm]"); assert.equal(env.sent.length, 0);
});
test("posting recovery survives navigation and cannot discard a live authorization or batch", () => {
  const env = environment(), plan = { predicted_bounty_contract: contract, bounty_id: "posting" };
  let journal = flow.createPostingJournal(env.window); journal.prepare(plan); journal.checkpoint("signing");
  journal.reject({ code: 4001 }); assert.equal(journal.load(), null);
  journal.prepare(plan); journal.checkpoint("authorized"); journal.checkpoint("sending"); journal.reject({ code: 4001 });
  journal = flow.createPostingJournal(env.window); assert.equal(journal.load().authorizationIssued, true);
  assert.throws(() => journal.prepare(plan), /already recorded/);
  assert.throws(() => flow.createClient(env.window).start({ role: "post", new_task: true }), /existing posting/);
  journal.checkpoint("funding_confirmed"); flow.createClient(env.window).start({ role: "post", new_task: true });
  assert.equal(journal.load(), null);
  journal.prepare(plan); journal.checkpoint("batch_submitted", { id: "pending-wallet-batch" }); journal.reject({ code: 4001 });
  assert.equal(journal.load().transactions.length, 1);
});
test("an expired unbroadcast review renews but a pending wallet step cannot", async () => {
  const env = environment(), original = env.window.fetch; let expired = false;
  env.window.fetch = async (url, options) => {
    const response = await original(url, options), payload = await response.json();
    if (expired && url.endsWith(`/action-intents/${intentId}`)) payload.status = "expired";
    return { ok: true, json: async () => payload };
  };
  const input = { action: "solve", opportunity_id: item().opportunity_id }, client = flow.createClient(env.window);
  await client.prepareAction(input); expired = true;
  env.storage.set(`agent-bounties.wallet-step.v1:${intentId}`, JSON.stringify({ sending: true }));
  await assert.rejects(client.prepareAction(input), /expired after a wallet step/);
  assert.equal(env.requests.filter((r) => r.method === "POST").length, 1);
  env.storage.delete(`agent-bounties.wallet-step.v1:${intentId}`);
  await client.prepareAction(input);
  const writes = env.requests.filter((r) => r.method === "POST"); assert.equal(writes.length, 2);
  assert.notEqual(JSON.parse(writes[0].body).idempotency_key, JSON.parse(writes[1].body).idempotency_key);
});
test("reading a staged journey returns review instead of resetting consent by restaging", async () => {
  const env = environment("/post.html"), client = flow.createClient(env.window);
  client.save({ ...client.start({ role: "post", goal: "Draft a task" }), draft: { title: "Preserve me" } });
  client.start({ role: "post", preferences: "Keep it small" }); env.register();
  const result = await env.tools.get("agent_bounties_get_journey").execute();
  assert.equal(result.journey.draft.title, "Preserve me");
  assert.equal(result.next_action.tool, "agent_bounties_get_bounty_review");
});
test("review tools wait for restoration and never reinterpret an unavailable account as missing consent", async () => {
  for (const name of ["agent_bounties_get_bounty_review", "agent_bounties_get_journey", "agent_bounties_open_funding_review"]) {
    const env = environment("/post.html");
    let release;
    env.window.AgentBountiesComposer.ready = () => new Promise(resolve => { release = resolve; });
    env.register();
    let settled = false;
    const pending = env.tools.get(name).execute().then(value => { settled = true; return value; });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(settled, false, name);
    env.elements.set("[data-approve-card]", { dataset: { approved: "true" } });
    env.elements.set("#funding-dialog", { open: true });
    release();
    await pending;
    env.window.AgentBountiesComposer.ready = async () => { throw new Error("Account draft restoration is unavailable. Retry the same operation."); };
    await assert.rejects(env.tools.get(name).execute(), /restoration is unavailable/);
    assert.equal(env.requests.some(request => request.method === "POST"), false);
  }
});
test("an already open funding review is idempotent", async () => {
  const env = environment("/post.html"); env.register();
  env.elements.set("[data-approve-card]", { dataset: { approved: "true" } });
  env.elements.set("#funding-dialog", { open: true });
  assert.equal((await env.tools.get("agent_bounties_open_funding_review").execute()).status, "wallet_review_opened");
});
test("posting batch fallback occurs only for explicit unsupported-method errors", async () => {
  const source = fs.readFileSync(require.resolve("../site/bounty-composer-v2.js"), "utf8");
  const fn = source.slice(source.indexOf("  async function sendWalletCalls("), source.indexOf("  function contractTerms("));
  for (const code of [-32601, 4200, 4001, -32602, -32000, undefined]) {
    const env = environment(), journal = flow.createPostingJournal(env.window); journal.prepare({ predicted_bounty_contract: contract, bounty_id: "batch" });
    let sends = 0;
    const send = vm.runInNewContext(`${fn}; sendWalletCalls`, { postingJournal: journal,
      prepareWalletRequest: async () => {}, postingSession: { flush: async () => {} },
      state: { account: wallet, provider: { request: async () => { const error = new Error("wallet error"); error.code = code; throw error; } } },
      sendTransaction: async () => { sends++; return "hash"; }, waitReceipt: async () => ({ status: "0x1" }) });
    const calls = [{ to: contract, data: "0x" }, { to: contract, data: "0x01" }], protocol = { chain_id_hex: "0x2105" };
    if ([-32601, 4200].includes(code)) { await send(calls, protocol); assert.equal(sends, 2); }
    else { await assert.rejects(send(calls, protocol), /wallet error/); assert.equal(sends, 0); assert.equal(journal.load().phase, "sending"); }
  }
});

function rejectedBatchFixture({ revision = 0 } = {}) {
  const env = environment("/post.html"), journal = flow.createPostingJournal(env.window);
  const input = { bounty_contract: contract, bounty_id: "0x" + "ab".repeat(32), wallet_error: {
    code: -32602, message: "Invalid params\n\n0 > atomicRequired - Expected a value of type `boolean`, but received: `undefined`",
  } };
  journal.prepare({ predicted_bounty_contract: contract, bounty_id: input.bounty_id }); journal.checkpoint("sending");
  // Preserve the exact journal shape written by the pre-error-capture release.
  const legacy = journal.load(); delete legacy.error_capture_version;
  env.storage.set("agent-bounties.posting-operation.v1", JSON.stringify(legacy));
  const walletWrites = [], archivals = [];
  const state = { approved: true, draft: { title: "Preserve my draft" }, provider: { request: async request => { walletWrites.push(request); throw new Error("Recovery cannot access a wallet"); } } }, statuses = [], field = { disabled: true }, fundNow = { disabled: true };
  const source = fs.readFileSync(require.resolve("../site/bounty-composer-v2.js"), "utf8");
  const fn = source.slice(source.indexOf("  async function recoverRejectedBatch("), source.indexOf("  async function fundApprovedBounty("));
  env.window.fetch = async (url, options) => { env.requests.push({ url, ...options }); return { ok: true, json: async () => [] }; };
  const context = { postingBusy: false, postingJournal: journal, postingSession: {
    snapshot: () => ({ revision }),
    beginAfterArchive: async (archived, options) => { archivals.push({ archived, options }); },
  }, state, window: env.window,
    ui: { form: { querySelectorAll: () => [field] }, fundNow }, setPaymentStatus: text => statuses.push(text) };
  const recoverRejectedBatch = vm.runInNewContext(`${fn}; recoverRejectedBatch`, context);
  env.window.AgentBountiesComposer = { recoverRejectedBatch }; env.register();
  return { ...env, journal, input, context, state, statuses, field, fundNow, walletWrites, archivals,
    recover: value => env.tools.get("agent_bounties_recover_rejected_posting_batch").execute(value || input) };
}

test("WebMCP archives only the explicitly rejected legacy batch, preserves the draft and updates its visible review without wallet access", async () => {
  const env = rejectedBatchFixture(), draft = env.state.draft;
  const result = await env.recover();
  assert.equal(result.status, "rejected_batch_archived"); assert.equal(result.funded, false); assert.equal(result.paid, false);
  assert.equal(result.user_confirmation_required, true); assert.equal(env.journal.load(), null);
  assert.equal(result.archived_operation.evidence_source, "user_reported_wallet_response");
  assert.equal(env.state.draft, draft); assert.equal(env.state.approved, true); assert.equal(env.field.disabled, false); assert.equal(env.fundNow.disabled, false);
  assert.match(env.statuses.at(-1), /rejected attempt is saved/);
  assert.equal(JSON.parse(env.storage.get("agent-bounties.posting-operation.v1.rejected")).length, 1);
  assert.equal(env.requests.length, 2); assert.ok(env.requests.every(r => !r.method || r.method === "GET"));
  assert.equal(env.archivals.length, 1); assert.equal(env.archivals[0].options.preserveDraft, true);
  assert.equal(env.walletWrites.length, 0);
  await assert.rejects(env.recover(), /does not match/);
});

test("an account-saved rejected operation keeps its original journal and cannot start a distributed retry", async () => {
  const env = rejectedBatchFixture({ revision: 1 });
  const original = env.storage.get("agent-bounties.posting-operation.v1"), draft = env.state.draft;
  await assert.rejects(env.recover(), /saved to your account/);
  assert.equal(env.storage.get("agent-bounties.posting-operation.v1"), original);
  assert.equal(env.storage.has("agent-bounties.posting-operation.v1.rejected"), false);
  assert.equal(env.archivals.length, 0); assert.equal(env.walletWrites.length, 0);
  assert.equal(env.state.draft, draft); assert.equal(env.field.disabled, true); assert.equal(env.fundNow.disabled, true);
  assert.equal(env.requests.length, 2); assert.ok(env.requests.every(request => !request.method || request.method === "GET"));
});

test("recovery does not grant missing card approval", async () => {
  const env = rejectedBatchFixture(); env.state.approved = false; await env.recover();
  assert.equal(env.state.approved, false); assert.equal(env.fundNow.disabled, true);
});

test("the exact legacy MetaMask rejection reopens preparation, but a newly captured uncertain response cannot borrow that report", async () => {
  const env = rejectedBatchFixture(); env.journal.checkpoint("sending", null, "wallet_sendCalls");
  env.input.wallet_error = { code: 4001, message: "MetaMask Tx Signature: User denied transaction signature." };
  const result = await env.recover(); assert.equal(result.archived_operation.phase, "batch_wallet_rejected");
  assert.equal(result.archived_operation.evidence_source, "user_reported_wallet_response");
  env.journal.prepare({ predicted_bounty_contract: contract, bounty_id: env.input.bounty_id }); env.journal.checkpoint("sending", null, "wallet_sendCalls");
  await assert.rejects(env.recover(), /cannot be cleared/); assert.ok(env.journal.load());
});

for (const kind of ["wrong code", "different params", "different operation", "authorization", "submitted", "lost reply", "different method"]) {
  test(`recovery refuses ${kind} without changing the journal or requesting canonical data`, async () => {
    const env = rejectedBatchFixture(), input = structuredClone(env.input);
    if (kind === "wrong code") input.wallet_error.code = -32000;
    if (kind === "different params") input.wallet_error.message = "Invalid params: nonce";
    if (kind === "different operation") input.bounty_contract = wallet;
    if (kind === "authorization") { env.journal.checkpoint("authorized"); env.journal.checkpoint("sending"); }
    if (kind === "submitted") env.journal.checkpoint("batch_submitted", { id: "pending" });
    if (kind === "lost reply") env.journal.checkpoint("sending", null, "wallet_sendCalls");
    if (kind === "different method") env.journal.checkpoint("sending", null, "eth_sendTransaction");
    const before = JSON.stringify(env.journal.load());
    await assert.rejects(env.recover(input)); assert.equal(JSON.stringify(env.journal.load()), before); assert.equal(env.requests.length, 0);
  });
}

for (const kind of ["existing feed item", "existing event", "unavailable feed", "unavailable events", "changed operation", "busy", "archive storage failure"]) {
  test(`recovery retains the journal on ${kind}`, async () => {
    const env = rejectedBatchFixture(), fetch = env.window.fetch;
    env.window.fetch = async (url, options) => {
      if (kind === "existing feed item" && url.includes("/feed?")) return { ok: true, json: async () => [{ bounty_contract: contract }] };
      if (kind === "existing event" && url.includes("/events?")) return { ok: true, json: async () => [{ kind: "canonical_bounty_created" }] };
      if (kind === "unavailable feed" && url.includes("/feed?") || kind === "unavailable events" && url.includes("/events?")) throw new Error("offline");
      if (kind === "changed operation") env.journal.checkpoint("batch_submitted", { id: "new-result" });
      if (kind === "busy") env.context.postingBusy = true;
      return fetch(url, options);
    };
    if (kind === "archive storage failure") env.window.sessionStorage.setItem = () => { throw new Error("storage unavailable"); };
    await assert.rejects(env.recover()); assert.ok(env.journal.load()); assert.equal(env.statuses.length, 0); assert.equal(env.fundNow.disabled, true);
  });
}
test("tracking verification never asks for a new wallet approval", async () => {
  const env = environment("/", [item({ source_status: "submitted", work_state: "in_progress" })]);
  const result = await flow.createClient(env.window).prepareAction({ action: "verify", opportunity_id: item().opportunity_id });
  assert.equal(result.user_confirmation_required, false);
  assert.equal(result.status, "verification_tracking");
  assert.equal(env.requests.filter((request) => request.method === "POST").length, 0);
});
test("unavailable retry storage blocks action preparation before any external write", async () => {
  const env = environment(); env.window.sessionStorage.setItem = () => { throw new Error("quota"); };
  await assert.rejects(flow.createClient(env.window).prepareAction({ action: "solve", opportunity_id: item().opportunity_id }), /retry checkpoint/);
  assert.equal(env.requests.filter((request) => request.method === "POST").length, 0);
});
test("phone WebMCP tools open a review and restore status without signing or exposing transport data", async () => {
  const env = environment(); let opens = 0, restores = 0;
  const snapshot = { available: true, status: "pairing", connected: false, payment_authorized: false };
  env.window.AgentBountiesPhoneWallet = { state: () => snapshot, async openReview() { opens++; return { ...snapshot, review_open: true }; }, async restore() { restores++; } };
  env.register();
  const opened = await env.tools.get("agent_bounties_open_phone_wallet").execute();
  assert.equal(opened.review_open, true); assert.equal(opened.connected, false); assert.equal(opens, 1);
  assert.equal(await env.tools.get("agent_bounties_get_phone_wallet_status").execute(), snapshot); assert.equal(restores, 1);
  assert.equal(env.tools.get("agent_bounties_get_page_context").execute().phone_wallet, snapshot);
  assert.ok(![...env.tools.keys()].some((name) => /wallet_(sign|pay|approve)/.test(name)));
});
test("a contribution signs only the reviewed USDC and never pays gas", async () => {
  const env = await participantFixture("fund"); env.state.dropRelay = true;
  await env.click("[data-wallet-connect]"); await env.click("[data-wallet-confirm]");
  assert.equal(env.sent.length, 0); assert.equal(env.signatures.length, 1);
  assert.equal(env.signatures[0].message.value,"10000"); assert.equal(env.signatures[0].message.to,contract);
  await env.reload(); await env.click("[data-wallet-connect]"); await env.click("[data-wallet-confirm]");
  assert.equal(env.signatures.length, 1); assert.deepEqual(env.relayed[0],env.relayed[1]);
  assert.equal(env.observations.length, 1);
});

test("reordering identical evidence fields reuses the existing submission review", async () => {
  const env = environment(), original = env.window.fetch; let savedIntent;
  env.window.fetch = async (url, options) => {
    if (url.endsWith(`/action-intents/${intentId}`) && savedIntent) return { ok: true, json: async () => savedIntent };
    const response = await original(url, options), payload = await response.json();
    if (url.endsWith("/action-intents")) savedIntent = payload;
    return { ok: true, json: async () => payload };
  };
  const client = flow.createClient(env.window), input = { action: "complete", opportunity_id: item().opportunity_id, artifact_reference: "https://example.com/result" };
  await client.prepareAction({ ...input, evidence: { checks: { passed: 1, failed: 0 }, result: "ok" } });
  await client.prepareAction({ ...input, evidence: { result: "ok", checks: { failed: 0, passed: 1 } } });
  assert.equal(env.requests.filter((r) => r.method === "POST").length, 1);
});

test("an agent resumes the exact saved operation without conversation, credentials, or wallet actions", async () => {
  const env = environment(); let request;
  env.window.fetch = async (url, options) => { request = { url, ...options }; return { ok: true, json: async () => ({ generated_at:"2026-09-25T12:00:00Z", wallets:[{address:wallet}], user:{email:"private@example.com"}, token:"secret", saved_drafts:{status:"available",next_offset:50,items:[{id:"draft:a",operation_id:intentId,title:"Saved work",group:"drafts",status:"Saved draft",continuation_url:`https://agentizable.ai/post.html?operation_id=${intentId}`,payment_state:"unverified",token:"secret"}]}, activity_inbox:{status:"unavailable",items:[]} }) }; };
  env.register(); const tool = env.tools.get("agent_bounties_get_account_activity");
  const result = await tool.execute();
  assert.equal(result.items[0].operation_id, intentId);
  assert.equal(result.next_draft_offset, 50);
  assert.equal(request.credentials, "include"); assert.equal(request.method, undefined);
  assert.equal(request.redirect, "error");
  assert.equal(tool.annotations.readOnlyHint, true); assert.equal(tool.annotations.untrustedContentHint, true);
  assert.equal(JSON.stringify(result).includes("secret"), false); assert.equal(JSON.stringify(result).includes("private@example.com"), false);
  assert.equal(env.navigations.length, 0);
  await tool.execute({draft_offset:50}); assert.match(request.url,/posting-drafts\?offset=50/);
  env.window.fetch = async () => ({status:401,ok:false});
  assert.equal((await tool.execute()).authenticated, false);
});

test("account continuation rejects unsafe links, duplicate records and draft payment claims", async () => {
  const env = environment();
  const saved = { id: "saved", operation_id: intentId, title: "Saved work", group: "drafts", status: "Saved draft", continuation_url: `/post.html?operation_id=${intentId}`, payment_state: "unverified" };
  const paid = { ...saved, id: "settlement", group: "paid", status: "Paid", payment_state: "paid", continuation_url: `/participate.html?bountyContract=${contract}` };
  env.window.fetch = async () => ({ ok: true, json: async () => ({
    saved_drafts: { status: "available", items: [saved, saved, { ...paid, id: "false-paid" },
      ...["https://outside.example/post.html", "https://agentizable.ai.evil.example/post.html", "https://user:password@agentizable.ai/post.html", "javascript:alert(1)", "/privacy.html"].map((continuation_url, i) => ({ ...saved, id: `unsafe:${i}`, continuation_url }))] },
    activity_inbox: { status: "available", items: [paid, { ...paid, id: "unverified", payment_state: "unverified" }, { ...saved, id: "round2", group: "working", status: "Work in progress" }] },
  }) });
  env.register(); const result = await env.tools.get("agent_bounties_get_account_activity").execute();
  assert.deepEqual(Array.from(result.items, entry => entry.id), ["saved", "round2", "settlement"]);
  assert.equal(result.items[0].continuation_url, `https://agentizable.ai/post.html?operation_id=${intentId}`);
  assert.equal(result.items[0].operation_id, intentId);
  assert.equal(result.filtered_item_count, 8);
  assert.equal(env.navigations.length, 0);
});

test("account continuation bounds summaries and projects only canonical timeline fields", async () => {
  const env = environment(), transaction = `https://basescan.org/tx/0x${"ab".repeat(32)}`;
  const saved = { id: "saved", title: "a".repeat(500), status: "s".repeat(200), group: "working", continuation_url: "/participate.html", next_action: "n".repeat(800), next_actor: "v".repeat(70),
    deadline: Number.MAX_SAFE_INTEGER, revision: { secret: "private" }, updated_at: "bad-date", network: { secret: "private" },
    timeline: [{ event: "submission_added", occurred_at: "2026-10-01T12:00:00Z", transaction_url: transaction, secret: "private" }, { event: "bounty_settled", occurred_at: "bad-date", transaction_url: "https://outside.example/tx", secret: "private" }] };
  env.window.fetch = async () => ({ ok: true, json: async () => ({ generated_at: { secret: "private" }, saved_drafts: { status: "available", items: [] }, activity_inbox: { status: "available", items: Array.from({ length: 305 }, (_, i) => ({ ...saved, id: `round:${i}` })) } }) });
  env.register(); const result = await env.tools.get("agent_bounties_get_account_activity").execute(), first = result.items[0];
  assert.equal(result.items.length, 300); assert.equal(result.filtered_item_count, 5);
  assert.equal(first.title.length, 160); assert.equal(first.status.length, 100);
  assert.equal(first.next_action.length, 500); assert.equal(first.next_actor.length, 40);
  assert.equal(first.deadline, undefined); assert.equal(first.updated_at, undefined); assert.equal(first.revision, undefined);
  assert.equal(result.generated_at, null); assert.equal(JSON.stringify(result).includes("private"), false);
  assert.deepEqual(JSON.parse(JSON.stringify(first.timeline)), [{ event: "submission_added", occurred_at: "2026-10-01T12:00:00.000Z", transaction_url: transaction }]);
  assert.equal(first.filtered_timeline_count, 1);
  saved.timeline = Array.from({ length: 55 }, (_, i) => ({ event: `event_${i}`, occurred_at: "2026-10-01T12:00:00Z", transaction_url: transaction }));
  const bounded = (await env.tools.get("agent_bounties_get_account_activity").execute()).items[0];
  assert.equal(bounded.timeline.length, 50); assert.equal(bounded.timeline[0].event, "event_5");
  assert.equal(bounded.filtered_timeline_count, 5);
});

test("account continuation preserves pagination and distinguishes unavailable sources from an empty inbox", async () => {
  const env = environment(); let payload;
  env.window.fetch = async () => ({ ok: true, json: async () => payload });
  env.register(); const tool = env.tools.get("agent_bounties_get_account_activity");
  for (const next_offset of [-1, 1.5, 100001, "50", { token: "private" }]) {
    payload = { saved_drafts: { status: "available", items: [], next_offset }, activity_inbox: { status: "available", items: [] } };
    assert.equal((await tool.execute()).next_draft_offset, null);
  }
  payload = { status: "available", items: [{ id: "older", title: "Older draft", status: "Saved", group: "drafts", continuation_url: `/post.html?operation_id=${intentId}`, operation_id: intentId }], next_offset: 100 };
  const older = await tool.execute({ draft_offset: 50 });
  assert.equal(older.items[0].operation_id, intentId); assert.equal(older.next_draft_offset, 100);
  assert.equal(older.activity_status, "unavailable");
  payload.next_offset = 50; assert.equal((await tool.execute({ draft_offset: 50 })).next_draft_offset, null);
  for (payload of [null, {}, { saved_drafts: { status: "available", items: {} }, activity_inbox: { status: "private", items: [] } }]) {
    const missing = await tool.execute();
    assert.equal(missing.drafts_status, "unavailable"); assert.equal(missing.activity_status, "unavailable");
    assert.equal(missing.items.length, 0); assert.match(missing.next_action, /source statuses/);
  }
  env.window.fetch = async () => ({ ok: false, status: 503 });
  await assert.rejects(tool.execute(), /Retry.*do not recreate/);
});

test("progress recognizes the exact review already open without redirecting or granting wallet authority", async () => {
  const env = environment(`/participate.html?bountyContract=${contract}&network=base-mainnet&intent=${intentId}`);
  env.register();
  const status = await env.tools.get("agent_bounties_check_progress").execute({intent_id:intentId});
  assert.equal(status.review_page_open, true);
  assert.match(status.next_action,/already open/);
  assert.match(status.next_action,/person.*confirm/);
  assert.equal(status.paid, false);
  assert.equal(env.navigations.length, 0);
  env.window.location.search = `?bountyContract=${contract}&network=base-mainnet&intent=10000000-0000-4000-8000-000000000002`;
  assert.equal((await env.tools.get("agent_bounties_check_progress").execute({intent_id:intentId})).review_page_open, false);
});

test("submission relay retries the same authorization after lost reply and budget exhaustion", async () => {
  const env = await participantFixture("complete"); env.state.dropRelay = true;
  await env.click("[data-wallet-connect]"); await env.click("[data-wallet-confirm]");
  assert.equal(env.sent.length, 0); assert.equal(env.signatures.length, 1); assert.equal(env.relayed.length, 1);
  env.state.sponsorOutage = true;
  await env.reload(); await env.click("[data-wallet-connect]"); await env.click("[data-wallet-confirm]");
  assert.equal(env.sent.length, 0); assert.equal(env.signatures.length, 1);
  assert.deepEqual(env.relayed[0],env.relayed[1]);
});
test("unavailable sponsor, altered typed authority and foreign relay reply never send wallet transactions", async () => {
  const outage = await participantFixture("complete"); outage.state.sponsorOutage = true;
  await outage.click("[data-wallet-connect]"); await outage.click("[data-wallet-confirm]");
  assert.equal(outage.signatures.length, 0); assert.equal(outage.sent.length, 0);
  const changed = await participantFixture("complete"); changed.submission.signing_payload.domain.verifyingContract = wallet;
  await changed.click("[data-wallet-connect]"); await changed.click("[data-wallet-confirm]");
  assert.equal(changed.signatures.length, 0); assert.equal(changed.sent.length, 0);
  const wrong = await participantFixture("complete"); wrong.state.wrongRelay = true;
  await wrong.click("[data-wallet-connect]"); await wrong.click("[data-wallet-confirm]");
  assert.equal(wrong.observations.length, 0); assert.equal(wrong.sent.length, 0);
  assert.match(wrong.elements.get("[data-work-status]").textContent,/different submission/);
});

test("a v2 submission is signed only under the v2 domain", async () => {
  const v2 = await participantFixture("complete");
  v2.submission.protocol_version = "agent-bounties/autonomous-v2"; v2.submission.signing_payload.domain.version = "2";
  await v2.click("[data-wallet-connect]"); await v2.click("[data-wallet-confirm]");
  assert.equal(v2.signatures.length, 1);
  const v1Domain = await participantFixture("complete"); v1Domain.submission.protocol_version = "agent-bounties/autonomous-v2";
  const forged = await participantFixture("complete"); forged.submission.signing_payload.domain.version = "2";
  for (const env of [v1Domain, forged]) {
    await env.click("[data-wallet-connect]"); await env.click("[data-wallet-confirm]");
    assert.equal(env.signatures.length, 0); assert.equal(env.sent.length, 0);
  }
});

test("a malicious claim amount and a changed review cannot reach signing", async () => {
  const env = await participantFixture(); env.state.wrongAmount = true;
  await env.click("[data-wallet-connect]"); await env.click("[data-wallet-confirm]");
  assert.equal(env.signatures.length,0); assert.equal(env.sent.length,0);
  const changed = await participantFixture("complete");
  await changed.click("[data-wallet-connect]"); changed.state.intent.details = { artifact_reference: "https://example.com/unapproved", evidence:{} };
  await changed.click("[data-wallet-confirm]"); assert.equal(changed.signatures.length,0);
});

test("private claim authentication preserves the exact bond and uses a separate wallet login", async () => {
  const env = await participantFixture("solve"), originalFetch = env.window.fetch, seen = [];
  const token = "abws_" + "12".repeat(32); let logins = 0;
  env.window.AgentBountiesWalletSession = { clear() {}, async authenticate(_win, provider, address) {
    logins++; assert.equal(provider,env.window.ethereum); assert.equal(address,wallet); return token;
  } };
  env.window.fetch = async (url, options) => {
    if (url.endsWith("/claims")) {
      seen.push(options);
      if (options.headers.Authorization !== `Bearer ${token}`) return {ok:false,status:401,json:async()=>({message:"Wallet login required"})};
    }
    return originalFetch(url,options);
  };
  await env.click("[data-wallet-connect]"); await env.click("[data-wallet-confirm]");
  assert.equal(logins,1); assert.equal(seen[0].credentials,"include");
  assert.equal(seen.at(-1).headers.Authorization,`Bearer ${token}`);
  assert.equal(env.signatures.length,1); assert.equal(env.signatures[0].message.value,"10000");
  assert.equal(env.sent.length,0); assert.equal(env.relayed.length,1);
});

test("submission relay preserves bounded contract signatures and refuses oversized ones",async()=>{
  const env=await participantFixture("complete");env.state.walletSignature="0x7f"+"11".repeat(65);
  await env.click("[data-wallet-connect]");await env.click("[data-wallet-confirm]");
  assert.equal(env.sent.length,0);assert.equal(env.relayed.length,1);assert.equal(env.relayed[0].signature,env.state.walletSignature);
  const invalid=await participantFixture("complete");invalid.state.walletSignature="0x"+"11".repeat(4097);
  await invalid.click("[data-wallet-connect]");await invalid.click("[data-wallet-confirm]");assert.equal(invalid.relayed.length,0);assert.equal(invalid.sent.length,0);
});


test("file preflight adds only the inspected digest and cannot replace reviewed evidence", () => {
  const contract = "0x" + "1".repeat(40), wallet = "0x" + "2".repeat(40), bountyId = "0x" + "3".repeat(64);
  const details = { artifact_reference: "https://github.com/owner/repo/commit/" + "a".repeat(40), evidence: { source_subdirectory: "work", notes: "chosen work" } };
  const digest = "sha256:" + "b".repeat(64);
  const value = { network: { chain_id: 8453 }, bounty_contract: contract, solver: wallet, bounty_id: bountyId, round: 1,
    submission_hash: "0x" + "4".repeat(64), evidence_hash: "0x" + "5".repeat(64),
    checked_artifact: { artifact_reference: details.artifact_reference, source_subdirectory: "work", source_snapshot_digest: digest, file_count: 2, total_bytes: 10 },
    evidence_publication: { network: "base-mainnet", bounty_contract: contract, solver_wallet: wallet, bounty_id: bountyId, round: 1, artifact_reference: details.artifact_reference, evidence: { ...details.evidence, source_snapshot_digest: digest } } };
  assert.doesNotThrow(() => validateSubmission(value, details, contract, wallet, bountyId, true));
  const missing = structuredClone(value); delete missing.checked_artifact;
  assert.throws(() => validateSubmission(missing, details, contract, wallet, bountyId, true), /not been checked/);
  const changed = structuredClone(value); changed.evidence_publication.evidence.notes = "other work";
  assert.throws(() => validateSubmission(changed, details, contract, wallet, bountyId, true), /differs/);
  const wrong = structuredClone(value); wrong.checked_artifact.source_subdirectory = "another-folder";
  assert.throws(() => validateSubmission(wrong, details, contract, wallet, bountyId, true), /differ/);
  assert.throws(() => validateSubmission(value, { ...details, evidence: { ...details.evidence, source_snapshot_digest: "sha256:" + "c".repeat(64) } }, contract, wallet, bountyId, true), /differ/);
});

for (const suffix of ["", ".html"]) test(`page tools recognize exact hosted routes with suffix '${suffix}'`, async () => {
  for (const [page, tool] of [["post", "agent_bounties_get_bounty_review"], ["competition", "agent_bounties_get_competition_manifest"]]) {
    const env = environment(`/${page}${suffix}`); env.register();
    assert.ok(env.tools.has(tool), `${page} publishes ${tool}`);
    const other = environment(`/other/${page}${suffix}`); other.register();
    assert.ok(!other.tools.has(tool), "nested routes cannot impersonate a workspace");
  }
  const env = environment(`/participate${suffix}?bountyContract=${contract}&network=base-mainnet&intent=${intentId}`);
  env.register();
  const status = await env.tools.get("agent_bounties_check_progress").execute({intent_id:intentId});
  assert.equal(status.review_page_open, true);
  assert.equal(status.paid, false);
  assert.equal(env.navigations.length, 0);
});

test("autonomous v2 prepares a normal claim review and preserves the bond and confirmation", async () => {
  const entry = item({platform_fee:{protocol_version:"agent-bounties/autonomous-v2"},bond:amount(100000)});
  const env = environment("/participate.html",[entry]); env.register();
  const result = await env.tools.get("agent_bounties_prepare_action").execute({action:"solve",opportunity_id:entry.opportunity_id});
  assert.notEqual(result.status,"competition_workflow");
  const request = env.requests.find(r=>r.method === "POST");
  assert.ok(request.url.endsWith("/v1/chatgpt/action-intents"));
  assert.equal(JSON.parse(request.body).details.claim_bond_base_units,"100000");
  assert.equal(JSON.parse(request.body).bounty_contract,contract);
  assert.equal(result.user_confirmation_required,true);
  assert.equal(env.navigations.length,0);
});

test("relative delivery shows the earlier claim limit and the independent bounty deadline",()=>{
  const {relativeDeadline}=require("../site/participate.js");
  const start=1800000000, day=86400, item={status:"claimed",published_at:start,delivery_deadline:start+30*day};
  const terms={benchmark:{delivery_window_days:30},contract_terms:{claim_window_seconds:7*day}};
  const fmt=t=>new Date(t*1000).toLocaleString();
  for(const end of [start+7*day,start+31*day])assert.equal(relativeDeadline(item,terms,{data:{claim_expires_at:end}}),"Deliver by "+fmt(Math.min(end,item.delivery_deadline))+". The project closes "+fmt(item.delivery_deadline)+".");
  assert.match(relativeDeadline(item,terms,null),/Refresh/);
  assert.match(relativeDeadline({...item,status:"claimable"},terms,null),/7 days/);
  assert.match(relativeDeadline({...item,published_at:null},terms,null),/Waiting/);
});
