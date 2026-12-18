"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const home = require("../site/solarpunk-home.js");
const postingPrompt = require("../site/posting-prompt.js");

const reviewEmailReady = {
  enabled: true, email: "reviewer@example.test", email_verified: true,
  wallet_linked: true, delivery_configured: true,
};

function deferredReviewResponse() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve: (value) => resolve({ ok: true, json: async () => value }), reject };
}

test("review emails require an explicit verified contact, linked wallet, and configured delivery", () => {
  assert.match(home.reviewNotificationView(reviewEmailReady, "google").message, /even without a project deadline/);
  const legacy = home.reviewNotificationView({ ...reviewEmailReady, email_verified: false }, "google");
  assert.match(legacy.message, /Sign in again with Google/);
  assert.equal(legacy.address, "No confirmed email yet.");
  assert.equal(legacy.confirmEmail, true);
  const unsupported = home.reviewNotificationView({ ...reviewEmailReady, email_verified: false }, "microsoft");
  assert.match(unsupported.message, /Sign out, then sign in with Google or GitHub/);
  assert.equal(unsupported.confirmEmail, false);
  const noWallet = home.reviewNotificationView({ ...reviewEmailReady, wallet_linked: false }, "github");
  assert.equal(noWallet.linkWallet, true);
  assert.match(noWallet.message, /wallet chosen to review/);
  const disabledRuntime = home.reviewNotificationView({ ...reviewEmailReady, delivery_configured: false }, "google");
  assert.match(disabledRuntime.message, /delivery is not enabled/);
  assert.doesNotMatch(disabledRuntime.message, /You’ll get an email/);
  assert.match(home.reviewNotificationView({ ...reviewEmailReady, enabled: false }, "google").message, /turned off/);
  assert.equal(home.reviewNotificationView(null, "google").disabled, true);
});

test("review preference sends only a boolean with the account cookie and no redirects", async () => {
  const calls = [], renders = [];
  const controller = home.createReviewNotificationController({
    location: { hostname: "agentizable.ai" },
    fetch: async (url, options) => {
      calls.push({ url, options });
      return { ok: true, json: async () => ({ ...reviewEmailReady, enabled: options.method === "GET" }) };
    },
  }, (state) => renders.push(state));
  assert.equal(await controller.save(false), false);
  controller.setAccount("first-account");
  assert.equal(await controller.load(), true);
  assert.equal(await controller.save(false), true);
  assert.equal(calls.length, 2);
  for (const { url, options } of calls) {
    assert.equal(url, "https://api.agentizable.ai/v1/site-auth/review-notifications");
    assert.equal(options.credentials, "include");
    assert.equal(options.redirect, "error");
    assert.equal(options.cache, "no-store");
  }
  assert.equal(calls[0].options.body, undefined);
  assert.deepEqual(JSON.parse(calls[1].options.body), { enabled: false });
  assert.equal(renders.at(-1).payload.enabled, false);
  assert.equal(await controller.save("false"), false);
  assert.equal(calls.length, 2);
});

test("late responses from a previous account cannot reveal its review contact", async () => {
  const first = deferredReviewResponse(), second = deferredReviewResponse(), renders = [];
  let count = 0;
  const controller = home.createReviewNotificationController({
    location: { hostname: "localhost" }, fetch: () => (++count === 1 ? first.promise : second.promise),
  }, (state) => renders.push(state));
  controller.setAccount("first-account");
  const oldRead = controller.load();
  await Promise.resolve();
  controller.setAccount("second-account");
  const newRead = controller.load();
  second.resolve({ ...reviewEmailReady, email: "second@example.test" });
  assert.equal(await newRead, true);
  first.resolve({ ...reviewEmailReady, email: "first@example.test" });
  assert.equal(await oldRead, false);
  assert.equal(renders.at(-1).payload.email, "second@example.test");
  assert.equal(renders.some(({ payload }) => payload?.email === "first@example.test"), false);
  controller.setAccount(null);
  assert.equal(renders.at(-1).payload, null);
  assert.equal(await controller.load(), false);
});

