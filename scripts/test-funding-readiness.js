"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");

const root = path.resolve(__dirname, "..");
const wallet = `0x${"a".repeat(40)}`;
const usdc = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const postingProtocol = require("../site/protocol-v2.json");
const recoveryProtocol = require("../site/protocol.json");
const runScript = (context, name) => vm.runInContext(fs.readFileSync(path.join(root, "site", name), "utf8"), context, { filename: name });

function helperContext(fetch) {
  const context = vm.createContext({ window: {}, AbortController, setTimeout, clearTimeout, fetch });
  runScript(context, "funding-readiness.js");
  return context.window.AgentBountiesFundingReadiness;
}

test("USDC shortfall keeps exact six-decimal arithmetic and never fabricates a fiat quote", () => {
  const api = helperContext();
  assert.equal(api.shortfall(api.parseUsdc("5"), api.parseUsdc("1.234567")), 3765433n);
  assert.equal(api.formatUnits(3765433n), "3.765433");
  assert.equal(api.shortfall(5n, 8n), 0n);
  assert.throws(() => api.parseUsdc("0.0000001"));
  assert.throws(() => api.parseUsdc("1e6"));
  assert.throws(() => api.shortfall(-1n, 0n));
});

test("readiness pins public Base balances to one block, without connecting or signing", async () => {
  const api = helperContext();
  const calls = [];
  const provider = { async request(request) {
    calls.push(request);
    return { eth_chainId: "0x2105", eth_blockNumber: "0x123", eth_getBalance: "0x12", eth_call: "0x1e8480" }[request.method];
  } };
  const result = await api.readBalances({ wallet, usdcAddress: usdc, provider });
  assert.equal(result.eth, 18n);
  assert.equal(result.usdc, 2000000n);
  assert.equal(calls[2].params[1], "0x123");
  assert.equal(calls[3].params[1], "0x123");
  assert.equal(calls[3].params[0].to, usdc);
  assert.equal(calls.some(({ method }) => /sign|Accounts|sendTransaction|switch/.test(method)), false);
});

test("readiness rejects wrong network, token, malformed balances and a stalled provider", async () => {
  const api = helperContext();
  await assert.rejects(api.readBalances({ wallet, provider: { request: async () => "0x1" } }), /Base mainnet/);
  await assert.rejects(api.readBalances({ wallet, usdcAddress: wallet }), /native Base USDC/);
  await assert.rejects(api.readBalances({ wallet, provider: { request: async () => "garbage" } }), /invalid balance/);
  await assert.rejects(api.readBalances({ wallet, provider: { request: () => new Promise(() => {}) }, timeoutMs: 5 }), /timed out/);
});

test("phone balances bypass stalled wallet RPC while checking both wallet and public Base networks", async () => {
  const walletCalls = [], publicCalls = [];
  let walletChain = "0x2105", publicChain = "0x2105";
  const api = helperContext(async (url, options) => {
    assert.equal(url, "https://mainnet.base.org");
    assert.equal(options.credentials, "omit");
    const call = JSON.parse(options.body); publicCalls.push(call);
    return { ok: true, json: async () => ({ result: { eth_chainId: publicChain, eth_blockNumber: "0x123", eth_call: "0x0", eth_getBalance: "0x12" }[call.method] }) };
  });
  const provider = { request: async ({ method }) => {
    walletCalls.push(method);
    if (method === "eth_chainId") return walletChain;
    return new Promise(() => {});
  } };
  const result = await api.readBalances({ wallet, provider, usePublicRpc: true, timeoutMs: 50 });
  assert.deepEqual(walletCalls, ["eth_chainId"]);
  assert.equal(result.usdc, 0n); assert.equal(result.eth, 18n);
  assert.equal(publicCalls[2].params[1], "0x123"); assert.equal(publicCalls[3].params[1], "0x123");
  walletChain = "0x1";
  await assert.rejects(api.readBalances({ wallet, provider, usePublicRpc: true }), /Base mainnet/);
  assert.equal(publicCalls.length, 4, "A wrong wallet chain never gets bypassed by a public Base read");
  walletChain = "invalid";
  await assert.rejects(api.readBalances({ wallet, provider, usePublicRpc: true }), /invalid network/);
  walletChain = "0x2105"; publicChain = "0x1";
  await assert.rejects(api.readBalances({ wallet, provider, usePublicRpc: true }), /Base mainnet/);
  const stalled = helperContext(() => new Promise(() => {}));
  await assert.rejects(stalled.readBalances({ wallet, provider, usePublicRpc: true, timeoutMs: 5 }), /timed out/);
});

