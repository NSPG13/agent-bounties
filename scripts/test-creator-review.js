"use strict";
const { test } = require("node:test"), assert = require("node:assert/strict"), vm = require("node:vm"), fs = require("node:fs");
const review = require("../site/creator-review.js"), workspace = require("../site/creator-review-workspace.js");
const contract = "0x" + "22".repeat(20), creator = "0x" + "11".repeat(20), solver = "0x" + "33".repeat(20);
const hash = (byte) => "0x" + byte.repeat(32);
function environment(options = {}) {
  const elements = new Map(), records = new Map(), requests = [], relays = [], savedReports = [];
  let rejected = false;
  const element = () => ({ hidden: true, disabled: true, textContent: "", children: [], handlers: {}, addEventListener(name, fn) { this.handlers[name] = fn; }, replaceChildren() { this.children = []; }, append(child) { this.children.push(child); } });
  const root = element(); root.querySelector = (name) => { if (!elements.has(name)) elements.set(name, element()); return elements.get(name); };
  const win = { location: { search: `?bountyContract=${contract}` }, document: { querySelector: () => root, createElement: element }, sessionStorage: { getItem: (key) => records.get(key) || null, setItem: (key, value) => records.set(key, value), removeItem: (key) => records.delete(key) } };
  vm.runInNewContext(fs.readFileSync(require.resolve("../site/evm.js"), "utf8"), { window: win, TextEncoder, BigInt, Uint8Array });
  const now = Math.floor(Date.now() / 1000), terms = { terms_hash: hash("aa"), policy_hash: hash("bb"), document: { acceptance_criteria: ["Files open", "Dimensions match"], contract_terms: { verification_window_seconds: 3600 }, benchmark: { engine: review.ENGINE, delivery_deadline: now + 1000 } } };
  const job = { bounty_contract: contract, bounty_id: hash("cc"), round: 1, solver_wallet: solver, threshold: 1, eligible_verifiers: [creator], terms, verifier_reward: "2000000", current_solver_payout: "20000000", verification_expires_at: now + 3600, submission_evidence: { artifact_hash: hash("dd"), evidence_hash: hash("ee") } };
  const submitted = { kind: "submission_added", id: "submission", contract_address: contract, bounty_id: job.bounty_id, block_number: 1, log_index: 0, data: { round: 1, solver, submission_hash: hash("dd"), evidence_hash: hash("ee") } };
  const item = { status: "submitted", bounty_contract: contract, bounty_id: job.bounty_id, creator, terms_valid: true, terms_hash: terms.terms_hash, terms, events: [submitted], ...(options.v2 ? { protocol_version: "agent-bounties/autonomous-v2" } : {}) };
  win.AgentBountiesWorkflow = { apiBase: () => "https://api.example.test", createClient: () => ({ async request(path, body) {
    if (path === "/v1/base/gas-sponsorship") return { schema: "agent-bounties/gas-sponsorship-v1", creator_verdict: { available: !options.unavailable, customer_gas_wei: "0" } };
    if (path.includes("/feed?")) return [item];
    if (path.includes("/verification-jobs?")) return [job];
    if (path.endsWith("verification-attestation-plan")) { const plan = workspace.typedData(body.attestation, options.planVersion || (options.v2 ? "2" : "1")); if (options.alteredSignature) plan.message.verifier = solver; return plan; }
    if (path.endsWith("attestation-settlement-plan")) return { from: creator, to: options.alteredTransaction ? solver : contract, value_wei: "0", data: workspace.settlementData(body.attestations[0], win.AgentBountiesEvm) };
    if (path.endsWith("creator-verdict-relay")) {
      relays.push(body);
      if (options.rejectOnce && !rejected) { rejected = true; throw new Error("Sponsor capacity temporarily unavailable"); }
      if (options.lostResponse) throw new Error("Connection lost after relay");
      return { schema: "agent-bounties/sponsored-verdict-v1", network: "base-mainnet", bounty_contract: options.wrongRelay ? solver : contract, round: 1, customer_gas_wei: "0", transaction_hash: hash("ff") };
    }
    throw new Error(`Unexpected endpoint ${path}`);
  } }) };
  win.fetch = async (url, init) => {
    const body = JSON.parse(init.body || '{}');
    savedReports.push({url,body});
    if (options.storageFails) return {ok:false,status:503};
    return {ok:true,json:async()=>({id:'00000000-0000-4000-8000-000000000001',...body})};
  };
  win.ethereum = { async request({ method }) {
    requests.push(method);
    if (method === "eth_accounts" || method === "eth_requestAccounts") return [options.foreignWallet ? solver : creator];
    if (method === "eth_chainId") return "0x2105";
    if (method === "eth_signTypedData_v4") {
      assert.ok(savedReports.some(r => r.url.endsWith('/reviews') && r.body.assessment.checks.length === 2), 'the complete explanation is saved before signing');
      return options.signature || "0x" + "ab".repeat(65);
    }
    if (method === "eth_sendTransaction") throw new Error("Creator must never pay verdict gas");
    throw new Error(method);
  } };
  workspace.start(win);
  const checks = terms.document.acceptance_criteria.map((criterion) => ({ criterion, passed: true, reason: "Verified in the supplied artifact" }));
  return { win, item, job, checks, requests, relays, savedReports, records, elements, stage: () => win.AgentBountiesCreatorReviewWorkspace.stage({ checks }), click: () => elements.get("button").handlers.click({ isTrusted: true }), refresh: () => win.AgentBountiesCreatorReviewWorkspace.refresh() };
}
test("creator review is explicit, binds a calendar deadline, and cannot replace meta verification", () => {
  const draft = { review_mode: "creator", delivery_deadline: new Date(Date.now() + 7 * 86400000).toISOString() };
  const prepared = review.prepare(draft);
  assert.equal(prepared.delivery_deadline, draft.delivery_deadline);
  assert.equal(review.deadline("2099-09-13T18:00:00-06:00"), "2099-09-13T18:00:00-06:00");
  assert.equal(review.ready(prepared.benchmark, prepared.evidence_schema), true);
  assert.equal(review.prepare({ benchmark: null }).benchmark, null);
  assert.throws(() => review.prepare({ ...draft, meta_child: {} }), /meta/);
  assert.throws(() => review.prepare({ ...draft, benchmark: { engine: "sandboxed_regression_v1" } }), /replace/);
  assert.throws(() => review.prepare({ ...draft, delivery_deadline: "Sunday 6pm" }), /timestamp/);
  assert.throws(() => review.prepare({ ...draft, delivery_deadline: "2000-01-01T00:00:00Z" }), /future/);
});
test("saved creator terms remain displayable after expiry without becoming stageable or fundable", () => {
  const draft = { review_mode: "creator", delivery_deadline: "2000-01-01T00:00:00Z", acceptance_criteria: ["Preserve these checks"] };
  draft.benchmark = { engine: review.ENGINE, delivery_deadline: Date.parse(draft.delivery_deadline) / 1000, reviewer: "creator", acceptance: "all_published_criteria" };
  draft.evidence_schema = review.evidenceSchema();
  const original = JSON.stringify(draft), displayed = review.display(draft);
  assert.equal(displayed.delivery_deadline, draft.delivery_deadline);
  assert.equal(displayed.benchmark.engine, review.ENGINE);
  assert.deepEqual(displayed.acceptance_criteria, draft.acceptance_criteria);
  assert.equal(JSON.stringify(draft), original);
  assert.equal(review.ready(displayed.benchmark, displayed.evidence_schema), false);
  assert.throws(() => review.prepare(draft), /future delivery deadline/);
  assert.throws(() => review.display({ ...draft, delivery_deadline: "yesterday" }), /timestamp/);
  assert.throws(() => review.display({ ...draft, delivery_deadline: null }), /future/);
  assert.throws(() => review.display({ ...draft, meta_child: {} }), /meta/);
  assert.throws(() => review.display({ ...draft, benchmark: { engine: "sandboxed_regression_v1" } }), /replace/);
  assert.throws(() => review.display({ ...draft, benchmark: { ...draft.benchmark, delivery_deadline: draft.benchmark.delivery_deadline + 1 } }), /does not match/);
  assert.throws(() => review.display({ ...draft, evidence_schema: {} }), /does not match/);
  assert.throws(() => review.display({ ...draft, delivery_deadline: new Date(Date.now() + 367 * 86400000).toISOString() }), /366/);
});