test("account refresh waits for an opt-out instead of restoring an older preference", async () => {
  const write = deferredReviewResponse(), renders = [], calls = [];
  const controller = home.createReviewNotificationController({
    location: { hostname: "localhost" },
    fetch: async (_, options) => {
      calls.push(options.method);
      return options.method === "GET" ? { ok: true, json: async () => reviewEmailReady } : write.promise;
    },
  }, (state) => renders.push(state));
  controller.setAccount("first-account");
  await controller.load();
  const saving = controller.save(false);
  assert.equal(renders.at(-1).payload.enabled, false, "the checkbox keeps the selected value while saving");
  assert.equal(renders.at(-1).loading, true);
  const refresh = controller.load();
  assert.equal(await controller.save(true), false);
  write.resolve({ ...reviewEmailReady, enabled: false });
  assert.equal(await saving, true);
  assert.equal(await refresh, true);
  assert.deepEqual(calls, ["GET", "POST"]);
  assert.equal(renders.at(-1).payload.enabled, false);
});

test("uncertain saves can be reconciled by a new read and cancelled account work never starts", async () => {
  const renders = [];
  let calls = 0;
  const controller = home.createReviewNotificationController({
    location: { hostname: "localhost" }, fetch: async (_, options) => {
      calls += 1;
      if (options.method === "POST") throw new Error("response lost after server commit");
      return { ok: true, json: async () => ({ ...reviewEmailReady, enabled: false }) };
    },
  }, (state) => renders.push(state));
  controller.setAccount("first-account");
  const cancelled = controller.save(true);
  controller.setAccount(null);
  assert.equal(await cancelled, false);
  assert.equal(calls, 0);
  controller.setAccount("first-account");
  assert.equal(await controller.save(false), false);
  assert.equal(renders.at(-1).error, true);
  assert.equal(await controller.load(), true);
  assert.equal(renders.at(-1).payload.enabled, false);
  assert.equal(renders.at(-1).error, false);
});

test("rolling auth deployments still require explicit server wallet proof for solving", () => {
  const wallets = [{address:"0x" + "11".repeat(20)}];
  assert.equal(home.solverSetupStatus({identity_link_status:"verified"},wallets),"ready");
  assert.equal(home.solverSetupStatus({linked:true},wallets),"ready");
  assert.equal(home.solverSetupStatus({unlinked:true},[]),"wallet_required");
  assert.equal(home.solverSetupStatus({reason:"marketplace_identity_unlinked"},[]),"wallet_required");
  assert.equal(home.solverSetupStatus({},wallets),"unavailable");
  assert.equal(home.solverSetupStatus({linked:true},[]),"unavailable");
  assert.equal(home.solverSetupStatus({identity_link_status:"verified",account_status:"unavailable",account_complete:false},wallets),"unavailable");
  assert.equal(home.solverSetupStatus({linked:true,account_complete:false},wallets),"unavailable");
  assert.equal(home.solverSetupStatus({account_status:"wallet_required",account_complete:true},[]),"unavailable");
  // Previous API: ready always carried a wallet; wallet_required meant signed in without one.
  assert.equal(home.solverSetupStatus({account_status:"ready",account_complete:true},wallets),"ready");
  assert.equal(home.solverSetupStatus({account_status:"ready",account_complete:true},[]),"unavailable");
  assert.equal(home.solverSetupStatus({account_status:"wallet_required",account_complete:false},[]),"wallet_required");
});