function postingWalletFixture({ balanceFailure = false } = {}) {
  const elements = new Map(), statuses = [], walletCalls = [], balanceReads = [];
  const element = (selector) => {
    if (!elements.has(selector)) elements.set(selector, { hidden: false, disabled: false, textContent: "", dataset: {}, children: [], handlers: {},
      append(...children) { this.children.push(...children); }, addEventListener(type, handler) { this.handlers[type] = handler; } });
    return elements.get(selector);
  };
  let nextElement = 0;
  const document = { createElement: () => element(`created-${nextElement++}`), querySelector: element };
  const ui = Object.fromEntries(["cryptoMethod", "walletPanel", "walletOptions", "walletMessage", "fundNow", "account", "requiredUsdc", "usdcBalance", "ethBalance", "readiness", "fundingHelp", "missingUsdc"].map(name => [name, element(name)]));
  ui.onramps = []; ui.dialog = { querySelector: () => null };
  const phone = { request: async ({ method }) => { walletCalls.push(method); if (method === "eth_requestAccounts") return [wallet]; if (method === "eth_chainId") return "0x2105"; throw new Error("Unexpected wallet request: " + method); }, on() {} };
  // The saved wallet in these fixtures was linked from a phone wallet, as the account records it.
  const state = { linkedWallets: [{ address: wallet, wallet_type: "mobile", provider_id: "walletconnect" }], account: wallet, provider: null, approved: true, fundingUsdc: 2.01, balances: { usdc: 99999999n } };
  const helper = helperContext();
  const window = { addEventListener() {}, AgentBountiesPhoneWallet: { provider: phone }, AgentBountiesWalletLink: { select: async () => ({ provider: phone, kind: "phone", label: "Phone wallet" }) },
    AgentBountiesFundingReadiness: { ...helper, readBalances: async (input) => {
      balanceReads.push(input);
      if (balanceFailure) throw new Error("Base balance check timed out");
      assert.equal(input.usePublicRpc, Boolean(input.provider === phone));
      return { wallet, usdc: 0n, eth: 18n, blockNumber: "0x123" };
    } } };
  const context = vm.createContext({ window, document, ui, state, URL,
    v2FundingAmounts: () => ({ total: 2160000n }), legalBinding: () => "fixture-binding", v2CreationResumable: () => false,
    walletReadinessVersion: 0, walletConnecting: false, postingBusy: false, renderFundingGuide() {},
    discoverWallets: async () => [{ provider: phone, info: { name: "Phone wallet" } }], providerName: item => item.info?.name || "Wallet",
    loadProtocol: async () => ({ native_usdc: usdc, chain_id_hex: "0x2105" }),
    switchToBase: async provider => { assert.equal(await provider.request({ method: "eth_chainId" }), "0x2105"); },
    savedLegalAcceptance: async () => null, usdcBaseUnits: value => helper.parseUsdc(value), formatUsdc: value => Number(value).toFixed(2),
    postingJournal: { load: () => null }, postingSession: { canContinue: () => false, snapshot: () => ({ conflict: false }) },
    updatePostingTracker() {}, updatePostingCost() {}, track() {}, setPaymentStatus: text => statuses.push(text),
  });
  const source = fs.readFileSync(path.join(root, "site/bounty-composer-v2.js"), "utf8");
  const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end));
  const api = vm.runInContext([
    section("  async function prepareWalletContinuation()", "  async function loadProtocol()"),
    section("  async function connectWallet(", "  function addressWord("),
    section("  async function refreshWalletReadiness()", "  function updatePostingCost("),
    "({ chooseCryptoWallet, connectWallet, refreshWalletReadiness })",
  ].join("\n"), context);
  return { ...api, state, ui, context, window, phone, element, statuses, walletCalls, balanceReads };
}