test("the assessment must cover exact criteria and cannot pass a late submission", () => {
  const env = environment();
  assert.equal(workspace.assessment(env.job, { checks: env.checks }).passed, true);
  assert.throws(() => workspace.assessment(env.job, { checks: [...env.checks].reverse() }), /match/);
  env.job.verification_expires_at += 1001;
  assert.equal(workspace.assessment(env.job, { checks: env.checks }).passed, false);
});
test("staging cannot sign and changed signature or transaction scopes cannot reach settlement", async () => {
  for (const option of ["alteredSignature", "alteredTransaction", "foreignWallet"]) {
    const env = environment({ [option]: true }); await env.stage(); assert.equal(env.requests.length, 0);
    await env.click(); assert.equal(env.requests.includes("eth_sendTransaction"), false);
    if (option !== "alteredTransaction") assert.equal(env.requests.includes("eth_signTypedData_v4"), false);
  }
});
test("a v2 bounty's verdict is signed only under the v2 domain", async () => {
  assert.equal(workspace.domainVersion({ protocol_version: "agent-bounties/autonomous-v2" }), "2");
  assert.equal(workspace.domainVersion({}), "1");
  const v2 = environment({ v2: true }); await v2.stage(); await v2.click();
  assert.equal(v2.requests.filter((method) => method === "eth_signTypedData_v4").length, 1);
  for (const options of [{ v2: true, planVersion: "1" }, { planVersion: "2" }]) {
    const env = environment(options); await env.stage(); await env.click();
    assert.equal(env.requests.includes("eth_signTypedData_v4"), false, "a domain that differs from the bounty's protocol is never signed");
  }
});
test("a lost relay response retries only the same signed verdict and is not payment", async () => {
  const env = environment({ lostResponse: true }); await env.stage(); await env.click(); await env.click();
  assert.equal(env.requests.filter((method) => method === "eth_sendTransaction").length, 0);
  assert.equal(env.requests.filter((method) => method === "eth_signTypedData_v4").length, 1);
  assert.equal(env.relays.length, 2); assert.deepEqual(env.relays[0], env.relays[1]);
  assert.equal(env.savedReports.filter(r => r.url.endsWith("/reviews")).length, 1, "relay retries retain one saved report");
  assert.equal(JSON.parse([...env.records.values()][0]).report_id, "00000000-0000-4000-8000-000000000001");
  assert.equal((await env.refresh()).paid, false);
  await assert.rejects(env.stage(), /recorded verdict/);
  const event = { ...env.item.events[0], kind: "bounty_settled", id: "settled", block_number: 2, data: { ...env.item.events[0].data, round: 2 } };
  env.item.events.push(event); assert.equal((await env.refresh()).paid, false);
  event.data.round = 1; assert.equal((await env.refresh()).paid, true);
});
test("sponsor outage resumes the same verdict without a second signature or customer gas", async () => {
  const env = environment({ rejectOnce: true }); await env.stage(); await env.click(); await env.click();
  assert.equal(env.requests.filter((method) => method === "eth_signTypedData_v4").length, 1);
  assert.equal(env.requests.filter((method) => method === "eth_sendTransaction").length, 0);
  assert.equal(env.relays.length, 2); assert.deepEqual(env.relays[0], env.relays[1]);
  assert.equal((await env.refresh()).status, "pending_confirmation");
});