test("posting accounts are ready without a wallet; solving still needs one", () => {
  const wallets = [{address:"0x" + "11".repeat(20)}];
  const cardOnly = {account_status:"ready",account_complete:true,solver_status:"wallet_required",solver_ready:false};
  const solver = {account_status:"ready",account_complete:true,solver_status:"ready",solver_ready:true};
  assert.equal(home.accountSetupStatus(cardOnly,[]),"ready");
  assert.equal(home.solverSetupStatus(cardOnly,[]),"wallet_required");
  assert.equal(home.accountSetupStatus(solver,wallets),"ready");
  assert.equal(home.solverSetupStatus(solver,wallets),"ready");
  // The previous API's wallet-less account is also ready to post.
  assert.equal(home.accountSetupStatus({account_status:"wallet_required",account_complete:false},[]),"ready");
  assert.equal(home.accountSetupStatus({unlinked:true,wallets:[]},[]),"ready");
  // Solver claims must agree with the wallet list; disagreement is never proof.
  assert.equal(home.solverSetupStatus(solver,[]),"unavailable");
  assert.equal(home.solverSetupStatus(cardOnly,wallets),"unavailable");
  assert.equal(home.solverSetupStatus({...solver,solver_ready:false},wallets),"unavailable");
  assert.equal(home.solverSetupStatus({...solver,account_complete:false},wallets),"unavailable");
  // Unknown storage is never a ready account.
  const unknown = {account_status:"unavailable",account_complete:false,solver_status:"unavailable",solver_ready:false};
  assert.equal(home.accountSetupStatus(unknown,[]),"unavailable");
  assert.equal(home.accountSetupStatus({},[]),"unavailable");
});

test("scene lighting follows the declared local-time bands", () => {
  assert.equal(home.sceneBlend(0).phase, "night");
  assert.equal(home.sceneBlend(330).phase, "dawn");
  assert.equal(home.sceneBlend(600).phase, "day");
  assert.equal(home.sceneBlend(1065).weights.day, .5);
  assert.equal(home.sceneBlend(1155).weights.dusk, .5);
  assert.equal(home.sceneBlend(1260).phase, "night");
  const transition = home.sceneBlend(300).weights;
  assert.equal(transition.dawn + transition.night, 1);
});

test("scene review overrides are localhost-only", () => {
  assert.equal(home.sceneTimeOverride("?sceneTime=23:30", "localhost"), 1410);
  assert.equal(home.sceneTimeOverride("?sceneTime=05:15", "127.0.0.1"), 315);
  assert.equal(home.sceneTimeOverride("?sceneTime=23:30", "agentizable.ai"), null);
  assert.equal(home.sceneTimeOverride("?sceneTime=25:00", "localhost"), null);
});

test("OAuth provider routes and callback messages are bounded", () => {
  assert.equal(home.authProviderPath("Google"), "/auth/login/google");
  assert.equal(home.authProviderPath("github"), "/auth/login/github");
  assert.equal(home.authProviderPath("unknown"), null);
  assert.equal(
    home.authProviderPath("microsoft", { hostname: "agentizable.ai" }),
    "https://api.agentizable.ai/v1/site-auth/login/microsoft",
  );
  assert.equal(
    home.authApiPath("/session", { hostname: "agentizable.ai" }),
    "https://api.agentizable.ai/v1/site-auth/session",
  );
  assert.equal(home.authResultMessage("success", "github"), "Signed in with GitHub.");
  assert.match(home.authResultMessage("error", null, "invalid_state"), /could not be verified/i);
  assert.doesNotMatch(home.authResultMessage("error", null, "unexpected-secret"), /unexpected-secret/);
});