test("top-up saves the approved operation before same-tab navigation and binds the return review", async () => {
  const operation = "11111111-1111-4111-8111-111111111111";
  const calls = [], statuses = [];
  let blocked = false;
  const context = vm.createContext({ URL, postingBusy: false,
    state: { account: wallet, fundingUsdc: 2.01, accountSession: { authenticated: true } },
    postingSession: { async flush(options) { calls.push(["save", options.requireServer]); if (blocked) throw new Error("Draft changed on another device"); }, snapshot: () => ({ operation_id: operation }) },
    window: { AgentBountiesFundingReadiness: helperContext(), location: { href: "https://agentizable.ai/post.html?analytics=off", assign: url => calls.push(["navigate", url]) }, open: () => { throw new Error("Popups are blocked"); } },
    v2FundingAmounts: () => ({ total: 2160000n }),
    formatUsdc: value => value.toFixed(2), setPaymentStatus: text => statuses.push(text),
  });
  const source = fs.readFileSync(path.join(root, "site/bounty-composer-v2.js"), "utf8");
  const open = vm.runInContext(source.slice(source.indexOf("  async function openWalletTopUp("), source.indexOf("  async function chooseCryptoWallet()")) + "\nopenWalletTopUp", context);
  let prevented = 0;
  await open({ preventDefault() { prevented++; } });
  assert.equal(prevented, 1); assert.deepEqual(calls[0], ["save", true]);
  const destination = new URL(calls[1][1]), back = new URL(destination.searchParams.get("return"));
  assert.equal(destination.pathname, "/onramp.html"); assert.equal(destination.searchParams.get("amount"), "2.16");
  assert.equal(destination.searchParams.get("wallet"), wallet); assert.equal(destination.searchParams.get("operation_id"), operation);
  assert.equal(back.pathname, "/post.html"); assert.equal(back.searchParams.get("operation_id"), operation);
  assert.equal(back.searchParams.get("analytics"), "off"); assert.equal(back.searchParams.get("funding_review"), "1");
  assert.equal(back.hash, "#bounty-preview");
  calls.length = 0; blocked = true;
  await open({ preventDefault() {} });
  assert.equal(calls.length, 1); assert.match(statuses.at(-1), /Draft changed.*draft remains here/);
  calls.length = 0; context.postingBusy = true;
  await open({ preventDefault() {} }); assert.equal(calls.length, 0);
});

test("both phone entry points reuse the connection, show the shortfall and make no payment request", async () => {
  for (const route of ["direct", "chooser"]) {
    const env = postingWalletFixture();
    await env.chooseCryptoWallet();
    const buttons = env.ui.walletOptions.children;
    if (route === "direct") await buttons.find(button => button.children[0]?.textContent === "Phone wallet").handlers.click();
    else {
      await buttons[0].handlers.click(); await buttons[0].handlers.click();
      assert.equal(buttons.filter(button => button.textContent === "Use this wallet").length, 1);
      await buttons.find(button => button.textContent === "Use this wallet").handlers.click();
    }
    assert.equal(env.state.provider, env.phone);
    assert.match(env.element("[data-wallet-state]").textContent, /Connected for this session.*USDC shortfall/);
    assert.equal(env.ui.missingUsdc.textContent, "2.16 USDC");
    assert.equal(env.ui.fundNow.disabled, true);
    assert.deepEqual(env.walletCalls, ["eth_requestAccounts", "eth_chainId"]);
    assert.ok(env.statuses.some(text => text.startsWith("Wallet connected.")));
    assert.equal(env.context.walletConnecting, false);
  }
});

test("failed balance reads retain a single connection action and never leave stale funds enabled", async () => {
  const env = postingWalletFixture({ balanceFailure: true });
  await env.chooseCryptoWallet();
  await env.ui.walletOptions.children[0].handlers.click();
  const use = env.ui.walletOptions.children.find(button => button.textContent === "Use this wallet");
  assert.equal(use.hidden, false, "Connection cannot be gated on balance RPC availability");
  await use.handlers.click();
  assert.equal(env.state.provider, env.phone);
  assert.equal(env.state.balances, null);
  assert.equal(env.ui.fundNow.disabled, true);
  assert.equal(env.ui.usdcBalance.textContent, "Unavailable");
  assert.match(env.element("[data-wallet-state]").textContent, /Connected for this session.*Recheck/);
});

test("an older readiness result cannot overwrite a new wallet selection or newer failed check", async () => {
  const env = postingWalletFixture();
  const pending = [];
  env.window.AgentBountiesFundingReadiness.readBalances = () => new Promise((resolve, reject) => pending.push({ resolve, reject }));
  const first = env.refreshWalletReadiness();
  await new Promise(setImmediate);
  const second = env.refreshWalletReadiness();
  await new Promise(setImmediate);
  pending[1].reject(new Error("newer failure"));
  await assert.rejects(second, /newer failure/);
  pending[0].resolve({ usdc: 100000000n, eth: 18n }); await first;
  assert.equal(env.state.balances, null); assert.equal(env.ui.fundNow.disabled, true);
  assert.equal(env.ui.usdcBalance.textContent, "Unavailable");
  const old = env.refreshWalletReadiness(); await new Promise(setImmediate);
  env.state.account = `0x${"b".repeat(40)}`;
  pending[2].resolve({ usdc: 100000000n, eth: 18n }); await old;
  assert.equal(env.state.balances, null); assert.equal(env.ui.fundNow.disabled, true);
});

