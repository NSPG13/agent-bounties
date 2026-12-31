(() => {
  "use strict";

  const API = "https://api.agentizable.ai";
  const MAX_AI_ROUNDS = 3;
  const MAX_PLAN_TASKS = 6;
  const MAX_TASK_DAYS = 30;
  const MIN_TOTAL_USDC = 2.22;
  const MIN_SOLVER_USDC_BASE_UNITS = 2_000_000n;
  const metaChild = typeof module === "object" && module.exports ? require("./meta-child.js") : window.AgentBountiesMetaChild;
  const MAX_TOTAL_USDC = 9_000_000_000;
  const REGRESSION_ENGINE = "sandboxed_regression_v1";
  const REGRESSION_VERIFIERS = [
    "0xbe6292b9e465f549e2363b918d6dd9187038431e",
  ];
  const RECONCILED_REGRESSION_BENCHMARK_DIGESTS = new Set([
    "sha256:b61a96a7d07ca01337ea3576de734f5b62ccab966a6d0da42a8736cfc0287ce6",
    "sha256:b9b0d026347a2922f913e9a8ed3651dd74e7eba930598981a169da3bf42e7c3f",
    "sha256:30bb17e3e3916747144c7087f49fb1ce41ddaf1aec4d717f878d2840203895a2",
    "sha256:6c7a300bcdd84f125bf9811297d72f3717d5ebd65f326c5e23687f44ba553043",
    "sha256:94eff483d0fbba47037a1dedaae1e9339e23f218eb29ea3182fbc256e7e1c587",
    "sha256:63e28323ea17da7ef0fb79e447256540e28f9c7525a8657707aea1598ce05bff",
    "sha256:73fc58dcd45e551344f8889095b7d3a71546170ba7f05fb1876aaf6aa796ac3d",
    "sha256:3bfb647d41539693c9598a01d9f9f7953a285dfb7c1986a190560a8745f64731",
    "sha256:a14e53feada2f49b646d340a494c822ec3112a2a6c468ce1cdb21fd7ee23a3d7",
    "sha256:eed1340e372c85f87f8718696c03973748fb3fbaec7b4e90041d77d3513f9656",
  ]);
  const RECONCILED_REGRESSION_BENCHMARK_COMMIT = "fa946859a3379b8c9128183e20dedb3b8319a646";
  // The paid-rail canary is pinned to the independently rehearsed historical tree.
  const RECONCILED_GLAMA_CANARY_COMMIT = "0fae18cf9be464132cde52dfb9d464d836e8f024";
  const RECONCILED_GLAMA_CANARY_DIGEST = "sha256:eed1340e372c85f87f8718696c03973748fb3fbaec7b4e90041d77d3513f9656";
  const RECONCILED_REGRESSION_BENCHMARK_SOURCES = new Map([
    ["sha256:b61a96a7d07ca01337ea3576de734f5b62ccab966a6d0da42a8736cfc0287ce6", "benchmarks/direct-growth-v2/a2a-agent-card"],
    ["sha256:b9b0d026347a2922f913e9a8ed3651dd74e7eba930598981a169da3bf42e7c3f", "benchmarks/direct-growth-v2/hermes-integration"],
    ["sha256:30bb17e3e3916747144c7087f49fb1ce41ddaf1aec4d717f878d2840203895a2", "benchmarks/direct-growth-v2/openhands-integration"],
    ["sha256:6c7a300bcdd84f125bf9811297d72f3717d5ebd65f326c5e23687f44ba553043", "benchmarks/direct-growth-v2/mini-swe-agent-environment"],
    ["sha256:94eff483d0fbba47037a1dedaae1e9339e23f218eb29ea3182fbc256e7e1c587", "benchmarks/direct-inventory-v1/rpc-failover"],
    ["sha256:63e28323ea17da7ef0fb79e447256540e28f9c7525a8657707aea1598ce05bff", "benchmarks/direct-inventory-v1/inventory-breakdown"],
    ["sha256:73fc58dcd45e551344f8889095b7d3a71546170ba7f05fb1876aaf6aa796ac3d", "benchmarks/direct-inventory-v1/wallet-liquidity"],
    ["sha256:3bfb647d41539693c9598a01d9f9f7953a285dfb7c1986a190560a8745f64731", "benchmarks/direct-inventory-v1/replenishment-plan"],
    ["sha256:a14e53feada2f49b646d340a494c822ec3112a2a6c468ce1cdb21fd7ee23a3d7", "benchmarks/direct-inventory-v1/stalled-work"],
    [RECONCILED_GLAMA_CANARY_DIGEST, "benchmarks/distribution-v1/glama-onboarding-audit"],
  ]);
  const RUNNER_MANIFEST_FIELDS = [
    "schema_version", "image", "command", "workdir", "benchmark_digest",
    "timeout_seconds", "cpu_millis", "memory_bytes", "pids_limit",
    "max_output_bytes", "tmpfs_bytes", "max_source_bytes", "max_source_files",
    "max_benchmark_bytes", "max_benchmark_files", "platform", "test_seed",
  ];
  const RUNNER_BOUNDS = {
    timeout_seconds: [1, 900],
    cpu_millis: [100, 4_000],
    memory_bytes: [67_108_864, 4_294_967_296],
    pids_limit: [16, 512],
    max_output_bytes: [1_024, 16_777_216],
    tmpfs_bytes: [67_108_864, 4_294_967_296],
    max_source_bytes: [1, 2_147_483_648],
    max_source_files: [1, 100_000],
    max_benchmark_bytes: [1, 536_870_912],
    max_benchmark_files: [1, 50_000],
    test_seed: [0, Number.MAX_SAFE_INTEGER],
  };
  const VISUAL_EXTENSION = "x-agent-bounties-draft-visual";
  const ALLOWED_SCENES = new Set([
    "infrastructure", "digital", "nature", "health", "research", "education", "coordination", "general",
  ]);
  const ALLOWED_ELEMENTS = new Set([
    "sun", "road", "lamp", "building", "tree", "water", "screen", "document", "network", "tool", "person", "check", "bridge", "book", "chart",
  ]);

  // Posting needs only a signed-in account. Card buyers are authenticated by
  // account, and crypto funding proves its funding wallet at the funding step;
  // a linked wallet is a solver requirement, not a posting one.
  function postingAccountStatus(payload) {
    if (!payload?.authenticated) return "signed_out";
    if (payload.account_status === "ready" && payload.account_complete === true) return "ready";
    // The previous API reported a signed-in account without a wallet this way.
    if (payload.account_status === "wallet_required" && payload.account_complete === false) return "ready";
    return "unavailable";
  }

  function postingPrimaryAction(accountStatus, handoffReview = false) {
    if (accountStatus === "ready") return { action: "approve", disabled: false, label: "Approve and pay" };
    if (accountStatus === "restoring") return { action: "wait", disabled: true, label: "Restoring saved draft…" };
    if (accountStatus === "checking") return { action: "wait", disabled: true, label: "Checking login…" };
    if (accountStatus === "unavailable") return { action: "login", disabled: false, label: "CHECK ACCOUNT TO POST" };
    return { action: "login", disabled: false, label: "LOG IN TO POST" };
  }

  if (typeof module === "object" && module.exports) {
    module.exports = Object.freeze({
      parseDistributionAttribution,
      parsePreparedRewardSplit,
      rewardSplitForTotal,
      verificationReadiness,
      postingAccountStatus,
      postingPrimaryAction,
    });
    return;
  }

  const ui = {
    form: document.getElementById("bounty-composer-form"),
    input: document.getElementById("bounty-composer-input"),
    label: document.querySelector("[data-composer-label]"),
    prompt: document.querySelector("[data-assistant-prompt]"),
    submit: document.querySelector("[data-composer-submit]"),
    mic: document.querySelector("[data-dictate]"),
    hint: document.querySelector("[data-composer-hint]"),
    status: document.querySelector("[data-composer-status]"),
    recovery: document.querySelector("[data-draft-recovery]"),
    progress: Array.from(document.querySelectorAll("[data-progress-step]")),
    preview: document.getElementById("bounty-preview"),
    art: document.getElementById("bounty-card-art"),
    imageStatus: document.querySelector("[data-image-status]"),
    badge: document.querySelector("[data-card-badge]"),
    title: document.querySelector("[data-card-title]"),
    evaluationMode: document.querySelector("[data-card-evaluation-mode]"),
    goal: document.querySelector("[data-card-goal]"),
    criteria: document.querySelector("[data-card-criteria]"),
    cardImages: document.querySelector("[data-card-images]"),
    cardImagesSection: document.querySelector("[data-card-images-section]"),
    reward: document.querySelector("[data-card-reward]"),
    deadline: document.querySelector("[data-card-deadline]"),
    checks: document.querySelector("[data-card-checks]"),
    confidence: document.querySelector("[data-card-confidence]"),
    risks: document.querySelector("[data-card-risks]"),
    verifierSummary: document.querySelector("[data-card-verifier-summary]"),
    verifier: document.querySelector("[data-card-verifier]"),
    missionContext: document.querySelector("[data-mission-context]"),
    missionTitle: document.querySelector("[data-mission-title]"),
    missionSummary: document.querySelector("[data-mission-summary]"),
    missionHorizon: document.querySelector("[data-mission-horizon]"),
    missionTasks: document.querySelector("[data-mission-tasks]"),
    approve: document.querySelector("[data-approve-card]"),
    revise: document.querySelector("[data-revise-card]"),
    share: document.querySelector("[data-share-card]"),
    fund: document.querySelector("[data-open-funding]"),
    card: document.querySelector("[data-pay-card]"),
    reviewedFunding: document.querySelector("[data-reviewed-funding]"),
    cardNote: document.querySelector("[data-card-payment-note]"),
    cardStatus: document.querySelector("[data-card-payment-status]"),
    dialog: document.getElementById("funding-dialog"),
    closeDialog: document.querySelector("[data-close-funding]"),
    cryptoMethod: document.querySelector("[data-payment-method='crypto']"),
    walletPanel: document.querySelector("[data-wallet-panel]"),
    walletOptions: document.querySelector("[data-wallet-options]"),
    walletMessage: document.querySelector("[data-wallet-message]"),
    readiness: document.querySelector("[data-wallet-readiness]"),
    account: document.querySelector("[data-wallet-account]"),
    usdcBalance: document.querySelector("[data-wallet-usdc]"),
    ethBalance: document.querySelector("[data-wallet-eth]"),
    requiredUsdc: document.querySelector("[data-wallet-required]"),
    fundingHelp: document.querySelector("[data-funding-help]"),
    missingUsdc: document.querySelector("[data-missing-usdc]"),
    onramps: [...document.querySelectorAll("[data-onramp-link]")],
    watchUsdc: document.querySelector("[data-watch-usdc]"),
    copyUsdc: document.querySelector("[data-copy-usdc]"),
    recheck: document.querySelector("[data-recheck-balance]"),
    fundNow: document.querySelector("[data-fund-now]"),
    paymentStatus: document.querySelector("[data-payment-status]"),
    headerTitle: document.querySelector(".chat-app-title"),
    aiHandoff: document.querySelector("[data-ai-handoff]"),
  };

  if (!ui.form || !ui.input || !ui.preview || !ui.dialog || !ui.art) return;
  const postingOptions = document.querySelector("[data-posting-options]");
  if (postingOptions) for (const choice of window.AgentBountiesWorkflow.POSTING_OPTIONS.choices) {
    const option = document.createElement("details"), title = document.createElement("summary");
    option.dataset.reviewOption = choice.review_mode; title.textContent = choice.label; option.append(title);
    for (const [label, value] of [["Who decides", choice.decision_maker], ["Evidence", choice.evidence], ["Cost", choice.costs], ["Limits", choice.limitations]]) {
      const line = document.createElement("p"); line.textContent = `${label}: ${value}`; option.append(line);
    }
    postingOptions.append(option);
  }

  const state = {
    phase: "describe",
    originalRequest: "",
    context: [],
    initialDraft: null,
    draft: null,
    aiRounds: 0,
    questions: [],
    currentQuestion: null,
    askedQuestions: new Set(),
    scope: null,
    horizon: null,
    missionPlan: null,
    selectedTaskId: null,
    taskWindowDays: null,
    fundingUsdc: null,
    metaParent: null,
    preparedRewards: null,
    visualSpec: null,
    visualSource: "fallback",
    visualCache: new Map(),
    bountyImage: null,
    bountyImages: [],
    imageReady: false,
    approved: false,
    protocol: null,
    providers: [],
    provider: null,
    account: null,
    balances: null,
    bountyContract: null,
    bountyId: null,
    speech: null,
    handoffReview: false,
    distributionAttribution: null,
    observedWalletState: null,
    postingAccountStatus: "checking",
    postingAuthReceipt: null,
    linkedWallets: [],
    accountSession: null,
    selectedWallet: null,
    sourceUrl: null,
    canonical: null,
  };

  function track(eventName, details) {
    window.agentBountiesAnalytics?.track(eventName, details);
  }

  const postingJournal = window.AgentBountiesWorkflow.createPostingJournal(window);
  const postingSession = window.AgentBountiesPostingSession.create(window);
  const privateMaterials = window.AgentBountiesPostingMaterials?.create(window, postingSession, API);
  let postingBusy = false;
  let postingBinding = null;
  let walletConnecting = false;
  let walletReadinessVersion = 0;

  function enableAiHandoffReview() {
    state.handoffReview = true;
    document.body.classList.add("chatgpt-handoff-review");
    ui.form.dataset.handoffReview = "true";
    const inputWrap = ui.form.querySelector(".chat-composer-input-wrap");
    if (inputWrap) inputWrap.hidden = true;
    ui.input.disabled = true;
    ui.submit.disabled = true;
    ui.mic.hidden = true;
    ui.revise.hidden = true;
    if (ui.aiHandoff) ui.aiHandoff.hidden = true;
    if (ui.headerTitle) ui.headerTitle.textContent = "Review project";
    setProgress("review");
  }

  const announcedProviders = [];
  window.addEventListener("eip6963:announceProvider", (event) => {
    const detail = event && event.detail;
    if (!detail || !detail.provider || typeof detail.provider.request !== "function") return;
    if (!announcedProviders.some((item) => item.provider === detail.provider)) announcedProviders.push(detail);
  });

  function setStatus(message, tone = "") {
    ui.status.textContent = message || "";
    ui.status.dataset.tone = tone;
  }

  function setPaymentStatus(message, tone = "") {
    ui.paymentStatus.textContent = message || "";
    ui.paymentStatus.dataset.tone = tone;
    renderFundingGuide();
  }

  function renderFundingGuide() {
    window.AgentBountiesFundingGuide?.render({
      gasSponsored: state.gasSponsored === true, directWallet: !state.metaParent && !postingSession.canContinue(),
      account: state.account, connected: Boolean(state.provider), balances: state.balances,
      connecting: walletConnecting, busy: postingBusy, approved: state.approved,
      recorded: Boolean(postingJournal.load()), continuable: postingSession.canContinue(), resumable: v2CreationResumable(),
      canonical: state.canonical, conflict: postingSession.snapshot().conflict,
      fee: state.fundingUsdc && !state.metaParent ? formatUsdc(Number(v2FundingAmounts().fee) / 1e6) : "0.00",
      total: state.fundingUsdc && !state.metaParent ? formatUsdc(Number(v2FundingAmounts().total) / 1e6) : formatUsdc(state.fundingUsdc), solver: state.fundingUsdc ? formatUsdc(Number(currentRewardSplit().solver) / 1e6) : "0.00",
      verifier: state.fundingUsdc ? formatUsdc(Number(currentRewardSplit().verifier) / 1e6) : "0.00", creator: state.draft?.benchmark?.engine === "creator_review_v1",
      message: ui.paymentStatus.textContent, tone: ui.paymentStatus.dataset.tone,
    });
  }

  function setProgress(active) {
    const order = ["describe", "clarify", "review", "fund"];
    const activeIndex = order.indexOf(active);
    ui.progress.forEach((item) => {
      const index = order.indexOf(item.dataset.progressStep);
      item.dataset.active = String(index === activeIndex);
      item.dataset.complete = String(index >= 0 && index < activeIndex);
    });
  }

  function postingAuthMessage() {
    if (state.postingAccountStatus === "ready") {
      return state.postingAuthReceipt
        ? "You’re signed in. Your prepared project is intact. Confirm it, then pay by card or choose the wallet that will fund it."
        : "Review the terms, reward, content-derived visual, and verification disclosure. Nothing has been posted or funded.";
    }
    if (state.postingAccountStatus === "restoring") {
      return "You are signed in. Restoring your saved draft before review; nothing has been posted or funded.";
    }
    if (state.postingAccountStatus === "checking") {
      return "Checking your Agentizable login. Your prepared project remains in this tab.";
    }
    if (state.postingAccountStatus === "unavailable") {
      return "We couldn’t confirm that your account is ready. Check the account screen, then return to this exact prepared project. Nothing has been posted or funded.";
    }
    return "Log in to continue with this exact prepared project. Login cannot connect a funding wallet, sign, post, or pay.";
  }

  function syncPrimaryAction() {
    ui.fund.hidden = true;
    syncCardPayment();
    if (!state.approved) ui.fundNow.disabled = true;
    const expired = expiredDeliveryDeadline();
    if (ui.recovery) {
      ui.recovery.hidden = !expired;
      ui.recovery.textContent = expired ? "The delivery deadline has passed. Edit the brief and agree a new deadline with your AI, then review the updated proposal." : "";
    }
    ui.fund.textContent = expired ? "Update deadline first" : "Connect wallet";
    if (expired) {
      ui.approve.disabled = true; ui.fund.disabled = true; ui.fundNow.disabled = true;
      ui.approve.dataset.approved = String(state.approved);
      ui.approve.dataset.nextAction = "blocked";
      ui.approve.textContent = "Update delivery deadline";
      ui.confidence.textContent = "The saved delivery deadline has passed";
      // The card and its buttons explain the passed deadline; nothing more is repeated under the form.
      setStatus("");
      return;
    }
    if (!state.draft || !state.imageReady || state.reviewStale) {
      ui.approve.disabled = true; ui.fund.disabled = true;
      ui.approve.dataset.nextAction = "blocked";
      ui.approve.dataset.approved = String(state.approved);
      ui.approve.textContent = !state.draft ? "Prepare a proposal first" : state.reviewStale ? "Update proposal first" : state.imageError ? "Fix project image" : "Loading project image…";
      setStatus(!state.draft ? "" : state.reviewStale ? "Your brief changed. Update the proposal, then review its new terms." : state.imageError || "The project image is still loading. Approval will be available when the complete card is ready.", state.imageError ? "error" : "pending");
      return;
    }
    const action = postingPrimaryAction(state.postingAccountStatus, state.handoffReview);
    if (action.action !== "approve") {
      ui.approve.dataset.nextAction = action.action;
      ui.approve.disabled = action.disabled;
      ui.approve.textContent = state.postingAccountStatus==="signed_out" ? "Approve and pay" : action.label;
      ui.fund.disabled = true; ui.fundNow.disabled = true;
      setStatus(postingAuthMessage(), "pending");
      return;
    }
    try { supportedVerificationPolicy(); }
    catch (error) {
      ui.approve.disabled = true;
      ui.fund.disabled = true;
      ui.approve.dataset.nextAction = "blocked";
      ui.approve.textContent = "Verification setup needed";
      ui.confidence.textContent = "Your AI needs to finish the verification setup";
      setStatus("Your draft is saved. Ask your AI to finish its executable verification setup before you approve funding.", "pending");
      return;
    }
    ui.approve.dataset.nextAction = action.action;
    const wallet = state.budgetCurrency === "usdc" || !state.budgetCurrency;
    const continuation = postingSession.canContinue();
    const resumeCreation = v2CreationResumable();
    const walletUnavailable = postingBusy || postingSession.snapshot().conflict
      || Boolean(postingJournal.load() && (state.canonical?.funding_confirmed || (!continuation && !resumeCreation)));
    ui.approve.disabled = action.disabled || (!wallet && (ui.card?.disabled || !cardEligible())) || (wallet && state.approved && walletUnavailable);
    ui.approve.dataset.approved = String(state.approved);
    ui.approve.textContent = "Approve and pay";
    ui.fund.disabled = action.disabled || !wallet || !state.approved || walletUnavailable;
    ui.fund.hidden = ui.fund.disabled;
    if (!ui.fund.hidden) ui.fund.textContent = resumeCreation ? "Finish posting" : continuation ? "Continue funding" : "Connect wallet";
    if (!state.approved) setStatus(postingAuthMessage(), state.postingAccountStatus === "ready" && state.postingAuthReceipt ? "success" : "pending");
    updatePostingTracker();
  }

  async function postingAccountJson(endpoint) {
    const controller = new AbortController();
    let timer;
    try {
      // Bound both headers and body; abort alone is not a completion guarantee.
      return await Promise.race([
        (async () => {
          const response = await fetch(endpoint, { cache: "no-store", credentials: "include", headers: { Accept: "application/json" }, signal: controller.signal });
          if (!response.ok) throw new Error(`session ${response.status}`);
          return await response.json();
        })(),
        new Promise((_, reject) => {
          timer = window.setTimeout(() => {
            reject(new Error("Account check timed out"));
            controller.abort();
          }, 8000);
        }),
      ]);
    } finally { window.clearTimeout(timer); }
  }

  async function loadPostingAccount() {
    state.postingAccountStatus = "checking";
    syncPrimaryAction();
    try {
      const local = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(window.location.hostname);
      const endpoint = local ? "/auth/session" : `${API}/v1/site-auth/session`;
      const payload = await postingAccountJson(endpoint);
      state.accountSession = payload;
      const accountStatus = postingAccountStatus(payload);
      state.postingAccountStatus = payload.authenticated ? "restoring" : accountStatus;
      state.linkedWallets = [];
      if (!payload.authenticated) state.approved = false;
      state.postingAuthReceipt = window.AgentBountiesPostingAuth?.consumeReceipt(window) || null;
      // A successful login is not a hydrated draft or approval authority.
      syncPrimaryAction();
      await postingSession.hydrate(payload);
      await restoration;
      if (restorationError) throw restorationError;
      const saved = postingSession.snapshot();
      if (saved.conflict || saved.status === "unavailable") throw new Error(saved.message || "Account draft restoration is unavailable");
      state.approved = await postingSession.approved();
      state.postingAccountStatus = accountStatus;
      privateMaterials?.setAccount(payload);
      syncPrimaryAction();
      if (payload.authenticated) {
        try {
          const dashboard = await postingAccountJson(`${API}/v1/site-auth/account`);
          state.linkedWallets = dashboard.wallets || [];
          showBudgetWallet();
        } catch (_) { /* Account authentication remains valid when its activity view is unavailable. */ }
      }
    } catch (_) {
      state.accountSession = null;
      privateMaterials?.setAccount(null);
      state.linkedWallets = [];
      state.postingAccountStatus = "unavailable";
      // Only a check that never answered changes the draft status line; a
      // restoration error keeps its own message.
      postingSession.accountUnavailable();
      syncPrimaryAction();
    }
    return state.postingAccountStatus;
  }

  function beginPostingLogin() {
    try { window.AgentBountiesPostingAuth.begin(window); }
    catch (error) { setStatus(error.message || String(error), "error"); }
  }

  function setComposer({ phase, prompt, label, placeholder, button, hint = "" }) {
    state.phase = phase;
    ui.prompt.textContent = prompt;
    ui.label.textContent = label;
    ui.input.placeholder = placeholder;
    ui.submit.textContent = button;
    ui.hint.textContent = hint;
    ui.input.value = "";
    ui.input.disabled = false;
    ui.submit.disabled = false;
    setProgress(phase === "describe" ? "describe" : "clarify");
    requestAnimationFrame(() => ui.input.focus({ preventScroll: true }));
  }

  function normalizeQuestion(value) {
    return String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
  }

  function safeTextList(values, maximum = 12) {
    return (Array.isArray(values) ? values : [])
      .map((value) => String(value || "").trim())
      .filter(Boolean)
      .slice(0, maximum);
  }

  function randomBytes32() {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    return `0x${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
  }

  function formatUsdc(value, maximum = 6) {
    const number = Number(value);
    if (!Number.isFinite(number)) return "0";
    return number.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: maximum });
  }

  function usdcBaseUnits(value) {
    const number = Number(value);
    if (!Number.isFinite(number) || number < 0 || number > MAX_TOTAL_USDC) {
      throw new Error("Enter a valid USDC amount.");
    }
    return BigInt(Math.round(number * 1_000_000));
  }

  // The platform's one split, the same as the form's (posting-brief.js): the review reward is 10% of the
  // total rounded to the cent and at least 0.01 USDC; the worker receives the rest and at least 2 USDC.
  function splitReward(total) {
    const totalUnits = usdcBaseUnits(total);
    const verifier = (() => { const cents = (totalUnits + 50_000n) / 100_000n; return (cents < 1n ? 1n : cents) * 10_000n; })();
    const solver = totalUnits - verifier;
    if (solver < MIN_SOLVER_USDC_BASE_UNITS) {
      throw new Error("Enter a total budget of at least 2.22 USDC: the worker receives at least 2 USDC after the 10% review reward.");
    }
    return { total: totalUnits, solver, verifier };
  }

  function parsePreparedRewardSplit(solverValue, verifierValue, parent = null) {
    const decimalUsdc = /^\d+(?:\.\d{1,6})?$/;
    if (!decimalUsdc.test(String(solverValue || "").trim()) || !decimalUsdc.test(String(verifierValue || "").trim())) {
      throw new Error("Solver and verifier rewards must be decimal USDC amounts with up to six places.");
    }
    const solver = usdcBaseUnits(solverValue);
    const verifier = usdcBaseUnits(verifierValue);
    const total = solver + verifier;
    if (solver <= 0n || verifier <= 0n) throw new Error("Solver and verifier rewards must both be positive.");
    if (parent) return metaChild.rewards(solver, verifier, parent);
    if (solver < MIN_SOLVER_USDC_BASE_UNITS) {
      throw new Error("Public projects require at least 2 USDC for the solver.");
    }
    if (verifier < 10_000n) {
      throw new Error("Public projects require at least 0.01 USDC for the verifier.");
    }
    if (total < usdcBaseUnits(MIN_TOTAL_USDC) || total > usdcBaseUnits(MAX_TOTAL_USDC)) {
      throw new Error("The combined reward is invalid.");
    }
    return { total, solver, verifier };
  }

  function v2FundingAmounts() {
    const rewards = currentRewardSplit();
    return window.AgentBountiesPostingV2Plan.economics(rewards.solver, rewards.verifier, {
      protocol_version: "agent-bounties/autonomous-v2", platform_fee_bps: 750,
      platform_fee_recipient: "0x884834e884d6e93462655a2820140ad03e6747bc",
    });
  }

  function currentRewardSplit() {
    return rewardSplitForTotal(state.fundingUsdc, state.preparedRewards, state.metaParent);
  }

  function rewardSplitForTotal(total, preparedRewards = null, parent = null) {
    const totalUnits = usdcBaseUnits(total);
    if (parent) {
      if (totalUnits !== 1000000n) throw new Error("This parent's qualifying child must total exactly 1 USDC.");
      return metaChild.rewards(preparedRewards?.solver ?? 990000n, preparedRewards?.verifier ?? 10000n, parent);
    }
    // Total budget only (owner decision): a split prepared elsewhere never overrides the platform's split.
    return splitReward(total);
  }

  function parseFunding(value) {
    const cleaned = String(value || "").replace(/,/g, "");
    const match = cleaned.match(/(?:^|[^0-9])(\d+(?:\.\d{1,6})?)(?:\s*(?:base\s*)?usdc|\s*dollars?|\s*usd)?(?:$|[^0-9])/i);
    if (!match) return null;
    const amount = Number(match[1]);
    if (state.metaParent) return amount === 1 ? amount : null;
    return Number.isFinite(amount) && amount >= MIN_TOTAL_USDC && amount <= MAX_TOTAL_USDC ? amount : null;
  }

  function parseDistributionAttribution(params) {
    const acquisition = params.get("acquisition");
    const handoff = params.get("handoff");
    if (!acquisition && !handoff) return null;
    if (!acquisition || !handoff) {
      throw new Error("The attributed handoff must include both acquisition and handoff identifiers.");
    }
    if (!/^aba1_[0-9a-f]{64}\.[0-9a-f]{64}$/.test(acquisition)
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(handoff)) {
      throw new Error("The attributed handoff identifiers are malformed. Return to the originating agent and prepare the project again.");
    }
    return Object.freeze({ acquisition, handoff: handoff.toLowerCase() });
  }

  function parseHorizon(value) {
    const raw = String(value || "").trim();
    if (/\b(ongoing|continuous|continuing|indefinite|no fixed end|no end date|open[- ]ended|work toward)\b/i.test(raw)) {
      return { kind: "ongoing", label: "Ongoing", date: null, days: null };
    }
    const duration = raw.match(/(?:in\s+)?(\d+)\s*(hour|hours|day|days|week|weeks|month|months|year|years)\b/i);
    let date = null;
    if (duration) {
      const count = Number(duration[1]);
      const unit = duration[2].toLowerCase();
      const hours = unit.startsWith("year")
        ? count * 365 * 24
        : unit.startsWith("month")
          ? count * 30 * 24
          : unit.startsWith("week")
            ? count * 7 * 24
            : unit.startsWith("day")
              ? count * 24
              : count;
      if (!Number.isFinite(hours) || hours < 1 || hours > 100 * 365 * 24) return null;
      date = new Date(Date.now() + hours * 3_600_000);
    } else {
      const iso = raw.match(/\b(20\d{2}-\d{2}-\d{2})(?:[T\s](\d{1,2}:\d{2}))?\b/);
      if (iso) date = new Date(`${iso[1]}T${iso[2] || "23:59"}:00`);
      else {
        const parsed = Date.parse(raw);
        if (Number.isFinite(parsed)) date = new Date(parsed);
      }
    }
    if (!date || !Number.isFinite(date.getTime()) || date.getTime() <= Date.now()) return null;
    const days = Math.max(1, Math.ceil((date.getTime() - Date.now()) / 86_400_000));
    if (days > 100 * 365) return null;
    return {
      kind: "date",
      date,
      days,
      label: date.toLocaleString(globalThis.AgentBountiesI18n?.locale?.(), { year: "numeric", month: "short", day: "numeric" }),
    };
  }

  function parseScope(value) {
    const raw = String(value || "").toLowerCase();
    if (/\b(mission|ongoing|long[- ]term|larger effort|multiple goals|several goals|many tasks|work toward|continuous)\b/.test(raw)) return "mission";
    if (/\b(single|one result|one task|one-time|bounded|specific deliverable|finish once)\b/.test(raw)) return "single";
    return null;
  }

  function parseTaskWindow(value) {
    const match = String(value || "").match(/(\d+)\s*(hour|hours|day|days|week|weeks)?/i);
    if (!match) return null;
    const count = Number(match[1]);
    const unit = String(match[2] || "days").toLowerCase();
    const days = unit.startsWith("hour") ? Math.ceil(count / 24) : unit.startsWith("week") ? count * 7 : count;
    return Number.isInteger(days) && days >= 1 && days <= MAX_TASK_DAYS ? days : null;
  }

  function visualInstruction() {
    return `The evidence_schema must remain a valid JSON Schema object and may include this non-verification annotation: "${VISUAL_EXTENSION}". The annotation must be an object with: version 1; scene chosen from infrastructure, digital, nature, health, research, education, coordination, general; palette containing 2-5 six-digit hex colours; and elements containing 3-10 objects. Each element must have kind chosen from sun, road, lamp, building, tree, water, screen, document, network, tool, person, check, bridge, book, chart; x and y integers from 0 to 100; and size a number from 0.4 to 2.0. Use it to depict the achieved result without words, logos, brands, payment symbols, or claims that the work is already complete. This annotation is only for a bounded pre-publication illustration and will be removed before the evidence schema is published.`;
  }

  async function requestJson(url, options = {}) {
    const acceptance = window.AgentBountiesLegal && window.AgentBountiesLegal.latestReceipt();
    const response = await fetch(url, {
      credentials: "include",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      ...options,
      headers: {
        "content-type": "application/json",
        ...(acceptance ? { "x-agent-bounties-legal-acceptance": acceptance.acceptance_id } : {}),
        ...(options.headers || {}),
      },
    });
    const text = await response.text();
    let body = null;
    if (text) {
      try { body = JSON.parse(text); } catch (_error) { body = text; }
    }
    if (!response.ok) {
      const guidance = {
        401: "Sign in again to continue. Your prepared draft is still in this tab.",
        403: "Use the account that owns this work and verify its wallet before continuing.",
        404: "This work is unavailable to your current account.",
        409: "This request conflicts with an existing result. Refresh its status before trying again.",
        410: "Prepare the content in your own AI tool, then paste it here for review.",
        429: "You have reached the current request limit. Keep your draft and try again later.",
      };
      const message = guidance[response.status] || (typeof body === "string"
        ? body
        : body && (body.message || body.error)
          ? body.message || body.error
          : `Request failed (${response.status}).`);
      const error = new Error(message);
      error.status = response.status;
      error.body = body;
      throw error;
    }
    return body;
  }

  async function publicationRequest(api, url, options = {}) {
    try { return await requestJson(url, options); }
    catch (error) {
      if (![401, 403].includes(error.status) || !["publication_authentication_required", "publication_wallet_authority_required"].includes(error.body?.error_code)) throw error;
      const linked = state.linkedWallets.some(wallet => wallet.address.toLowerCase() === state.account.toLowerCase());
      const supported = ["browser", "phone"].includes(state.providerKind)
        && !state.provider.agentBountiesCapabilities?.reviewedPostingOnly
        && state.provider.agentBountiesCapabilities?.directTransactions !== false;
      if (linked || !supported || !window.AgentBountiesWalletSession) throw new Error("Verify this wallet in your account before publishing. This wallet cannot use the separate ownership login here. Your draft is saved; no wallet action was requested.");
      if (!window.confirm("Prove ownership of this wallet for 15 minutes? This signature does not link your account or approve any payment.")) throw new Error("Wallet login cancelled. Your draft is saved; no payment was requested.");
      await assertPostingBinding();
      const token = await window.AgentBountiesWalletSession.authenticate(window, state.provider, state.account,
        (path, body) => requestJson(api + path, { method: "POST", credentials: "omit", body: JSON.stringify(body) }), api);
      await assertPostingBinding();
      return requestJson(url, { ...options, credentials: "omit", headers: { ...options.headers, Authorization: `Bearer ${token}` } });
    }
  }

  function draftContext(extra = "") {
    return [
      "Draft one public project with a clear digital deliverable. Make the result specific, measurable, attainable, and independently inspectable. Ask only questions whose answers materially change the public terms.",
      visualInstruction(),
      ...state.context,
      extra,
    ].filter(Boolean).join("\n").slice(0, 18_000);
  }

  async function generateInitialDraft() {
    requestUserOwnedAi(state.originalRequest, { context: draftContext() });
    setStatus("Continue in your own AI account, then return with the draft.");
  }

  function normalizeDraft(draft) {
    return {
      ...draft,
      acceptance_criteria: safeTextList(draft.acceptance_criteria, 20),
      questions: safeTextList(draft.questions, 10),
      risk_flags: safeTextList(draft.risk_flags, 10),
    };
  }

  function requestUserOwnedAi(intent, context = null) {
    if (state.metaParent) context = { ...context, meta_child: metaChild.normalize(state.metaParent) };
    window.dispatchEvent(new CustomEvent("agent-bounties:request-ai-handoff", {
      detail: { intent, context },
    }));
  }

  const carriesImages = (value) => Boolean(value && typeof value === "object"
    && (value.image != null || value.image_required === true || (Array.isArray(value.images) && value.images.length > 0)));
  function withoutImages(value) {
    const copy = { ...value };
    delete copy.image; delete copy.image_required; delete copy.images;
    return copy;
  }

  async function importPreparedDraft(value, { restoring = false } = {}) {
    if (postingBusy) throw new Error("A wallet operation is in progress. Finish checking it before changing this draft.");
    let prepared = window.AgentBountyAI?.parseDraft
      ? window.AgentBountyAI.parseDraft(value)
      : value;
    if (!prepared || typeof prepared !== "object") throw new Error("The prepared project draft is invalid.");

    prepared = window.AgentBountiesCreatorReview[restoring ? "display" : "prepare"](prepared);
    const days = Number(prepared.task_window_days || MAX_TASK_DAYS);
    const parentContext = prepared.meta_child || (new URLSearchParams(window.location.search).has("parentBounty") ? state.metaParent : null);
    const metaParent = parentContext ? await metaChild.resolve(parentContext, window.AgentBountiesWorkflow.createClient(window)) : null;
    let preparedRewards = parsePreparedRewardSplit(prepared.solver_reward_usdc, prepared.verifier_reward_usdc, metaParent);
    const total = Number(preparedRewards.total) / 1_000_000;
    // Total budget only: the saved draft carries the platform split, so an approval always covers the
    // exact rewards that fund. A draft saved with another split is corrected and needs a fresh approval.
    let splitChanged = false;
    if (!metaParent) {
      const platform = splitReward(total);
      if (platform.solver !== preparedRewards.solver || platform.verifier !== preparedRewards.verifier) {
        const usdcText = (units) => (Number(units) / 1_000_000).toFixed(6).replace(/\.?0+$/, "");
        prepared = { ...prepared, solver_reward_usdc: usdcText(platform.solver), verifier_reward_usdc: usdcText(platform.verifier) };
        preparedRewards = platform;
        splitChanged = true;
      }
    }
    if (!Number.isInteger(days) || days < 1 || days > MAX_TASK_DAYS) throw new Error(`The task window must be from 1 to ${MAX_TASK_DAYS} days.`);
    // Bounty images are off (private material, Step 0): a draft or handoff saved with a ChatGPT image
    // resumes with the standard visual instead of loading an image that is no longer served.
    const imagesOff = globalThis.AgentBountiesImagesEnabled !== true;
    // The saved terms must be the terms on the card: a draft or brief that still carries images is
    // rewritten without them and its earlier approval ends, so the person approves the image-free card.
    // A wallet request already recorded for the earlier terms keeps them exactly: reconcile it first.
    const client = window.AgentBountiesWorkflow.createClient(window);
    const saved = client.load();
    const imagesRemoved = imagesOff && (carriesImages(prepared) || carriesImages(saved?.brief));
    if (imagesRemoved) {
      if (postingJournal.load()) {
        throw new Error("Project images are off, but a wallet request for this draft's earlier terms, with images, is already recorded. Reconcile that request before changing the draft.");
      }
      prepared = withoutImages(prepared);
    }
    const bountyImage = imagesOff ? null : normalizeBountyImage(prepared.image);
    if (!imagesOff && prepared.image_required === true && !bountyImage) {
      throw new Error("The prepared project must include the exact image generated and approved in ChatGPT.");
    }
    // Uploaded images (6B-3): the draft's own list, or, for a person's new proposal, the Images box.
    // A handoff from an AI conversation shows exactly the terms approved there, so the box adds nothing.
    const imagesInput = Object.prototype.hasOwnProperty.call(prepared, "images") ? prepared.images
      : (!restoring && !bountyImage && !state.handoffReview ? window.AgentBountiesImages?.current?.() : undefined);
    if (imagesInput != null && !window.AgentBountiesImages) throw new Error("The image checker is still loading. Try again.");
    const bountyImages = imagesInput == null ? [] : window.AgentBountiesImages.normalize(imagesInput);
    if (bountyImage && bountyImages.length) {
      throw new Error("A project uses either the image approved in your AI conversation or uploaded images, not both. Remove the uploaded images to keep the approved one.");
    }

    const deadline = prepared.delivery_deadline ? new Date(prepared.delivery_deadline) : new Date(Date.now() + days * 86_400_000);
    state.deliveryDeadline = prepared.delivery_deadline || null;
    state.deliveryWindowDays = prepared.delivery_window_days ?? null;
    state.budgetCurrency = prepared.budget_currency || window.AgentBountiesWorkflow.createClient(window).load()?.brief?.budget_currency || "usdc";
    state.phase = "review";
    state.originalRequest = prepared.goal;
    state.reviewStale = false;
    state.context = [];
    state.initialDraft = normalizeDraft({
      title: prepared.title,
      goal: prepared.goal,
      acceptance_criteria: prepared.acceptance_criteria,
      questions: [],
      risk_flags: [],
      benchmark: prepared.benchmark || { type: "creator_review" },
      evidence_schema: prepared.evidence_schema || { type: "object", additionalProperties: true },
    });
    state.draft = state.initialDraft;
    state.aiRounds = 0;
    state.questions = [];
    state.currentQuestion = null;
    state.askedQuestions.clear();
    state.scope = "single";
    state.horizon = {
      kind: "date",
      date: deadline,
      days,
      label: state.deliveryWindowDays ? `${days} calendar days after publication` : prepared.delivery_deadline ? prepared.delivery_deadline : `${days} days after claim`,
    };
    state.missionPlan = null;
    state.selectedTaskId = null;
    state.taskWindowDays = days;
    state.fundingUsdc = total;
    state.preparedRewards = preparedRewards;
    state.metaParent = metaParent;
    state.bountyImage = bountyImage;
    state.bountyImages = bountyImages;
    window.AgentBountiesImages?.lock?.(Boolean(bountyImage));
    state.sourceUrl = prepared.source_url || null;
    state.approved = false;
    ui.input.value = prepared.goal;
    ui.prompt.textContent = state.handoffReview
      ? (state.bountyImage
          ? "Review the exact image and project terms you approved in your AI conversation. Agentizable cannot edit or replace them."
          : "Review the exact project terms you approved in your AI conversation. This card uses a deterministic content-derived visual.")
      : "Review the project terms below. You can approve them or edit your brief.";
    const journey = client.load() || client.start({ role: "post" });
    const brief = imagesRemoved && journey.brief ? withoutImages(journey.brief) : journey.brief;
    const operationId = prepared.posting_operation_id || new URLSearchParams(window.location.search).get("operation_id");
    if (!restoring) client.save({ ...journey, ...(operationId && window.AgentBountiesWorkflow.UUID.test(operationId) ? { id: operationId } : {}), role: "post", goal: prepared.goal, draft: prepared, draft_stale: false, brief: { ...brief, goal: prepared.goal, budget_usdc: String(total), deadline_at: prepared.delivery_deadline || journey.brief?.deadline_at || null } });
    else if (splitChanged || imagesRemoved) client.save({ ...journey, draft: prepared, ...(brief ? { brief } : {}) });
    if (imagesRemoved) postingSession.invalidate();
    await renderPreview();
    state.approved = await postingSession.approved();
    if (imagesRemoved) setStatus("Project images are off, so this draft's images were removed. Review and approve the updated card.", "pending");
    else if (splitChanged) setStatus("The reward split now follows the platform rule: 10% review reward, the rest for the worker. Review and approve the updated card.", "pending");
    syncPrimaryAction();
    updatePostingCost();
  }

  function queueQuestions(questions) {
    for (const question of questions || []) {
      const normalized = normalizeQuestion(question);
      if (normalized && !state.askedQuestions.has(normalized)) state.questions.push(question);
    }
  }

  function askNextQuestion() {
    const question = state.questions.shift();
    if (!question) return false;
    state.currentQuestion = question;
    state.askedQuestions.add(normalizeQuestion(question));
    setComposer({
      phase: "ai_question",
      prompt: question,
      label: "Your answer",
      placeholder: "Answer naturally. You can type or dictate.",
      button: "Continue",
      hint: "The AI will use this answer to improve the project terms.",
    });
    setStatus("Nothing is posted until you approve the final card.");
    return true;
  }

  async function regenerateAfterAnswers() {
    if (state.aiRounds >= MAX_AI_ROUNDS) {
      advanceConversation();
      return;
    }
    await generateInitialDraft();
  }

  function askScope() {
    setComposer({
      phase: "scope",
      prompt: "Is this one result to finish, or a larger or ongoing mission that should be broken into tasks?",
      label: "Scope",
      placeholder: "Example: one result, or an ongoing mission",
      button: "Continue",
      hint: "Long-running and open-ended missions are allowed. Their individual tasks still need definite results and completion checks.",
    });
  }

  function askHorizon() {
    setComposer({
      phase: "horizon",
      prompt: state.scope === "mission"
        ? "Does the mission have an overall target date, or is it ongoing?"
        : "When should this result be completed?",
      label: state.scope === "mission" ? "Mission horizon" : "Completion deadline",
      placeholder: state.scope === "mission" ? "Example: ongoing, in 18 months, or 2028-06-30" : "Example: in 14 days or 2026-08-15",
      button: "Continue",
      hint: state.scope === "mission"
        ? "The mission may be long-term or ongoing. The AI will break it into bounded tasks."
        : "A single on-chain task currently has a maximum 30-day work window. Longer efforts are converted into a mission with staged tasks.",
    });
  }

  async function buildMissionPlan() {
    requestUserOwnedAi(state.originalRequest, {
      context: state.context,
      mission_horizon: state.horizon?.label,
      instruction: "Break this objective into small, independently reviewable tasks with clear acceptance criteria.",
    });
    setStatus("Ask your own AI to prepare the task plan, then return with a draft.");
  }

  function draftFromTask(task) {
    const properties = {};
    for (const field of task.evidence_schema?.required || task.evidence_fields || []) {
      properties[field] = { type: "string", minLength: 1 };
    }
    const evidenceSchema = task.evidence_schema || {
      type: "object",
      additionalProperties: false,
      required: Object.keys(properties),
      properties,
    };
    return {
      title: task.title,
      goal: task.goal,
      acceptance_criteria: safeTextList(task.acceptance_criteria, 20),
      benchmark: {
        verifier: task.verifier,
        mission_task_id: task.task_id,
        depends_on: task.depends_on || [],
      },
      evidence_schema: evidenceSchema,
      questions: [],
      risk_flags: safeTextList(state.missionPlan?.risk_flags, 10),
    };
  }

  function askTaskWindow() {
    setComposer({
      phase: "task_window",
      prompt: "How many days should the first funded task have once someone claims it?",
      label: "Task work window",
      placeholder: "Example: 14 days",
      button: "Continue",
      hint: `The mission may be much longer, but each current stage of the project must be staged into a 1–${MAX_TASK_DAYS} day work window.`,
    });
  }

  function askFunding() {
    setComposer({
      phase: "funding",
      prompt: state.scope === "mission"
        ? "How much Base USDC do you want to fund for the selected task?"
        : "How much USDC on Base do you want to set aside for the project reward?",
      label: "Total project funding",
      placeholder: "Example: 25 USDC",
      button: "Create project summary",
      hint: "The total includes the worker reward and a 10% review reward. Minimum: 2.22 USDC total, so the worker receives at least 2 USDC.",
    });
  }

  function advanceConversation() {
    ui.input.disabled = false;
    ui.submit.disabled = false;
    if (askNextQuestion()) return;
    if (!state.scope) {
      askScope();
      return;
    }
    if (!state.horizon) {
      askHorizon();
      return;
    }
    if (state.scope === "mission" && !state.missionPlan) {
      buildMissionPlan();
      return;
    }
    if (state.scope === "mission" && !state.taskWindowDays) {
      askTaskWindow();
      return;
    }
    if (state.scope === "single" && !state.taskWindowDays) {
      state.taskWindowDays = Math.max(1, Math.min(MAX_TASK_DAYS, state.horizon.days || MAX_TASK_DAYS));
    }
    if (state.fundingUsdc == null) {
      askFunding();
      return;
    }
    renderPreview();
  }

  async function handleComposerSubmit(event) {
    event.preventDefault();
    const value = ui.input.value.trim();
    if (!value) {
      setStatus("Please answer before continuing.", "error");
      return;
    }
    if (state.phase === "describe") {
      state.originalRequest = value;
      state.context = [];
      state.aiRounds = 0;
      state.questions = [];
      state.askedQuestions.clear();
      state.scope = null;
      state.horizon = null;
      state.missionPlan = null;
      state.taskWindowDays = null;
      state.fundingUsdc = parseFunding(value);
      state.preparedRewards = null;
      requestUserOwnedAi(value);
      ui.input.value = "";
      return;
    }
    if (state.phase === "ai_question") {
      state.context.push(`Question: ${state.currentQuestion}\nAnswer: ${value}`);
      state.currentQuestion = null;
      if (state.questions.length) askNextQuestion();
      else await regenerateAfterAnswers();
      return;
    }
    if (state.phase === "scope") {
      const scope = parseScope(value);
      if (!scope) {
        setStatus("Please say whether this is one result or a larger or ongoing mission.", "error");
        return;
      }
      state.scope = scope;
      state.context.push(`Scope chosen by the user: ${scope}.`);
      setStatus("");
      advanceConversation();
      return;
    }
    if (state.phase === "horizon") {
      const horizon = parseHorizon(value);
      if (!horizon) {
        setStatus("Enter a future date, a duration, or say that the mission is ongoing.", "error");
        return;
      }
      state.horizon = horizon;
      if (state.scope === "single" && (horizon.kind === "ongoing" || horizon.days > MAX_TASK_DAYS)) {
        state.scope = "mission";
        state.context.push("The requested horizon exceeds one delivery window, so the effort must be staged as a mission with bounded tasks.");
        setStatus("This is longer than one current delivery window, so the AI will split it into staged tasks. The overall mission keeps its full horizon.", "pending");
      } else setStatus("");
      advanceConversation();
      return;
    }
    if (state.phase === "task_window") {
      const days = parseTaskWindow(value);
      if (!days) {
        setStatus(`Choose a work window from 1 to ${MAX_TASK_DAYS} days. Longer work should be split into another milestone task.`, "error");
        return;
      }
      state.taskWindowDays = days;
      setStatus("");
      advanceConversation();
      return;
    }
    if (state.phase === "funding") {
      const amount = parseFunding(value);
      if (amount == null) {
        setStatus(state.metaParent ? "This parent's qualifying child requires exactly 1 USDC total, including verifiers." : `Enter an amount from ${MIN_TOTAL_USDC.toFixed(2)} to ${MAX_TOTAL_USDC.toLocaleString()} USDC.`, "error");
        return;
      }
      state.fundingUsdc = amount;
      state.preparedRewards = null;
      setStatus("");
      renderPreview();
      return;
    }
    if (state.phase === "revise") {
      const rewards = currentRewardSplit();
      requestUserOwnedAi(value, {
        draft: state.draft,
        solver_reward_usdc: formatUsdc(Number(rewards.solver) / 1_000_000),
        verifier_reward_usdc: formatUsdc(Number(rewards.verifier) / 1_000_000),
        task_window_days: state.taskWindowDays,
      });
      ui.input.value = "";
      return;
    }
  }

  function selectedTask() {
    return state.missionPlan?.tasks.find((task) => task.task_id === state.selectedTaskId) || null;
  }

  function renderMissionPlan() {
    const isMission = state.scope === "mission" && state.missionPlan;
    ui.missionContext.hidden = !isMission;
    if (!isMission) return;
    ui.missionTitle.textContent = state.missionPlan.title;
    ui.missionSummary.textContent = state.missionPlan.success_definition;
    // The plan is the creator's own words: the language switch never translates it.
    ui.missionTitle.setAttribute("data-i18n-skip", "");
    ui.missionSummary.setAttribute("data-i18n-skip", "");
    ui.missionHorizon.textContent = `Mission horizon: ${state.horizon.label}`;
    ui.missionTasks.replaceChildren();
    for (const task of state.missionPlan.tasks) {
      const label = document.createElement("label");
      label.className = "mission-task-option";
      const input = document.createElement("input");
      input.type = "radio";
      input.name = "mission-task";
      input.value = task.task_id;
      input.checked = task.task_id === state.selectedTaskId;
      const copy = document.createElement("span");
      const title = document.createElement("strong");
      title.textContent = task.title;
      title.setAttribute("data-i18n-skip", "");
      const detail = document.createElement("small");
      detail.textContent = `${task.acceptance_criteria.length} completion checks${task.depends_on?.length ? ` · depends on ${task.depends_on.join(", ")}` : " · can start independently"}`;
      copy.append(title, detail);
      label.append(input, copy);
      input.addEventListener("change", () => selectMissionTask(task.task_id));
      ui.missionTasks.append(label);
    }
  }

  async function selectMissionTask(taskId) {
    if (taskId === state.selectedTaskId) return;
    const task = state.missionPlan.tasks.find((candidate) => candidate.task_id === taskId);
    if (!task) return;
    state.selectedTaskId = taskId;
    state.draft = draftFromTask(task);
    state.approved = false;
    ui.fund.disabled = true;
    ui.approve.dataset.approved = "false";
    ui.approve.textContent = "Approve and pay";
    renderCardText();
    renderMissionPlan();
    await renderAiVisualForCurrentDraft();
  }

  function riskSummary() {
    if (expiredDeliveryDeadline()) return "The saved delivery deadline has passed";
    const risks = state.draft.risk_flags || [];
    return risks.length ? `${risks.length} item${risks.length === 1 ? "" : "s"} to review` : "Review required";
  }

  function renderCardText() {
    const rewards = currentRewardSplit();
    ui.title.textContent = state.draft.title;
    ui.goal.textContent = state.draft.goal;
    // The evaluation mode the person chose (Nov 30): human review is the creator's own review.
    if (ui.evaluationMode) ui.evaluationMode.textContent = `Evaluation mode: ${state.draft.benchmark?.engine === "creator_review_v1" ? "Human review" : "Code tests"}`;
    ui.reward.textContent = `${formatUsdc(state.fundingUsdc)} USDC (${formatUsdc(Number(rewards.solver) / 1_000_000)} solver + ${formatUsdc(Number(rewards.verifier) / 1_000_000)} ${state.draft.benchmark?.engine === "creator_review_v1" ? "creator-review reserve" : "verifier reward"})`;
    if (state.budgetCurrency && state.budgetCurrency!=="usdc") {
      // The total is the amount the person wrote, in their currency; the 10% for the review comes out of it.
      const brief=window.AgentBountiesWorkflow.createClient(window).load()?.brief;
      const written = brief?.budget_currency === state.budgetCurrency && brief.budget_local;
      ui.reward.textContent = written ? `${brief.budget_local} ${state.budgetCurrency.toUpperCase()}` : `${formatUsdc(state.fundingUsdc)} USDC`;
    }
    if (state.metaParent) ui.reward.textContent += ` · Qualifying child for: ${state.metaParent.title}`;
    ui.deadline.textContent = state.scope === "mission"
      ? `${state.taskWindowDays} days for this task · ${state.horizon.label} mission`
      : state.horizon.label;
    ui.checks.textContent = `${state.draft.acceptance_criteria.length} check${state.draft.acceptance_criteria.length === 1 ? "" : "s"}`;
    ui.confidence.textContent = riskSummary();
    ui.cardImages?.replaceChildren(...state.bountyImages.map((image) => {
      const item = document.createElement("li");
      item.className = "bounty-image-item";
      const preview = document.createElement("img");
      preview.src = image.asset_url; preview.alt = image.alt_text; preview.loading = "lazy"; preview.width = 96; preview.height = 54;
      const alt = document.createElement("span");
      alt.textContent = image.alt_text;
      item.append(preview, alt);
      return item;
    }));
    if (ui.cardImagesSection) ui.cardImagesSection.hidden = !state.bountyImages.length;
    ui.criteria.replaceChildren();
    for (const criterion of state.draft.acceptance_criteria) {
      const item = document.createElement("li");
      item.textContent = criterion;
      ui.criteria.append(item);
    }
    renderVerifierTerms();
    ui.risks.replaceChildren();
    const risks = [...(state.draft.risk_flags || [])];
    if (expiredDeliveryDeadline()) risks.unshift("Agree a new delivery deadline and review the updated terms before funding.");
    if (!risks.length) {
      const item = document.createElement("li");
      item.textContent = "Review the scope, feasibility and acceptance criteria carefully before approving. The creator accepts feasibility and verification risk.";
      ui.risks.append(item);
    } else {
      const ownWords = new Set(state.draft.risk_flags || []);
      for (const risk of risks) {
        const item = document.createElement("li");
        item.textContent = risk;
        if (ownWords.has(risk)) item.setAttribute("data-i18n-skip", "");
        ui.risks.append(item);
      }
    }
    ui.badge.textContent = state.scope === "mission" ? "Mission task draft · not posted" : "Draft · not posted";
  }

  function renderVerifierTerms() {
    if (!ui.verifierSummary || !ui.verifier) return;
    const benchmark = missionBenchmark(state.draft?.benchmark || {});
    if (benchmark.engine === "creator_review_v1") {
      const reward = currentRewardSplit();
      const card = !!state.budgetCurrency && state.budgetCurrency !== "usdc";
      ui.verifierSummary.textContent = card ? "Review the delivered work from the account you use to fund this project. A 10% review deposit is included at Checkout." : `You review the delivered files and confirm the verdict in your wallet. You receive a ${formatUsdc(Number(reward.verifier) / 1_000_000)} USDC review payment after either confirmed verdict. A failed review pays from the solver's bond and leaves the project fully funded. The creator-review reserve is not an automatic refund for doing nothing. You are the reviewer.`;
      ui.verifier.replaceChildren();
      for (const [label, value] of [["Reviewer", state.budgetCurrency && state.budgetCurrency!=="usdc" ? "You, from the account that funds the project" : "You, using the wallet that funds this project"], ["Due", state.horizon.label], ["Evidence", "Public deliverable URL and SHA-256 digest"], ["Review window", "48 hours after submission"], card ? ["Payment", "Card through Stripe Checkout"] : ["Wallet cost", "Base gas is additional; this route does not promise sponsorship"]]) {
        const dt = document.createElement("dt"), dd = document.createElement("dd"); dt.textContent = label; dd.textContent = value; ui.verifier.append(dt, dd);
      }
      return;
    }
    const source = benchmark.source || {};
    const runner = benchmark.runner_manifest || {};
    const requiredEvidence = state.draft?.evidence_schema?.required || [];
    const readiness = verificationReadiness(benchmark, state.draft?.evidence_schema);
    const cardTests = state.budgetCurrency && state.budgetCurrency !== "usdc" && benchmark.engine === REGRESSION_ENGINE;
    ui.verifierSummary.textContent = cardTests && readiness.executable ? "Two approved verifiers run the committed tests. Card funding has no human-review deposit." : readiness.blocked
      ? "This exact benchmark digest has not been independently reconciled. Choose a reviewed benchmark before connecting a wallet."
      : readiness.executable
        ? "These exact public inputs and direct command decide whether the verifier may sign. Confirm every value before connecting a wallet."
        : "No complete executable verifier is attached. This draft cannot be funded until one is precommitted and reviewed.";
    ui.verifier.replaceChildren();
    const rows = [
      ...(state.metaParent ? [["Original project", state.metaParent.parent_bounty_contract], ["Total child funding", "1 USDC including two verifier rewards"], ["Intended child solver", state.metaParent.intended_child_solver || "The agent must identify a different participant before funding"], ["Parent claim timing", "Both participant registrations and child terms must be confirmed at an earlier timestamp"], ["Gas", "Direct wallet calls require Base ETH; wallet shows the fee"]] : []),
      ["Engine", benchmark.engine || "Not supplied"],
      ["Source", source.repository || "Not supplied"],
      ["Commit", source.commit || "Not supplied"],
      ["Benchmark path", source.subdirectory || "Not supplied"],
      ["Runner schema", runner.schema_version || "Not supplied"],
      ["Container image", runner.image || "Not supplied"],
      ["Direct command", Array.isArray(runner.command) ? JSON.stringify(runner.command) : "Not supplied"],
      ["Working directory", runner.workdir || "Not supplied"],
      ["Benchmark digest", runner.benchmark_digest || "Not supplied"],
      ["Timeout (seconds)", runner.timeout_seconds ?? "Not supplied"],
      ["CPU limit (millicores)", runner.cpu_millis ?? "Not supplied"],
      ["Memory limit (bytes)", runner.memory_bytes ?? "Not supplied"],
      ["Process limit", runner.pids_limit ?? "Not supplied"],
      ["Output limit (bytes)", runner.max_output_bytes ?? "Not supplied"],
      ["Temporary storage (bytes)", runner.tmpfs_bytes ?? "Not supplied"],
      ["Source size limit (bytes)", runner.max_source_bytes ?? "Not supplied"],
      ["Source file limit", runner.max_source_files ?? "Not supplied"],
      ["Benchmark size limit (bytes)", runner.max_benchmark_bytes ?? "Not supplied"],
      ["Benchmark file limit", runner.max_benchmark_files ?? "Not supplied"],
      ["Platform", runner.platform || "Not supplied"],
      ["Test seed", runner.test_seed ?? "Not supplied"],
      ["Required evidence", Array.isArray(requiredEvidence) && requiredEvidence.length ? requiredEvidence.join(", ") : "None declared"],
    ];
    for (const [label, value] of rows) {
      const term = document.createElement("dt");
      term.textContent = label;
      const detail = document.createElement("dd");
      const code = document.createElement("code");
      code.textContent = String(value);
      detail.append(code);
      ui.verifier.append(term, detail);
    }
  }

  async function renderPreview() {
    if (!state.draft || state.fundingUsdc == null || !state.horizon || !state.taskWindowDays) return;
    currentRewardSplit();
    state.phase = "review";
    state.approved = false;
    state.imageReady = false;
    state.imageError = null;
    document.querySelector("[data-retry-posting-image]")?.remove();
    setProgress("review");
    renderCardText();
    renderMissionPlan();
    ui.approve.disabled = true;
    ui.approve.dataset.approved = "false";
    ui.approve.textContent = "Preparing image…";
    ui.fund.disabled = true;
    ui.preview.hidden = false;
    if (!state.handoffReview) {
      ui.preview.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    setStatus("Rendering a bounded pre-publication illustration from the prepared draft. Nothing has been posted or funded.", "pending");
    if (state.handoffReview && state.bountyImage) {
      ui.approve.textContent = "Loading approved image…";
      setStatus(
        "Loading the exact image approved in your AI conversation. Agentizable will not generate or substitute an image.",
        "pending",
      );
    }
    try { await renderAiVisualForCurrentDraft(); }
    catch (error) {
      state.imageError = `${error.message || "The approved image could not be loaded."} Use Retry image to load this same image again.`;
      const retry = document.createElement("button"); retry.type = "button"; retry.dataset.retryPostingImage = ""; retry.textContent = "Retry image";
      ui.imageStatus.after(retry);
      retry.addEventListener("click", async () => {
        retry.disabled = true;
        await renderPreview();
        state.approved = await postingSession.approved(); syncPrimaryAction();
      });
    }
    syncPrimaryAction();
  }

  function validHex(value) {
    return /^#[0-9a-fA-F]{6}$/.test(String(value || ""));
  }

  function validateVisualSpec(value) {
    if (!value || typeof value !== "object" || value.version !== 1 || !ALLOWED_SCENES.has(value.scene)) return null;
    const palette = safeTextList(value.palette, 5).filter(validHex);
    if (palette.length < 2) return null;
    const elements = (Array.isArray(value.elements) ? value.elements : []).slice(0, 10).map((element) => ({
      kind: String(element?.kind || ""),
      x: Number(element?.x),
      y: Number(element?.y),
      size: Number(element?.size),
    })).filter((element) => ALLOWED_ELEMENTS.has(element.kind)
      && Number.isInteger(element.x) && element.x >= 0 && element.x <= 100
      && Number.isInteger(element.y) && element.y >= 0 && element.y <= 100
      && Number.isFinite(element.size) && element.size >= 0.4 && element.size <= 2);
    if (elements.length < 3) return null;
    return { version: 1, scene: value.scene, palette, elements };
  }

  function extractVisualSpec(draft) {
    return validateVisualSpec(draft?.evidence_schema?.[VISUAL_EXTENSION]);
  }

  function fallbackVisualSpec(text) {
    const value = String(text || "").toLowerCase();
    const scene = /street|light|road|bridge|building|infrastructure/.test(value)
      ? "infrastructure"
      : /water|tree|climate|nature|environment/.test(value)
        ? "nature"
        : /health|medical|care|blood/.test(value)
          ? "health"
          : /school|learn|education|course|book/.test(value)
            ? "education"
            : /research|report|study|analysis|data/.test(value)
              ? "research"
              : /website|app|software|code|platform/.test(value)
                ? "digital"
                : "coordination";
    const elementsByScene = {
      infrastructure: ["road", "lamp", "lamp", "building", "check"],
      nature: ["water", "tree", "tree", "sun", "check"],
      health: ["person", "health", "chart", "check", "sun"].map((kind) => kind === "health" ? "check" : kind),
      education: ["book", "person", "screen", "check", "sun"],
      research: ["document", "chart", "document", "check", "network"],
      digital: ["screen", "network", "tool", "check", "document"],
      coordination: ["person", "network", "person", "tool", "check"],
    };
    return {
      version: 1,
      scene,
      palette: ["#06140d", "#1b5132", "#8ee46b", "#7cefd1"],
      elements: elementsByScene[scene].map((kind, index) => ({ kind, x: 14 + index * 18, y: 62 - (index % 2) * 22, size: 0.8 + (index % 3) * 0.2 })),
    };
  }



  async function renderAiVisualForCurrentDraft() {
    if (state.bountyImage) {
      ui.imageStatus.textContent = "Loading your approved ChatGPT image…";
      ui.imageStatus.dataset.tone = "ai";
      await renderApprovedChatgptImage(ui.art, state.bountyImage);
      state.visualSpec = null;
      state.visualSource = "chatgpt_user_generated";
      state.imageReady = true;
      ui.imageStatus.textContent = "Approved image from your ChatGPT conversation";
      return;
    }
    let uploadNote = null;
    if (state.bountyImages.length) {
      // The card shows the first uploaded image; every image is listed with its alt text below.
      ui.imageStatus.textContent = "Loading your first image…";
      ui.imageStatus.dataset.tone = "";
      try {
        await renderApprovedChatgptImage(ui.art, state.bountyImages[0], "Your first image could not be shown here.");
        state.visualSpec = null;
        state.visualSource = "creator_upload";
        state.imageReady = true;
        ui.imageStatus.textContent = "Your image";
        return;
      } catch (_error) {
        uploadNote = "Your first image could not be shown here. The card uses a bounded visual; your images stay in the terms.";
      }
    }
    ui.imageStatus.textContent = "Preparing visual…";
    ui.imageStatus.dataset.tone = "";
    let spec = extractVisualSpec(state.draft);
    if (spec) {
      state.visualSpec = spec;
      state.visualSource = "ai";
      ui.imageStatus.textContent = "AI-prepared draft visual";
      ui.imageStatus.dataset.tone = "ai";
    } else {
      state.visualSpec = fallbackVisualSpec(`${state.draft.title} ${state.draft.goal}`);
      state.visualSource = "fallback";
      ui.imageStatus.textContent = "Bounded fallback visual";
      ui.imageStatus.dataset.tone = "";
    }
    renderVisual(ui.art, state.visualSpec);
    if (uploadNote) ui.imageStatus.textContent = uploadNote;
    state.imageReady = true;
  }

  function normalizeBountyImage(value) {
    if (!value || typeof value !== "object") return null;
    const source = String(value.source || "");
    const prompt = String(value.prompt || "").trim();
    const altText = String(value.alt_text || "").trim();
    const assetUrl = String(value.asset_url || "").trim();
    const sha256 = String(value.sha256 || "");
    const mimeType = String(value.mime_type || "");
    let parsed;
    try {
      parsed = new URL(assetUrl);
    } catch (_error) {
      return null;
    }
    if (source !== "chatgpt_user_generated"
      || !prompt || prompt.length > 4000
      || !altText || altText.length > 500
      || parsed.protocol !== "https:"
      || !/^[0-9a-f]{64}$/.test(sha256)
      || !["image/png", "image/jpeg", "image/webp"].includes(mimeType)) return null;
    return {
      source,
      prompt,
      alt_text: altText,
      asset_url: parsed.toString(),
      sha256,
      mime_type: mimeType,
    };
  }

  async function renderApprovedChatgptImage(canvas, imageReference, failure = "The approved ChatGPT image could not be loaded. Nothing was replaced or published.") {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.decoding = "async";
    image.alt = imageReference.alt_text;
    let timeout;
    const loaded = new Promise((resolve, reject) => {
      timeout = window.setTimeout(() => { image.src = ""; reject(new Error("Loading the approved image timed out.")); }, 15000);
      image.addEventListener("load", resolve, { once: true });
      image.addEventListener("error", () => reject(new Error(failure)), { once: true });
    });
    image.src = imageReference.asset_url;
    try { await loaded; } finally { window.clearTimeout(timeout); }
    canvas.width = 1200;
    canvas.height = 675;
    canvas.setAttribute("aria-label", imageReference.alt_text);
    const context = canvas.getContext("2d");
    const scale = Math.max(canvas.width / image.naturalWidth, canvas.height / image.naturalHeight);
    const width = image.naturalWidth * scale;
    const height = image.naturalHeight * scale;
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.drawImage(
      image,
      (canvas.width - width) / 2,
      (canvas.height - height) / 2,
      width,
      height,
    );
  }

  function renderVisual(canvas, spec) {
    const width = 1200;
    const height = 675;
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    const palette = spec.palette;
    const background = context.createLinearGradient(0, 0, width, height);
    background.addColorStop(0, palette[0]);
    background.addColorStop(1, palette[1]);
    context.fillStyle = background;
    context.fillRect(0, 0, width, height);

    const glow = context.createRadialGradient(width * .72, height * .2, 10, width * .72, height * .2, 420);
    glow.addColorStop(0, `${palette[2]}66`);
    glow.addColorStop(1, `${palette[2]}00`);
    context.fillStyle = glow;
    context.fillRect(0, 0, width, height);

    context.lineCap = "round";
    context.lineJoin = "round";
    for (const element of spec.elements) drawElement(context, element, palette, width, height);

    context.fillStyle = "rgba(2,11,8,.22)";
    context.fillRect(0, 0, width, height);
    context.fillStyle = "rgba(255,255,255,.92)";
    context.font = "750 28px system-ui, sans-serif";
    context.fillText("AI outcome visual", 52, 610);
    context.fillStyle = "rgba(255,255,255,.62)";
    context.font = "500 20px system-ui, sans-serif";
    context.fillText("Bounded pre-publication draft · not completion evidence", 52, 642);
  }

  function drawElement(context, element, palette, width, height) {
    const x = element.x / 100 * width;
    const y = element.y / 100 * height;
    const size = 70 * element.size;
    const accent = palette[2] || "#8ee46b";
    const secondary = palette[3] || "#7cefd1";
    context.save();
    context.translate(x, y);
    context.strokeStyle = accent;
    context.fillStyle = secondary;
    context.lineWidth = Math.max(4, size * .09);
    switch (element.kind) {
      case "sun":
        context.fillStyle = accent;
        context.beginPath(); context.arc(0, 0, size * .45, 0, Math.PI * 2); context.fill();
        break;
      case "road":
        context.fillStyle = "rgba(1,8,5,.72)";
        context.beginPath(); context.moveTo(-size, size); context.lineTo(-size * .28, -size); context.lineTo(size * .28, -size); context.lineTo(size, size); context.closePath(); context.fill();
        context.strokeStyle = accent; context.setLineDash([size * .18, size * .18]); context.beginPath(); context.moveTo(0, size); context.lineTo(0, -size); context.stroke(); context.setLineDash([]);
        break;
      case "lamp":
        context.strokeStyle = secondary; context.beginPath(); context.moveTo(0, size); context.lineTo(0, -size * .55); context.quadraticCurveTo(0, -size, size * .45, -size); context.stroke();
        context.fillStyle = accent; context.beginPath(); context.arc(size * .45, -size, size * .16, 0, Math.PI * 2); context.fill();
        break;
      case "building":
        context.fillStyle = "rgba(255,255,255,.14)"; context.fillRect(-size * .65, -size, size * 1.3, size * 2);
        context.fillStyle = accent; for (let row = -1; row <= 1; row += 1) for (let column = -1; column <= 1; column += 1) context.fillRect(column * size * .32 - size * .1, row * size * .45 - size * .1, size * .18, size * .18);
        break;
      case "tree":
        context.strokeStyle = secondary; context.beginPath(); context.moveTo(0, size); context.lineTo(0, -size * .15); context.stroke();
        context.fillStyle = accent; context.beginPath(); context.arc(0, -size * .45, size * .55, 0, Math.PI * 2); context.fill();
        break;
      case "water":
        context.strokeStyle = secondary; for (let row = -1; row <= 1; row += 1) { context.beginPath(); context.moveTo(-size, row * size * .35); context.bezierCurveTo(-size * .5, row * size * .35 - size * .25, 0, row * size * .35 + size * .25, size, row * size * .35); context.stroke(); }
        break;
      case "screen":
        context.fillStyle = "rgba(1,8,5,.66)"; context.strokeStyle = secondary; context.roundRect(-size, -size * .65, size * 2, size * 1.3, size * .15); context.fill(); context.stroke();
        context.fillStyle = accent; context.fillRect(-size * .7, -size * .3, size * 1.1, size * .13); context.fillRect(-size * .7, 0, size * 1.4, size * .13);
        break;
      case "document":
        context.fillStyle = "rgba(246,248,232,.86)"; context.roundRect(-size * .65, -size, size * 1.3, size * 2, size * .12); context.fill();
        context.fillStyle = palette[1]; for (let row = 0; row < 4; row += 1) context.fillRect(-size * .42, -size * .55 + row * size * .38, size * (.8 - row * .08), size * .1);
        break;
      case "network":
        context.strokeStyle = secondary; for (let index = 0; index < 5; index += 1) { const angle = index / 5 * Math.PI * 2; const px = Math.cos(angle) * size * .75; const py = Math.sin(angle) * size * .75; context.beginPath(); context.moveTo(0,0); context.lineTo(px,py); context.stroke(); context.fillStyle = accent; context.beginPath(); context.arc(px,py,size*.12,0,Math.PI*2); context.fill(); } context.beginPath(); context.arc(0,0,size*.18,0,Math.PI*2); context.fill();
        break;
      case "tool":
        context.strokeStyle = accent; context.lineWidth = size * .18; context.beginPath(); context.moveTo(-size * .65, size * .65); context.lineTo(size * .45, -size * .45); context.stroke(); context.beginPath(); context.arc(size * .55, -size * .55, size * .35, Math.PI * .2, Math.PI * 1.3); context.stroke();
        break;
      case "person":
        context.fillStyle = accent; context.beginPath(); context.arc(0, -size * .55, size * .24, 0, Math.PI * 2); context.fill(); context.strokeStyle = secondary; context.beginPath(); context.moveTo(0,-size*.25); context.lineTo(0,size*.5); context.moveTo(0,0); context.lineTo(-size*.5,size*.2); context.moveTo(0,0); context.lineTo(size*.5,size*.2); context.moveTo(0,size*.5); context.lineTo(-size*.4,size); context.moveTo(0,size*.5); context.lineTo(size*.4,size); context.stroke();
        break;
      case "check":
        context.fillStyle = accent; context.beginPath(); context.arc(0,0,size*.8,0,Math.PI*2); context.fill(); context.strokeStyle = palette[0]; context.lineWidth = size*.18; context.beginPath(); context.moveTo(-size*.35,0); context.lineTo(-size*.05,size*.3); context.lineTo(size*.45,-size*.35); context.stroke();
        break;
      case "bridge":
        context.strokeStyle = secondary; context.beginPath(); context.moveTo(-size, size * .45); context.lineTo(size, size * .45); context.moveTo(-size*.75,size*.45); context.quadraticCurveTo(0,-size*.8,size*.75,size*.45); context.stroke();
        break;
      case "book":
        context.fillStyle = "rgba(246,248,232,.84)"; context.beginPath(); context.moveTo(0,size*.7); context.quadraticCurveTo(-size*.45,size*.25,-size,-size*.6); context.lineTo(-size,-size*.9); context.quadraticCurveTo(-size*.35,-size*.5,0,0); context.quadraticCurveTo(size*.35,-size*.5,size,-size*.9); context.lineTo(size,-size*.6); context.quadraticCurveTo(size*.45,size*.25,0,size*.7); context.fill(); context.strokeStyle = accent; context.beginPath(); context.moveTo(0,0); context.lineTo(0,size*.7); context.stroke();
        break;
      case "chart":
        context.strokeStyle = secondary; context.beginPath(); context.moveTo(-size,-size); context.lineTo(-size,size); context.lineTo(size,size); context.stroke(); context.fillStyle = accent; for (let index=0; index<4; index+=1) context.fillRect(-size*.7+index*size*.45,size*.65-(index+1)*size*.32,size*.25,(index+1)*size*.32);
        break;
      default:
        break;
    }
    context.restore();
  }

  function stripVisualExtension(schema) {
    const clone = JSON.parse(JSON.stringify(schema || { type: "object", additionalProperties: true }));
    if (clone && typeof clone === "object") delete clone[VISUAL_EXTENSION];
    return clone;
  }

  function canonicalJsonValue(value) {
    if (Array.isArray(value)) return value.map(canonicalJsonValue);
    if (value && typeof value === "object") {
      return Object.keys(value).sort().reduce((result, key) => {
        result[key] = canonicalJsonValue(value[key]);
        return result;
      }, {});
    }
    return value;
  }

  function missionBenchmark(base) {
    const benchmark = JSON.parse(JSON.stringify(base || {}));
    if (state.scope === "mission" && state.missionPlan) {
      benchmark.x_agent_bounties_mission = {
        title: state.missionPlan.title,
        success_definition: state.missionPlan.success_definition,
        horizon: state.horizon.label,
        selected_task_id: state.selectedTaskId,
        task_window_days: state.taskWindowDays,
        planned_task_ids: state.missionPlan.tasks.map((task) => task.task_id),
      };
    }
    return benchmark;
  }

  function verificationReadiness(benchmark, evidenceSchema) {
    const source = benchmark?.source;
    const runner = benchmark?.runner_manifest;
    const sourceParts = typeof source?.subdirectory === "string"
      ? source.subdirectory.split("/")
      : [];
    const sourceReady = source?.kind === "github_commit"
      && /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(source.repository || "")
      && /^[0-9a-f]{40}$/.test(source.commit || "")
      && typeof source.subdirectory === "string"
      && source.subdirectory.length > 0
      && !source.subdirectory.startsWith("/")
      && !source.subdirectory.endsWith("/")
      && !source.subdirectory.includes("\\")
      && sourceParts.every((part) => part && part !== "." && part !== "..");
    const command = runner?.command;
    const executable = Array.isArray(command) && typeof command[0] === "string"
      ? command[0].split(/[\\/]/).pop().toLowerCase()
      : "";
    const commandReady = Array.isArray(command)
      && command.length >= 1
      && command.length <= 64
      && command.every((argument) => typeof argument === "string"
        && argument.length >= 1
        && argument.length <= 4_096
        && !/[\0\r\n]/.test(argument))
      && command.reduce((total, argument) => total + argument.length, 0) <= 16_384
      && !new Set(["sh", "bash", "dash", "zsh", "cmd", "cmd.exe", "powershell", "pwsh"]).has(executable);
    const boundsReady = Object.entries(RUNNER_BOUNDS).every(([field, [minimum, maximum]]) =>
      Number.isSafeInteger(runner?.[field])
      && runner[field] >= minimum
      && runner[field] <= maximum);
    const image = String(runner?.image || "");
    const imageParts = image.split("@sha256:");
    const imageName = imageParts[0] || "";
    const imageReady = imageParts.length === 2
      && !image.startsWith("-")
      && (image.match(/@/g) || []).length === 1
      && imageName.length > 0
      && /^[a-z0-9./:_-]+$/.test(imageName)
      && !imageName.includes("..")
      && /^[0-9a-f]{64}$/.test(imageParts[1]);
    const runnerReady = runner && Object.keys(runner).length === RUNNER_MANIFEST_FIELDS.length
      && RUNNER_MANIFEST_FIELDS.every((field) => Object.hasOwn(runner, field))
      && runner.schema_version === "agent-bounties/regression-sandbox-v1"
      && imageReady
      && commandReady
      && runner.workdir === "/workspace"
      && /^sha256:[0-9a-f]{64}$/.test(runner.benchmark_digest || "")
      && boundsReady
      && runner.tmpfs_bytes <= runner.memory_bytes
      && new Set(["linux/amd64", "linux/arm64"]).has(runner.platform);
    const approvedSubdirectory = RECONCILED_REGRESSION_BENCHMARK_SOURCES.get(runner?.benchmark_digest);
    const sourceCommit = String(source?.commit || "").toLowerCase();
    const approvedCommit = (
      sourceCommit === RECONCILED_REGRESSION_BENCHMARK_COMMIT
        && runner?.benchmark_digest !== RECONCILED_GLAMA_CANARY_DIGEST
    ) || (
      sourceCommit === "aa28ec742efd4063260653510ba324e291267515"
        && approvedSubdirectory === "benchmarks/direct-growth-v2/openhands-integration"
    ) || (
      sourceCommit === RECONCILED_GLAMA_CANARY_COMMIT
        && runner?.benchmark_digest === RECONCILED_GLAMA_CANARY_DIGEST
    );
    const approvedSource = typeof approvedSubdirectory === "string"
      && String(source?.repository || "").toLowerCase() === "nspg13/agent-bounties"
      && approvedCommit
      && source?.subdirectory === approvedSubdirectory;
    const blocked = !RECONCILED_REGRESSION_BENCHMARK_DIGESTS.has(runner?.benchmark_digest)
      || !approvedSource;
    const requiredEvidence = evidenceSchema?.required;
    const sourceSnapshotDigest = evidenceSchema?.properties?.source_snapshot_digest;
    const evidenceReady = evidenceSchema?.type === "object"
      && Array.isArray(requiredEvidence)
      && requiredEvidence.includes("source_snapshot_digest")
      && sourceSnapshotDigest?.type === "string"
      && sourceSnapshotDigest.pattern === "^sha256:[0-9a-f]{64}$";
    return {
      blocked,
      executable: benchmark?.engine === REGRESSION_ENGINE
        && sourceReady
        && runnerReady
        && evidenceReady
        && !blocked,
    };
  }

  function supportedVerificationPolicy() {
    if (state.reviewStale) throw new Error("The saved brief changed. Update the proposal from its current outcome, budget and deadline before approval.");
    const benchmark = missionBenchmark(state.draft?.benchmark || {});
    if (benchmark.engine === "creator_review_v1") {
      if (state.metaParent || !window.AgentBountiesCreatorReview.ready(benchmark, state.draft?.evidence_schema)) throw new Error("Creator review needs a future agreed deadline and public artifact evidence. It cannot be used for a qualifying meta child.");
      return window.AgentBountiesCreatorReview.policy(state.account);
    }
    if (state.deliveryDeadline) throw new Error("This automated benchmark does not enforce the requested calendar deadline. Propose creator review or agree a relative work window; do not silently change the deadline.");
    const readiness = verificationReadiness(benchmark, state.draft?.evidence_schema);
    if (readiness.blocked) {
      throw new Error(
        "This exact benchmark digest cannot be funded until it is independently reconciled and approved. Choose a reviewed benchmark.",
      );
    }
    if (!readiness.executable) {
      throw new Error(
        "This draft has no executable verifier, so it cannot be funded. Add the exact public benchmark source, complete sandbox runner manifest, and required source_snapshot_digest evidence schema, then retry.",
      );
    }
    if (state.metaParent) {
      currentRewardSplit();
      if (!state.metaParent.intended_child_solver) throw new Error("The agent must identify a distinct child solver and preserve both pre-claim participant registrations before funding this child.");
    }
    return {
      mechanism: "signed_quorum",
      engine: REGRESSION_ENGINE,
      verifier_module: null,
      verifier_reward_recipient: null,
      verifiers: state.metaParent ? metaChild.VERIFIERS : REGRESSION_VERIFIERS,
      threshold: state.metaParent ? 2 : REGRESSION_VERIFIERS.length,
      ai_provider: null,
      ai_model: null,
      ai_model_version: null,
      system_prompt: null,
      rubric: "The pinned verifier agent runs the precommitted sandboxed regression and requires every acceptance criterion to pass.",
      decoding_parameters: {},
      public_disclosure: "The precommitted verifier quorum runs the exact coding benchmark and must produce the required matching signatures.",
    };
  }

  function wrapCanvasText(context, text, maxWidth, maxLines) {
    const words = String(text || "").split(/\s+/).filter(Boolean);
    const lines = [];
    let line = "";
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if (context.measureText(next).width > maxWidth && line) {
        lines.push(line);
        line = word;
        if (lines.length >= maxLines) break;
      } else line = next;
    }
    if (line && lines.length < maxLines) lines.push(line);
    if (lines.length === maxLines && lines.join(" ").split(/\s+/).length < words.length) lines[lines.length - 1] = `${lines[lines.length - 1].replace(/[. ]+$/, "")}…`;
    return lines;
  }

  async function shareBountyCard() {
    if (!state.draft || !state.imageReady) return;
    ui.share.disabled = true;
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 1200;
      canvas.height = 1500;
      const context = canvas.getContext("2d");
      context.fillStyle = "#03110b"; context.fillRect(0,0,1200,1500);
      context.drawImage(ui.art, 0, 0, 1200, 675);
      const gradient = context.createLinearGradient(0,620,0,1500); gradient.addColorStop(0,"rgba(6,31,18,.95)"); gradient.addColorStop(1,"#020b08"); context.fillStyle = gradient; context.fillRect(0,610,1200,890);
      context.fillStyle = "#8ee46b"; context.font = "800 29px system-ui"; context.fillText(state.scope === "mission" ? "AGENTIZABLE · MISSION TASK" : "AGENTIZABLE · PROJECT SUMMARY", 68, 710);
      context.fillStyle = "#f4f6ef"; context.font = "850 68px system-ui";
      let y = 806; for (const line of wrapCanvasText(context,state.draft.title,1060,3)) { context.fillText(line,68,y); y += 76; }
      context.fillStyle = "#bdc8c0"; context.font = "440 31px system-ui"; y += 10; for (const line of wrapCanvasText(context,state.draft.goal,1060,5)) { context.fillText(line,68,y); y += 43; }
      const statsY = Math.max(y + 32, 1180);
      const stats = [["TOTAL REWARD",`${formatUsdc(state.fundingUsdc)} USDC`],["TASK WINDOW",`${state.taskWindowDays} days`],["MISSION HORIZON",state.scope === "mission" ? state.horizon.label : "Single result"]];
      stats.forEach(([label,value],index) => { const x=68+index*355; context.fillStyle="rgba(142, 228, 107,.12)"; context.fillRect(x,statsY,325,126); context.fillStyle="#8d9a91"; context.font="800 19px system-ui"; context.fillText(label,x+20,statsY+36); context.fillStyle="#f4f6ef"; context.font="750 27px system-ui"; let lineY=statsY+76; for(const line of wrapCanvasText(context,value,285,2)){context.fillText(line,x+20,lineY);lineY+=31;} });
      context.fillStyle="#e8c15a"; context.font="650 23px system-ui"; context.fillText("DRAFT · NOT POSTED OR FUNDED · CREATOR VERIFIES COMPLETION",68,1435);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve,"image/png"));
      if (!blob) throw new Error("The share image could not be created.");
      const file = new File([blob],"agent-bounties-card.png",{type:"image/png"});
      const data = { title: state.draft.title, text: `${state.draft.title} — ${formatUsdc(state.fundingUsdc)} USDC project proposal on Agentizable.`, ...(state.bountyContract ? {url:`https://agentizable.ai/earn.html?bountyContract=${encodeURIComponent(state.bountyContract)}`} : {}) };
      if (navigator.canShare && navigator.canShare({files:[file]})) await navigator.share({...data,files:[file]});
      else { const url=URL.createObjectURL(file); const link=document.createElement("a"); link.href=url; link.download=file.name; link.click(); setTimeout(()=>URL.revokeObjectURL(url),1500); if(state.bountyContract&&navigator.clipboard) await navigator.clipboard.writeText(data.url); setStatus(state.bountyContract?"Card downloaded and the funded project link was copied.":"Draft card downloaded. It makes no funding claim.","success"); }
    } catch (error) { if (error?.name !== "AbortError") setStatus(error.message || String(error),"error"); }
    finally { ui.share.disabled=false; }
  }

  async function approveCard() {
    if (!state.imageReady) { setStatus("The project image is still loading. Wait for the complete review card before approving.", "pending"); return; }
    if (state.reviewStale) { setStatus("The brief changed. Update and review the proposal before approving.", "pending"); return; }
    if (state.postingAccountStatus !== "ready") { beginPostingLogin(); return; }
    try { supportedVerificationPolicy(); } catch (error) { setStatus(error.message, "error"); return; }
    try { await postingSession.refresh(); await postingSession.approve(); }
    catch (error) { setStatus(error.message || "Approval could not be saved. Review the saved draft and retry.", "error"); return; }
    state.approved = true;
    syncPrimaryAction();
    // The card confirmation leads straight to wallet review; no duplicate chat approval.
    openFunding().catch((error) => setPaymentStatus(error.message, "error"));
    setProgress("fund");
    setStatus("Proposal approved. Review funding in your wallet before posting.", "success");
  }

  function reviseCard() {
    postingSession.invalidate();
    state.approved = false;
    ui.approve.dataset.approved = "false";
    ui.approve.textContent = "Approve and pay";
    ui.fund.disabled = true;
    ui.fund.hidden = true;
    const savedGoal = ui.input.value;
    setComposer({ phase:"revise", prompt:"Edit your brief, then prepare the updated proposal.", label:"What do you want delivered?", placeholder:"Describe the result you need.", button:"Review draft", hint:"Review the updated terms before approving." });
    ui.input.value = savedGoal || state.draft?.goal || state.originalRequest;
    ui.form.scrollIntoView({behavior:"smooth",block:"start"});
    ui.input.focus({ preventScroll: true });
    setStatus("Edit the saved brief above, then prepare and review the updated proposal.", "pending");
  }

  // Card payment: the server composes the public terms with the platform funding wallet as
  // creator and returns the binding itemized quote. The buyer confirms payment on Stripe.
  function cardEligible() {
    const benchmark = missionBenchmark(state.draft?.benchmark || {});
    return Boolean(state.draft && !state.metaParent && state.scope !== "mission" && (state.deliveryDeadline || state.deliveryWindowDays)
      && ((benchmark.engine === REGRESSION_ENGINE && state.deliveryWindowDays && verificationReadiness(benchmark,state.draft?.evidence_schema).executable)
        || (benchmark.engine === "creator_review_v1" && window.AgentBountiesCreatorReview.ready(benchmark, state.draft?.evidence_schema))));
  }

  function syncCardPayment() {
    if (!ui.card) return;
    const route=ui.reviewedFunding;
    if(route && state.draft){
      const brief=window.AgentBountiesWorkflow.createClient(window).load()?.brief;
      const unit=(state.budgetCurrency || "usdc").toUpperCase();
      const amount=brief?.budget_currency===state.budgetCurrency && brief.budget_local ? brief.budget_local+" " : "";
      route.textContent="Budget: "+amount+unit+(unit==="USDC"?" · Base wallet":" · Card through Stripe");
    }
    const eligible = ui.card.dataset.cardPaymentEnabled === "true" && cardEligible();
    ui.card.hidden = true;
    if (ui.cardNote) ui.cardNote.hidden = !eligible || state.budgetCurrency === "usdc";
    const terms = window.document?.querySelector?.("[data-card-payment-terms]");
    if (terms) terms.hidden = !eligible || state.budgetCurrency === "usdc";
    ui.card.disabled = !eligible || state.reviewStale || !state.imageReady;
  }

  // The form's status line is off-screen while the card is in view, so card payment reports beside its button.
  function setCardStatus(message, tone) {
    setStatus(message, tone);
    if (!ui.cardStatus) return;
    ui.cardStatus.textContent = message;
    ui.cardStatus.dataset.tone = tone;
    ui.cardStatus.hidden = !message;
    if (message) ui.cardStatus.scrollIntoView?.({ behavior: "smooth", block: "center" });
  }

  function continueOpenCompetition() {
    const link = document.getElementById('contest-link');
    if (link?.dataset.openDefault !== 'true' || postingJournal.load()) return false;
    link.click();
    return true;
  }
  // One order per reviewed draft: coming back from Stripe, or trying again, opens the same Checkout.
  const CARD_ORDER_KEY = "agent-bounties.card-order.v1";
  function savedCardOrder(key) {
    try {
      const saved = JSON.parse(window.sessionStorage.getItem(CARD_ORDER_KEY));
      return saved?.key === key ? window.ManagedService.target(saved.path.slice(saved.path.indexOf("?"))) : null;
    } catch (_) { return null; }
  }
  function saveCardOrder(value) {
    try { if (value) window.sessionStorage.setItem(CARD_ORDER_KEY, JSON.stringify(value)); else window.sessionStorage.removeItem(CARD_ORDER_KEY); } catch (_) { /* The order also stays in the account. */ }
  }
  async function cardRequest(path, body) {
    const response = await fetch(API + path, {
      method: body === undefined ? "GET" : "POST", credentials: "include", cache: "no-store",
      redirect: "error", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(15000),
      headers: body === undefined ? {Accept:"application/json"} : {Accept:"application/json","Content-Type":"application/json"},
      ...(body === undefined ? {} : {body:JSON.stringify(body)})
    });
    if (!response.ok) throw Object.assign(new Error("Checkout could not be confirmed."), { status: response.status });
    return response.json();
  }
  // Approve and pay goes straight to Stripe (owner, Dec 31). The order page is only for after the payment.
  async function payByCard() {
    const competition = document.getElementById("contest-link")?.dataset.openDefault === "true" && !postingJournal.load();
    const tests = state.draft?.benchmark?.engine === REGRESSION_ENGINE;
    const direct = competition && !tests && !state.sourceUrl && Boolean(state.deliveryWindowDays) && window.AgentizableCompetition?.card();
    if (competition && !direct && continueOpenCompetition()) return;
    if (ui.card?.dataset.cardPaymentEnabled !== "true" || !cardEligible()) { setCardStatus("Card payment isn't available for this project. Nothing was charged.", "error"); return; }
    if (postingJournal.load()) { setCardStatus("Finish or reconcile the existing wallet operation before starting card checkout.", "error"); return; }
    if (state.reviewStale) { setCardStatus("Your brief changed. Choose Review draft to update the card, then pay.", "pending"); return; }
    if (!state.imageReady) { setCardStatus("The project summary is still loading. Try again in a moment.", "pending"); return; }
    if (state.postingAccountStatus !== "ready") { beginPostingLogin(); return; }
    if (tests) {
      try {
        const res = await fetch(API + "/v1/managed-service/funding-options",{cache:"no-store",redirect:"error"});
        if (!res.ok || (await res.json()).card_code_tests_configured !== true) throw new Error();
      } catch (_) { setCardStatus("Card funding for code tests is waiting for an authorized verifier. Your draft is saved. Nothing was charged.", "pending"); return; }
    }
    const solver = Number(currentRewardSplit().solver);
    const document_ = {
      title: state.draft.title,
      goal: state.draft.goal,
      acceptance_criteria: state.draft.acceptance_criteria,
      benchmark: { ...(tests ? {engine: REGRESSION_ENGINE, source:state.draft.benchmark.source, runner_manifest:state.draft.benchmark.runner_manifest} : {engine:"customer_review_v1"}), ...(state.deliveryWindowDays ? {delivery_window_days:state.deliveryWindowDays} : {delivery_deadline:Math.floor(Date.parse(state.deliveryDeadline)/1000)}) },
      evidence_schema: canonicalJsonValue(stripVisualExtension(state.draft.evidence_schema)),
    };
    if (state.sourceUrl) document_.source_url = state.sourceUrl;
    if (state.bountyImage) document_.image = canonicalJsonValue(state.bountyImage);
    if (state.bountyImages.length) document_.images = canonicalJsonValue(state.bountyImages);
    const key = JSON.stringify([direct ? "competition" : "project", solver, document_]);
    ui.card.disabled = true;
    setCardStatus("Opening Stripe Checkout…", "pending");
    try {
      await privateMaterials?.prepareForCard();
      const core = window.ManagedService, owner = core.session(state.accountSession), live = window.location.origin === "https://agentizable.ai";
      const current = () => !window.document.hidden && !state.reviewStale && core.session(state.accountSession) === owner;
      let recovery = null;
      const remember = (kind, id) => { recovery = core.target("?" + kind + "=" + id); saveCardOrder({ key, path: recovery.path }); };
      const resume = target => core.continueCheckout({ kind: target.kind, id: target.id, owner, live, request: cardRequest, remember, current });
      const leave = path => { state.checkoutLeaving = true; window.location.assign(path); };
      const finish = result => {
        if (result.url) { leave(result.url); return true; }
        // Paid, processing or refunded: the order page has its status. A Checkout that Stripe closed may already be paid, so it
        // goes there too. Only a payment the order records as failed or expired gets a new price.
        if (["busy", "payment_failed", "payment_expired"].includes(result.status)) return false;
        leave(recovery.path); return true;
      };
      const saved = savedCardOrder(key);
      if (saved) {
        try {
          const result = await resume(saved);
          if (finish(result)) return;
          if (result.status === "busy") throw new Error("Stripe is still opening this payment. Try again in a moment.");
        } catch (error) {
          // A quote that expired before it was accepted is replaced; anything else keeps the same order.
          if (![404, 410].includes(error.status)) throw error;
        }
        saveCardOrder(null); recovery = null;
      }
      if (direct) {
        const brief = window.AgentizableCompetition.cardBrief({ objective: state.draft.goal, criteria: state.draft.acceptance_criteria, reward: (solver / 1e6).toFixed(2), days: state.deliveryWindowDays });
        const id = await window.AgentizableCompetition.cardQuote(brief);
        const open = () => core.continueCheckout({ kind: recovery?.kind || "managed_quote", id: recovery?.id || id, owner, live, request: cardRequest, remember, current, expect: window.AgentizableCompetition.matches(brief) });
        let result; try { result = await open(); } catch (error) { if (!recovery) throw error; result = await open(); }
        if (!finish(result)) throw new Error("Stripe is still opening this payment. Try again in a moment.");
        return;
      }
      const response = await fetch(`${API}/v1/managed-service/bounty-quotes`, {
        method: "POST", credentials: "include", cache: "no-store", redirect: "error",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ document: document_, solver_reward_micro_usdc: solver }),
      });
      if (!response.ok) {
        const reason = response.status === 401 ? "Sign in again to pay by card. Your draft is saved."
          : response.status === 422 ? "This project is above the current card payment limit. Lower the reward and try again."
          : response.status === 503 ? "Card payment isn't available right now. Nothing was charged and your draft is saved."
          : "This proposal can't be paid by card. The deadline must be at least a day after the quote and within 30 days, with public artifact evidence.";
        throw new Error(`${reason} (code ${response.status})`);
      }
      const offer = await response.json();
      try {
        const next = await core.checkoutFromDraft({ offer, owner, document: document_, solver, live, request: cardRequest, remember, current });
        if (next) { leave(next); return; }
      } catch (_) {
        // Before the order is known, nothing was accepted. After it, the same order is continued, never a second one.
        if (!recovery) throw new Error("The card price could not be confirmed. Nothing was charged.");
      }
      if (!finish(await resume(recovery))) throw new Error("Stripe is still opening this payment. Try again in a moment.");
    } catch (error) {
      setCardStatus(error.message || String(error), "error");
      syncCardPayment();
    }
  }

  async function openFunding() {
    if (continueOpenCompetition()) return;
    if (!state.approved || postingBusy || expiredDeliveryDeadline()) return;
    const attribution = state.distributionAttribution;
    if (attribution) {
      ui.fund.disabled = true;
      setStatus("Recording the attributed wallet-review boundary…", "pending");
      try {
        const acknowledgement = await requestJson(`${API}/v1/distribution/handoffs/wallet-review`, {
          method: "POST",
          headers: {
            "x-agent-bounties-acquisition-id": attribution.acquisition,
            "x-agent-bounties-handoff-id": attribution.handoff,
          },
        });
        if (acknowledgement?.schema_version !== "agent-bounties/distribution-wallet-review-v1"
          || acknowledgement.recorded !== true) {
          throw new Error("The attributed wallet-review boundary was not durably acknowledged.");
        }
        if (!state.approved || state.distributionAttribution !== attribution) {
          throw new Error("The project changed before wallet review. Review and approve it again.");
        }
      } catch (error) {
        ui.fund.disabled = !state.approved;
        setStatus(`${error.message || String(error)} No wallet interface was opened.`, "error");
        return;
      }
      ui.fund.disabled = false;
    }
    const onrampUrl = new URL("onramp.html", window.location.href);
    onrampUrl.searchParams.set("purpose", "post");
    onrampUrl.searchParams.set("amount", window.AgentBountiesFundingReadiness.formatUnits(v2FundingAmounts().total));
    onrampUrl.searchParams.set("return", window.location.href);
    onrampUrl.searchParams.set("operation_id", window.AgentBountiesWorkflow.createClient(window).load()?.id || "");
    if (state.account) onrampUrl.searchParams.set("wallet", state.account);
    for (const link of ui.onramps) { link.href = onrampUrl.href; link.target = "_self"; }
    ui.dialog.showModal();
    setPaymentStatus("");
    ui.walletPanel.hidden = false;
    ui.readiness.hidden = true;
    ui.fundNow.disabled = true;
    if (state.provider) void refreshWalletReadiness().catch((error) => setPaymentStatus(error.message, "error"));
    else chooseCryptoWallet().catch((error) => setPaymentStatus(error.message || String(error), "error"));
  }

  function providerName(item) {
    if (item.info?.name) return item.info.name;
    if (item.provider.isMetaMask) return "MetaMask";
    if (item.provider.isCoinbaseWallet) return "Coinbase Wallet";
    if (item.provider.isBraveWallet) return "Brave Wallet";
    return "Browser wallet";
  }

  async function discoverWallets() {
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    await new Promise((resolve) => setTimeout(resolve,350));
    const candidates=[...announcedProviders];
    const injected=window.ethereum&&Array.isArray(window.ethereum.providers)?window.ethereum.providers:(window.ethereum?[window.ethereum]:[]);
    for(const provider of injected) if(provider&&typeof provider.request==="function"&&!candidates.some((item)=>item.provider===provider)) candidates.push({provider,info:{}});
    state.providers=candidates;
    return candidates;
  }

  async function openWalletTopUp(event) {
    event.preventDefault();
    if (postingBusy) { setPaymentStatus("Wait for the current wallet request to finish. Your operation is saved.", "pending"); return; }
    setPaymentStatus("Saving your project. Opening the next step…", "pending");
    try {
      await postingSession.flush({ requireServer: Boolean(state.accountSession?.authenticated) });
      const operation = postingSession.snapshot().operation_id || window.AgentBountiesWorkflow.createClient(window).load()?.id;
      const back = new URL(window.location.href);
      if (operation) back.searchParams.set("operation_id", operation);
      back.searchParams.set("funding_review", "1"); back.hash = "bounty-preview";
      const destination = new URL("onramp.html", window.location.href);
      destination.searchParams.set("purpose", "post");
      destination.searchParams.set("amount", window.AgentBountiesFundingReadiness.formatUnits(v2FundingAmounts().total));

      destination.searchParams.set("return", back.href);
      if (operation) destination.searchParams.set("operation_id", operation);
      if (state.account) destination.searchParams.set("wallet", state.account);
      // In-app browsers may silently discard secondary-window requests.
      // Save the exact operation first, then use ordinary same-tab navigation.
      window.location.assign(destination.href);
    } catch (error) { setPaymentStatus(`Could not open wallet top-up: ${error.message} Your draft remains here.`, "error"); }
  }

  async function prepareWalletContinuation() {
    if (!state.accountSession?.authenticated) throw new Error("Sign in here first to open this saved project on your phone.");
    await postingSession.flush({ requireServer: true });
    const operation = postingSession.snapshot().operation_id;
    if (!operation) throw new Error("Your project is still saving. Try again in a moment.");
    const url = new URL("post.html", window.location.href);
    url.searchParams.set("operation_id", operation);
    url.searchParams.set("funding_review", "1");
    const current = new URL(window.location.href);
    if (current.searchParams.get("analytics") === "off") url.searchParams.set("analytics", "off");
    if (current.searchParams.get("from") === "webmcp") url.searchParams.set("from", "webmcp");
    url.hash = "bounty-preview";
    return url.href;
  }

  // A wallet that already approved this site answers eth_accounts without any prompt. Use it to
  // reach a saved address directly instead of asking which wallet app holds it.
  async function connectedProviderFor(address) {
    const wanted = String(address || "").toLowerCase();
    if (!/^0x[0-9a-f]{40}$/.test(wanted)) return null;
    // Only wallets in this browser: a phone or embedded wallet session is never queried silently.
    const remote = [window.AgentBountiesPhoneWallet?.provider, window.AgentBountiesCoinbaseEmbeddedWallet?.provider].filter(Boolean);
    const candidates = (state.providers?.length ? state.providers : await discoverWallets()).filter((item) => !remote.includes(item.provider));
    for (const item of candidates) {
      let timer;
      try {
        const accounts = await Promise.race([
          item.provider.request({ method: "eth_accounts" }),
          new Promise((resolve) => { timer = setTimeout(() => resolve([]), 1500); }),
        ]);
        if (Array.isArray(accounts) && accounts.some((value) => String(value).toLowerCase() === wanted)) return item;
      } catch (_) { /* A wallet that refuses a silent read is simply not used here. */ }
      finally { clearTimeout(timer); }
    }
    return null;
  }

  // "Use this wallet" on a saved wallet uses that wallet. The account records how it was linked
  // (wallet_type, provider_id), so the page never opens the wallet-brand chooser here.
  async function savedWalletProvider(address) {
    const wanted = String(address || "").toLowerCase();
    const record = state.linkedWallets.find((wallet) => String(wallet.address || "").toLowerCase() === wanted) || {};
    const type = record.wallet_type || "unknown";
    // A browser wallet that already approved this site holds the address: no prompt at all.
    const connected = await connectedProviderFor(address);
    if (connected) return connected;
    if (type === "mobile") {
      // An existing phone session is restored; with none, the wallet shows its QR pairing.
      const phone = window.AgentBountiesPhoneWallet?.provider;
      if (phone) return { provider: phone, kind: "phone", info: { name: "your phone wallet" } };
    } else if (type === "embedded") {
      // Loading the embedded wallet may open its own sign-in window.
      const provider = await window.AgentBountiesWalletLink.loadEmbedded();
      return { provider, kind: "embedded", info: { name: "your embedded wallet" } };
    } else {
      // Ask only the browser wallet the account names (or this browser's only or default one).
      // That wallet shows its own approval; connectWallet then checks the address.
      const remote = [window.AgentBountiesPhoneWallet?.provider, window.AgentBountiesCoinbaseEmbeddedWallet?.provider].filter(Boolean);
      const browser = (state.providers?.length ? state.providers : await discoverWallets()).filter((item) => !remote.includes(item.provider));
      const named = String(record.provider_id || "").toLowerCase() === "metamask"
        ? browser.find((item) => item.provider.isMetaMask || /metamask/.test(String(item.info?.rdns || "").toLowerCase())) : null;
      const chosen = named || (browser.length === 1 ? browser[0] : browser.find((item) => item.provider === window.ethereum));
      if (chosen) return chosen;
    }
    throw new Error("This saved wallet isn't available in this browser. Open the browser or app where you saved it, or choose another saved wallet.");
  }

  async function useSavedWallet(address) {
    return connectWallet(await savedWalletProvider(address), address);
  }

  async function chooseCryptoWallet() {
    if (postingBusy || walletConnecting) return;
    ui.cryptoMethod.dataset.active="true";
    ui.walletPanel.hidden=false;
    ui.walletOptions.textContent="";
    ui.walletMessage.textContent="Looking for wallets on this device…";
    const providers=await discoverWallets();
    ui.walletMessage.textContent="Choose a saved wallet, or use another wallet.";
    const savedUse = new Map();
    for (const wallet of state.linkedWallets) {
      if (!/^0x[0-9a-f]{40}$/i.test(wallet.address)) continue;
      const button = document.createElement("button"); button.type = "button"; button.className = "wallet-option";
      const title = document.createElement("strong"), note = document.createElement("small");
      title.textContent = `${wallet.label || "Saved wallet"}`;
      note.textContent = `${wallet.address.slice(0, 8)}…${wallet.address.slice(-6)} · Saved to your account`;
      button.append(title, note);
      const use = document.createElement("button"); use.type = "button"; use.className = "button primary guide-primary"; use.textContent = "Use this wallet"; use.hidden = true;
      use.addEventListener("click", async () => {
        if (postingBusy || walletConnecting) return;
        try { await useSavedWallet(wallet.address); }
        catch (error) { setPaymentStatus(error.message, "error"); }
      });
      button.addEventListener("click", async () => {
        if (postingBusy || walletConnecting) return;
        state.selectedWallet = wallet.address; state.account = wallet.address; state.provider = null;
        // Connection remains available even when the public balance read fails.
        // Repeated selection reuses this action instead of appending duplicates.
        use.hidden = false;
        try {
          await refreshWalletReadiness();
        } catch (error) { setPaymentStatus(error.message, "error"); }
      });
      ui.walletOptions.append(button, use);
      savedUse.set(wallet.address.toLowerCase(), use);
    }
    for(const item of providers){const button=document.createElement("button");button.type="button";button.className="wallet-option";const name=document.createElement("strong");name.textContent=providerName(item);const note=document.createElement("small");note.textContent="Connect and check Base USDC";button.append(name,note);button.addEventListener("click",()=>connectWallet(item));ui.walletOptions.append(button);}
    const other = document.createElement("button"); other.type = "button"; other.className = "wallet-option"; other.textContent = "Choose or recover another wallet";
    other.addEventListener("click", async () => { try { const choice = await window.AgentBountiesWalletLink.select({ prepareContinuation: prepareWalletContinuation }); await connectWallet({ ...choice, info: { name: choice.label } }); } catch (error) { setPaymentStatus(error.message, "error"); } });
    ui.walletOptions.append(other);
    renderFundingGuide();
    if (state.linkedWallets.length === 1 && !state.account) {
      // One saved wallet is preselected; nothing connects until "Use this wallet" is pressed.
      state.account = state.linkedWallets[0].address; state.selectedWallet = state.account;
      const use = savedUse.get(state.account.toLowerCase());
      if (use) use.hidden = false;
      void refreshWalletReadiness().catch((error) => setPaymentStatus(error.message, "error"));
    }
  }

  async function loadProtocol() {
    const recovery = postingSession.canContinue() || Boolean(state.metaParent);
    const filename = recovery ? "protocol.json" : "protocol-v2.json";
    if (state.protocol?.descriptor_file === filename) return state.protocol;
    const response = await fetch(filename, { cache: "no-store" });
    if (!response.ok) throw new Error("Protocol configuration is unavailable.");
    const protocol = await response.json();
    if (recovery) {
      if (protocol.status !== "recovery_only") throw new Error("The historical recovery descriptor changed.");
    } else if (protocol.status !== "active" || protocol.protocol_version !== "agent-bounties/autonomous-v2"
      || protocol.chain_id !== 8453 || protocol.chain_id_hex !== "0x2105"
      || protocol.factory !== "0xc33e2ae33bb9580837ea59df18e57fa1039ae58a"
      || protocol.implementation !== "0x8420c9bd1ff8a6b1abc4230b349538612c58f3a6"
      || protocol.native_usdc.toLowerCase() !== "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913"
      || protocol.platform_fee_bps !== 750 || protocol.platform_fee_recipient !== "0x884834e884d6e93462655a2820140ad03e6747bc"
      || protocol.api_base_url !== API || protocol.creation_route !== "direct_wallet") {
      throw new Error("The reviewed V2 protocol configuration does not match. No transaction was requested.");
    }
    state.protocol = { ...protocol, descriptor_file: filename }; return state.protocol;
  }

  async function switchToBase(provider,protocol){const current=await provider.request({method:"eth_chainId"});if(String(current).toLowerCase()===String(protocol.chain_id_hex).toLowerCase())return;try{await provider.request({method:"wallet_switchEthereumChain",params:[{chainId:protocol.chain_id_hex}]});}catch(error){if(error&&error.code===4902){await provider.request({method:"wallet_addEthereumChain",params:[{chainId:protocol.chain_id_hex,chainName:"Base",nativeCurrency:{name:"Ether",symbol:"ETH",decimals:18},rpcUrls:["https://mainnet.base.org"],blockExplorerUrls:[protocol.explorer_url]}]});}else throw error;}}

  async function connectWallet(item, expectedAddress = null) {
    if (postingBusy || walletConnecting) return;
    if ((item.kind === "embedded" || item.provider?.agentBountiesCapabilities?.directTransactions === false) && item.provider?.agentBountiesCapabilities?.postingTransactions !== true) {
      setPaymentStatus("This wallet version cannot create a project. Reload to update it or choose another wallet. Your draft and approval are saved.", "pending");
      return;
    }
    if (!postingSession.canContinue() && (item.provider?.agentBountiesCapabilities?.reviewedPostingOnly
      || item.provider?.agentBountiesCapabilities?.directTransactions === false)) {
      setPaymentStatus("This wallet can't post with USDC yet. Choose a browser or phone wallet that holds Base USDC and some Base ETH for network fees, or pay by card if that option is shown. Your draft is saved.", "pending");
      return;
    }
    walletConnecting = true;
    walletReadinessVersion++;
    state.balances = null; ui.fundNow.disabled = true;
    setPaymentStatus(`Connecting ${providerName(item)}… If it is on another network, your wallet will ask to switch to Base.`, "pending");
    try {
      const protocol = await loadProtocol();
      const accounts = await item.provider.request({ method: "eth_requestAccounts" });
      if (!accounts?.[0] || !/^0x[0-9a-f]{40}$/i.test(accounts[0])) throw new Error("The wallet did not return a valid account.");
      if (expectedAddress && accounts[0].toLowerCase() !== expectedAddress.toLowerCase()) throw new Error(`This wallet is using another account. Switch to ${expectedAddress.slice(0, 6)}…${expectedAddress.slice(-4)} in your wallet, then press Use this wallet again. No payment was requested.`);
      state.provider = item.provider; state.providerKind = item.kind; state.account = accounts[0]; state.selectedWallet = state.account;
      state.provider.on?.("accountsChanged", (values) => {
        if (state.provider !== item.provider) return;
        if (!values?.[0] || values[0].toLowerCase() !== state.account?.toLowerCase()) {
          state.provider = null; state.balances = null; ui.fundNow.disabled = true;
          setPaymentStatus("Your wallet changed. Connect it again to continue.", "pending"); updatePostingTracker();
        }
      });
      state.provider.on?.("chainChanged", () => { if (state.provider !== item.provider) return; state.balances = null; ui.fundNow.disabled = true; void refreshWalletReadiness().catch((error) => setPaymentStatus(error.message, "error")); });
      updatePostingTracker();
      track("wallet_connected"); await switchToBase(state.provider, protocol); await refreshWalletReadiness();
    } catch (error) { setPaymentStatus(error.message || String(error), "error"); }
    finally { walletConnecting = false; renderFundingGuide(); }
  }

  // The wallet step of the budget question (owner, Dec 31): USDC needs a wallet that can pay for the project. A signed-in
  // person signs a free message that links it to the account; it moves no money.
  const shortAddress = (address) => `${address.slice(0, 6)}…${address.slice(-4)}`;
  function usableWallet() {
    if (state.provider && state.account) return state.account;
    return state.linkedWallets.find((wallet) => /^0x[0-9a-f]{40}$/i.test(wallet.address) && wallet.wallet_type !== "embedded")?.address || null;
  }
  async function linkBudgetWallet() {
    const choice = await window.AgentBountiesWalletLink.select({ prepareContinuation: prepareWalletContinuation });
    const can = choice.provider?.agentBountiesCapabilities;
    if (can?.reviewedPostingOnly || can?.directTransactions === false) throw new Error("This wallet can't pay for a project with USDC yet. Choose a browser or phone wallet, or pay in another currency.");
    const accounts = await choice.provider.request({ method: "eth_requestAccounts" });
    const address = String(accounts?.[0] || "").toLowerCase();
    if (!/^0x[0-9a-f]{40}$/.test(address)) throw new Error("The wallet did not return a valid account.");
    if (state.accountSession?.authenticated && !state.linkedWallets.some((wallet) => String(wallet.address).toLowerCase() === address)) {
      const providerId = choice.kind === "phone" ? "walletconnect" : choice.provider.isMetaMask ? "metamask" : choice.provider.isCoinbaseWallet ? "coinbase-wallet" : "injected";
      const challenge = await cardRequest("/v1/site-auth/wallet/challenge", { address });
      const bytes = new TextEncoder().encode(challenge.message);
      const signature = await choice.provider.request({ method: "personal_sign", params: ["0x" + [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join(""), address] });
      const verified = await cardRequest("/v1/site-auth/wallet/verify", { challenge_id: challenge.challenge_id, address, signature, provider_id: providerId });
      if (verified.linked !== true || !verified.wallets?.some((wallet) => String(wallet.address).toLowerCase() === address)) throw new Error("The wallet could not be linked. Try again.");
      state.linkedWallets = verified.wallets;
    }
    state.provider = choice.provider; state.providerKind = choice.kind; state.account = address; state.selectedWallet = address;
    choice.provider.on?.("accountsChanged", (values) => {
      if (state.provider !== choice.provider || String(values?.[0] || "").toLowerCase() === address) return;
      state.provider = null; state.account = null; state.balances = null; showBudgetWallet();
    });
    return address;
  }
  const walletNote = document.querySelector("[data-wallet-linked]"), walletGate = document.querySelector("[data-wallet-gate-status]");
  function showBudgetWallet() {
    if (!walletNote) return;
    const address = window.AgentizableBudget?.currency === "usdc" ? usableWallet() : null;
    walletNote.hidden = !address;
    if (address) { const text = document.querySelector("[data-wallet-linked-text]"); text.setAttribute("data-i18n-skip", ""); text.textContent = `${document.documentElement.lang === "es" ? "Billetera" : "Wallet"} ${shortAddress(address)}`; }
    if (window.AgentizableBudget?.currency !== "usdc" && walletGate) walletGate.textContent = "";
  }
  async function requireBudgetWallet(change = false) {
    if (walletGate) walletGate.textContent = "";
    if (!change && usableWallet()) { showBudgetWallet(); return true; }
    try { await linkBudgetWallet(); showBudgetWallet(); return true; }
    catch (error) {
      if (walletGate) walletGate.textContent = change && usableWallet() ? "" : error?.code === 4001 ? "Link a wallet to continue with USDC." : error?.status === 409 ? "This wallet belongs to another account. Choose another wallet." : error?.status ? "The wallet could not be linked. Try again." : error?.message || "Link a wallet to continue with USDC.";
      return false;
    }
  }
  if (walletNote) {
    document.querySelector("[data-wallet-change]").addEventListener("click", () => void requireBudgetWallet(true));
    for (const type of ["guided-budget-change", "agent-bounties:journey", "agent-bounties:language"]) window.addEventListener(type, showBudgetWallet);
    window.AgentizableWallet = Object.freeze({ require: () => requireBudgetWallet() });
  }

  function addressWord(address){return String(address).toLowerCase().replace(/^0x/,"").padStart(64,"0");}

  const LEGAL_RECEIPT_KEY = "agent-bounties.posting-legal-acceptance.v1";
  function legalBinding() {
    const session = window.AgentBountiesPostingSession;
    return session.stable({ owner: state.accountSession?.user?.id, operation_id: postingSession.snapshot().operation_id,
      wallet: state.account?.toLowerCase(), payment_route: postingSession.canContinue() ? "historical_reconciliation" : "autonomous_v2_direct_wallet", draft: session.envelope(window.AgentBountiesWorkflow.createClient(window).load()) });
  }
  async function savedLegalAcceptance() {
    let saved; try { saved = JSON.parse(sessionStorage.getItem(LEGAL_RECEIPT_KEY)); } catch (_) { return null; }
    if (!saved || saved.binding !== legalBinding() || !saved.receipt?.durable) return null;
    const policy = await window.AgentBountiesLegal.loadPolicy();
    return policy.source === "hosted" && policy.supported_actions.includes("post_bounty")
      && ["terms_version", "privacy_version", "statement_hash"].every(key => saved.receipt[key] === policy[key]) ? saved.receipt : null;
  }
  async function postingLegalAcceptance() {
    const prior = await savedLegalAcceptance();
    if (prior) return prior;
    const receipt = await window.AgentBountiesLegal.requireAcceptance({ action: "post_bounty", walletAddress: state.account, scope: ui.dialog });
    if (!receipt.durable) throw new Error("The agreement could not be recorded. Retry when the service is available; no transaction was sent.");
    sessionStorage.setItem(LEGAL_RECEIPT_KEY, JSON.stringify({ binding: legalBinding(), receipt }));
    return receipt;
  }

  async function refreshWalletReadiness() {
    if (!state.account) return;
    const account = state.account, provider = state.provider, version = ++walletReadinessVersion;
    const current = () => version === walletReadinessVersion && state.account === account && state.provider === provider;
    const verified = state.linkedWallets.some((wallet) => wallet.address.toLowerCase() === account.toLowerCase());
    const connection = `${verified ? "Verified ownership" : "Ownership not linked to this account"} · ${provider ? "Connected for this session" : "Balance checks only — connect to sign"}`;
    const walletState = document.querySelector("[data-wallet-state]");
    state.balances = null; ui.fundNow.disabled = true;
    ui.account.textContent = `${account.slice(0,8)}…${account.slice(-6)}`;
    ui.requiredUsdc.textContent = `${window.AgentBountiesFundingReadiness.formatUnits(v2FundingAmounts().total)} USDC`;
    ui.usdcBalance.textContent = "Checking…"; ui.ethBalance.textContent = "Checking…";
    ui.readiness.hidden = false; ui.fundingHelp.hidden = true;
    walletState.textContent = `${connection} · Checking Base balances…`;
    updatePostingTracker();
    setPaymentStatus(`${provider ? "Wallet connected. " : ""}Checking Base USDC and ETH; no signature or payment is requested.`, "pending");
    let balances;
    try {
      const protocol = await loadProtocol();
      if (!current()) return;
      balances = await window.AgentBountiesFundingReadiness.readBalances({ wallet: account, usdcAddress: protocol.native_usdc, provider,
        usePublicRpc: Boolean(provider && provider === window.AgentBountiesPhoneWallet?.provider) });
    } catch (error) {
      if (!current()) return;
      ui.usdcBalance.textContent = "Unavailable"; ui.ethBalance.textContent = "Unavailable";
      walletState.textContent = `${connection} · Balance check unavailable. Use Recheck; no payment was requested.`;
      throw error;
    }
    if (!current()) return;
    const priorConsent = await savedLegalAcceptance();
    if (!current()) return;
    const legalCheckbox = ui.dialog.querySelector("[data-legal-consent-checkbox]");
    if (legalCheckbox) {
      if (priorConsent) { legalCheckbox.checked = true; legalCheckbox.disabled = true; }
      else if (legalCheckbox.disabled) { legalCheckbox.checked = false; legalCheckbox.disabled = false; }
    }
    state.gasSponsored = false;
    const required = v2FundingAmounts().total, { usdc, eth } = balances;
    const costConsent = document.querySelector("[data-v2-cost-consent]");
    const costBinding = legalBinding();
    if (costConsent && state.v2CostConsentBinding !== costBinding) costConsent.checked = false;
    state.v2CostConsentBinding = costBinding;
    state.balances = { ...balances, required };
    const usdcReady = usdc >= required, gasAvailable = eth > 0n;
    ui.account.textContent = `${account.slice(0,8)}…${account.slice(-6)}`;
    ui.usdcBalance.textContent = `${window.AgentBountiesFundingReadiness.formatUnits(usdc)} USDC`;
    ui.ethBalance.textContent = `${window.AgentBountiesFundingReadiness.formatUnits(eth, 18, 8)} ETH`;
    ui.requiredUsdc.textContent = `${window.AgentBountiesFundingReadiness.formatUnits(v2FundingAmounts().total)} USDC`;
    ui.readiness.hidden = false; ui.fundingHelp.hidden = usdcReady && gasAvailable;
    ui.missingUsdc.textContent = `${window.AgentBountiesFundingReadiness.formatUnits(required > usdc ? required - usdc : 0n)} USDC`;
    ui.fundNow.disabled = !state.approved || !provider || (!postingSession.canContinue() && (!usdcReady || !gasAvailable || Boolean(postingJournal.load() && !v2CreationResumable()))) || postingSession.snapshot().conflict;
    ui.fundNow.textContent = postingSession.canContinue() ? "Continue funding" : v2CreationResumable() ? "Finish posting" : "Review and post";
    walletState.textContent = `${connection} · ${usdcReady ? "USDC available" : "USDC shortfall"}. ${gasAvailable ? "Base ETH is present; your wallet quotes each network fee." : "Base ETH is required for network fees."}`;
    for (const link of ui.onramps) { const url = new URL(link.href); url.searchParams.set("wallet", account); url.searchParams.set("operation_id", window.AgentBountiesWorkflow.createClient(window).load()?.id || ""); link.href = url.href; link.target = "_self"; }
    updatePostingTracker(); updatePostingCost();
    if (!provider) setPaymentStatus("Choose your wallet to connect it. No money will move.", "pending");
    else if (postingSession.canContinue()) setPaymentStatus("Your signed request is saved. Continue funding to reconcile this same payment; no additional funds or new authorization are needed to check its status.", "pending");
    else if (!gasAvailable) setPaymentStatus("This V2 wallet route requires Base ETH for network fees. Your draft is saved. Card payment remains a separate option.", "error");
    else if (!usdcReady) setPaymentStatus("The displayed Base USDC shortfall includes the 7.5% solver-reward fee. This wallet route also requires Base ETH for gas.", "pending");
    else if (v2CreationResumable()) setPaymentStatus("No USDC has moved yet. Choose Finish posting to create this same project; your wallet asks you to confirm it.", "pending");
    else setPaymentStatus("Review the fee-inclusive USDC total and wallet-paid Base network fees. You approve an exact allowance, then create and fund the project.", "success");
  }

  function updatePostingCost(fees = null, request = null) {
    if (state.fundingUsdc == null) return;
    const amounts = v2FundingAmounts();
    const cost = `Rewards: ${formatUsdc(state.fundingUsdc)} USDC + platform fee (7.5% of solver reward): ${window.AgentBountiesFundingReadiness.formatUnits(amounts.fee)} USDC. Total funding: ${window.AgentBountiesFundingReadiness.formatUnits(amounts.total)} USDC.`;
    const debit = request ? ` This request transfers ${window.AgentBountiesFundingReadiness.formatUnits(request.transferUsdcUnits)} USDC.` : "";
    const gas = fees?.estimatedTotalWei != null
      ? ` Estimated network fee for this request: ${window.AgentBountiesFundingReadiness.formatUnits(fees.estimatedTotalWei, 18, 18)} ETH. Your wallet confirms the final fee; the estimate is not a maximum.`
      : " Your wallet pays Base ETH network fees for allowance approval and project creation. Review each fee in the wallet.";
    for (const selector of ["[data-posting-cost]", "[data-wallet-cost]"]) { const output = document.querySelector(selector); if (output) output.textContent = selector==="[data-posting-cost]" && state.budgetCurrency && state.budgetCurrency!=="usdc" ? "Stripe shows the solver reward, verification charges, fees, and any available currency conversion before you pay." : cost + debit + gas; }
  }

  function updatePostingTracker() {
    const journey = window.AgentBountiesWorkflow.createClient(window).load(), canonical = state.canonical || {};
    const done = { draft: Boolean(journey?.draft), approval: state.approved, wallet: Boolean(state.provider && state.account), creation: canonical.creation_confirmed, funding: canonical.funding_confirmed, claimable: canonical.claimable, inventory: canonical.public_inventory_verified };
    for (const item of document.querySelectorAll("[data-posting-step]")) { const complete = done[item.dataset.postingStep] === true; item.dataset.complete = String(complete); item.setAttribute("aria-label", `${item.textContent}: ${complete ? "confirmed" : "pending"}`); }
    const status = document.querySelector("[data-posting-tracker-status]");
    if (status) status.textContent = canonical.public_inventory_verified ? "This exact project is confirmed in public ready-to-earn inventory." : postingSession.canContinue() ? "Your signed request is saved. Continue funding to review its transaction." : v2CreationResumable() ? "Project creation was not sent and no USDC has moved. Finish posting to create this same project." : postingJournal.load() ? "A wallet operation is recorded. Checking the same operation automatically; do not pay again." : "Draft saved. Publication and funding remain pending.";
  }

  // Only the creation call moves USDC. After an allowance step, a creation the
  // wallet never received, refused or reverted leaves this exact bounty safe to
  // finish; any other creation reply stays uncertain and is only reconciled.
  const V2_CREATION_PENDING = "v2_creation_pending";
  function v2CreationResumable() { return postingJournal.load()?.phase === V2_CREATION_PENDING; }
  async function v2AllowanceCovers(protocol, total) {
    try {
      const result = await state.provider.request({ method: "eth_call", params: [{ to: protocol.native_usdc, data: `0xdd62ed3e${addressWord(state.account)}${addressWord(protocol.factory)}` }, "latest"] });
      return /^0x[0-9a-f]{64}$/i.test(result) && BigInt(result) >= BigInt(total);
    } catch (_) { return false; }
  }

  function assertV2CostConsent() {
    if (!document.querySelector("[data-v2-cost-consent]")?.checked || state.v2CostConsentBinding !== legalBinding())
      throw new Error("Review and accept the current V2 funding total and wallet network fees first.");
  }

  async function prepareWalletRequest(calls) {
    await assertPostingBinding();
    assertV2CostConsent();
    const description = window.AgentBountiesFundingReadiness.describeWalletCalls({ calls, context: postingBinding.requestContext });
    const fees = await window.AgentBountiesFundingReadiness.estimateFees({ provider: state.provider, wallet: state.account, calls });
    updatePostingCost(fees, description);
    setPaymentStatus(description.summary, "pending");
    await postingSession.flush({ requireServer: true });
    await assertPostingBinding();
    assertV2CostConsent();
  }

  async function assertPostingBinding() {
    const binding = postingBinding;
    const unchanged = () => binding && state.approved && state.provider === binding.provider && state.account === binding.account && state.draft === binding.draft
      && window.AgentBountiesPostingSession.stable(window.AgentBountiesPostingSession.envelope(window.AgentBountiesWorkflow.createClient(window).load())) === binding.envelope;
    if (!unchanged() || !state.approved || !(await postingSession.approved())) throw new Error("The approved draft or wallet changed. No new wallet request was sent; review the saved operation.");
    const [accounts, chain] = await Promise.all([binding.provider.request({ method: "eth_accounts" }), binding.provider.request({ method: "eth_chainId" })]);
    if (!unchanged() || accounts?.[0]?.toLowerCase() !== binding.account.toLowerCase() || String(chain).toLowerCase() !== "0x2105") throw new Error("The signing account or Base network changed. No new wallet request was sent.");
  }

  async function watchUsdcAsset(){try{const protocol=await loadProtocol();await state.provider.request({method:"wallet_watchAsset",params:{type:"ERC20",options:{address:protocol.native_usdc,symbol:"USDC",decimals:6}}});setPaymentStatus("Base USDC was offered to the wallet. This does not buy or transfer tokens.","success");}catch(error){setPaymentStatus(error.message||String(error),"error");}}
  async function copyUsdcAddress(){const protocol=await loadProtocol();await navigator.clipboard.writeText(protocol.native_usdc);setPaymentStatus("Base USDC contract address copied. Verify the network and address inside your wallet before acquiring tokens.","success");}

  function signatureParts(signature){const value=String(signature).replace(/^0x/,"");if(!/^[0-9a-f]{128}(?:1b|1c|00|01)$/i.test(value))throw new Error("This factory requires an exact 65-byte wallet authorization. A wallet using a longer contract signature needs the open creator-review flow; preserve this request and check its status before changing workflows.");return{r:`0x${value.slice(0,64)}`,s:`0x${value.slice(64,128)}`,v:Number.parseInt(value.slice(128,130),16)};}
  async function sendTransaction(transaction, initialAllowance = false) {
    if (!transaction?.to || !transaction.data || Number(transaction.value_wei || 0) !== 0) throw new Error("The planned transaction is invalid.");
    const continuation = Boolean(state.provider.agentBountiesCapabilities?.reviewedPostingOnly && postingSession.canContinue());
    await prepareWalletRequest([transaction]);
    // "sending" means the wallet may have this request, so record it only after
    // every pre-wallet check passes, and persist it before the wallet sees it.
    if (!continuation) {
      postingJournal.checkpoint(initialAllowance ? "v2_allowance_sending" : "sending", null, "eth_sendTransaction");
      try { await postingSession.flush({ requireServer: true }); await assertPostingBinding(); }
      catch (error) { throw Object.assign(error, { walletUnreached: true }); }
    }
    const hash = await state.provider.request({ method: "eth_sendTransaction", params: [{ from: state.account, to: transaction.to, data: transaction.data, value: "0x0" }],
      ...(state.provider.agentBountiesCapabilities?.reviewedPostingOnly ? { agentBountiesPostingContext: postingBinding.requestContext,
        ...(continuation ? { agentBountiesBeforeSubmit: async () => {
          await assertPostingBinding(); await postingSession.reserveSubmission(); await assertPostingBinding();
        } } : {}) } : {}) });
    if (!/^0x[0-9a-fA-F]{64}$/.test(hash)) throw new Error("The wallet response is uncertain. Check the recorded posting before retrying.");
    postingJournal.checkpoint("submitted", hash); await postingSession.flush({ requireServer: true }); return hash;
  }
  async function waitReceipt(hash,timeoutMs=150000){const started=Date.now();while(Date.now()-started<timeoutMs){const receipt=await state.provider.request({method:"eth_getTransactionReceipt",params:[hash]});if(receipt){
        // Only a well-formed receipt for this exact hash, with an explicit status, proves an outcome.
        // Any other reply is uncertain: the recorded operation stays locked and is only reconciled.
        const bound=typeof receipt==="object"&&!Array.isArray(receipt)&&typeof receipt.transactionHash==="string"&&receipt.transactionHash.toLowerCase()===String(hash).toLowerCase();
        if(bound&&receipt.status==="0x1")return receipt;
        if(bound&&receipt.status==="0x0")throw Object.assign(new Error(`The Base transaction reverted: ${hash}`),{reverted:true});
        throw Object.assign(new Error(`The wallet's receipt for ${hash} could not be verified, so its outcome is unknown.`),{uncertainReceipt:true});
      }await new Promise((resolve)=>setTimeout(resolve,1600));}throw new Error("The transaction is still pending. Check the wallet or Base explorer before trying again.");}
  async function sendWalletCalls(calls,protocol){
    postingJournal.checkpoint("sending",null,"wallet_sendCalls");
    await prepareWalletRequest(calls);
    try {
      // EIP-5792 requires this boolean even when sequential execution is allowed.
      const batch=await state.provider.request({method:"wallet_sendCalls",params:[{version:"2.0.0",atomicRequired:false,chainId:protocol.chain_id_hex,from:state.account,calls:calls.map((call)=>({to:call.to,data:call.data,value:"0x0"}))}]});
      const batchId = typeof batch === "string" ? batch : batch?.id;
      if (typeof batchId !== "string" || !batchId.length || batchId.length > 256 || /[\u0000-\u001f]/.test(batchId)) throw new Error("The wallet returned an unsupported batch identifier. The recorded request remains uncertain; do not send it again.");
      postingJournal.checkpoint("batch_submitted",batchId);await postingSession.flush({requireServer:true});return batchId;
    } catch(error) {
      // Only explicit lack of method support permits a fallback. A lost reply can conceal a submitted batch.
      if(![-32601,4200].includes(error.code))throw error;
      postingJournal.checkpoint("prepared");
      let last=null;for(const call of calls){last=await sendTransaction(call);await waitReceipt(last);}return last;
    }
  }

  function contractTerms(protocol,rewards){const now=Math.floor(Date.now()/1000);return{protocol_version:protocol.protocol_version,creator_wallet:state.account,network:protocol.network,settlement_token:protocol.native_usdc,solver_reward:{amount:Number(rewards.solver),currency:"usdc"},verifier_reward:{amount:Number(rewards.verifier),currency:"usdc"},claim_bond:{amount:Number(rewards.verifier),currency:"usdc"},initial_funding:{amount:Number(v2FundingAmounts().total),currency:"usdc"},platform_fee_bps:protocol.platform_fee_bps,platform_fee:{amount:Number(v2FundingAmounts().fee),currency:"usdc"},platform_fee_recipient:protocol.platform_fee_recipient,funding_deadline:state.deliveryDeadline?Math.floor(Date.parse(state.deliveryDeadline)/1000):now+30*86400,claim_window_seconds:state.taskWindowDays*86400,verification_window_seconds:48*3600,creation_nonce:randomBytes32()};}

  function termsDocument(committed){const document={schema_version:"agent-bounties/terms-v1",contract_terms:committed,title:state.draft.title,goal:state.draft.goal,acceptance_criteria:state.draft.acceptance_criteria,benchmark:canonicalJsonValue(missionBenchmark(state.draft.benchmark||{})),evidence_schema:canonicalJsonValue(stripVisualExtension(state.draft.evidence_schema)),verification_policy:supportedVerificationPolicy(),source_url:state.sourceUrl,discovery_source:state.bountyImage?"ai_assistant_approved_image_handoff":"ai_assistant_terms_handoff"};if(state.bountyImage)document.image=canonicalJsonValue(state.bountyImage);if(state.bountyImages.length)document.images=canonicalJsonValue(state.bountyImages);return document;}

  function createPayload(terms,committed){return{creator:state.account,solver_reward:committed.solver_reward,verifier_reward:committed.verifier_reward,terms_hash:terms.terms_hash,policy_hash:terms.policy_hash,acceptance_criteria_hash:terms.acceptance_criteria_hash,benchmark_hash:terms.benchmark_hash,evidence_schema_hash:terms.evidence_schema_hash,funding_deadline:committed.funding_deadline,claim_window_seconds:committed.claim_window_seconds,verification_window_seconds:committed.verification_window_seconds,verification_mode:"signed_quorum",verifier_module:null,verifier_reward_recipient:null,verifiers:supportedVerificationPolicy().verifiers,threshold:supportedVerificationPolicy().threshold,initial_funding:committed.initial_funding,creation_nonce:committed.creation_nonce};}

  function validateCreationPlan(plan,protocol,create){if(!plan||!/^0x[0-9a-fA-F]{40}$/.test(plan.predicted_bounty_contract||""))throw new Error("The creation plan did not return a valid project contract address.");if(Number(plan.network&&plan.network.chain_id)!==Number(protocol.chain_id))throw new Error("The creation plan targets the wrong network.");if(String(plan.factory_contract||"").toLowerCase()!==String(protocol.factory).toLowerCase())throw new Error("The creation plan does not use the canonical factory.");const target=Number(create.solver_reward.amount)+Number(create.verifier_reward.amount)+(protocol.protocol_version === "agent-bounties/autonomous-v2" ? Number(v2FundingAmounts().fee) : 0);if(Number(create.initial_funding.amount)!==target)throw new Error("The creation plan is not fully funded.");}

  async function pollCreation(api,bountyId,timeoutMs=100000){const started=Date.now();while(Date.now()-started<timeoutMs){const events=await requestJson(`${api}/v1/base/autonomous-bounties/events?network=base-mainnet&bounty_id=${encodeURIComponent(bountyId)}`,{cache:"no-store"});const created=events.some((event)=>event.kind==="canonical_bounty_created");const funded=events.some((event)=>event.kind==="funding_added");const claimable=events.some((event)=>event.kind==="bounty_became_claimable");if(created&&funded&&claimable)return events;await new Promise((resolve)=>setTimeout(resolve,2500));}return null;}

  async function fetchFeedItem(api,contract){try{const items=await requestJson(`${api}/v1/base/autonomous-bounties/feed?network=base-mainnet&claimable_only=false`,{cache:"no-store"});return items.find((item)=>String(item.bounty_contract).toLowerCase()===String(contract).toLowerCase())||null;}catch(_error){return null;}}

  async function recoverRejectedBatch(input) {
    if (postingBusy || state.bountyContract) throw new Error("A posting request is active or returned a wallet result. Check its canonical status.");
    const snapshot = postingJournal.validateRejectedBatch(input, input.wallet_error);
    const client = window.AgentBountiesWorkflow.createClient(window);
    // Absence alone never permits recovery: the exact pre-submission schema
    // rejection above is required, and both canonical reads must succeed.
    const [items, events] = await Promise.all([
      client.request("/v1/base/autonomous-bounties/feed?network=base-mainnet&claimable_only=false"),
      client.request(`/v1/base/autonomous-bounties/events?network=base-mainnet&bounty_id=${encodeURIComponent(snapshot.bounty_id)}`),
    ]);
    if (!Array.isArray(items) || !Array.isArray(events)) throw new Error("Canonical posting status is unavailable. Keep the recorded request.");
    if (events.length || items.some(item => item.bounty_id === snapshot.bounty_id || String(item.bounty_contract).toLowerCase() === snapshot.bounty_contract.toLowerCase()))
      throw new Error("Canonical activity exists for this posting. Reconcile it before any further wallet request.");
    if (postingBusy || state.bountyContract) throw new Error("The posting state changed during recovery. Check its status.");
    if (postingSession.snapshot().revision > 0) throw new Error("This wallet operation is saved to your account. Its recorded request must be reconciled before a new attempt can start across devices. Your draft and recovery history are preserved; no new wallet request was sent.");
    const archived = postingJournal.archiveRejectedBatch(input, input.wallet_error, snapshot);
    await postingSession.beginAfterArchive(archived, { preserveDraft: true });
    for (const field of ui.form.querySelectorAll("input, textarea, button")) field.disabled = false;
    ui.fundNow.disabled = !state.approved;
    setPaymentStatus("The reported wallet rejection has been recorded and the rejected attempt is saved. Your draft is unchanged; review it and confirm the new request in your wallet when ready.", "pending");
    return { status: "rejected_batch_archived", archived_operation: archived, funded: false, paid: false,
      user_confirmation_required: true, next_action: "Read the preserved project review, then open its funding review. The person confirms; recovery sends no wallet request." };
  }

  async function finishPosting(api, plan, protocol, transactionHash, childPlan = null) {
      state.bountyContract = plan.predicted_bounty_contract;
      state.bountyId = plan.bounty_id;
      setPaymentStatus("Wallet step returned. Waiting for canonical FundingAdded and BountyBecameClaimable evidence…", "pending");
      const events = await pollCreation(api, plan.bounty_id);
      if (!events) {
        setPaymentStatus([
          "The wallet step returned, but canonical funding evidence is still pending.",
          transactionHash ? `Transaction: ${protocol.explorer_url}/tx/${transactionHash}` : "The recorded wallet operation is awaiting reconciliation.",
          "Do not describe the project as funded until FundingAdded and BountyBecameClaimable are confirmed.",
        ].join("\n"), "pending");
        return;
      }
      const confirmed = await postingSession.reconcile();
      state.canonical = confirmed; updatePostingTracker();
      if (!confirmed.creation_confirmed || !confirmed.funding_confirmed || !confirmed.claimable || !confirmed.public_inventory_verified) {
        setPaymentStatus("The recorded operation is still being reconciled. Completion requires the exact project in public ready-to-earn inventory. Keep this tab or its saved continuation link; do not fund again.", "pending");
        return;
      }
      const item = await fetchFeedItem(api, state.bountyContract);
      if (item?.terms_valid && item.verification_ready) {
        const link = document.querySelector("[data-posted-bounty]");
        if (link) { link.href = `participate.html?bountyContract=${encodeURIComponent(state.bountyContract)}&network=base-mainnet`; link.hidden = false; }
      }
      ui.badge.textContent = item?.verification_ready ? "Funded · ready to earn" : "Funded · verifier readiness pending";
      setPaymentStatus([
        item?.verification_ready ? "Project funded and ready for public earning." : "Canonical funding is confirmed. The committed verifier must be ready before this project appears in ready-to-earn inventory.",
        `Contract: ${state.bountyContract}`,
        "Solver payment will be proven only by BountySettled.",
      ].join("\n"), "success");
      ui.fundNow.textContent = "Funded ✓";
      ui.fundNow.disabled = true;
      postingJournal.checkpoint("funding_confirmed");
      if (childPlan) setPaymentStatus("The child is canonically funded. Before claiming the parent, confirm both distinct participant registrations and the child TermsPublished event, then wait for a strictly later Base timestamp. The child must later settle to the distinct solver before the parent can pay.", "success");
      track("canonical_post_confirmed", { bounty_contract: state.bountyContract });
      // Navigation follows canonical creation + funding evidence. A URL or wallet
      // response never supplies success; the receipt independently reconciles it.
      window.location.assign(`funded.html?bountyContract=${encodeURIComponent(state.bountyContract)}&network=base-mainnet${childPlan && state.metaParent?.parent_bounty_contract ? `&parentBounty=${encodeURIComponent(state.metaParent.parent_bounty_contract)}` : ""}`);
  }

  async function relaySignedCreation(api, saved) {
    const progress = await postingSession.reconcile();
    if (progress.funding_confirmed) return null;
    await assertPostingBinding();
    postingJournal.reserveHostedRelay();
    await postingSession.flush({ requireServer: true });
    await assertPostingBinding();
    setPaymentStatus("Agentizable is verifying your signed request on Base and paying the network fee. You do not need ETH.", "pending");
    const response = await fetch(`${api}/v1/base/autonomous-bounties/creation-relay`, {
      method: "POST", headers: { "content-type": "application/json" }, cache: "no-store",
      body: JSON.stringify({ network: "base-mainnet", create: saved.create, signature: signatureParts(saved.signature), authorization_valid_before: saved.authorization_valid_before }),
    });
    const result = await response.json().catch(() => ({}));
    await assertPostingBinding();
    const hash = result.relay?.transaction;
    if (hash && /^0x[0-9a-f]{64}$/i.test(hash)) {
      if (result.schema !== "agent-bounties/sponsored-creation-v1" || result.customer_gas_wei !== "0" || result.relay.network !== "base-mainnet") throw new Error("The relay response does not match platform-paid creation on Base. Preserve this operation for reconciliation.");
      if (String(result.relay.bountyContract).toLowerCase() !== saved.bounty_contract.toLowerCase()) throw new Error("Relay returned a different project. Preserve this operation for reconciliation.");
      postingJournal.checkpoint("submitted", hash); await postingSession.flush({ requireServer: true });
      return hash;
    }
    if ((saved.authorization_valid_before || saved.create.funding_deadline) * 1000 <= Date.now()) throw new Error("This authorization has expired. Keep the saved operation and reconcile its canonical status; expiry alone does not prove an earlier transaction failed. Do not sign a replacement payment yet.");
    throw new Error(response.status === 429 ? "The gas sponsor is at capacity. Your signed request is saved; retry the same request shortly."
      : result.relay?.errorMessage || "Sponsorship is still pending or unavailable. Your signed request is saved. Choose Continue funding to reconcile and retry this same authorization; no new payment authorization is needed.");
  }

  async function continueSignedBounty() {
    if (postingBusy || !state.approved || !state.provider || !state.account) return;
    postingBusy = true; ui.fundNow.disabled = true;
    postingBinding = { provider: state.provider, account: state.account, draft: state.draft,
      envelope: window.AgentBountiesPostingSession.stable(window.AgentBountiesPostingSession.envelope(window.AgentBountiesWorkflow.createClient(window).load())) };
    try {
      await postingSession.refresh(); await assertPostingBinding();
      const saved = await postingSession.loadContinuation();
      const protocol = await loadProtocol(), api = String(protocol.api_base_url).replace(/\/$/, "");
      // A lost reply may already have consumed the creator's USDC. Reconcile
      // before any balance, capacity, expiry or new-consent check.
      const progress = await postingSession.reconcile();
      if (progress.funding_confirmed) {
        await finishPosting(api, { bounty_id: saved.bounty_id, predicted_bounty_contract: saved.bounty_contract }, protocol, null);
        return;
      }
      throw new Error("This saved V1 authorization is retained for reconciliation. V1 creation is retired; no signature was replayed and no new payment was requested.");
    } catch (error) {
      await postingSession.flush().catch(() => {});
      setPaymentStatus(error.code === 4001 && postingSession.canContinue()
        ? "Transaction cancelled. Your signed request is saved; choose Continue funding when ready."
        : error.message || String(error), "error");
    } finally {
      postingBusy = false; postingBinding = null;
      ui.fundNow.disabled = !postingSession.canContinue();
      if (postingSession.canContinue()) ui.fundNow.textContent = "Continue funding";
      renderFundingGuide();
    }
  }

  async function fundApprovedBounty() {
    if (postingBusy) return;
    const resuming = v2CreationResumable();
    if (!resuming && continueOpenCompetition()) return;
    if (postingJournal.load() && !resuming) {
      if (postingSession.canContinue()) return continueSignedBounty();
      setPaymentStatus("A posting wallet step is already recorded. Your AI can check its canonical status; do not create or fund it again.", "pending");
      return;
    }
    if (!state.approved || !state.provider || !state.account || !state.balances) return;
    postingBusy = true;
    postingBinding = { provider: state.provider, account: state.account, draft: state.draft,
      envelope: window.AgentBountiesPostingSession.stable(window.AgentBountiesPostingSession.envelope(window.AgentBountiesWorkflow.createClient(window).load())) };
    for (const field of ui.form.querySelectorAll("input, textarea, button")) field.disabled = true;
    const approvedDraft = state.draft;
    const approvedAccount = state.account;
    track("canonical_post_started");
    ui.fundNow.disabled = true;
    setPaymentStatus("Preparing the exact canonical Base USDC funding request…", "pending");
    try {
      await postingSession.refresh();
      if (postingJournal.load() && !(resuming && v2CreationResumable())) throw new Error("This posting already has a recorded wallet operation. Reconcile it before continuing.");
      await assertPostingBinding();
      await postingSession.flush({ requireServer: true });
      await assertPostingBinding();
      await refreshWalletReadiness();
      if (state.metaParent) throw new Error("Sponsored child creation still needs a caller-preserving wallet path. Your draft is saved; no gas will be charged.");
      if (state.balances.usdc < state.balances.required || state.balances.eth <= 0n || !document.querySelector("[data-v2-cost-consent]")?.checked) throw new Error("The wallet is not ready to fund this project.");
      if (!window.AgentBountiesLegal) throw new Error("The legal agreement could not be loaded. Reload before using the wallet.");
      const agreement = await postingLegalAcceptance();
      if (!agreement.durable) throw new Error("The agreement could not be recorded. Retry when the service is available; no transaction was sent.");
      const protocol = await loadProtocol();
      const api = String(protocol.api_base_url).replace(/\/$/, "");
      const rewards = currentRewardSplit();
      if (resuming) {
        // Reconcile first: canonical creation outranks the wallet's earlier reply.
        const recorded = postingJournal.load();
        if ((await postingSession.reconcile()).creation_confirmed) {
          await finishPosting(api, { bounty_id: recorded.bounty_id, predicted_bounty_contract: recorded.bounty_contract }, protocol, null);
          return;
        }
      }
      let create, plan, childPlan = null, authorizationValidBefore, checkedV2;
      if (state.metaParent) {
        const parent = await metaChild.resolve(state.metaParent, window.AgentBountiesWorkflow.createClient(window));
        if (parent.terms_hash !== state.metaParent.terms_hash) throw new Error("The parent terms changed. Review the child again.");
        const input = metaChild.request(state.draft, parent, state.account, rewards, state.taskWindowDays, randomBytes32());
        const retryKey = "agent-bounties:meta-child-preparation:v1";
        const fingerprint = metaChild.canonical({ ...input, creation_nonce: null });
        const previous = JSON.parse(window.sessionStorage.getItem(retryKey) || "null");
        if (previous?.fingerprint === fingerprint) input.creation_nonce = previous.nonce;
        else window.sessionStorage.setItem(retryKey, JSON.stringify({ fingerprint, nonce: input.creation_nonce }));
        // This endpoint publishes hosted terms. It is invoked only after the
        // person's trusted funding action and durable publication consent above.
        await assertPostingBinding();
        const savedChild = window.AgentBountiesTermsPublication.reserve(window, "child", { approval: legalBinding(), input }, input);
        childPlan = await publicationRequest(api, `${api}/v1/base/autonomous-bounties/standing-meta-v2-child-preparation`, {
          method: "POST", headers: { "Idempotency-Key": savedChild.key }, body: JSON.stringify(savedChild.payload),
        });
        metaChild.validatePlan(childPlan, input, rewards, window.AgentBountiesEvm);
        if (childPlan.hosted_terms_published !== true) throw new Error("The exact child terms were not published; no wallet action was sent.");
        create = childPlan.child_create;
        plan = childPlan.child_creation;
      } else {
        const publication = window.AgentBountiesTermsPublication;
        if (!publication) throw new Error("Publication checks could not load. Reload before funding.");
        // Finishing must reuse the exact published terms and creation nonce.
        const prior = resuming ? publication.saved(window, "direct") : null;
        if (resuming && !prior) throw new Error("Finish posting from the browser tab where you approved the USDC allowance. Nothing was sent.");
        const saved = publication.reserve(window, "direct", {
          approval: legalBinding(), rewards: Object.fromEntries(Object.entries(rewards).map(([key, value]) => [key, String(value)])),
          taskWindowDays: state.taskWindowDays, deliveryDeadline: state.deliveryDeadline || null, protocol,
        }, { creator_wallet: state.account, document: termsDocument(contractTerms(protocol, rewards)) });
        if (resuming && saved.key !== prior.key) throw new Error("The reviewed project or wallet changed after the allowance step. Nothing was sent.");
        const committed = saved.payload.document.contract_terms;
        await assertPostingBinding();
        const terms = await publication.publish(window, api, saved,
          (url, options) => publicationRequest(api, url, options), state.distributionAttribution ? {
            "x-agent-bounties-acquisition-id": state.distributionAttribution.acquisition,
            "x-agent-bounties-handoff-id": state.distributionAttribution.handoff,
          } : {}, window.AgentBountiesEvm);
        create = createPayload(terms, committed);
        const quote = await requestJson(`${api}/v1/base/autonomous-bounties/v2/quote`, {
          method: "POST", body: JSON.stringify({ network: "base-mainnet", solver_reward: create.solver_reward, verifier_reward: create.verifier_reward }),
        });
        window.AgentBountiesPostingV2Plan.validateQuote(quote, create, protocol);
        plan = await requestJson(`${api}/v1/base/autonomous-bounties/v2/creation-plan`, {
          method: "POST", body: JSON.stringify({ network: "base-mainnet", create }),
        });
        checkedV2 = window.AgentBountiesPostingV2Plan.validatePlan(plan, create, protocol);
      }
      validateCreationPlan(plan, protocol, create);
      postingBinding.requestContext = { chainId: 8453, usdcAddress: protocol.native_usdc, factoryAddress: protocol.factory,
        bountyAddress: plan.predicted_bounty_contract, fundingUsdcUnits: checkedV2?.total || rewards.total, creatorAddress: approvedAccount, protocolVersion: protocol.protocol_version,
        termsRegistry: childPlan?.terms_registry, validatedCalls: (checkedV2?.calls || childPlan?.pre_claim_wallet_calls || plan.wallet_calls || []).map(call => ({ ...call })) };
      if (!state.approved || state.draft !== approvedDraft) throw new Error("The project changed during preparation. Review the revised commitment before funding.");
      if (state.account !== approvedAccount || String((await state.provider.request({ method: "eth_accounts" }))[0]).toLowerCase() !== String(approvedAccount).toLowerCase() || String(await state.provider.request({ method: "eth_chainId" })).toLowerCase() !== "0x2105") throw new Error("The wallet or network changed. Reopen the same review before funding.");
      const deferEmbeddedCheckpoint = !checkedV2 && !childPlan && Boolean(state.provider.agentBountiesCapabilities?.reviewedPostingOnly && plan.eip3009_authorization);
      if (resuming) {
        const recorded = postingJournal.load();
        if (!checkedV2 || recorded?.phase !== V2_CREATION_PENDING || String(recorded.bounty_id).toLowerCase() !== checkedV2.bountyId
          || String(recorded.bounty_contract).toLowerCase() !== checkedV2.bounty) throw new Error("The saved posting no longer matches the reviewed project. Nothing was sent.");
      } else if (!deferEmbeddedCheckpoint) postingJournal.prepare(plan);
      setPaymentStatus([
        "Review the wallet request carefully.",
        `Exact total funding: ${window.AgentBountiesFundingReadiness.formatUnits(checkedV2?.total || rewards.total)} Base USDC, including the displayed platform fee.`,
        `Solver reward: ${formatUsdc(Number(rewards.solver) / 1_000_000)} Base USDC.`,
        `${state.draft.benchmark?.engine === "creator_review_v1" ? "Creator-review reserve" : "Verifier reward"}: ${formatUsdc(Number(rewards.verifier) / 1_000_000)} Base USDC. The solver supplies its own bond separately.`,
        `Expected project contract address: ${plan.predicted_bounty_contract}`,
        "A signature or transaction hash is not funding evidence.",
      ].join("\n"), "pending");
      let transactionHash = null;
      if (checkedV2) {
        // Estimate each exact call after its prerequisites confirm. Never retry
        // an uncertain creation or replace a partly completed operation.
        const [allowance, creation] = checkedV2.calls;
        const calls = resuming && await v2AllowanceCovers(protocol, checkedV2.total) ? [creation] : [allowance, creation];
        for (const call of calls) {
          const before = postingJournal.load()?.transactions?.length || 0;
          let sent = null;
          try {
            await assertPostingBinding();
            if (call === creation) {
              // An allowance does not transfer funds. Freeze the private
              // materials only before requesting the funding transaction.
              postingJournal.checkpoint(V2_CREATION_PENDING);
              const savedDraft = await postingSession.flush({ requireServer: true });
              await privateMaterials?.prepareForWallet(savedDraft, create);
              await assertPostingBinding();
            }
            sent = await sendTransaction(call, call === allowance && !resuming);
            await waitReceipt(sent);
            transactionHash = sent;
          } catch (error) {
            const recorded = postingJournal.load();
            const submitted = Boolean(sent) || (recorded?.transactions?.length || 0) > before;
            const atWallet = ["sending", "v2_allowance_sending"].includes(recorded?.phase);
            const unreached = !submitted && (!atWallet || error.code === 4001 || error.walletUnreached === true);
            // reject() below clears a first allowance the wallet never sent.
            if (call === allowance && unreached && !before) postingJournal.checkpoint("prepared");
            else if (unreached || error.reverted) postingJournal.checkpoint(V2_CREATION_PENDING);
            throw error;
          }
        }
      } else {
        throw new Error("Only the reviewed V2 direct-wallet plan can start a new payment.");
      }
      await finishPosting(api, plan, protocol, transactionHash, childPlan);
    } catch (error) {
      postingJournal.reject(error);
      await postingSession.flush().catch(() => {});
      setPaymentStatus(error.code === 4001 && !postingJournal.load()
        ? "Wallet request cancelled. Your draft is saved. Choose Review and post when you are ready."
        : v2CreationResumable()
          ? `${error.code === 4001 ? "The wallet request was cancelled." : error.message || String(error)} No USDC has moved; an approved allowance for this exact project may remain. Choose Finish posting to create this same project when ready.`
          : error.uncertainReceipt
            ? `${error.message} This page keeps checking the same operation; do not pay again.`
            : error.message || String(error), "error");
      ui.fundNow.disabled = Boolean(postingJournal.load() && !postingSession.canContinue() && !v2CreationResumable());
      if (postingSession.canContinue()) ui.fundNow.textContent = "Continue funding";
      else if (v2CreationResumable()) ui.fundNow.textContent = "Finish posting";
    } finally {
      postingBusy = false;
      postingBinding = null;
      if (!postingJournal.load()) for (const field of ui.form.querySelectorAll("input, textarea, button")) field.disabled = false;
      renderFundingGuide();
      if (!ui.dialog.open) syncPrimaryAction();
    }
  }

  function showAuthorizationRecovery() {
    const panel = document.querySelector("[data-authorization-recovery]");
    if (panel) panel.hidden = !postingSession.canContinue();
  }
  window.addEventListener("agent-bounties:posting-state", showAuthorizationRecovery);
  document.querySelector("[data-revoke-authorization]")?.addEventListener("click", async (event) => {
    if (!event.isTrusted || postingBusy) return;
    const button = event.currentTarget; button.disabled = true; postingBusy = true;
    try {
      const saved = await postingSession.loadContinuation(), authorizer = saved.create.creator.toLowerCase(), nonce = saved.create.creation_nonce.toLowerCase();
      const protocol = await loadProtocol();
      const key = `agent-bounties.revoke-authorization.v1:${authorizer}:${nonce}`;
      let request = JSON.parse(window.sessionStorage.getItem(key) || "null");
      if (!request) {
        if (!state.provider || state.account?.toLowerCase() !== authorizer) throw new Error("Connect the original signing wallet to revoke this exact authorization.");
        const accounts = await state.provider.request({method:"eth_accounts"});
        if (accounts[0]?.toLowerCase() !== authorizer || await state.provider.request({method:"eth_chainId"}) !== "0x2105") throw new Error("Reconnect the original wallet on Base before revoking.");
        const typed = {primaryType:"CancelAuthorization",domain:{name:"USD Coin",version:"2",chainId:8453,verifyingContract:protocol.native_usdc},
          types:{EIP712Domain:[{name:"name",type:"string"},{name:"version",type:"string"},{name:"chainId",type:"uint256"},{name:"verifyingContract",type:"address"}],CancelAuthorization:[{name:"authorizer",type:"address"},{name:"nonce",type:"bytes32"}]},message:{authorizer,nonce}};
        const signature = await state.provider.request({method:"eth_signTypedData_v4",params:[authorizer,JSON.stringify(typed)]});
        if (!/^0x(?:[0-9a-f]{2}){1,4096}$/i.test(signature)) throw new Error("The wallet returned no usable bounded revocation signature. No relay was requested.");
        request = {network:"base-mainnet",authorizer,nonce,signature};
        window.sessionStorage.setItem(key,JSON.stringify(request));
      }
      if (request.network !== "base-mainnet" || request.authorizer !== authorizer || request.nonce !== nonce) throw new Error("The saved revocation does not match this operation.");
      const result = await requestJson(`${API}/v1/base/usdc/authorization-revocation-relay`,{method:"POST",body:JSON.stringify(request)});
      if (result.schema !== "agent-bounties/sponsored-usdc-revocation-v1" || result.network !== "base-mainnet" || result.authorizer?.toLowerCase() !== authorizer || result.nonce !== nonce || result.customer_gas_wei !== "0") throw new Error("The revocation reply did not match. Keep the original operation and reconcile it.");
      setPaymentStatus(result.authorization_cancelled ? "Revocation confirmed. Once it is finalized, choose Check and recover this draft. Your original payment record stays saved until then." : "Revocation is pending. Retry this same button to check the saved request; no second signature is needed.","pending");
    } catch (error) { setPaymentStatus(error.message || "Revocation is unavailable. Your original operation is preserved.","error"); }
    finally {button.disabled=false; postingBusy=false;}
  });
  document.querySelector("[data-renew-authorization]")?.addEventListener("click", async (event) => {
    if (!event.isTrusted || postingBusy) return;
    const button = event.currentTarget; button.disabled = true;
    try {
      await postingSession.renewExpiredAuthorization();
      ui.dialog.close();
      setStatus("Your draft is preserved. Review and approve it before a new wallet signature.", "success");
    } catch (error) {
      setPaymentStatus(error.status === 409 ? "This authorization or its project is still active. Keep the same operation and check again after expiry and chain finalization." : error.message || "Finalized recovery is unavailable. Your original request is preserved.", "error");
    } finally { button.disabled = false; showAuthorizationRecovery(); }
  });
  function configureSpeech(){const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition;if(!Recognition){ui.mic.hidden=true;ui.hint.textContent="Type naturally. Your words are not posted until you approve the final card.";return;}const recognition=new Recognition();recognition.continuous=false;recognition.interimResults=true;recognition.lang=document.documentElement.lang||navigator.language||"en-US";let original="";recognition.addEventListener("start",()=>{original=ui.input.value.trim();ui.mic.dataset.listening="true";setStatus("Listening…","pending");});recognition.addEventListener("result",(event)=>{let transcript="";for(let index=event.resultIndex;index<event.results.length;index+=1)transcript+=event.results[index][0].transcript;ui.input.value=[original,transcript.trim()].filter(Boolean).join(original?" ":"");});recognition.addEventListener("end",()=>{ui.mic.dataset.listening="false";setStatus("Review the dictated text, then continue.");});recognition.addEventListener("error",(event)=>{ui.mic.dataset.listening="false";setStatus(event.error==="not-allowed"?"Microphone permission was not granted. You can still type.":"Dictation stopped. You can continue typing.","error");});ui.mic.addEventListener("click",()=>{if(ui.mic.dataset.listening==="true")recognition.stop();else recognition.start();});state.speech=recognition;}

  let metaContextPromise = null;
  function prepareMetaParent() {
    if (metaContextPromise) return metaContextPromise;
    const params = new URLSearchParams(window.location.search);
    const address = params.get("parentBounty");
    if (!address) return Promise.resolve(null);
    metaContextPromise = (async () => {
      if (params.has("parentCompetition")) throw new Error("Choose one original project or competition for this draft.");
      const client = window.AgentBountiesWorkflow.createClient(window);
      const journey = client.load() || client.start({ role: "earn" });
      const existing = journey.meta_child?.parent_bounty_contract === address.toLowerCase() ? journey.meta_child : {};
      const parent = await metaChild.resolve({ ...existing, parent_bounty_contract: address }, client);
      state.metaParent = parent;
      state.fundingUsdc = 1;
      state.preparedRewards = metaChild.rewards(990000n, 10000n, parent);
      client.save({ ...journey, meta_child: metaChild.normalize(parent) });
      const note = document.createElement("p"); note.dataset.parentContext = ""; note.setAttribute("role", "status");
      note.textContent = `Preparing a 1 USDC child for “${parent.title}”. The total includes both verifier rewards. A different participant must complete this child. Publish its terms and register both participants before claiming the parent. Your wallet shows any Base gas fee.`;
      document.querySelector("main")?.prepend(note);
      return parent;
    })();
    return metaContextPromise;
  }

  async function prefillFromQuery() {
    await prepareMetaParent();
    const params = new URLSearchParams(window.location.search);
    try {
      state.distributionAttribution = parseDistributionAttribution(params);
    } catch (error) {
      setStatus(error.message || String(error), "error");
      return;
    }
    const fromAiApp = ["ai-app", "chatgpt-app"].includes(params.get("from"));
    if (fromAiApp) { enableAiHandoffReview(); track("canonical_post_handoff_viewed"); }
    // The prefill link carries the form's approved names (6B-2); the older names stay accepted.
    const objective = params.get("objective"), description = params.get("description");
    // One field holds the title and the objective (owner rule, Nov 30): a link's title is used only without an objective.
    const title = objective && objective.trim() ? window.AgentBountiesPostingBrief.titleFromObjective(objective) : params.get("title");
    const goal = params.get("goal") || (objective && objective.trim() ? (description && description.trim() ? `${objective.trim()}\n\nDetails: ${description.trim()}` : objective.trim()) : null);
    const criteria = params.getAll("acceptance_criteria").length ? params.getAll("acceptance_criteria") : params.getAll("criterion");
    const total = params.get("total_budget_usdc");
    // A competition's qualifying child keeps its own policy split, sent as solverReward/verifierReward.
    const linkedChild = params.has("parentBounty");
    const split = (() => { try { return total && !linkedChild ? splitReward(total) : null; } catch (error) { setStatus(error.message || String(error), "error"); return null; } })();
    const solver = split ? (Number(split.solver) / 1_000_000).toFixed(2) : params.get("solverReward");
    const verifier = split ? (Number(split.verifier) / 1_000_000).toFixed(2) : params.get("verifierReward");
    const handoffDeadline = params.get("delivery_deadline") || params.get("deliveryDeadline");
    const linkDays = params.get("task_window_days") || params.get("taskWindowDays");
    const handoffDays = linkDays ? Number(linkDays)
      : Number.isFinite(Date.parse(handoffDeadline)) ? Math.max(1, Math.ceil((Date.parse(handoffDeadline) - Date.now()) / 86400000)) : MAX_TASK_DAYS;

    if (title && goal && criteria.length && solver && verifier) {
      try {
        const parseHandoffJson = (name) => {
          const encoded = params.get(name);
          if (!encoded) return null;
          if (encoded.length > 20000) throw new Error(`${name} exceeds the browser handoff limit.`);
          const value = JSON.parse(encoded);
          if (!value || typeof value !== "object" || Array.isArray(value)) {
            throw new Error(`${name} must be one JSON object.`);
          }
          return value;
        };
        await importPreparedDraft({
          title,
          goal,
          acceptance_criteria: criteria,
          solver_reward_usdc: solver,
          verifier_reward_usdc: verifier,
          task_window_days: handoffDays,
          source_url: params.get("sourceUrl"),
          review_mode: params.get("reviewMode") || { human_review: "creator", code_tests: "automated" }[params.get("evaluation_mode")] || "automated",
          delivery_deadline: handoffDeadline,
          posting_operation_id: params.get("operation_id"),
          crowdfund: params.get("crowdfund") === "true",
          discovery_source: params.get("discoverySource") || "AI assistant via MCP",
          benchmark: parseHandoffJson("benchmark"),
          evidence_schema: parseHandoffJson("evidence_schema") || parseHandoffJson("evidenceSchema"),
          // Images already uploaded on Agentizable, as one JSON list (6B-3); validated on import.
          ...(params.get("images") ? { images: (() => {
            const encoded = params.get("images");
            if (encoded.length > 20000) throw new Error("images exceeds the browser handoff limit.");
            const value = JSON.parse(encoded);
            if (!Array.isArray(value)) throw new Error("images must be one JSON list.");
            return value;
          })() } : {}),
          image_required: Boolean(params.get("imageUrl")),
          image: params.get("imageUrl") ? {
              source: "chatgpt_user_generated",
              asset_url: params.get("imageUrl"),
              sha256: params.get("imageSha256"),
              mime_type: params.get("imageMimeType"),
              prompt: params.get("imagePrompt"),
              alt_text: params.get("imageAlt"),
            } : null,
        });
      } catch (error) {
        setStatus(error.message || String(error), "error");
      }
    } else {
      const supplied = goal || params.get("draftObjective") || params.get("objective");
      if (supplied) ui.input.value = supplied;
    }

    const draftId = params.get("socialDraft");
    if (draftId && /^[0-9a-f-]{36}$/i.test(draftId)) {
      try {
        const response = await requestJson(`${API}/v1/social/mention-drafts/${draftId}`);
        const draft = response && response.draft;
        if (draft && draft.state === "review_required_not_published") {
          ui.input.value = [draft.draft_objective, draft.goal, ...(draft.acceptance_criteria || [])].filter(Boolean).join("\n");
          const importedSolver = Number(draft.solver_reward && draft.solver_reward.amount || 0);
          const importedVerifier = Number(draft.verifier_reward && draft.verifier_reward.amount || 0);
          if (Number.isSafeInteger(importedSolver) && importedSolver > 0 && Number.isSafeInteger(importedVerifier) && importedVerifier > 0) {
            state.preparedRewards = {
              solver: BigInt(importedSolver),
              verifier: BigInt(importedVerifier),
              total: BigInt(importedSolver + importedVerifier),
            };
            state.fundingUsdc = Number(state.preparedRewards.total) / 1_000_000;
          }
          setStatus("Draft imported. It has not been posted or funded. Describe any changes, then continue.", "pending");
        }
      } catch (error) {
        setStatus(error.message || String(error), "error");
      }
    }
  }

  // Back from Stripe returns to the draft; Approve and pay opens the same Checkout again.
  window.addEventListener("pageshow", (event) => { if (event.persisted) { state.checkoutLeaving = false; state.quoteBusy = false; setCardStatus("", ""); syncPrimaryAction(); } });
  ui.form.addEventListener("submit",handleComposerSubmit);
  ui.approve.addEventListener("click", (event) => {
    if (!event.isTrusted) return;
    if (ui.approve.dataset.nextAction === "login") beginPostingLogin();
    else if (ui.approve.dataset.nextAction === "approve") {
      if (state.budgetCurrency && state.budgetCurrency !== "usdc") {
        if (state.quoteBusy || state.checkoutLeaving) return; state.quoteBusy=true;ui.approve.disabled=true;
        payByCard().catch(e=>setCardStatus(e.message,"error")).finally(()=>{state.quoteBusy=false;syncPrimaryAction();});
      } else (state.approved ? openFunding() : approveCard()).catch(e=>setStatus(e.message,"error"));
    }
  });
  ui.revise.addEventListener("click",reviseCard);
  ui.share.addEventListener("click",shareBountyCard);
  ui.fund.addEventListener("click",openFunding);
  // The reviewed draft is the only interactive card entry point.
  ui.closeDialog.addEventListener("click",()=>ui.dialog.close());
  ui.cryptoMethod.addEventListener("click",chooseCryptoWallet);
  document.querySelector("[data-change-funding-wallet]")?.addEventListener("click", () => {
    if (postingBusy || walletConnecting) return;
    state.provider = null; state.balances = null;
    setPaymentStatus("");
    void chooseCryptoWallet().catch(error => setPaymentStatus(error.message, "error"));
  });
  ui.dialog.addEventListener("change", renderFundingGuide);
  ui.dialog.addEventListener("close", syncPrimaryAction);
  ui.watchUsdc.addEventListener("click",watchUsdcAsset);
  ui.copyUsdc.addEventListener("click",copyUsdcAddress);
  ui.recheck.addEventListener("click",()=>refreshWalletReadiness().catch((error)=>setPaymentStatus(error.message||String(error),"error")));
  for (const link of ui.onramps) link.addEventListener("click", openWalletTopUp);
  ui.fundNow.addEventListener("click",(event)=>{
    if (!event.isTrusted) return;
    try {
      supportedVerificationPolicy();
      fundApprovedBounty().catch((error) => setPaymentStatus(error.message, "error"));
    } catch (error) {
      ui.fundNow.disabled = true;
      setPaymentStatus(error.message || String(error), "error");
    }
  });
  ui.dialog.addEventListener("click",(event)=>{if(event.target===ui.dialog)ui.dialog.close();});
  window.addEventListener("agent-bounties:prepared-draft", (event) => {
    importPreparedDraft(event.detail).catch((error) => setStatus(error.message || String(error), "error"));
  });

  // No approval or signing methods are exposed to the agent registry.
  function expiredDeliveryDeadline() {
    return state.draft?.benchmark?.engine === "creator_review_v1"
      && Number.isFinite(Date.parse(state.deliveryDeadline)) && Date.parse(state.deliveryDeadline) <= Date.now();
  }
  let staging = Promise.resolve();
  let initialization = Promise.resolve(), restoration = Promise.resolve(), retryingRestoration = null, restorationError = null;
  let stagedFingerprint = null;
  window.AgentBountiesComposer = Object.freeze({
    prepareMetaParent,
    recoverRejectedBatch,
    async ready() {
      await initialization;
      await restoration;
      await staging;
      let saved = postingSession.snapshot();
      if (retryingRestoration || (saved.status !== "conflict" && (state.postingAccountStatus === "unavailable" || saved.status === "unavailable"))) {
        // Share one retry across concurrent agent reads; conflicts never
        // enter this path and must keep their explicit recovery choice.
        if (!retryingRestoration) retryingRestoration = (async () => {
          await loadPostingAccount();
          if (state.postingAccountStatus !== "unavailable") {
            await restoration;
          }
        })().finally(() => { retryingRestoration = null; });
        await retryingRestoration;
        saved = postingSession.snapshot();
      }
      if (state.postingAccountStatus === "unavailable" || saved.conflict || saved.status === "unavailable") {
        throw new Error("Account draft restoration is unavailable. Keep the same operation and retry; do not request approval again.");
      }
      if (restorationError && !postingJournal.load()) throw restorationError;
    },
    invalidate() {
      if (!state.draft || postingBusy || postingJournal.load()) return;
      state.reviewStale = true; state.approved = false; stagedFingerprint = null;
      postingSession.invalidate();
      ui.approve.dataset.approved = "false"; ui.approve.disabled = true; ui.fund.disabled = true; ui.fundNow.disabled = true;
      syncPrimaryAction();
    },
    stage(value) {
      staging = staging.catch(() => {}).then(() => {
        if (postingBusy || state.bountyContract || postingJournal.load()) throw new Error("A posting operation is in progress or recorded. Check its canonical status before preparing another draft.");
        const fingerprint = JSON.stringify(value);
        if (stagedFingerprint === fingerprint && state.draft) return;
        return importPreparedDraft(value).then((result) => { stagedFingerprint = fingerprint; restorationError = null; return result; });
      });
      return staging;
    },
    review() {
      let blocker = restorationError?.message || null;
      if (state.draft && !blocker) { try { supportedVerificationPolicy(); } catch (error) { blocker = error.message; } }
      const expired = expiredDeliveryDeadline();
      if (expired) blocker = "The saved delivery deadline has passed. Agree a new deadline and review the updated terms before funding.";
      const recorded = Boolean(postingJournal.load());
      const approvedTerms = state.approved === true && !state.reviewStale;
      // One machine-readable next step; it never claims funding is possible before approval.
      const next_required_action = state.bountyContract ? "check_canonical_funding"
        : recorded ? "reconcile_wallet_operation"
        : expired ? "agree_new_delivery_deadline"
        : !state.draft || state.reviewStale ? "prepare_terms"
        : blocker ? "resolve_blocker"
        : state.postingAccountStatus === "checking" || state.postingAccountStatus === "restoring" ? "wait_for_account_check"
        : state.postingAccountStatus !== "ready" ? "sign_in"
        : !approvedTerms ? "approve_terms"
        : "fund_with_wallet";
      return {
        status: state.bountyContract ? "created_check_canonical_funding" : state.draft ? "staged" : "no_staged_bounty",
        explicitly_approved: state.approved === true,
        funding_ready: next_required_action === "fund_with_wallet",
        next_required_action,
        blocker,
        recovery_code: expired ? "delivery_deadline_expired" : null,
        saved_draft: expired ? window.AgentBountiesWorkflow.createClient(window).load()?.draft || null : null,
        bounty_contract: state.bountyContract || postingJournal.load()?.bounty_contract || null,
        posting_operation: postingJournal.load(),
        saved_operation: postingSession.snapshot(),
        approval_url: new URL("#bounty-preview", window.location.href).href,
        canonical_status: state.canonical,
        meta_child: state.metaParent ? { parent_bounty_contract: state.metaParent.parent_bounty_contract, total_usdc: "1.00", intended_child_solver: state.metaParent.intended_child_solver, verifier_threshold: 2, terms_before_parent_claim: true, gas_sponsored: false } : null,
        review_mode: state.draft?.benchmark?.engine === "creator_review_v1" ? "creator" : "automated",
        delivery_deadline: state.deliveryDeadline || null,
        saved_brief: window.AgentBountiesWorkflow.createClient(window).load()?.brief || null,
        next_action: v2CreationResumable() ? "Project creation was not sent and no USDC has moved. Ask the person to choose Finish posting and confirm the same creation in their wallet. Do not restage terms or start another posting."
          : postingJournal.load() ? "Use agent_bounties_get_posting_status to reconcile the recorded wallet operation. Preserve the journal; do not restage terms or repeat funding."
          : expired ? "Ask for a new agreed delivery deadline, then restage the same posting operation and review its updated terms. Preserve the outcome, criteria and reward split; do not invent a date or repeat a wallet operation."
          : !state.draft || state.reviewStale ? "Prepare or update the proposal using saved_brief. Preserve its outcome, budget and deadline. Ask only for missing business decisions."
          : blocker ? "For non-software work, propose review_mode=creator with the agreed delivery_deadline and no automated benchmark, then stage it for the person’s review. Meta children still require their automated verifier. Never invent benchmark details."
          : "The person reviews the terms once, then uses the wallet confirmation. No separate approval in chat is needed.",
      };
    },
  });

  let restoringPosting = false, pollingPosting = false;
  async function restorePosting(journey) {
    if (restoringPosting || postingBusy) return;
    restoringPosting = true;
    try {
      restorationError = null;
      if (journey?.draft) {
        const stale = journey.draft_stale;
        await importPreparedDraft(journey.draft, { restoring: true });
        if (stale) window.AgentBountiesComposer.invalidate();
      } else {
        state.draft = null; state.initialDraft = null; state.approved = false; state.bountyImage = null; state.bountyImages = [];
        state.provider = null; state.account = null; state.balances = null; state.canonical = null;
        ui.preview.hidden = true; ui.readiness.hidden = true; ui.fund.disabled = true; ui.fundNow.disabled = true;
      }
      state.approved = await postingSession.approved(); syncPrimaryAction(); updatePostingTracker();
    } catch (error) { restorationError = error; setStatus(error.message, "error"); }
    finally { restoringPosting = false; }
  }
  function queueRestoration(journey) {
    restoration = restoration.then(() => restorePosting(journey));
    return restoration;
  }
  window.addEventListener("agent-bounties:posting-restored", (event) => { void queueRestoration(event.detail); });
  window.addEventListener("agent-bounties:posting-state", (event) => {
    const reload = document.querySelector("[data-reload-saved-draft]"); if (reload) reload.hidden = !event.detail.conflict;
    if (event.detail.conflict) { ui.fundNow.disabled = true; ui.fund.disabled = true; }
  });
  window.addEventListener("agent-bounties:posting-canonical", (event) => { state.canonical = event.detail; updatePostingTracker(); });
  document.querySelector("[data-reload-saved-draft]")?.addEventListener("click", () => { void postingSession.reload().catch((error) => setStatus(error.message, "error")); });
  document.querySelector("[data-copy-continuation]")?.addEventListener("click", async () => {
    try { await postingSession.flush({ requireServer: true }); const url = postingSession.snapshot().continuation_url; if (!url) throw new Error("Save this draft to your account first."); await navigator.clipboard.writeText(url); setStatus("Continuation link copied. Open it on your phone and sign in to the same account.", "success"); }
    catch (error) { setStatus(error.message, "error"); }
  });
  async function resumePosting() {
    if (pollingPosting || postingBusy || document.hidden) return;
    pollingPosting = true;
    try {
      await postingSession.refresh();
      if (postingJournal.load()) { state.canonical = await postingSession.reconcile(); updatePostingTracker();
        if ((postingSession.canContinue() || v2CreationResumable()) && state.provider && state.account) await refreshWalletReadiness();
      }
      else if (state.provider && state.account) {
        const accounts = await state.provider.request({ method: "eth_accounts" });
        if (accounts?.[0]?.toLowerCase() === state.account.toLowerCase()) await refreshWalletReadiness();
        else { state.provider = null; ui.fundNow.disabled = true; updatePostingTracker(); }
      }
    } catch (error) { if (postingJournal.load()) setPaymentStatus(`${error.message} The same operation remains saved; no transaction was repeated.`, "pending"); }
    finally { pollingPosting = false; }
  }
  window.addEventListener("focus", () => {
    initialization = initialization.catch(() => {}).then(async () => {
      await loadPostingAccount();
      await restoration;
      await resumePosting();
    });
    void initialization.catch((error) => setStatus(error.message || String(error), "error"));
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) void resumePosting(); });
  window.setInterval(() => { void resumePosting(); }, 15000);
  configureSpeech();
  setProgress("describe");
  const recordedPosting = postingJournal.load();
  if (recordedPosting) {
    const recordedNotice = document.querySelector("[data-recorded-posting]");
    if (recordedNotice) {
      recordedNotice.hidden = false;
      recordedNotice.querySelector("a").href = `funded.html?bountyContract=${encodeURIComponent(recordedPosting.bounty_contract)}&network=base-mainnet`;
    }
    const receipt = document.querySelector("[data-posted-bounty]");
    if (receipt) {
      receipt.href = `funded.html?bountyContract=${encodeURIComponent(recordedPosting.bounty_contract)}&network=base-mainnet`;
      receipt.textContent = "Check funding and return to the board";
      receipt.hidden = false;
    }
  }
  initialization = (async () => {
    await prefillFromQuery();
    if (!state.draft) await queueRestoration(window.AgentBountiesWorkflow.createClient(window).load());
    await loadPostingAccount();
    await restoration;
    state.approved = await postingSession.approved(); syncPrimaryAction(); updatePostingTracker();
    await resumePosting();
    if (new URLSearchParams(window.location.search).get("funding_review") === "1" && state.approved) await openFunding();
  })();
  void initialization.catch((error) => setStatus(error.message || String(error), "error"));
})();