test("bounty assistant handoffs carry one bounded initialization message", () => {
  const prompt = home.BOUNTY_POSTING_PROMPT;
  assert.equal(prompt, postingPrompt.build());
  assert.match(prompt, /agentizable\.ai\/.well-known\/agent-bounties\.json/i);
  assert.match(prompt, /agentizable\.ai\/llms\.txt/i);
  assert.match(prompt, /Leave publication, legal, funding and payment consent to me/i);
  assert.match(prompt, /Leave wallet confirmations to me/i);
  assert.match(prompt, /discover WebMCP tools/i);
  assert.match(prompt, /preserve my answers and draft/i);
  assert.match(prompt, /only for missing business decisions/i);
  assert.match(prompt, /Never request private keys or seed phrases/i);
  assert.match(prompt, /confirmed canonical Base USDC evidence/i);
  assert.match(prompt, /check funding readiness/);
  assert.match(prompt, /phone-wallet QR pairing/);
  assert.match(prompt, /resume automatically/);
  assert.match(prompt, /never repeat uncertain transactions/);
  assert.match(prompt, /canonical creation, funding and claimability/);
  assert.match(prompt, /public ready-to-earn inventory/);
  assert.match(prompt, /Return its public link/);
  assert.match(prompt, /posting and funding remain incomplete/);
  assert.ok(prompt.length < 2500);

  const gpt = home.bountyAssistantLinks("GPT");
  const claude = home.bountyAssistantLinks("claude");
  const cursor = home.bountyAssistantLinks("cursor");
  const custom = home.bountyAssistantLinks("custom");
  const desktop = new URL(gpt.desktopUrl);
  assert.equal(desktop.protocol, "codex:");
  assert.equal(desktop.hostname, "threads");
  assert.equal(desktop.pathname, "/new");
  assert.equal(desktop.searchParams.get("browserUrl"), "https://agentizable.ai/post.html?from=webmcp");
  assert.equal(new URL(gpt.webUrl).origin, "https://chatgpt.com");
  const gptPrompt = new URL(gpt.webUrl).searchParams.get("prompt");
  assert.ok(gptPrompt.startsWith(prompt));
  assert.match(gptPrompt, /utm_source=chatgpt/);
  assert.match(gptPrompt, /canonical URL/);
  assert.equal(desktop.searchParams.get("prompt"), gptPrompt);
  assert.equal(desktop.searchParams.has("submit"), false);
  assert.equal(gpt.webPrefillsPrompt, true);
  // Claude Code's own scheme, not the Claude Desktop chat scheme.
  assert.equal(claude.desktopUrl, `claude-cli://open?q=${encodeURIComponent(prompt)}`);
  assert.equal(new URL(claude.desktopUrl).protocol, "claude-cli:");
  assert.equal(claude.desktopLabel, "Claude Code");
  assert.equal(new URL(claude.webUrl).origin, "https://claude.ai");
  assert.equal(new URL(claude.webUrl).searchParams.get("q"), prompt);
  assert.equal(cursor.desktopUrl, `cursor://anysphere.cursor-deeplink/prompt?text=${encodeURIComponent(prompt)}`);
  assert.equal(new URL(cursor.webUrl).origin, "https://cursor.com");
  assert.equal(new URL(cursor.webUrl).pathname, "/link/prompt");
  assert.equal(new URL(cursor.webUrl).searchParams.get("text"), prompt);
  assert.equal(cursor.webPrefillsPrompt, true);
  assert.equal(custom.webUrl, null);
  assert.equal(home.bountyAssistantLinks("unknown"), null);
});

test("a prompt beyond the documented Claude Code limit takes the web handoff", () => {
  const long = "x".repeat(5001);
  const links = home.bountyAssistantLinks("claude", long);
  assert.equal(links.desktopUrl, null);
  assert.equal(new URL(links.webUrl).searchParams.get("q"), long);

  // A message that still encodes within the limit keeps the terminal handoff.
  const fits = "y".repeat(4000);
  assert.equal(encodeURIComponent(fits).length <= 5000, true);
  assert.equal(home.bountyAssistantLinks("claude", fits).desktopUrl, `claude-cli://open?q=${fits}`);

  // Percent-encoding counts: 2,000 spaces encode to 6,000 characters.
  const encodesOver = " ".repeat(2000);
  assert.equal(home.bountyAssistantLinks("claude", encodesOver).desktopUrl, null);

  // The shipped posting message, with room for a typed task, stays under the limit.
  assert.equal(encodeURIComponent(home.BOUNTY_POSTING_PROMPT).length < 5000, true);
});