test("fee estimate includes live L1, L2 and operator fees without advertising a guaranteed maximum", async () => {
  const api = helperContext();
  const calls = [];
  const provider = { async request(request) {
    calls.push(request);
    if (request.method === "eth_call") return request.params[0].data.startsWith("0xf1c7a58b") ? "0x64" : "0x7";
    return { eth_chainId: "0x2105", eth_blockNumber: "0x123", eth_gasPrice: "0x3", eth_estimateGas: "0x5208" }[request.method];
  } };
  const result = await api.estimateFees({ provider, wallet, calls: [{ to: wallet, data: "0x1234", value: "0x0" }] });
  assert.equal(result.status, "estimated");
  assert.equal(result.calls[0].l2ExecutionWei, 63000n);
  assert.equal(result.calls[0].l1DataWei, 100n);
  assert.equal(result.calls[0].operatorWei, 7n);
  assert.equal(result.estimatedTotalWei, 63107n);
  assert.equal(result.maximumWei, null);
  assert.equal(calls.filter(({ method }) => method === "eth_call").every(({ params }) => params[1] === "0x123"), true);
  assert.equal(calls.find(({ method }) => method === "eth_estimateGas").params[0].data, "0x1234");
  assert.equal(calls.some(({ method }) => /sign|sendTransaction/.test(method)), false);
});

test("missing L1 or operator cost and failed allowance simulation never become zero-cost estimates", async () => {
  const api = helperContext();
  for (const fail of ["l1", "operator", "simulation"]) {
    const provider = { async request({ method, params }) {
      if (method === "eth_estimateGas" && fail === "simulation") throw new Error("missing allowance");
      if (method === "eth_call") {
        const isL1 = params[0].data.startsWith("0xf1c7a58b");
        if ((isL1 && fail === "l1") || (!isL1 && fail === "operator")) throw new Error("oracle unavailable");
        return "0x64";
      }
      return { eth_chainId: "0x2105", eth_blockNumber: "0x123", eth_gasPrice: "0x3", eth_estimateGas: "0x5208" }[method];
    } };
    const result = await api.estimateFees({ provider, wallet, calls: [{ to: wallet, data: "0x1234" }] });
    assert.equal(result.status, "partial");
    assert.equal(result.estimatedTotalWei, null);
    assert.equal(result.maximumWei, null);
    assert.ok(result.calls[0].error);
  }
  const timed = await api.estimateFees({ provider: { request: () => new Promise(() => {}) }, wallet, calls: [{ to: wallet }], timeoutMs: 5 });
  assert.equal(timed.status, "unavailable");
  assert.equal(timed.estimatedTotalWei, null);
});

test("wallet review distinguishes an allowance from the later funding transfer", () => {
  const api = helperContext();
  const factory = `0x${"b".repeat(40)}`, bounty = `0x${"c".repeat(40)}`;
  const word = (value) => BigInt(value).toString(16).padStart(64, "0");
  const allowance = { to: usdc, value_wei: 0, data: `0x095ea7b3${factory.slice(2).padStart(64, "0")}${word(5000000)}` };
  const args = Array(19).fill(word(0)); args[7] = word(1800000000); args[14] = word(17 * 32); args[15] = word(5000000); args[17] = word(1); args[18] = wallet.slice(2).padStart(64, "0");
  const creation = { to: factory, value_wei: 0, data: `0x9d2e414c${args.join("")}` };
  const context = { chainId: 8453, usdcAddress: usdc, factoryAddress: factory, bountyAddress: bounty, fundingUsdcUnits: 5000000n, validatedCalls: [allowance, creation] };
  const first = api.describeWalletCalls({ calls: [allowance], context });
  assert.equal(first.calls[0].kind, "allowance");
  assert.equal(first.calls[0].spender, factory);
  assert.equal(first.transferUsdcUnits, 0n);
  assert.match(first.summary, /No USDC moves/);
  assert.match(first.summary, /no automatic expiry/);
  const batch = api.describeWalletCalls({ calls: [allowance, creation], context });
  assert.equal(batch.transferUsdcUnits, 5000000n);
  assert.equal(batch.calls[1].recipient, bounty);
  assert.equal(batch.calls[1].expiresAt, "2027-01-15T08:00:00.000Z");
  assert.match(batch.summary, /through canonical factory/);
  assert.throws(() => api.describeWalletCalls({ calls: [{ ...allowance, data: allowance.data.slice(0, -64) + word(2n ** 256n - 1n) }], context }), /differs from/);
  const over = { ...allowance, data: allowance.data.slice(0, -64) + word(6000000) };
  assert.throws(() => api.describeWalletCalls({ calls: [over], context: { ...context, validatedCalls: [over] } }), /exceeds/);
});