test("unavailable sponsorship stops before signing and a mismatched relay cannot supply a receipt", async () => {
  const unavailable = environment({ unavailable: true }); await unavailable.stage(); await unavailable.click();
  assert.equal(unavailable.requests.includes("eth_signTypedData_v4"), false);
  const wrong = environment({ wrongRelay: true }); await wrong.stage(); await wrong.click();
  assert.equal((await wrong.refresh()).operation.phase, "relay_pending");
  assert.equal((await wrong.refresh()).operation.transaction_hash, null);
});

test("saved brief edits reach the shared journey and invalidate an older funding proposal", () => {
  const flow = require("../site/marketplace-workflow.js"), records = new Map(), listeners = new Map(), elements = new Map();
  const element = () => ({ value: "", textContent: "", open: false, hidden: false, required: false, placeholder: "", dataset: {}, handlers: {}, setCustomValidity(value) { this.validationMessage = value; }, addEventListener(name, fn) { this.handlers[name] = fn; }, querySelectorAll: () => [] });
  for (const name of ["#bounty-composer-form", "#bounty-composer-input", "[data-brief-budget]", "[data-brief-deadline]", "[data-brief-status]", "[data-brief-timezone]", "[data-ai-options]", "[data-export-draft]", "[data-brief-mode]", "[data-code-tests]", "[data-brief-benchmark]", "[data-brief-evidence-schema]", "[data-brief-criteria]", "[data-brief-objective]", "[data-brief-review-share]", "[data-composer-submit]", "[data-composer-label]", "[data-brief-zone-note]"]) elements.set(name, element());
  elements.get("#bounty-composer-form").querySelector = name => elements.get(name);
  const radios = ["code_tests", "human_review"].map((value) => ({ ...element(), value, checked: value === "human_review" }));
  const document = { activeElement: null, documentElement: { dataset: {} }, querySelector: (name) => elements.get(name), querySelectorAll: (name) => name === "[data-brief-evaluation]" ? radios : [], addEventListener() {} };
  // The creator's device reports Mexico City; the form always reads the deadline in that zone.
  const DeviceIntl = { ...Intl, DateTimeFormat: function (...args) { return args.length ? new Intl.DateTimeFormat(...args) : { resolvedOptions: () => ({ timeZone: "America/Mexico_City" }) }; } };
  let invalidations = 0;
  const win = { AgentBountiesWorkflow: flow, AgentBountiesPostingBrief: require("../site/posting-brief.js"), AgentBountiesComposer: { invalidate() { invalidations++; } }, document, setInterval() {},
    crypto: require("node:crypto").webcrypto, location: new URL("https://agentizable.ai/post.html"),
    sessionStorage: { getItem: (key) => records.get(key) || null, setItem: (key, value) => records.set(key, value) },
    CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options.detail; } },
    addEventListener(name, fn) { listeners.set(name, fn); }, dispatchEvent(event) { listeners.get(event.type)?.(event); } };
  vm.runInNewContext(fs.readFileSync(require.resolve("../site/posting-workspace.js"), "utf8"), { window: win, document, Intl: DeviceIntl, Date, URL, URLSearchParams, Blob });
  const goal = elements.get("#bounty-composer-input"), budget = elements.get("[data-brief-budget]"), deadline = elements.get("[data-brief-deadline]"), timezone = elements.get("[data-brief-timezone]");
  assert.equal(timezone.value, "America/Mexico_City", "the deadline uses the creator's own time zone");
  assert.match(elements.get("[data-brief-zone-note]").textContent, /America\/Mexico_City/);
  assert.ok(deadline.min && deadline.max, "the calendar only offers the next 30 days");
  assert.equal(typeof deadline.handlers.click, "function", "touching the field opens the calendar and clock");
  goal.value = "Make a dimensioned CAD model"; document.activeElement = goal; goal.handlers.input();
  const client = flow.createClient(win); assert.equal(client.load().goal, goal.value);
  assert.equal(client.load().brief.review_consent, true, "choosing to post by hand is the creator-review choice; no separate checkbox");
  assert.equal(client.load().brief.timezone, "America/Mexico_City");
  assert.equal(client.load().brief.evaluation_mode, "human_review");
  radios[0].checked = true; radios[1].checked = false; radios[0].handlers.change();
  assert.equal(client.load().brief.evaluation_mode, "code_tests");
  assert.equal(elements.get("[data-code-tests]").hidden, false, "the test fields show under Code tests");
  assert.equal(elements.get("[data-brief-benchmark]").required, true, "Code tests needs at least one test");
  assert.match(elements.get("[data-brief-review-share]").textContent, /pays the verifiers who run the tests/);
  radios[0].checked = false; radios[1].checked = true; radios[1].handlers.change();
  assert.equal(client.load().brief.evaluation_mode, "human_review");
  assert.equal(elements.get("[data-code-tests]").hidden, true, "Human review hides the test fields");
  assert.equal(elements.get("[data-brief-benchmark]").required, false);
  document.activeElement = budget; budget.value = "20"; budget.handlers.input();
  const cutoff = new Date(Date.now() + 7 * 86400000).toISOString();
  client.save({ ...client.load(), draft: { goal: goal.value, solver_reward_usdc: "18", verifier_reward_usdc: "2" }, brief: { ...client.load().brief, deadline_at: cutoff } });
  assert.notEqual(deadline.value, "", "AI staging updates the deadline even while another field has focus");
  budget.value = "25"; budget.handlers.input();
  assert.equal(client.load().brief.budget_usdc, "25"); assert.equal(client.load().draft_stale, true); assert.equal(invalidations, 1);
  assert.equal(client.load().brief.review_reward_usdc, "2.50", "the review reward is 10% of the total, never typed");
  assert.match(elements.get("[data-brief-review-share]").textContent, /10% of the total \(2\.50 USDC\)/);
  assert.ok(client.load().brief.deadline_at, "editing the budget must not erase the deadline");
  document.activeElement = deadline; deadline.value = "2026-12-10T21:00"; deadline.handlers.input();
  assert.equal(client.load().brief.deadline_at, "2026-12-10T21:00:00-06:00", "the picked time is read in the creator's zone");
  const newCutoff = "2026-12-11T21:00:23.456-06:00";
  document.activeElement = null;
  client.save({ ...client.load(), draft_stale: false, brief: { ...client.load().brief, deadline_at: newCutoff }, draft: { goal: goal.value, solver_reward_usdc: "23", verifier_reward_usdc: "2", delivery_deadline: newCutoff } });
  assert.equal(deadline.value, "2026-12-11T21:00", "restaging an exact deadline replaces old display fields");
  const before = invalidations;
  document.activeElement = budget; budget.value = "25.00"; budget.handlers.input();
  assert.equal(invalidations, before, "equivalent amount formatting preserves the proposal approval");
  assert.equal(Date.parse(client.load().brief.deadline_at), Date.parse(newCutoff));
  // A description left empty is generated from the title and criteria. The generated text
  // never returns to the field, so a later criteria edit cannot publish an outdated copy.
  const helper = win.AgentBountiesPostingBrief, criteria = elements.get("[data-brief-criteria]"), objective = elements.get("[data-brief-objective]");
  const generated = helper.fallbackGoal("Landing page", "Loads on mobile");
  document.activeElement = null;
  // A brief saved before the objective field existed has no objective or description keys.
  const { objective: _objective, description: _description, ...legacyBrief } = client.load().brief;
  client.save({ ...client.load(), goal: generated, draft_stale: false, brief: { ...legacyBrief, goal: generated, title: "Landing page", criteria: "Loads on mobile" }, draft: { ...client.load().draft, title: "Landing page", goal: generated, acceptance_criteria: ["Loads on mobile"] } });
  assert.equal(goal.value, "", "the generated description stays out of the field");
  assert.equal(objective.value, "Landing page", "one field: an older brief's title fills the objective");
  document.activeElement = budget; budget.handlers.input();
  // One field (Nov 30): the first edit of a brief saved before the objective existed moves its title
  // into the objective, which becomes the goal agents read, so that proposal is prepared again once.
  assert.equal(invalidations, before + 1, "a legacy brief's title becomes the objective and the goal");
  assert.equal(client.load().brief.goal, "Landing page");
  budget.handlers.input();
  assert.equal(invalidations, before + 1, "an untouched empty description is not a further change");
  // Criteria are written in one box, one per line.
  document.activeElement = criteria; criteria.value = "Loads on mobile\nHas a contact form"; criteria.handlers.input();
  assert.equal(client.load().brief.criteria, "Loads on mobile\nHas a contact form");
  assert.equal(client.load().brief.description, "", "the outdated generated text is not kept as the description");
  assert.equal(client.load().brief.goal, "Landing page", "the goal is the objective, not the old generated text");
  const tomorrow = new Date(Date.now() + 86400000).toISOString();
  assert.equal(client.load().brief.objective, "Landing page", "the older title is kept as the objective");
  assert.equal(helper.manualDraft({ ...client.load().brief, deadline_at: tomorrow }).title, "Landing page", "and the title still comes from it");
  assert.throws(() => helper.manualDraft({ ...client.load().brief, objective: " ", deadline_at: tomorrow }), /objective/, "the form's own briefs need an objective");
  // The objective leads the goal; the description is kept apart and follows as details.
  document.activeElement = objective; objective.value = "Get more customers to contact us"; objective.handlers.input();
  document.activeElement = goal; goal.value = "Spanish and English"; goal.handlers.input();
  assert.equal(client.load().brief.description, "Spanish and English");
  assert.equal(helper.manualDraft({ ...client.load().brief, deadline_at: tomorrow }).goal, "Get more customers to contact us\n\nDetails: Spanish and English");
  assert.equal(client.load().goal, "Get more customers to contact us\n\nDetails: Spanish and English");
  document.activeElement = null;
  client.save({ ...client.load(), updated_at: new Date().toISOString() });
  assert.equal(goal.value, "Spanish and English", "restoring shows the description, not the composed goal");
  assert.equal(objective.value, "Get more customers to contact us");
  assert.equal(client.load().brief.title, "Get more customers to contact us", "the title is the objective");
  // Only this form's own drafts are limited to 30 days; AI-prepared drafts keep their own limits.
  const mode = elements.get("[data-brief-mode]");
  mode.value = "ai"; mode.handlers.change();
  assert.equal(deadline.max, "", "the 30-day calendar limit applies to the manual form only");
  mode.value = "manual"; mode.handlers.change();
  assert.ok(deadline.max);
});

test("contract-wallet verdict preserves a wider signature through review and relay",async()=>{
 const signature="0x7f"+"ab".repeat(65);const env=environment({signature});await env.stage();await env.click();
 assert.equal(env.relays.length,1);assert.equal(env.relays[0].signature,signature);assert.equal(env.requests.includes("eth_sendTransaction"),false);
});

test("unavailable durable review storage prevents signatures and payments", async () => {
  const env=environment({storageFails:true}); await env.stage(); await env.click();
  assert.equal(env.requests.includes('eth_signTypedData_v4'),false);
  assert.equal(env.requests.includes('eth_sendTransaction'),false);
  assert.match(env.elements.get('output').textContent,/could not be saved/);
});