test("the desktop status names the recovery for an unclaimed scheme", () => {
  const claude = home.bountyAssistantLinks("claude");
  assert.equal(claude.terminalCommand, "claude");

  // Every state says what an unclaimed link means and never guesses the clipboard result.
  for (const [copied, expected] of [[true, /already on your clipboard/], [false, /copy the message above/], [null, /paste the message\./]]) {
    const status = home.desktopHandoffStatus(claude, copied);
    assert.match(status, /Requesting Claude Code\./);
    assert.match(status, /has not registered its link handler yet/);
    assert.match(status, /run claude in a terminal/);
    assert.match(status, expected);
    assert.match(status, /nothing is sent automatically/);
  }
  assert.doesNotMatch(home.desktopHandoffStatus(claude, false), /already on your clipboard/);
  assert.equal(home.desktopHandoffStatus(claude), home.desktopHandoffStatus(claude, null));

  // A provider with no terminal command keeps the original wording.
  for (const provider of ["gpt", "cursor"]) {
    const links = home.bountyAssistantLinks(provider);
    assert.equal(links.terminalCommand, undefined);
    const status = home.desktopHandoffStatus(links, true);
    assert.match(status, new RegExp(`Requesting ${links.label} desktop\\.`));
    assert.match(status, /use the web link or copy the instructions/);
    assert.doesNotMatch(status, /link handler/);
  }
});