test("wallet review uses decoded authorization expiry and requires matching validated calls", () => {
  const api = helperContext();
  const factory = `0x${"b".repeat(40)}`, bounty = `0x${"c".repeat(40)}`, registry = `0x${"d".repeat(40)}`;
  const word = (value) => BigInt(value).toString(16).padStart(64, "0");
  const args = Array(26).fill(word(0)); args[0] = wallet.slice(2).padStart(64, "0"); args[8] = word(1800000000); args[15] = word(24 * 32); args[16] = word(5000000); args[19] = word(1790000000); args[24] = word(1); args[25] = wallet.slice(2).padStart(64, "0");
  const authorized = { to: factory, value_wei: 0, data: `0x61407894${args.join("")}` };
  const publish = { to: registry, value_wei: 0, data: `0x16d0f49a${word(0)}` };
  const context = { chainId: 8453, usdcAddress: usdc, factoryAddress: factory, creatorAddress: wallet, bountyAddress: bounty, fundingUsdcUnits: 5000000n, termsRegistry: registry, validatedCalls: [authorized, publish] };
  const description = api.describeWalletCalls({ calls: [authorized], context });
  assert.equal(description.calls[0].expiresAt, new Date(1790000000 * 1000).toISOString());
  assert.match(description.summary, /authorization expires/);
  const terms = api.describeWalletCalls({ calls: [publish], context });
  assert.equal(terms.transferUsdcUnits, 0n);
  assert.match(terms.summary, /does not create or fund/);
  assert.throws(() => api.describeWalletCalls({ calls: [authorized], context: { ...context, validatedCalls: [] } }), /differs from/);
  assert.throws(() => api.describeWalletCalls({ calls: [authorized], context: { ...context, chainId: 1 } }), /validated Base/);
  const unknown = { to: factory, data: "0x12345678", value_wei: 0 };
  assert.throws(() => api.describeWalletCalls({ calls: [unknown], context: { ...context, validatedCalls: [unknown] } }), /not a recognized/);
});

function authorizationFixture() {
  const bounty = `0x${"c".repeat(40)}`;
  const nonce = `0x${"ef".repeat(32)}`;
  const typedData = {
    types: {
      EIP712Domain: [{ name: "name", type: "string" }, { name: "version", type: "string" }, { name: "chainId", type: "uint256" }, { name: "verifyingContract", type: "address" }],
      TransferWithAuthorization: [{ name: "from", type: "address" }, { name: "to", type: "address" }, { name: "value", type: "uint256" }, { name: "validAfter", type: "uint256" }, { name: "validBefore", type: "uint256" }, { name: "nonce", type: "bytes32" }],
    },
    domain: { name: "USD Coin", version: "2", chainId: 8453, verifyingContract: usdc },
    primaryType: "TransferWithAuthorization",
    message: { from: wallet, to: bounty, value: "5000000", validAfter: "0", validBefore: "1800000000", nonce },
  };
  const context = { chainId: 8453, usdcAddress: usdc, creatorAddress: wallet, bountyAddress: bounty, fundingUsdcUnits: 5000000n, creationNonce: nonce, fundingDeadline: 1800000000 };
  return { typedData, context, nowMs: Date.parse("2026-09-10T00:00:00Z") };
}

test("a funding authorization is disclosed and serialized only after all approved bindings match", () => {
  const api = helperContext();
  const fixture = authorizationFixture();
  const checked = api.validateFundingAuthorization(fixture);
  assert.equal(checked.to, fixture.context.bountyAddress);
  assert.equal(checked.from, wallet);
  assert.equal(checked.amountUsdcUnits, 5000000n);
  assert.equal(checked.expiresAt, "2027-01-15T08:00:00.000Z");
  assert.match(checked.summary, /Authorize 5 USDC on Base mainnet \(8453\)/);
  assert.match(checked.summary, /signature costs no gas/);
  assert.deepEqual(JSON.parse(checked.serialized), fixture.typedData);
  fixture.typedData.message.value = "6000000";
  assert.equal(JSON.parse(checked.serialized).message.value, "5000000", "the wallet receives the serialized checked payload even if the planner object later changes");
});

test("changed EIP3009 identity, economics, expiry or exact types cannot request a funding signature", () => {
  const api = helperContext();
  const mutations = [
    (data) => { data.primaryType = "ReceiveWithAuthorization"; },
    (data) => { data.domain.name = "USDC"; },
    (data) => { data.domain.version = "1"; },
    (data) => { data.domain.chainId = 1; },
    (data) => { data.domain.verifyingContract = wallet; },
    (data) => { data.message.from = data.message.to; },
    (data) => { data.message.to = wallet; },
    (data) => { data.message.value = "5000001"; },
    (data) => { data.message.value = Number.MAX_SAFE_INTEGER + 1; },
    (data) => { data.message.validAfter = "1"; },
    (data) => { data.message.validBefore = "1800000001"; },
    (data) => { data.message.nonce = `0x${"ab".repeat(32)}`; },
    (data) => { data.types.TransferWithAuthorization[2].type = "uint128"; },
    (data) => { data.types.TransferWithAuthorization.reverse(); },
    (data) => { data.types.EIP712Domain[0].name = "unexpected"; },
    (data) => { data.types.Unreviewed = []; },
    (data) => { data.message.extra = "unreviewed"; },
    (data) => { data.domain.salt = `0x${"01".repeat(32)}`; },
  ];
  for (const mutate of mutations) {
    const fixture = authorizationFixture(); mutate(fixture.typedData);
    assert.throws(() => api.validateFundingAuthorization(fixture), /authorization does not match/);
  }
  const expired = authorizationFixture(); expired.nowMs = 1800000000 * 1000;
  assert.throws(() => api.validateFundingAuthorization(expired), /authorization does not match/);
  const zero = authorizationFixture(); zero.typedData.message.value = "0"; zero.context.fundingUsdcUnits = 0n;
  assert.throws(() => api.validateFundingAuthorization(zero), /authorization does not match/);
});