test("desktop schemes are only fired where a desktop app can register one", () => {
  const linux = { userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/141 Safari/537.36" };
  const mac = { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15" };
  const windows = { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36" };
  const chromeOS = { userAgent: "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36" };
  const android = { userAgent: "Mozilla/5.0 (Linux; Android 16; Pixel 9a) AppleWebKit/537.36" };
  const iPadDesktopMode = { platform: "MacIntel", maxTouchPoints: 5, userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)" };

  assert.equal(home.desktopPlatform(linux), "linux");
  assert.equal(home.desktopPlatform(mac), "mac");
  assert.equal(home.desktopPlatform(windows), "windows");
  assert.equal(home.desktopPlatform(chromeOS), "chromeos");
  assert.equal(home.desktopPlatform(android), "mobile");
  assert.equal(home.desktopPlatform({ userAgentData: { mobile: true } }), "mobile");
  assert.equal(home.desktopPlatform(iPadDesktopMode), "mobile");
  assert.equal(home.desktopPlatform({}), "unknown");
  assert.equal(home.desktopPlatform({ userAgentData: { platform: "Windows" } }), "windows");

  // Claude Code, Codex and Cursor all register their schemes on every desktop platform.
  for (const platform of [mac, windows, linux, chromeOS, {}]) {
    assert.equal(home.supportsDesktopHandoff(platform), true);
  }
  assert.equal(home.supportsDesktopHandoff(), true);

  // A phone or tablet can register none of them.
  assert.equal(home.supportsDesktopHandoff(android), false);
  assert.equal(home.supportsDesktopHandoff(iPadDesktopMode), false);
  assert.equal(home.supportsDesktopHandoff({ userAgentData: { mobile: true } }), false);
});

test("desktop handoff keeps arbitrary prompt text inside one prompt parameter", () => {
  const prompt = 'A & B? #launch "prototype"\nBudget: 3 USDC; deadline: mañana';
  const links = home.bountyAssistantLinks("gpt", prompt);
  const desktop = new URL(links.desktopUrl);
  assert.ok(desktop.searchParams.get("prompt").startsWith(prompt));
  assert.deepEqual([...desktop.searchParams.keys()], ["prompt", "browserUrl"]);
  assert.equal(desktop.searchParams.get("prompt"), new URL(links.webUrl).searchParams.get("prompt"));
});

test("competition posting handoffs preserve only live canonical context", () => {
  const contract = "0x1111111111111111111111111111111111111111";
  const request = home.parseCompetitionPostingRequest(`?parentCompetition=${contract}&network=base-mainnet`);
  assert.deepEqual(request, { requested: true, valid: true, contract, network: "base-mainnet" });
  assert.equal(home.parseCompetitionPostingRequest("").requested, false);
  assert.equal(home.parseCompetitionPostingRequest(`?parentCompetition=${contract}&network=base-sepolia`).valid, false);

  const item = {
    opportunity_id: `open-competition-v2:base-mainnet:${contract}`,
    source_id: contract,
    network: "base-mainnet",
    source_status: "active",
    work_state: "claimable",
    payment_state: "escrowed",
    payment_committed: true,
    verification_ready: true,
    competition_mode: "best_score",
    evidence_requirements: {
      program_profile: "forward-canonical-gmv-attribution-metric-v2",
      scoring_window: {
        starts_at: "2026-08-24T00:00:00Z",
        ends_at: "2026-08-31T00:00:00Z",
      },
    },
  };
  assert.equal(home.competitionPostingItem({ schema_version: "agent-bounties/opportunity-projection-v1", items: [item] }, request), item);
  assert.throws(() => home.competitionPostingItem({ schema_version: "agent-bounties/opportunity-projection-v1", items: [{ ...item, verification_ready: false }] }, request));

  const prompt = home.competitionPostingPrompt(item);
  assert.match(prompt, new RegExp(contract));
  assert.match(prompt, /2026-08-24T00:00:00Z through 2026-08-31T00:00:00Z/);
  assert.match(prompt, /ask me to fill only its bracketed placeholders/i);
  assert.match(prompt, /complete win, loss, and expected economics/i);
  assert.doesNotMatch(prompt, /Begin by asking/);
  assert.match(new URL(home.bountyAssistantLinks("gpt", prompt).webUrl).searchParams.get("prompt"), /utm_source=chatgpt/);
});

test("wallet linking helpers encode exact EIP-191 input without exposing raw errors", () => {
  assert.equal(
    home.shortWalletAddress("0x1234567890abcdef1234567890abcdef12345678"),
    "0x123456…345678",
  );
  assert.equal(home.utf8Hex("Link wallet"), "0x4c696e6b2077616c6c6574");
  assert.match(home.walletLinkErrorMessage({ code: 4001 }), /cancelled/i);
  assert.match(home.walletLinkErrorMessage({ reason: "wallet_signature_invalid" }), /did not prove control/i);
  assert.doesNotMatch(home.walletLinkErrorMessage({ reason: "secret-provider-error" }), /secret-provider-error/);
});

test("account dashboard formats linked evidence and bounty activity", () => {
  const view = home.accountDashboardView({
    data_status: "available",
    wallets: [{ address: "0x1234567890abcdef1234567890abcdef12345678", linked_at: "2026-08-23T00:00:00Z" }],
    stats: {
      participating_bounties: 3,
      completed_posted_bounties: 12,
      earned_usdc: "1250.5",
      spent_usdc: "84",
      leaderboard_rank: 7,
    },
    activities: {
      participating: [{ title: "Audit the settlement index", status: "Evidence review" }],
      completed_posts: [{ title: "Design the agent handoff", status: "Settled" }],
    },
  });
  assert.equal(view.available, true);
  assert.equal(view.participating, "3");
  assert.equal(view.completedPosts, "12");
  assert.equal(view.earned, "1,250.50 USDC");
  assert.equal(view.spent, "84.00 USDC");
  assert.equal(view.rank, "#7");
  assert.equal(view.participatingItems[0].title, "Audit the settlement index");
  assert.equal(view.wallets[0].label, "0x123456…345678");
});

test("account dashboard never fabricates values for unlinked or malformed evidence", () => {
  const unlinked = home.accountDashboardView({
    data_status: "unavailable",
    reason: "marketplace_identity_unlinked",
  });
  assert.equal(unlinked.available, false);
  assert.equal(unlinked.earned, "—");
  assert.match(unlinked.message, /link and verify a wallet/i);

  const malformed = home.accountDashboardView({
    data_status: "available",
    stats: { participating_bounties: -1 },
    activities: { participating: [], completed_posts: [] },
  });
  assert.equal(malformed.available, false);
  assert.equal(malformed.rank, "—");
});

test("daily scene seeds are deterministic", () => {
  const first = home.seededRandom("2026-08-22:review");
  const second = home.seededRandom("2026-08-22:review");
  assert.deepEqual([first(), first(), first()], [second(), second(), second()]);
  assert.notEqual(home.seededRandom("one")(), home.seededRandom("two")());
});

test("procedural flame motion stays natural and bounded", () => {
  const samples = Array.from({ length: 240 }, (_, index) => home.flameMotion(index / 30, .73, 1.8));
  assert.ok(samples.every((sample) => sample.sway >= -1 && sample.sway <= 1));
  assert.ok(samples.every((sample) => sample.lift >= .78 && sample.lift <= 1));
  assert.ok(samples.some((sample, index) => index > 0 && Math.abs(sample.sway - samples[index - 1].sway) > .001));
  assert.ok(samples.every((sample, index) => index === 0 || Math.abs(sample.lift - samples[index - 1].lift) < .03));
});

function readyItem(overrides = {}) {
  return {
    source_type: "canonical_base",
    work_state: "claimable",
    payment_state: "escrowed",
    payment_committed: true,
    verification_ready: true,
    source_id: "0x" + "1".repeat(40), network: "base-mainnet", source_status: "claimable",
    competition_mode: "exclusive_claim", terms_hash: "0xabc", deadline: "2026-09-01T00:00:00Z",
    reward: { amount: "1000000", decimals: 6, unit: "base_units" },
    funded_amount: { amount: "1000000", decimals: 6, unit: "base_units" },
    funding_target: { amount: "1000000", decimals: 6, unit: "base_units" },
    created_at: "2026-08-20T12:00:00Z",
    ...overrides,
  };
}

function evidence(overrides = {}) {
  return {
    schema_version: "agent-bounties/opportunity-projection-v1", network: "base-mainnet",
    applied_view: "ready_to_earn",
    degraded: false,
    source_statuses: [{ source_type: "canonical_base", available: true }],
    items: [readyItem(), readyItem({ created_at: "2026-07-01T12:00:00Z" })],
    ...overrides,
  };
}

function platform(overrides = {}) {
  return {
    marketplace_payout_volume: {
      lifetime: { usdc: "23.75" },
      lifetime_settled_rounds: 12,
    },
    daily: [
      { day: "2026-08-20", settled_rounds: 2 },
      { day: "2026-07-01", settled_rounds: 8 },
    ],
    ...overrides,
  };
}

test("market snapshot exposes only truthful canonical evidence", () => {
  const snapshot = home.marketSnapshot(platform(), evidence(), Date.parse("2026-08-22T12:00:00Z"));
  assert.deepEqual(snapshot, {
    payout: 23.75,
    live: 2,
    coverage: { state: "complete", limited: false, missing: [], message: "" },
    listed: 2,
    completed: 12,
    availability: { now: 2, upcoming: 0, ended: 0, closed: 0, unavailable: 0, direct: 2, competition: 0, child_funding: 0, unknown: 0 },
    completedThisWeek: 2,
  });
});

test("the status under the metrics shows a coverage notice only when no listing loaded", () => {
  const availability = { now: 1, upcoming: 0, ended: 0, closed: 0, unavailable: 0, direct: 1, competition: 0, child_funding: 0, unknown: 0 };
  const partial = { state: "partial", limited: false, missing: ["autonomous-v2"], message: "We can’t load the full list right now (missing: v2 bounties). The full count is unknown." };
  const limited = { state: "complete", limited: true, missing: [], message: "Showing a limited page of checked listings; the full count is unknown." };
  assert.deepEqual(home.metricNotice({ coverage: partial, availability, listed: 1 }), { text: "", hidden: true, state: "ready" }, "a partial feed with listings shows no notice");
  assert.deepEqual(home.metricNotice({ coverage: limited, availability, listed: 300 }), { text: "", hidden: true, state: "ready" }, "a limited page with listings shows no notice");
  assert.deepEqual(home.metricNotice({ coverage: partial, availability, listed: 0 }), { text: partial.message, hidden: false, state: "partial" }, "nothing loaded still explains why");
  const unavailable = { state: "unavailable", limited: false, missing: ["autonomous"], message: "We can’t load the list right now. Availability is unknown, not zero; try Refresh." };
  assert.deepEqual(home.metricNotice({ coverage: unavailable, availability, listed: 0 }), { text: unavailable.message, hidden: false, state: "unavailable" });
  assert.equal(home.metricNotice({ coverage: partial, availability: { ...availability, unavailable: 1 }, listed: 1 }).text, "Open-now total is unconfirmed while some timing is unavailable. See All funded on the board.", "unknown timing is still explained");
});

test("partial, delayed, malformed, and non-ready evidence fail closed", () => {
  assert.throws(() => home.marketSnapshot(platform(), evidence({ degraded: true })));
  assert.throws(() => home.marketSnapshot(platform(), evidence({ source_statuses: [] })));
  assert.throws(() => home.marketSnapshot(platform(), evidence({ items: [readyItem({ verification_ready: false })] })));
  assert.throws(() => home.marketSnapshot(platform({ marketplace_payout_volume: {} }), evidence()));
  assert.throws(() => home.marketSnapshot(null, null));
});

test("saved work stays resumable without wallet statistics and rejects unsafe links or draft payment claims", () => {
  const saved = { id: "draft:a", title: "My saved draft", status: "Saved draft", group: "drafts", continuation_url: "https://agentizable.ai/post.html?operation_id=a", payment_state: "unverified", next_actor: "you", next_action: "Continue review", updated_at: "2026-09-25T10:00:00Z" };
  const view = home.accountInboxView({ data_status: "unavailable", reason: "marketplace_identity_unlinked", saved_drafts: {status: "available", items: [saved, {...saved,id:"unsafe",continuation_url:"https://attacker.example/post.html"}, {...saved,id:"fakepaid",group:"paid",payment_state:"paid"}]} });
  assert.equal(view.draftsAvailable, true);
  assert.equal(view.activityAvailable, false);
  assert.equal(view.groups.flatMap(group => group.items).length, 1);
  assert.equal(view.groups.find(group => group.id === "drafts").items[0].href, saved.continuation_url);
  const activity = home.accountInboxView({ saved_drafts: {status:"available",items:[]}, activity_inbox: {status:"available",items:[{...saved,id:"round1",group:"completed",status:"Review expired · bond returned",payment_state:"unpaid",continuation_url:"/participate.html?bountyContract=0x11",deadline:9007199254740991}]} });
  assert.equal(activity.groups.find(group => group.id === "completed").items[0].deadline, null);
  assert.equal(activity.groups.find(group => group.id === "paid").items.length, 0);
});

test("your activity lists urgent work first, explains only outages and offers Delete only for drafts with no wallet step", () => {
  const draft = (id, extra = {}) => ({ id: `draft:${id}`, operation_id: id, title: `Draft ${id.slice(0, 4)}`, group: "drafts", status: "Saved draft",
    next_actor: "you", next_action: "Continue reviewing this saved draft.", continuation_url: `https://agentizable.ai/post.html?operation_id=${id}`, revision: 2, can_delete: true, ...extra });
  const clean = "11111111-1111-4111-8111-111111111111", walletStep = "22222222-2222-4222-8222-222222222222", pending = "33333333-3333-4333-8333-333333333333";
  const view = home.accountInboxView({
    saved_drafts: { status: "available", items: [draft(clean), draft(walletStep, { can_delete: false }), draft(pending, { group: "needs_action", status: "Check posting status" })] },
    activity_inbox: { status: "available", items: [] },
  });
  assert.deepEqual(view.groups.map(group => group.id), ["needs_action", "recover_funds", "working", "awaiting_review", "drafts", "paid", "completed"]);
  assert.equal(view.message, "", "routine notes are gone");
  const drafts = view.groups.find(group => group.id === "drafts").items;
  assert.deepEqual(drafts.map(item => [item.operationId, item.deletable, item.revision]), [[clean, true, 2], [walletStep, false, 2]]);
  assert.equal(view.groups.find(group => group.id === "needs_action").items[0].deletable, false, "an operation needing reconciliation is never deletable");
  const forged = home.accountInboxView({ saved_drafts: { status: "available", items: [draft("not-a-uuid"), draft(clean, { revision: 0 })] } });
  assert.equal(forged.groups.find(group => group.id === "drafts").items.some(item => item.deletable), false, "malformed ids or revisions are never sent");
  assert.match(home.accountInboxView({ saved_drafts: { status: "unavailable" } }).message, /temporarily unavailable/);
});