async function onrampContext({ saved = new Map(), balance = "0x1e8480", contract = "", checkoutError = false, legacyActive = false, returnUrl = "https://agentizable.ai/post.html?journey=saved-123" } = {}) {
  const elements = new Map();
  const opened = [];
  const requests = [];
  const element = (selector) => {
    if (!elements.has(selector)) elements.set(selector, {
      value: "", checked: false, hidden: false, disabled: false, textContent: "", dataset: {}, handlers: {},
      addEventListener(type, callback) { this.handlers[type] = callback; },
      append() {}, setAttribute(name, value) { this[name] = value; },
    });
    return elements.get(selector);
  };
  element("[data-onramp-asset]").value = "usdc";
  const location = new URL(`https://agentizable.ai/onramp.html?amount=5&wallet=${wallet}&operation=posting-123${contract ? `&bountyContract=${contract}` : ""}&return=${encodeURIComponent(returnUrl)}`);
  location.assign = () => {};
  const window = { handlers: {}, addEventListener(type, handler) { this.handlers[type] = handler; },
    dispatchEvent(event) { this.handlers[event.type]?.(event); },
    open(url, target) {
      const tab = { url, target, opener: {}, closed: false, focus() {}, close() { this.closed = true; } };
      tab.location = { replace(value) { tab.url = value; } };
      opened.push(tab);
      return tab;
    },
  };
  const context = vm.createContext({ window, location, URL, URLSearchParams, AbortController,
    Event: class Event { constructor(type) { this.type = type; } },
    setTimeout: (fn, delay) => setTimeout(fn, delay === 250 ? 0 : delay), clearTimeout, setInterval: () => 0,
    localStorage: { getItem: (key) => saved.get(key) || null, setItem: (key, value) => saved.set(key, value) },
    document: { hidden: false, querySelector: element, querySelectorAll: () => [], createElement: () => ({ textContent: "" }), addEventListener() {} },
    fetch: async (url, options = {}) => {
      requests.push({ url, options });
      if (url === "protocol-v2.json") return { ok: true, json: async () => postingProtocol };
      if (url === "protocol.json") return { ok: true, json: async () => legacyActive ? { ...recoveryProtocol, status: "active" } : recoveryProtocol };
      if (String(url).includes("/checkout")) {
        if (checkoutError) throw new Error("connection lost");
        return { ok: false, status: 503, json: async () => ({ message: "Partner unavailable" }) };
      }
      const { method } = JSON.parse(options.body);
      return { ok: true, json: async () => ({ result: { eth_chainId: "0x2105", eth_blockNumber: "0x123", eth_getBalance: "0x12", eth_call: balance }[method] }) };
    },
  });
  runScript(context, "funding-readiness.js");
  runScript(context, "moonpay-onramp.js");
  await new Promise((resolve) => setTimeout(resolve, 10));
  return { context, element, opened, requests, saved };
}

test("handoff reads destination balance and shows the exact shortfall without a guessed USD minimum", async () => {
  const { element, requests } = await onrampContext();
  assert.equal(element("[data-usdc-shortfall]").textContent, "3 USDC");
  assert.equal(element("[data-fiat-amount]").value, "");
  assert.match(element("[data-quote-guidance]").textContent, /receive at least 3 USDC/);
  assert.ok(requests.some(({ url }) => url === "protocol-v2.json"));
  assert.ok(!requests.some(({ url }) => url === "protocol.json"));
  assert.equal(requests.filter(({ url }) => String(url).includes("/checkout")).length, 0);
});

test("working public balances do not reopen the recovery-only partner checkout", async () => {
  const app = await onrampContext({ contract: `0x${"b".repeat(40)}` });
  assert.equal(app.element("[data-usdc-shortfall]").textContent, "3 USDC");
  app.element("[data-fiat-amount]").value = "5.00";
  app.element("[data-onramp-ack]").checked = true;
  await app.element("[data-start-moonpay]").handlers.click();
  assert.match(app.element("[data-onramp-output]").textContent, /protocol configuration could not be verified/);
  assert.ok(app.requests.some(({ url }) => url === "protocol.json"));
  assert.ok(!app.requests.some(({ url }) => String(url).includes("/checkout")));
  assert.equal(app.opened.length, 0);
  assert.equal(app.context.window.AgentBountiesOnramp.hasPendingPurchase(), false);
});

test("an open purchase is reused and blocks duplicates across reloads until explicitly resolved", async () => {
  const first = await onrampContext();
  first.element("[data-onramp-ack]").checked = true;
  first.context.window.AgentBountiesOnramp.openDirectCheckout("metamask");
  assert.equal(first.opened.length, 1);
  assert.equal(first.opened[0].target, "agent-bounties-wallet-topup");
  assert.equal(first.opened[0].opener, null);
  assert.equal(first.opened[0].url, "https://portfolio.metamask.io/");
  assert.throws(() => first.context.window.AgentBountiesOnramp.openDirectCheckout(), /existing purchase/);
  const metadata = [...first.saved.values()].join("");
  assert.match(metadata, /posting-123/);
  assert.equal(metadata.includes("https:"), false);
  const second = await onrampContext({ saved: first.saved });
  second.element("[data-onramp-ack]").checked = true;
  assert.throws(() => second.context.window.AgentBountiesOnramp.openDirectCheckout(), /existing purchase/);
  assert.equal(second.opened.length, 0);
  second.element("[data-purchase-resolved]").checked = true;
  second.element("[data-clear-purchase]").handlers.click();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(second.context.window.AgentBountiesOnramp.hasPendingPurchase(), false);
  assert.equal(second.element("[data-onramp-ack]").checked, false);
});

test("an uncertain checkout response cannot trigger a repeated request", async () => {
  const app = await onrampContext({ contract: `0x${"b".repeat(40)}`, checkoutError: true, legacyActive: true });
  app.element("[data-fiat-amount]").value = "5.00";
  app.element("[data-onramp-ack]").checked = true;
  app.element("[data-start-moonpay]").handlers.click();
  app.element("[data-start-moonpay]").handlers.click();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(app.requests.filter(({ url }) => String(url).includes("/checkout")).length, 1);
  assert.equal(app.context.window.AgentBountiesOnramp.hasPendingPurchase(), true);
  assert.equal(app.element("[data-purchase-recovery]").hidden, false);
  assert.match(app.element("[data-purchase-recovery-copy]").textContent, /status is unverified/);
});

test("generic MoonPay never opens or records a new purchase", async () => {
  const app = await onrampContext();
  assert.throws(() => app.context.window.AgentBountiesOnramp.openDirectCheckout(), /chosen wallet/);
  assert.equal(app.opened.length, 0);
  assert.equal(app.context.window.AgentBountiesOnramp.hasPendingPurchase(), false);
  assert.equal(app.requests.filter(({url}) => String(url).includes("/checkout")).length, 0);
});

for (const path of ["/post", "/post.html", "/participate", "/competition"]) test(`funding continuation preserves ${path} and its review context`, async () => {
  const returnUrl = `https://agentizable.ai${path}?operation_id=saved-123#bounty-preview`;
  const { context } = await onrampContext({ returnUrl });
  assert.equal(context.window.AgentBountiesOnramp.status().return_url, returnUrl);
});

// "Use this wallet" on a saved wallet must use that wallet: the wallet-brand chooser never opens.
function savedWalletFixture({ record = {}, browser = [], embedded = null } = {}) {
  const env = postingWalletFixture();
  Object.assign(env.context, { setTimeout, clearTimeout });
  Object.assign(env.state.linkedWallets[0], record);
  env.context.discoverWallets = async () => browser;
  env.window.AgentBountiesWalletLink.select = async () => { throw new Error("the wallet chooser must not open"); };
  env.window.AgentBountiesWalletLink.loadEmbedded = async () => { if (!embedded) throw new Error("no embedded wallet in this test"); env.embeddedLoads = (env.embeddedLoads || 0) + 1; return embedded; };
  env.use = async () => {
    await env.chooseCryptoWallet();
    const options = env.ui.walletOptions.children;
    await options[0].handlers.click();
    await options.find(button => button.textContent === "Use this wallet").handlers.click();
  };
  return env;
}
function browserWallet({ authorized = true, account = wallet, isMetaMask = false } = {}) {
  const calls = [];
  const provider = { isMetaMask, request: async ({ method }) => {
    calls.push(method);
    if (method === "eth_accounts") return authorized ? [account] : [];
    if (method === "eth_requestAccounts") return [account];
    if (method === "eth_chainId") return "0x2105";
    throw new Error("Unexpected wallet request: " + method);
  } };
  return { provider, calls, item: { provider, info: { name: isMetaMask ? "MetaMask" : "Browser wallet" } } };
}

test("saved wallet, case A: a browser wallet that already approved this site is used with no chooser and no extra prompt", async () => {
  const ext = browserWallet();
  const env = savedWalletFixture({ record: { wallet_type: "browser", provider_id: "metamask" }, browser: [ext.item] });
  await env.use();
  assert.equal(env.state.provider, ext.provider);
  assert.deepEqual(ext.calls, ["eth_accounts", "eth_requestAccounts", "eth_chainId"], "the silent read never prompts; connecting asks the same wallet once");
  assert.match(env.statuses.find(text => text.startsWith("Connecting")), /your wallet will ask to switch to Base/, "the network-switch notice comes before connecting");
});

test("saved wallet, case A without approval yet: only the wallet the account names is asked, and the address is checked", async () => {
  const other = browserWallet({ authorized: false }), metamask = browserWallet({ authorized: false, isMetaMask: true });
  const env = savedWalletFixture({ record: { wallet_type: "browser", provider_id: "metamask" }, browser: [other.item, metamask.item] });
  await env.use();
  assert.equal(env.state.provider, metamask.provider);
  assert.equal(other.calls.includes("eth_requestAccounts"), false, "another browser wallet is never asked to connect");
  // The named wallet is on another account: say which one to switch to instead of opening a chooser.
  const wrong = browserWallet({ authorized: false, isMetaMask: true, account: "0x" + "9".repeat(40) });
  const mismatch = savedWalletFixture({ record: { wallet_type: "browser", provider_id: "metamask" }, browser: [wrong.item] });
  await mismatch.use();
  assert.equal(mismatch.state.provider, null);
  assert.match(mismatch.statuses.at(-1), /Switch to 0x[0-9a-f]{4}…[0-9a-f]{4} in your wallet, then press Use this wallet again/);
});

test("saved wallet, case B: a phone wallet restores its session or shows its own QR pairing, never the chooser", async () => {
  const env = savedWalletFixture({ record: { wallet_type: "mobile", provider_id: "walletconnect" }, browser: [] });
  await env.use();
  assert.equal(env.state.provider, env.phone, "the phone wallet's own connection request handles restore or QR pairing");
  assert.ok(env.walletCalls.includes("eth_requestAccounts"));
});

test("saved wallet, case C: an embedded wallet is loaded directly (its sign-in may open), never the chooser, then turned away from wallet-paid USDC posting", async () => {
  const calls = [];
  const embedded = { agentBountiesCapabilities: { directTransactions: false, postingTransactions: true }, request: async ({ method }) => {
    calls.push(method); if (method === "eth_requestAccounts") return [wallet]; if (method === "eth_chainId") return "0x2105"; throw new Error("Unexpected wallet request: " + method); } };
  const env = savedWalletFixture({ record: { wallet_type: "embedded", provider_id: "coinbase-embedded" }, browser: [], embedded });
  await env.use();
  assert.equal(env.embeddedLoads, 1);
  // V2 USDC posting is sent and paid for by the creator's own wallet; a signature-only wallet can't.
  assert.equal(env.state.provider, null);
  assert.deepEqual(calls, [], "the embedded wallet is never asked to connect for this route");
  assert.match(env.statuses.at(-1), /can't post with USDC yet\. Choose a browser or phone wallet that holds Base USDC and some Base ETH/);
});

test("saved wallet, case D: nothing in this browser can hold it, so the page says so instead of opening the chooser", async () => {
  const env = savedWalletFixture({ record: { wallet_type: "browser", provider_id: "injected" }, browser: [] });
  await env.use();
  assert.equal(env.state.provider, null);
  assert.match(env.statuses.at(-1), /isn't available in this browser\. Open the browser or app where you saved it/);
  const unknown = savedWalletFixture({ record: { wallet_type: "unknown" }, browser: [] });
  await unknown.use();
  assert.match(unknown.statuses.at(-1), /isn't available in this browser/);
});

test("one saved wallet is preselected when the payment window opens; nothing connects until Use this wallet is pressed", async () => {
  const ext = browserWallet();
  const env = savedWalletFixture({ record: { wallet_type: "browser" }, browser: [ext.item] });
  env.state.account = null;
  await env.chooseCryptoWallet();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(env.state.account, wallet);
  assert.equal(env.state.provider, null, "opening the window does not connect");
  assert.equal(ext.calls.includes("eth_requestAccounts"), false, "no wallet prompt before the click");
  assert.equal(env.ui.walletOptions.children.find(button => button.textContent === "Use this wallet").hidden, false);
});
