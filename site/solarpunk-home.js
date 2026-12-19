(function (root, factory) {
  const commonJs = typeof module === "object" && module.exports;
  const api = factory(
    commonJs ? require("./posting-prompt.js") : root.AgentBountiesPostingPrompt,
    commonJs ? require("./posting-auth.js") : root.AgentBountiesPostingAuth,
    commonJs ? require("./marketplace-workflow.js") : root.AgentBountiesWorkflow,
    commonJs ? require("./account-onboarding.js") : root.AgentBountiesOnboarding,
  );
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.SolarpunkHome = api;
  if (root && root.document) {
    // Shared account access is in the footer, after this script in the HTML.
    if (root.document.readyState === "loading") root.document.addEventListener("DOMContentLoaded", () => api.start(root, root.document), { once: true });
    else api.start(root, root.document);
  }
})(typeof window !== "undefined" ? window : globalThis, function (postingPrompt, postingAuth, workflow, accountOnboarding) {
  "use strict";

  const PHASES = ["dawn", "day", "dusk", "night"];
  const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
  const AUTH_PROVIDER_LABELS = {
    amazon: "Amazon",
    enterprise: "Company SSO",
    github: "GitHub",
    google: "Google",
    microsoft: "Microsoft",
  };
  const BOUNTY_POSTING_PROMPT = postingPrompt.build();

  // The Workspace sends people without a usable session here as `?workspaceReturn=/workspace/…#login`.
  // The intent is a route for this tab, never a credential, and it survives the OAuth round trip.
  const WORKSPACE_RETURN_KEY = "agentizable:workspace-account-return:v1";
  const WORKSPACE_RETURN_MAX_AGE_MS = 30 * 60 * 1000;
  // A ready account sent straight back this soon means the Workspace refused it. Stop returning
  // automatically, so a refusal shows a message and a button instead of a redirect loop.
  const WORKSPACE_BOUNCE_WINDOW_MS = 2 * 60 * 1000;

  function workspaceReturnTarget(candidate, origin) {
    if (typeof candidate !== "string" || !candidate.startsWith("/") || candidate.startsWith("//") || candidate.length > 200) return null;
    try {
      const target = new URL(candidate, origin);
      if (target.origin !== new URL(origin).origin || target.username || target.password || target.hash
        || target.pathname !== "/workspace/") return null;
      const keys = [...target.searchParams.keys()];
      if (keys.some(key => key !== "project" && key !== "bounty") || new Set(keys).size !== keys.length) return null;
      const project = target.searchParams.get("project"), bounty = target.searchParams.get("bounty");
      if (project !== null && !/^[a-zA-Z0-9-]{1,64}$/.test(project)) return null;
      if (bounty !== null && !/^0x[0-9a-fA-F]{64}$/.test(bounty)) return null;
      return target.pathname + target.search;
    } catch (_) { return null; }
  }

  // A selected local project can be a test bounty. This only permits navigation:
  // Workspace must authorize the account and reject wallet-free platform access.
  function workspaceReturnNeedsWallet(candidate, origin) {
    const target = workspaceReturnTarget(candidate, origin);
    if (!target) return true;
    const params = new URL(target, origin).searchParams;
    return !params.has("project") || params.has("bounty");
  }

  function workspaceAccountReturn(win, action, { now = Date.now(), manual = false } = {}) {
    try {
      const storage = win.sessionStorage;
      const read = () => { try { return JSON.parse(storage.getItem(WORKSPACE_RETURN_KEY)) || {}; } catch (_) { return {}; } };
      let intent = read();
      if (action === "clear") { storage.removeItem(WORKSPACE_RETURN_KEY); return null; }
      if (action === "remember") {
        const params = new URLSearchParams(win.location.search);
        if (!params.has("workspaceReturn")) return workspaceAccountReturn(win, "pending", { now });
        const target = workspaceReturnTarget(params.get("workspaceReturn"), win.location.origin);
        const lastReturn = Math.max(...[intent.returnedAt, intent.handedOffAt].filter(value => Number.isFinite(value) && value <= now), -Infinity);
        const returnedAt = Number.isFinite(lastReturn) ? lastReturn : null;
        intent = target ? { target, at: now, bounced: returnedAt !== null && now - returnedAt < WORKSPACE_BOUNCE_WINDOW_MS } : {};
        if (target) storage.setItem(WORKSPACE_RETURN_KEY, JSON.stringify(intent));
        else storage.removeItem(WORKSPACE_RETURN_KEY);
        params.delete("workspaceReturn");
        const search = params.toString();
        win.history?.replaceState?.(null, "", `${win.location.pathname}${search ? `?${search}` : ""}${win.location.hash || ""}`);
      }
      const target = workspaceReturnTarget(intent.target, win.location.origin);
      if (!target || !Number.isFinite(intent.at) || now < intent.at || now - intent.at >= WORKSPACE_RETURN_MAX_AGE_MS) {
        // Keep only the time of the last return, so an immediate bounce is still recognised.
        if (intent.target !== undefined || intent.at !== undefined) storage.removeItem(WORKSPACE_RETURN_KEY);
        return null;
      }
      // After a handoff the home page never sends the person on by itself: either OAuth finished at the
      // Workspace, or it was cancelled or failed and the person retries sign-in (which hands off again).
      const handedOff = Number.isFinite(intent.handedOffAt) && intent.handedOffAt <= now;
      const pending = { target, bounced: intent.bounced === true || handedOff };
      if (action === "handoff") { storage.setItem(WORKSPACE_RETURN_KEY, JSON.stringify({ ...intent, target, handedOffAt: now })); return { target, bounced: pending.bounced }; }
      if (action !== "complete") return pending;
      if (pending.bounced && !manual) return null;
      storage.setItem(WORKSPACE_RETURN_KEY, JSON.stringify({ returnedAt: now }));
      if (manual) win.location.assign(target);
      else win.location.replace(target);
      return pending;
    } catch (_) { return null; }
  }

  function reviewNotificationView(payload, provider) {
    if (!payload || typeof payload.enabled !== "boolean") return {
      checked: false, disabled: true, address: "", confirmEmail: false, linkWallet: false,
      message: "We can’t load your email settings. Try again.",
    };
    const emailVerified = payload.email_verified === true && typeof payload.email === "string" && Boolean(payload.email);
    const walletLinked = payload.wallet_linked === true;
    const providerSupported = ["google", "github"].includes(provider);
    let message = "Project emails cover creator claims and review requests, even without a project deadline. Email can be late. Check the site for current deadlines.";
    if (!payload.enabled) message = "Project emails are turned off. You can still check the site.";
    else if (!emailVerified) message = providerSupported
      ? `Sign in again with ${AUTH_PROVIDER_LABELS[provider]} to confirm your email.`
      : "Sign out, then sign in with Google or GitHub. Next, link your review wallet.";
    else if (!walletLinked) message = "Link the wallet chosen to review your projects.";
    else if (payload.delivery_configured !== true) message = "Saved. Email delivery is not enabled yet. Check the site for work to review.";
    return { checked: payload.enabled, disabled: false,
      address: emailVerified ? `Confirmed email: ${payload.email}` : "No confirmed email yet.",
      confirmEmail: payload.enabled && !emailVerified && providerSupported,
      linkWallet: payload.enabled && emailVerified && !walletLinked, message };
  }

  function createReviewNotificationController(win, render) {
    let accountId = null, generation = 0, payload = null, pending = null;
    const update = (enabled) => {
      if (!accountId) return Promise.resolve(false);
      // Account refreshes must not race an opt-out write and restore an older value.
      if (pending) return enabled === undefined ? pending : Promise.resolve(false);
      const requestId = ++generation;
      render({ payload: enabled === undefined ? payload : { ...payload, enabled }, loading: true, error: false });
      pending = Promise.resolve().then(async () => { try {
        if (requestId !== generation || !accountId) return false;
        const response = await win.fetch(authApiPath("/review-notifications", win.location), {
          method: enabled === undefined ? "GET" : "POST", credentials: "include", cache: "no-store", redirect: "error",
          headers: enabled === undefined ? { Accept: "application/json" } : { Accept: "application/json", "Content-Type": "application/json" },
          ...(enabled === undefined ? {} : { body: JSON.stringify({ enabled }) }),
        });
        if (!response.ok) throw new Error("notification_settings_unavailable");
        const value = await response.json();
        if (typeof value?.enabled !== "boolean") throw new Error("notification_settings_unavailable");
        if (requestId !== generation || !accountId) return false;
        payload = value;
        render({ payload, loading: false, error: false });
        return true;
      } catch (_) {
        if (requestId === generation && accountId) render({ payload, loading: false, error: true });
        return false;
      } finally {
        if (requestId === generation) pending = null;
      } });
      return pending;
    };
    return {
      setAccount(id) {
        if (accountId === id) return;
        accountId = id || null; generation += 1; payload = null; pending = null;
        render({ payload, loading: Boolean(accountId), error: false });
      },
      load: () => update(),
      save: (enabled) => typeof enabled === "boolean" ? update(enabled) : Promise.resolve(false),
    };
  }

  function clamp(value, minimum = 0, maximum = 1) {
    return Math.min(maximum, Math.max(minimum, value));
  }

  function smoothstep(value) {
    const x = clamp(value);
    return x * x * (3 - (2 * x));
  }

  function crossfade(from, to, progress) {
    const mix = smoothstep(progress);
    return { [from]: 1 - mix, [to]: mix };
  }

  function sceneBlend(minute) {
    const value = ((Number(minute) % 1440) + 1440) % 1440;
    let weights;
    if (value < 270) weights = { night: 1 };
    else if (value < 330) weights = crossfade("night", "dawn", (value - 270) / 60);
    else if (value < 420) weights = { dawn: 1 };
    else if (value < 480) weights = crossfade("dawn", "day", (value - 420) / 60);
    else if (value < 1020) weights = { day: 1 };
    else if (value < 1110) weights = crossfade("day", "dusk", (value - 1020) / 90);
    else if (value < 1200) weights = crossfade("dusk", "night", (value - 1110) / 90);
    else weights = { night: 1 };
    const complete = Object.fromEntries(PHASES.map((phase) => [phase, weights[phase] || 0]));
    const phase = PHASES.reduce((best, candidate) => complete[candidate] > complete[best] ? candidate : best, "night");
    return { minute: value, phase, weights: complete, nightStrength: complete.night };
  }

  function parseSceneTime(value) {
    const match = /^(\d{1,2}):(\d{2})$/.exec(String(value || "").trim());
    if (!match) return null;
    const hours = Number(match[1]);
    const minutes = Number(match[2]);
    return hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59
      ? (hours * 60) + minutes
      : null;
  }

  function isLocalHost(hostname) {
    return LOCAL_HOSTS.has(String(hostname || "").toLowerCase());
  }

  function authApiPath(path, locationLike) {
    const suffix = String(path || "").startsWith("/") ? String(path || "") : `/${path || ""}`;
    const location = locationLike || (typeof window !== "undefined" ? window.location : null);
    return !location || isLocalHost(location.hostname)
      ? `/auth${suffix}`
      : `https://api.agentizable.ai/v1/site-auth${suffix}`;
  }

  function authProviderPath(provider, locationLike) {
    const key = String(provider || "").trim().toLowerCase();
    return Object.hasOwn(AUTH_PROVIDER_LABELS, key)
      ? authApiPath(`/login/${key}`, locationLike)
      : null;
  }

  // Sign-in started from the Workspace finishes there: the API signs the state with
  // `return_to=workspace` and its callback hands the proof straight to the Workspace,
  // so the home page never renders in between.
  function workspaceLoginPath(path) {
    if (typeof path !== "string" || !path) return path;
    return `${path}${path.includes("?") ? "&" : "?"}return_to=workspace`;
  }

  async function fetchAuthSession(win) {
    const controller = new win.AbortController();
    const timeout = win.setTimeout(() => controller.abort(), 10000);
    try {
      const response = await win.fetch(authApiPath("/session", win.location), {
        credentials: "include", cache: "no-store", signal: controller.signal,
        headers: { Accept: "application/json" },
      });
      if (!response.ok) throw new Error("Sign-in service unavailable");
      const payload = await response.json();
      if (!payload || typeof payload.authenticated !== "boolean" || !payload.providers
        || typeof payload.providers !== "object" || Array.isArray(payload.providers)
        || Object.values(payload.providers).some(value => typeof value !== "boolean")) {
        throw new Error("Invalid sign-in response");
      }
      return payload;
    } finally { win.clearTimeout(timeout); }
  }

  // The API signs the original OAuth return path. Treat its browser query as untrusted:
  // resume only the same narrowly scoped, first-party routes, never an arbitrary redirect.
  function safeOnboardingReturn(win, candidate) {
    if (typeof candidate !== "string" || !candidate.startsWith("/") || candidate.startsWith("//")
      || candidate.includes("\\") || candidate.includes("#") || candidate.includes("|")) return null;
    try {
      const target = new URL(candidate, win.location.origin);
      if (target.origin !== win.location.origin || target.username || target.password) return null;
      const entries = [...target.searchParams];
      if (target.pathname === "/install/github/" && entries.length === 0) return target.href;
      if (entries.length !== 1) return null;
      const [key, value] = entries[0];
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) return null;
      const supported = target.pathname === "/post.html" && key === "operation_id"
        || target.pathname === "/creator-open.html" && key === "github_origin"
        || target.pathname === "/account.html" && ["managed_quote", "managed_order"].includes(key)
          && value.toLowerCase() !== "00000000-0000-0000-0000-000000000000";
      return supported ? target.href : null;
    } catch (_) { return null; }
  }

  function onboardingReturnTarget(win, authParams = new URLSearchParams(win.location.search)) {
    return authParams.get("auth") === "success" && authParams.get("provider") === "google"
      && authParams.get("onboarding") === "1" && authParams.getAll("onboardingReturn").length === 1
      ? safeOnboardingReturn(win, authParams.get("onboardingReturn")) : null;
  }

  function createSessionRecovery(win, { loadSession, getState, resumeWallet, returnToPreparedPost, setStatus, showDialog }) {
    const authParams = new URLSearchParams(win.location.search);
    const authResult = authParams.get("auth");
    const originalReturn = onboardingReturnTarget(win, authParams);
    let continuation = null;
    return async () => {
      const session = await loadSession();
      if (!session) return null;
      if (getState().onboardingRequired) { showDialog(); return session; }
      if (originalReturn && getState().currentUser && getState().accountStatus !== "ready") {
        setStatus("You’re signed in. We couldn’t confirm your account yet; check again to continue.");
        showDialog();
        return session;
      }
      // Failed discovery leaves the continuation pending. Concurrent retries and later
      // refreshes must not repeat wallet restoration, navigation or OAuth completion.
      if (!continuation) continuation = (async () => {
        if (getState().leavingForWorkspace) return;
        const user = getState().currentUser;
        if (user && originalReturn && getState().accountStatus === "ready") {
          win.location.replace(originalReturn);
          return;
        }
        if (user && win.AgentBountiesWalletLink?.hasPending(user.id)) await resumeWallet();
        if (getState().leavingForWorkspace) return;
        if ((authParams.get("postReturn") === "1" || authResult === "success")
          && win.location.hash !== "#account" && returnToPreparedPost()) return;
        if (authResult !== "success" && authResult !== "error") return;
        setStatus(authResult === "success" && getState().accountStatus !== "ready"
          ? "You’re signed in. We couldn’t confirm your account yet; check again to continue."
          : authResultMessage(authResult, authParams.get("provider"), authParams.get("reason")));
        if (authResult === "success") win.agentBountiesAnalytics?.track("auth_completed");
        showDialog();
        authParams.delete("auth");
        authParams.delete("provider");
        authParams.delete("reason");
        authParams.delete("onboarding");
        authParams.delete("onboardingReturn");
        const cleanSearch = authParams.toString();
        win.history?.replaceState?.(null, "", `${win.location.pathname}${cleanSearch ? `?${cleanSearch}` : ""}${win.location.hash}`);
      })();
      await continuation;
      return session;
    };
  }

  function authResultMessage(result, provider, reason) {
    if (result === "success") {
      const label = AUTH_PROVIDER_LABELS[String(provider || "").toLowerCase()] || "your provider";
      return `Signed in with ${label}.`;
    }
    const messages = {
      access_denied: "Sign-in was cancelled before access was granted.",
      expired_state: "The sign-in request expired. Please try again.",
      invalid_state: "The sign-in response could not be verified. Please try again.",
      provider_exchange_failed: "The provider could not complete sign-in. Please try again.",
      provider_not_configured: "That sign-in provider is not configured on the authentication service.",
      account_service_unavailable: "The account service is temporarily unavailable. Please try again.",
    };
    return messages[reason] || "Sign-in could not be completed. Please try again.";
  }

  // Claude Code registers claude-cli:// on macOS, Linux and Windows the first time an
  // interactive session sends a prompt. Its q parameter is documented at 5,000 characters;
  // measuring the encoded value keeps the link inside that limit under either reading.
  const CLAUDE_CODE_PROMPT_LIMIT = 5000;

  function bountyAssistantLinks(provider, prompt = BOUNTY_POSTING_PROMPT, returnUrl = null) {
    const key = String(provider || "").trim().toLowerCase();
    const reviewUrl = postingPrompt.reviewUrl(returnUrl);
    const cleanPrompt = postingPrompt.withReviewUrl(prompt, reviewUrl);
    const retainsSource = reviewUrl && ["utm_source", "utm_campaign", "analytics"].some((key) => new URL(reviewUrl).searchParams.has(key));
    const attributedPrompt = key === "gpt" && !retainsSource
      ? `${cleanPrompt}\n\nWhen linking me back to the market, keep https://agentizable.ai/ as the canonical URL and use this measured handoff URL: https://agentizable.ai/?utm_source=chatgpt&utm_medium=assistant_handoff&utm_campaign=post_with_agent`
      : cleanPrompt;
    const encoded = encodeURIComponent(attributedPrompt);
    const links = {
      gpt: {
        label: "ChatGPT",
        // Matches OpenAI Learn's desktop composer: prompt + a shared browser tab.
        desktopUrl: `codex://threads/new?prompt=${encoded}&browserUrl=${encodeURIComponent(reviewUrl || "https://agentizable.ai/post.html?from=webmcp")}`,
        webUrl: `https://chatgpt.com/?prompt=${encoded}`,
        webPrefillsPrompt: true,
      },
      claude: {
        label: "Claude",
        desktopLabel: "Claude Code",
        terminalCommand: "claude",
        // claude-cli:// opens a terminal session with the message pre-filled and unsent.
        // claude:// would instead need the Claude Desktop chat app, which a Claude Code
        // user need not have. Over the documented q limit the web handoff carries the
        // whole message rather than a truncated session.
        desktopUrl: encoded.length <= CLAUDE_CODE_PROMPT_LIMIT ? `claude-cli://open?q=${encoded}` : null,
        webUrl: `https://claude.ai/new?q=${encoded}`,
        webPrefillsPrompt: true,
      },
      cursor: {
        label: "Cursor",
        desktopUrl: `cursor://anysphere.cursor-deeplink/prompt?text=${encoded}`,
        webUrl: `https://cursor.com/link/prompt?text=${encoded}`,
        webPrefillsPrompt: true,
      },
      custom: {
        label: "Custom",
        desktopUrl: null,
        webUrl: null,
        webPrefillsPrompt: false,
      },
    };
    return Object.hasOwn(links, key) ? links[key] : null;
  }

  function desktopPlatform(navigatorLike = {}) {
    const hints = `${navigatorLike.userAgentData?.platform || ""} ${navigatorLike.platform || ""} ${navigatorLike.userAgent || ""}`;
    if (navigatorLike.userAgentData?.mobile === true || /Android|iPhone|iPad|iPod/i.test(hints)) return "mobile";
    if (navigatorLike.platform === "MacIntel" && Number(navigatorLike.maxTouchPoints) > 1) return "mobile";
    if (/Mac/i.test(hints)) return "mac";
    if (/Win/i.test(hints)) return "windows";
    if (/CrOS/i.test(hints)) return "chromeos";
    if (/Linux|X11/i.test(hints)) return "linux";
    return "unknown";
  }

  // Only a desktop app can register a scheme, and Claude Code, Codex and Cursor each
  // register theirs on macOS, Linux and Windows. A phone or tablet has none, so those
  // visitors take the web handoff instead of an operating-system "no application" dialog.
  // The mobile handoff in forest-home.js normally intercepts first; this keeps the promise
  // when that script has not loaded.
  function supportsDesktopHandoff(navigatorLike = {}) {
    return desktopPlatform(navigatorLike) !== "mobile";
  }

  // A scheme no installed app claims ends in an operating-system "no application" dialog.
  // The page cannot detect that, so the status says up front what it means and how to
  // recover. `copied` is null while the clipboard write is still settling.
  function desktopHandoffStatus(links, copied = null) {
    const name = links.desktopLabel || `${links.label} desktop`;
    if (!links.terminalCommand) {
      return `Requesting ${name}. Your browser may ask to open the app. If needed, use the web link or copy the instructions. Nothing is sent automatically.`;
    }
    const paste = copied === true
      ? `run ${links.terminalCommand} in a terminal and paste the message, already on your clipboard`
      : copied === false
        ? `copy the message above, then run ${links.terminalCommand} in a terminal and paste it`
        : `run ${links.terminalCommand} in a terminal and paste the message`;
    return `Requesting ${name}. If your system reports that no application can open the link, ${name} has not registered its link handler yet: ${paste}. The web link works too, and nothing is sent automatically.`;
  }

  function parseCompetitionPostingRequest(search) {
    const params = new URLSearchParams(String(search || ""));
    if (!params.has("parentCompetition")) return { requested: false, valid: false };
    const contract = String(params.get("parentCompetition") || "").trim().toLowerCase();
    const network = String(params.get("network") || "base-mainnet").trim().toLowerCase();
    return {
      requested: true,
      valid: /^0x[0-9a-f]{40}$/.test(contract) && network === "base-mainnet",
      contract,
      network,
    };
  }

  function competitionPostingItem(projection, request) {
    if (!request?.requested || !request.valid) throw new Error("invalid competition posting context");
    if (projection?.schema_version !== "agent-bounties/opportunity-projection-v1" || !Array.isArray(projection.items)) {
      throw new Error("invalid unified opportunity projection");
    }
    const item = projection.items.find((candidate) =>
      String(candidate?.source_id || "").toLowerCase() === request.contract
      && String(candidate?.network || "").toLowerCase() === request.network
      && String(candidate?.opportunity_id || "").startsWith("open-competition-v2:")
    );
    const window = item?.evidence_requirements?.scoring_window;
    const startsAt = Date.parse(String(window?.starts_at || ""));
    const endsAt = Date.parse(String(window?.ends_at || ""));
    if (!item
      || item.source_status !== "active"
      || item.work_state !== "claimable"
      || item.payment_state !== "escrowed"
      || item.payment_committed !== true
      || item.verification_ready !== true
      || item.competition_mode !== "best_score"
      || item.evidence_requirements?.program_profile !== "forward-canonical-gmv-attribution-metric-v2"
      || !Number.isFinite(startsAt)
      || !Number.isFinite(endsAt)
      || endsAt <= startsAt) {
      throw new Error("competition is not ready for a bound posting handoff");
    }
    return item;
  }

  function competitionChildBrief(item) {
    const window = item.evidence_requirements.scoring_window;
    const windowText = `${window.starts_at} through ${window.ends_at}`;
    return `Qualifying Agentizable demand brief

Parent competition: ${item.source_id}
Entering/funding wallet: 0xYOUR_BASE_WALLET
Scoring window: ${windowText}

Outcome requested:
[Describe one useful digital result that another agent can deliver.]

Objective acceptance tests:
1. [Binary or measurable test]
2. [Exact artifact/evidence schema]
3. [Deterministic verifier or precommitted quorum]

Funding:
- Network: Base mainnet
- Asset: native USDC
- Solver reward: [AMOUNT]
- Fully fund before another wallet claims or enters

Canonical completion requirement:
- A wallet different from the creator completes the linked project.
- The child reaches confirmed canonical settlement inside ${windowText}.
- Funding attributable to 0xYOUR_BASE_WALLET is used in the parent score.

Safety:
- Do not use an operator/reserve wallet or excluded reward contract.
- A plan, signature, broadcast, or transaction hash is not GMV or payment evidence.
- Preserve the child terms hash, funding events, and settlement event for the scoring snapshot.`;
  }

  function competitionPostingPrompt(item) {
    const basePrompt = BOUNTY_POSTING_PROMPT;
    return `${basePrompt}

This is a contract-bound Open Competition V2 child-bounty posting session.
- Parent competition: ${item.source_id}
- Network: ${item.network}
- Do not replace the parent contract, network, or UTC scoring window.
- Do not restart with a generic outcome question. Present the reviewed brief below, ask me to fill only its bracketed placeholders, and warn if the proposed child cannot settle inside the window.
- Before any wallet interaction, calculate the parent competition's complete win, loss, and expected economics using the child funding I select.

${competitionChildBrief(item)}`;
  }

  function shortWalletAddress(value) {
    const address = String(value || "").trim().toLowerCase();
    return /^0x[0-9a-f]{40}$/.test(address) ? `${address.slice(0, 8)}…${address.slice(-6)}` : "";
  }

  function utf8Hex(value) {
    return `0x${Array.from(new TextEncoder().encode(String(value))).map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
  }

  function walletLinkErrorMessage(error) {
    const reason = typeof error === "string" ? error : error?.reason || error?.code;
    const messages = {
      4001: "Wallet connection or signature was cancelled.",
      invalid_origin: "Wallet linking is available only from an approved Agentizable site.",
      invalid_wallet_address: "The wallet did not return a valid EVM address.",
      signature_verifier_unavailable: "The wallet signature verifier is unavailable.",
      wallet_challenge_invalid: "The ownership request expired. Please try linking again.",
      wallet_link_store_unavailable: "The verified wallet could not be saved right now.",
      wallet_linked_to_another_account: "That wallet is already linked to another account.",
      wallet_limit_reached: "This account has reached its linked-wallet limit.",
      wallet_signature_invalid: "The signature did not prove control of that wallet.",
      wallet_selector_unavailable: "The wallet chooser could not load. Reload the page and try again.",
      coinbase_startup_unavailable: "Coinbase wallet configuration could not load. Retry, open Agentizable in your phone browser, or choose another wallet. Your draft is saved.",
      coinbase_startup_paused: "Coinbase is still unavailable. Wait a minute before retrying, or choose another wallet. Your draft is saved.",
      wallet_address_mismatch: "This signing session returned a different address. Select the original wallet or its original sign-in method. No wallet was linked or payment requested.",
    };
    return messages[reason] || "The wallet could not be linked. Please try again.";
  }

  // Solver readiness: an ownership-verified wallet is required only to claim,
  // submit and receive payouts. During a rolling release, the prior API still
  // provides authoritative ownership receipts (it reported a wallet-less account
  // as `wallet_required`). Never turn a bare address or an empty 200 into proof.
  function solverSetupStatus(payload, wallets) {
    const count = wallets.length;
    if (payload && Object.hasOwn(payload, "solver_status")) {
      if (payload.account_status !== "ready" || payload.account_complete !== true) return "unavailable";
      if (payload.solver_status === "ready" && payload.solver_ready === true && count) return "ready";
      if (payload.solver_status === "wallet_required" && payload.solver_ready === false && !count) return "wallet_required";
      return "unavailable";
    }
    if (payload && (Object.hasOwn(payload, "account_status") || Object.hasOwn(payload, "account_complete"))) {
      if (payload.account_status === "ready" && payload.account_complete === true && count) return "ready";
      if (payload.account_status === "wallet_required" && payload.account_complete === false && !count) return "wallet_required";
      return "unavailable";
    }
    if (count && (payload?.identity_link_status === "verified" || payload?.linked === true || payload?.unlinked === true)) return "ready";
    if (!count && (payload?.unlinked === true || payload?.reason === "marketplace_identity_unlinked")) return "wallet_required";
    return "unavailable";
  }

  // Account readiness: a signed-in account with readable storage can post and
  // pay by card without any wallet. Unknown storage is never a ready account.
  function accountSetupStatus(payload, wallets) {
    return solverSetupStatus(payload, wallets) === "unavailable" ? "unavailable" : "ready";
  }

  function accountInboxView(payload, origin = "https://agentizable.ai") {
    // Most urgent first; finished work last (shown collapsed).
    const labels = { needs_action: "Needs action", recover_funds: "Recover funds", working: "Working", awaiting_review: "Awaiting review", drafts: "Saved drafts", paid: "Paid", completed: "Past activity" };
    const groups = Object.entries(labels).map(([id, label]) => ({ id, label, items: [] }));
    const drafts = payload?.saved_drafts, activity = payload?.activity_inbox;
    const knownOrigin = new URL(origin).origin;
    const allowed = (value) => {
      try {
        const url = new URL(String(value), knownOrigin);
        return [knownOrigin, "https://agentizable.ai"].includes(url.origin)
          && ["/post", "/post.html", "/participate", "/participate.html", "/competition", "/competition.html"].includes(url.pathname)
          && !url.username && !url.password ? url.href : null;
      } catch (_) { return null; }
    };
    const seen = new Set();
    for (const source of [drafts, activity]) {
      if (source?.status !== "available" || !Array.isArray(source.items)) continue;
      for (const item of source.items.slice(0, 300)) {
        const group = groups.find(group => group.id === item?.group), href = allowed(item?.continuation_url);
        if (!group || !href || typeof item.id !== "string" || seen.has(item.id)) continue;
        const title = String(item.title || "").trim().slice(0, 160), status = String(item.status || "").slice(0, 100);
        if (!title || !status || (item.group === "paid" && (source !== activity || item.payment_state !== "paid"))) continue;
        seen.add(item.id);
        const operationId = typeof item.operation_id === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(item.operation_id) ? item.operation_id.toLowerCase() : null;
        group.items.push({ id: item.id, title, status, href,
          recovery: source === drafts && operationId && item.can_delete === false
            && ["completed", "needs_action"].includes(item.group)
            && /^0x[0-9a-f]{40}$/i.test(item.bounty_contract) && /^0x[0-9a-f]{64}$/i.test(item.bounty_id)
            ? { contract: item.bounty_contract.toLowerCase(), bountyId: item.bounty_id.toLowerCase() } : null,
          // Only the draft endpoint can authorize Delete, including on Needs action rows.
          deletable: source === drafts && ["drafts", "needs_action"].includes(item.group) && item.can_delete === true && Boolean(operationId) && Number.isSafeInteger(item.revision) && item.revision > 0,
          operationId, revision: Number.isSafeInteger(item.revision) ? item.revision : null,
          nextAction: String(item.next_action || "Review the current state.").slice(0, 500),
          nextActor: String(item.next_actor || "you").slice(0, 40),
          updatedAt: Number.isFinite(Date.parse(item.updated_at)) ? new Date(item.updated_at).toISOString() : null,
          deadline: Number.isSafeInteger(item.deadline) && item.deadline > 0 && item.deadline <= 8640000000000 ? new Date(item.deadline * 1000).toISOString() : null,
        });
      }
    }
    return { groups, draftsAvailable: drafts?.status === "available", activityAvailable: activity?.status === "available",
      nextDraftOffset: Number.isSafeInteger(drafts?.next_offset) ? drafts.next_offset : null,
      message: drafts?.status !== "available" ? "Saved drafts are temporarily unavailable. Your saved work has not been removed." : "",
    };
  }

  function accountDashboardView(payload) {
    const normalizeWallets = (items) => {
      if (!Array.isArray(items)) return [];
      return items.slice(0, 8).map((item) => {
        const address = String(item?.address || "").trim().toLowerCase();
        if (!/^0x[0-9a-f]{40}$/.test(address)) throw new Error("invalid linked wallet");
        return {
          address,
          label: shortWalletAddress(address),
          linkedAt: String(item?.linked_at || item?.linkedAt || "").slice(0, 40),
          providerId: ["coinbase-embedded", "metamask", "coinbase-wallet", "walletconnect", "injected", "trust-wallet"].includes(item?.provider_id || item?.providerId) ? item.provider_id || item.providerId : null,
          walletType: ["embedded", "mobile", "browser"].includes(item?.wallet_type || item?.walletType) ? item.wallet_type || item.walletType : null,
          chainIds: Array.isArray(item?.chain_ids || item?.chainIds) ? (item.chain_ids || item.chainIds).filter(id => Number.isSafeInteger(id) && id > 0).slice(0, 8) : [],
          verifiedAt: String(item?.last_verified_at || item?.verifiedAt || item?.linked_at || item?.linkedAt || "").slice(0, 40),
        };
      });
    };
    const unavailable = (reason) => ({
      available: false,
      participating: "—",
      completedPosts: "—",
      earned: "—",
      spent: "—",
      rank: "—",
      participatingCount: "— active",
      completedCount: "— settled",
      participatingItems: [],
      completedItems: [],
      wallets: normalizeWallets(payload?.wallets),
      message: reason === "marketplace_identity_unlinked"
        ? "Link and verify a wallet to load personal project, payment, and leaderboard statistics."
        : reason === "marketplace_evidence_unavailable"
          ? "Wallet ownership is verified, but canonical marketplace evidence is temporarily unavailable. No values have been estimated."
          : "Personal marketplace evidence is unavailable right now. No activity or money values have been estimated.",
    });
    if (!payload || payload.data_status !== "available") {
      return unavailable(payload?.reason);
    }

    try {
      const stats = payload.stats;
      if (!stats || typeof stats !== "object") throw new Error("missing stats");
      const participating = finiteNonNegative(stats.participating_bounties, "participating projects");
      const completedPosts = finiteNonNegative(stats.completed_posted_bounties, "completed posts");
      const earned = finiteNonNegative(stats.earned_usdc, "earned USDC");
      const spent = finiteNonNegative(stats.spent_usdc, "spent USDC");
      if (![participating, completedPosts].every(Number.isInteger)) throw new Error("invalid project count");
      const rankValue = stats.leaderboard_rank;
      if (rankValue !== null && (!Number.isInteger(Number(rankValue)) || Number(rankValue) < 1)) {
        throw new Error("invalid leaderboard rank");
      }
      const activities = payload.activities;
      if (!activities || !Array.isArray(activities.participating) || !Array.isArray(activities.completed_posts)) {
        throw new Error("missing activity lists");
      }
      const normalizeItems = (items) => items.slice(0, 6).map((item) => {
        const title = String(item?.title || "").trim().slice(0, 160);
        const status = String(item?.status || "").trim().slice(0, 80);
        if (!title || !status) throw new Error("invalid activity item");
        return { title, status };
      });
      const integer = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
      const money = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      const wallets = normalizeWallets(payload.wallets);
      if (!wallets.length) throw new Error("linked wallet missing");
      return {
        available: true,
        participating: integer.format(participating),
        completedPosts: integer.format(completedPosts),
        earned: `${money.format(earned)} USDC`,
        spent: `${money.format(spent)} USDC`,
        rank: rankValue === null ? "Unranked" : `#${integer.format(Number(rankValue))}`,
        participatingCount: `${integer.format(participating)} active`,
        completedCount: `${integer.format(completedPosts)} settled`,
        participatingItems: normalizeItems(activities.participating),
        completedItems: normalizeItems(activities.completed_posts),
        wallets,
        message: "Linked-wallet values use confirmed canonical evidence. Earnings include solver rewards and timeout bonuses; spending is gross confirmed funding.",
      };
    } catch (error) {
      return unavailable("malformed_account_evidence");
    }
  }

  function sceneTimeOverride(search, hostname) {
    if (!isLocalHost(hostname)) return null;
    return parseSceneTime(new URLSearchParams(String(search || "")).get("sceneTime"));
  }

  function hashSeed(value) {
    let hash = 2166136261;
    for (const character of String(value)) {
      hash ^= character.charCodeAt(0);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  }

  function seededRandom(seed) {
    let state = typeof seed === "number" ? seed >>> 0 : hashSeed(seed);
    return function random() {
      state += 0x6D2B79F5;
      let output = state;
      output = Math.imul(output ^ (output >>> 15), output | 1);
      output ^= output + Math.imul(output ^ (output >>> 7), output | 61);
      return ((output ^ (output >>> 14)) >>> 0) / 4294967296;
    };
  }

  function flameMotion(seconds, phase, speed = 1) {
    const slow = Math.sin((seconds * speed) + phase);
    const curl = Math.sin((seconds * speed * 1.91) + (phase * 1.37));
    const lift = Math.sin((seconds * speed * .63) + (phase * .71));
    return {
      sway: clamp((slow * .72) + (curl * .28), -1, 1),
      lift: .89 + (lift * .11),
    };
  }

  function isReadyToEarn(item) {
    return workflow.ready(item);
  }

  function finiteNonNegative(value, label) {
    const number = Number(value);
    if (!Number.isFinite(number) || number < 0) throw new Error(`${label} is unavailable`);
    return number;
  }

  function marketSnapshot(platform, projection, now = Date.now(), inventory = workflow.fundedInventory(projection)) {
    if (!platform || !projection) throw new Error("Marketplace evidence is unavailable");
    const { items, coverage } = inventory;
    const availability = workflow.inventoryCounts(items, now);

    const payout = finiteNonNegative(platform?.marketplace_payout_volume?.lifetime?.usdc, "Lifetime payout");
    const completed = finiteNonNegative(platform?.marketplace_payout_volume?.lifetime_settled_rounds, "Settled rounds");
    const weekStart = now - (7 * 24 * 60 * 60 * 1000);
    const completedThisWeek = (Array.isArray(platform.daily) ? platform.daily : []).reduce((total, item) => {
      const day = Date.parse(`${item?.day}T00:00:00Z`);
      if (!Number.isFinite(day) || day < weekStart || day > now) return total;
      return total + finiteNonNegative(item.settled_rounds, "Daily settled rounds");
    }, 0);
    return { payout, live: availability.unavailable || coverage.state !== "complete" || coverage.limited ? null : availability.now, availability, coverage, listed: items.length, completed, completedThisWeek };
  }

  // The status line under the metrics. A coverage notice shows only when no listing loaded,
  // as on the board (#1817): a partial or limited feed with listings shows what loaded, without a notice.
  function metricNotice(snapshot) {
    const notice = snapshot.listed ? "" : snapshot.coverage.message;
    if (notice) return { text: notice, hidden: false, state: snapshot.coverage.state === "complete" ? "partial" : snapshot.coverage.state };
    if (snapshot.availability.unavailable) return { text: "Open-now total is unconfirmed while some timing is unavailable. See All funded on the board.", hidden: false, state: "unavailable" };
    return { text: "", hidden: true, state: "ready" };
  }

  function start(win, doc) {
    const root = doc.querySelector("[data-scene-root]");
    if (!root) return;
    const reducedMotion = win.matchMedia("(prefers-reduced-motion: reduce)");
    const query = new URLSearchParams(win.location.search);
    const forcedMinute = sceneTimeOverride(win.location.search, win.location.hostname);
    const today = new Date().toLocaleDateString("en-CA");
    let sessionSeed = win.sessionStorage.getItem("solarpunk-scene-seed");
    if (!sessionSeed) {
      sessionSeed = `${Date.now()}-${Math.random()}`;
      win.sessionStorage.setItem("solarpunk-scene-seed", sessionSeed);
    }
    const debugSeed = isLocalHost(win.location.hostname) ? query.get("sceneSeed") : null;
    const random = seededRandom(`${today}:${debugSeed || sessionSeed}`);
    const canvas = doc.querySelector("[data-scene-canvas]");
    const context = canvas?.getContext("2d", { alpha: true });
    let blend = sceneBlend(0);
    let particles = [];
    let flameTongues = [];
    let frame = 0;
    let visible = !doc.hidden;
    let metricsTimer = 0;

    function currentMinute() {
      if (forcedMinute !== null) return forcedMinute;
      const now = new Date();
      return (now.getHours() * 60) + now.getMinutes() + (now.getSeconds() / 60);
    }

    function loadPlate(plate) {
      if (plate.dataset.loaded === "true") return;
      plate.querySelectorAll("source[data-srcset]").forEach((source) => {
        source.srcset = source.dataset.srcset;
      });
      const image = plate.querySelector("img[data-src]");
      if (image) image.src = image.dataset.src;
      plate.dataset.loaded = "true";
    }

    function updateSceneTime() {
      const firstPaint = doc.documentElement.dataset.sceneReady !== "true";
      blend = sceneBlend(currentMinute());
      const active = PHASES.filter((phase) => blend.weights[phase] > 0.001);
      doc.querySelectorAll("[data-scene-plate]").forEach((plate) => {
        const phase = plate.dataset.scenePlate;
        if (active.includes(phase)) loadPlate(plate);
        plate.style.opacity = String(blend.weights[phase]);
      });
      root.dataset.scenePhase = blend.phase;
      if (firstPaint) {
        win.requestAnimationFrame(() => {
          doc.documentElement.dataset.sceneReady = "true";
        });
      }
      root.style.setProperty("--night-strength", blend.nightStrength.toFixed(3));
    }

    function resizeCanvas() {
      if (!canvas || !context) return;
      const bounds = canvas.getBoundingClientRect();
      const density = Math.min(1.5, win.devicePixelRatio || 1);
      canvas.width = Math.max(1, Math.round(bounds.width * density));
      canvas.height = Math.max(1, Math.round(bounds.height * density));
      context.setTransform(density, 0, 0, density, 0, 0);
      const count = win.innerWidth <= 720 ? 20 : 44;
      particles = Array.from({ length: count }, () => ({
        x: random() * bounds.width,
        y: (.07 + (random() * .82)) * bounds.height,
        radius: .55 + (random() * 1.55),
        phase: random() * Math.PI * 2,
        speed: .18 + (random() * .5),
        drift: random() > .5 ? 1 : -1,
      }));
      const tongueCount = win.innerWidth <= 720 ? 8 : 13;
      flameTongues = Array.from({ length: tongueCount }, (_, index) => {
        const layer = index % 3;
        return {
          offset: (random() - .5) * (win.innerWidth <= 720 ? 76 : 132),
          width: (12 + (random() * 19)) * (layer === 2 ? .62 : layer === 1 ? .82 : 1),
          height: (36 + (random() * 67)) * (layer === 2 ? .72 : layer === 1 ? .9 : 1),
          lean: (random() - .5) * .34,
          phase: random() * Math.PI * 2,
          speed: 1.35 + (random() * 1.3),
          layer,
        };
      }).sort((first, second) => first.layer - second.layer || second.height - first.height);
    }

    function drawProceduralFire(width, height, seconds) {
      const fireX = width * .5;
      const fireY = height * (win.innerWidth <= 720 ? .765 : .778);
      const scale = clamp(width / 1180, .72, 1.12);
      context.save();
      context.globalCompositeOperation = "lighter";

      const bloom = context.createRadialGradient(fireX, fireY - (13 * scale), 0, fireX, fireY, 118 * scale);
      bloom.addColorStop(0, "rgba(255, 190, 75, .24)");
      bloom.addColorStop(.32, "rgba(255, 100, 31, .11)");
      bloom.addColorStop(1, "rgba(255, 82, 20, 0)");
      context.fillStyle = bloom;
      context.beginPath();
      context.ellipse(fireX, fireY - (7 * scale), 128 * scale, 71 * scale, 0, 0, Math.PI * 2);
      context.fill();

      flameTongues.forEach((tongue) => {
        const motion = flameMotion(seconds, tongue.phase, tongue.speed);
        const baseX = fireX + (tongue.offset * scale);
        const flameHeight = tongue.height * motion.lift * scale;
        const flameWidth = tongue.width * scale;
        const tipX = baseX + (motion.sway * flameWidth * .58) + (tongue.lean * flameHeight);
        const topY = fireY - flameHeight;
        const gradient = context.createLinearGradient(baseX, fireY, tipX, topY);
        if (tongue.layer === 0) {
          gradient.addColorStop(0, "rgba(255, 189, 63, .36)");
          gradient.addColorStop(.48, "rgba(255, 92, 24, .30)");
          gradient.addColorStop(1, "rgba(255, 68, 18, .04)");
        } else if (tongue.layer === 1) {
          gradient.addColorStop(0, "rgba(255, 235, 146, .58)");
          gradient.addColorStop(.55, "rgba(255, 155, 42, .46)");
          gradient.addColorStop(1, "rgba(255, 101, 22, .06)");
        } else {
          gradient.addColorStop(0, "rgba(255, 250, 218, .76)");
          gradient.addColorStop(.62, "rgba(255, 208, 91, .48)");
          gradient.addColorStop(1, "rgba(255, 155, 43, .05)");
        }
        context.fillStyle = gradient;
        context.beginPath();
        context.moveTo(baseX - (flameWidth * .58), fireY);
        context.bezierCurveTo(
          baseX - (flameWidth * .68),
          fireY - (flameHeight * .32),
          tipX - (flameWidth * .34),
          topY + (flameHeight * .2),
          tipX,
          topY,
        );
        context.bezierCurveTo(
          tipX + (flameWidth * .42),
          topY + (flameHeight * .25),
          baseX + (flameWidth * .73),
          fireY - (flameHeight * .28),
          baseX + (flameWidth * .58),
          fireY,
        );
        context.closePath();
        context.fill();
      });

      const core = context.createRadialGradient(fireX, fireY - (8 * scale), 0, fireX, fireY, 62 * scale);
      core.addColorStop(0, "rgba(255, 255, 225, .58)");
      core.addColorStop(.34, "rgba(255, 208, 96, .34)");
      core.addColorStop(1, "rgba(255, 115, 27, 0)");
      context.fillStyle = core;
      context.beginPath();
      context.ellipse(fireX, fireY - (5 * scale), 68 * scale, 24 * scale, 0, 0, Math.PI * 2);
      context.fill();
      context.restore();
    }

    function drawScene(time) {
      if (!visible || !context || !canvas) return;
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      context.clearRect(0, 0, width, height);
      const seconds = time / 1000;

      if (blend.nightStrength > .08) {
        context.fillStyle = `rgba(220, 246, 235, ${.15 * blend.nightStrength})`;
        for (let index = 0; index < 18; index += 1) {
          const x = ((index * 173.7) % width);
          const y = 100 + ((index * 79.1) % Math.max(160, height * .42));
          context.fillRect(x, y, 1, 1);
        }
      }

      drawProceduralFire(width, height, seconds);

      particles.forEach((particle) => {
        particle.phase += .008 * particle.speed;
        particle.x += Math.sin(particle.phase) * .13 * particle.drift;
        particle.y += Math.cos(particle.phase * .7) * .055;
        if (particle.x < -5) particle.x = width + 5;
        if (particle.x > width + 5) particle.x = -5;
        if (particle.y < height * .06) particle.y = height * .89;
        if (particle.y > height * .9) particle.y = height * .07;
        const pulse = .35 + (.65 * ((Math.sin(seconds * particle.speed * 2 + particle.phase) + 1) / 2));
        const alpha = (.22 + (.64 * blend.nightStrength)) * pulse;
        context.beginPath();
        context.fillStyle = `rgba(105, 255, 112, ${alpha})`;
        context.shadowBlur = 8;
        context.shadowColor = "#63ff74";
        context.arc(particle.x, particle.y, particle.radius, 0, Math.PI * 2);
        context.fill();
      });
      context.shadowBlur = 0;
      frame = win.requestAnimationFrame(drawScene);
    }

    function beginAnimation() {
      if (!canvas || !context || reducedMotion.matches || frame || !visible) return;
      frame = win.requestAnimationFrame(drawScene);
    }

    function stopAnimation() {
      if (frame) win.cancelAnimationFrame(frame);
      frame = 0;
    }

    function scheduleCharacters() {
      if (reducedMotion.matches || win.innerWidth <= 820) return;
      const characters = Array.from(doc.querySelectorAll("[data-character]"));
      if (!characters.length) return;
      const show = () => {
        if (!visible) return;
        const character = characters[Math.floor(random() * characters.length)];
        character.classList.add("is-active");
        win.setTimeout(() => character.classList.remove("is-active"), 9000 + Math.round(random() * 5500));
        win.setTimeout(show, 20000 + Math.round(random() * 25000));
      };
      win.setTimeout(show, 3500 + Math.round(random() * 5000));
    }

    function fitMetricValues() {
      // forest-hall.css sizes every statistic from the longest value, so none leaves its cell.
      const metrics = doc.querySelector(".ab-metrics");
      if (!metrics?.style?.setProperty) return;
      const longest = Math.max(1, ...Array.from(metrics.querySelectorAll("output, strong"), (value) => [...value.textContent.trim()].length));
      metrics.style.setProperty("--ab-metric-chars", String(longest));
    }

    function applyMetricState(snapshot) {
      const formatter = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
      doc.querySelector("[data-market-volume]").textContent = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(snapshot.payout);
      doc.querySelector("[data-live-bounties]").textContent = snapshot.live === null ? (snapshot.availability.now && !snapshot.availability.unavailable ? formatter.format(snapshot.availability.now) + "+" : "—") : formatter.format(snapshot.live);
      doc.querySelector("[data-completed-bounties]").textContent = formatter.format(snapshot.completed);
      const counts = snapshot.availability;
      doc.querySelector("[data-live-weekly]").textContent = snapshot.live === null && !snapshot.listed ? "" : `${win.CompetitionInventory.breakdown(counts)}${counts.unavailable ? ` confirmed open; timing unavailable for ${counts.unavailable}` : ""}`;
      doc.querySelector("[data-completed-weekly]").textContent = `+${formatter.format(snapshot.completedThisWeek)} settled in the last 7 days`;
      const status = doc.querySelector("[data-market-status]");
      const notice = metricNotice(snapshot);
      status.textContent = notice.text;
      status.hidden = notice.hidden;
      status.dataset.state = notice.state;
      fitMetricValues();
    }

    function applyUnavailableState(message = "Marketplace evidence is temporarily unavailable.") {
      ["[data-market-volume]", "[data-live-bounties]", "[data-completed-bounties]"].forEach((selector) => {
        doc.querySelector(selector).textContent = "—";
      });
      doc.querySelector("[data-live-weekly]").textContent = "Availability unknown right now";
      doc.querySelector("[data-completed-weekly]").textContent = "Canonical settlement history unavailable";
      const status = doc.querySelector("[data-market-status]");
      status.textContent = message;
      status.hidden = false;
      status.dataset.state = "unavailable";
      fitMetricValues();
    }

    async function requestJson(url) {
      const response = await win.fetch(url, { cache: "no-store", headers: { accept: "application/json", "cache-control": "no-cache" } });
      if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
      return response.json();
    }

    async function refreshMetrics() {
      try {
        const protocol = await requestJson("protocol.json");
        const apiBase = String(protocol?.api_base_url || "").replace(/\/$/, "");
        if (!/^https:\/\//.test(apiBase)) throw new Error("API discovery is unavailable");
        const [platform, inventory] = await Promise.all([
          requestJson(`${apiBase}/v1/metrics/platform?period=lifetime`),
          win.CompetitionInventory.load(win),
        ]);
        applyMetricState(marketSnapshot(platform, inventory.payload, Date.now(), inventory));
      } catch (error) {
        applyUnavailableState();
      }
    }

    function restartMetricsTimer() {
      win.clearInterval(metricsTimer);
      metricsTimer = win.setInterval(refreshMetrics, 60000);
    }

    function setupAuthDialog() {
      const dialog = doc.querySelector("[data-auth-dialog]");
      const openButton = doc.querySelector("[data-auth-open]");
      if (!dialog || !openButton || typeof dialog.showModal !== "function") return;
      workspaceAccountReturn(win, "remember");
      const closeButton = dialog.querySelector("[data-auth-close]");
      const form = dialog.querySelector("[data-auth-form]");
      const accountDashboard = dialog.querySelector("[data-account-dashboard]");
      const onboardingHost = dialog.querySelector("[data-account-onboarding]");
      const accountInbox = dialog.querySelector("[data-account-inbox]");
      const sessionAvatar = dialog.querySelector("[data-auth-avatar]");
      const sessionAvatarFallback = dialog.querySelector("[data-auth-avatar-fallback]");
      const sessionName = dialog.querySelector("[data-auth-name]");
      const sessionEmail = dialog.querySelector("[data-auth-email]");
      const sessionProvider = dialog.querySelector("[data-auth-provider-name]");
      const logoutButton = dialog.querySelector("[data-auth-logout]");
      const accountStats = dialog.querySelector("[data-account-stats]");
      const accountParticipating = dialog.querySelector("[data-account-participating]");
      const accountCompletedPosts = dialog.querySelector("[data-account-completed-posts]");
      const accountEarned = dialog.querySelector("[data-account-earned]");
      const accountSpent = dialog.querySelector("[data-account-spent]");
      const accountRank = dialog.querySelector("[data-account-rank]");
      const accountParticipatingCount = dialog.querySelector("[data-account-participating-count]");
      const accountCompletedCount = dialog.querySelector("[data-account-completed-count]");
      const accountParticipatingList = dialog.querySelector("[data-account-participating-list]");
      const accountCompletedList = dialog.querySelector("[data-account-completed-list]");
      const accountEvidence = dialog.querySelector("[data-account-evidence]");
      const walletLinkButton = dialog.querySelector("[data-wallet-link]");
      const walletList = dialog.querySelector("[data-wallet-list]");
      const walletCount = dialog.querySelector("[data-wallet-count]");
      const walletStatus = dialog.querySelector("[data-wallet-status]");
      const setupSteps = dialog.querySelector("[data-account-setup-steps]");
      const setupNote = dialog.querySelector("[data-account-setup-note]");
      const setupRetry = dialog.querySelector("[data-account-setup-retry]");
      const reviewEmailSettings = dialog.querySelector("[data-review-email-settings]");
      // Linked wallets, Bounty emails and Settings collapse. Each viewer's choice is remembered
      // on this device; outside the ordinary account view (setup, errors) everything stays open.
      const SECTIONS_KEY = "agent-bounties.account-sections.v1";
      const accountSections = [...dialog.querySelectorAll("[data-account-section]")];
      const savedSections = () => { try { return JSON.parse(win.localStorage.getItem(SECTIONS_KEY) || "{}") || {}; } catch (_error) { return {}; } };
      // Wallet linking reports progress, errors and its "Finish linking" recovery inside Linked
      // wallets, including when it starts from Bounty emails, so that section opens while it matters.
      const walletsSection = dialog.querySelector('[data-account-section="wallets"]');
      const walletsNeedAttention = () => Boolean(dialog.querySelector("[data-wallet-status]")?.textContent.trim() || dialog.querySelector("[data-wallet-finish]"));
      const revealWallets = () => { if (walletsSection) walletsSection.open = true; };
      const applySections = () => {
        const saved = savedSections(), account = dialog.dataset.view === "account";
        for (const section of accountSections) section.open = !account || saved[section.dataset.accountSection] === true || (section === walletsSection && walletsNeedAttention());
      };
      for (const section of accountSections) {
        section.querySelector("summary")?.addEventListener("click", () => win.setTimeout(() => {
          if (dialog.dataset.view !== "account") return;
          const saved = savedSections(); saved[section.dataset.accountSection] = section.open;
          try { win.localStorage.setItem(SECTIONS_KEY, JSON.stringify(saved)); } catch (_error) { /* Storage is optional. */ }
        }, 0));
      }
      const reviewEmailEnabled = dialog.querySelector("[data-review-email-enabled]");
      const reviewEmailAddress = dialog.querySelector("[data-review-email-address]");
      const reviewEmailStatus = dialog.querySelector("[data-review-email-status]");
      const reviewEmailSignin = dialog.querySelector("[data-review-email-signin]");
      const reviewEmailWallet = dialog.querySelector("[data-review-email-wallet]");
      const reviewEmailRetry = dialog.querySelector("[data-review-email-retry]");
      const accountActivity = dialog.querySelector(".account-activity");
      const heading = dialog.querySelector("#auth-title");
      const description = dialog.querySelector("#auth-description");
      let accountMode = "signup";
      const modeToggle = dialog.querySelector("[data-auth-mode-toggle]");
      const switchLabel = dialog.querySelector("[data-auth-switch-label]");
      const status = dialog.querySelector("[data-auth-status]");
      const sessionRetry = doc.createElement("button");
      sessionRetry.type = "button";
      sessionRetry.className = "account-setup-retry";
      sessionRetry.textContent = "Retry sign-in";
      sessionRetry.setAttribute("data-auth-session-retry", "");
      sessionRetry.hidden = true;
      status?.after(sessionRetry);
      const providerButtons = Array.from(dialog.querySelectorAll("[data-auth-provider]"));
      let authServerReady = false;
      let sessionFailed = false;
      let pendingSession = null;
      const unavailableMessage = "Sign-in is temporarily unavailable. Try again in a moment. You do not need to create another account.";
      let providerAvailability = {};
      let currentUser = null;
      let onboardingRequired = false;
      let accountLoadId = 0;
      let verifiedWallets = [];
      let embeddedAddress = null;
      let accountStatus = "checking";
      const connectedAddresses = new Set();
      const selectedProviders = new Map();
      const pushEnable=dialog.querySelector("[data-push-enable]");
      const pushDisable=dialog.querySelector("[data-push-disable]");
      const pushTest=dialog.querySelector("[data-push-test]");
      const pushStatus=dialog.querySelector("[data-push-status]");
      const push=win.AgentBountiesCreatorPush?.create(win,authApiPath("/push-notifications",win.location),(state)=>{
        if(pushEnable){pushEnable.disabled=state.busy||!state.supported||!state.configured||state.enabled;pushEnable.hidden=state.enabled;}
        if(pushDisable){pushDisable.hidden=!state.enabled;pushDisable.disabled=state.busy;}
        if(pushTest){pushTest.hidden=!state.enabled;pushTest.disabled=state.busy||!state.configured;}
        if(pushStatus&&state.message)pushStatus.textContent=state.message;
      });
      pushEnable?.addEventListener("click",()=>push?.enable());
      pushDisable?.addEventListener("click",()=>push?.disable());
      pushTest?.addEventListener("click",()=>push?.test());
      const reviewEmails = createReviewNotificationController(win, ({ payload, loading, error }) => {
        const view = reviewNotificationView(payload, currentUser?.provider);
        reviewEmailSettings?.setAttribute("aria-busy", String(loading));
        if (reviewEmailEnabled) { reviewEmailEnabled.checked = view.checked; reviewEmailEnabled.disabled = loading || view.disabled; }
        if (reviewEmailAddress) reviewEmailAddress.textContent = view.address;
        if (reviewEmailStatus) reviewEmailStatus.textContent = loading ? "Checking review email settings…"
          : error ? "We couldn’t check your email settings. Try again." : view.message;
        if (reviewEmailSignin) { reviewEmailSignin.hidden = loading || !view.confirmEmail; reviewEmailSignin.textContent = `Confirm email with ${AUTH_PROVIDER_LABELS[currentUser?.provider] || "your provider"}`; }
        if (reviewEmailWallet) reviewEmailWallet.hidden = loading || !view.linkWallet;
        if (reviewEmailRetry) reviewEmailRetry.hidden = !error;
      });
      reviewEmailEnabled?.addEventListener("change", () => reviewEmails.save(reviewEmailEnabled.checked));
      reviewEmailRetry?.addEventListener("click", () => reviewEmails.load());
      reviewEmailWallet?.addEventListener("click", () => walletLinkButton?.click());
      reviewEmailSignin?.addEventListener("click", () => {
        if (!["google", "github"].includes(currentUser?.provider)) return;
        const path = authProviderPath(currentUser.provider, win.location);
        if (path && providerAvailability[currentUser.provider]) win.location.assign(path);
      });
      const returnButton = doc.createElement("button");
      returnButton.type = "button";
      returnButton.className = "wallet-remove";
      returnButton.textContent = "Return to project";
      returnButton.hidden = !postingAuth?.pending(win);
      returnButton.addEventListener("click", () => {
        if (onboardingRequired) return;
        const target = postingAuth?.pending(win);
        if (target) win.location.assign(target);
      });
      accountDashboard?.prepend(returnButton);

      let leavingForWorkspace = false;
      const workspaceReturn = doc.createElement("div");
      workspaceReturn.hidden = true;
      const workspaceNote = doc.createElement("p");
      workspaceNote.className = "account-setup-note";
      workspaceNote.setAttribute("role", "status");
      const workspaceButton = doc.createElement("button");
      workspaceButton.type = "button";
      workspaceButton.className = "account-setup-retry";
      workspaceButton.textContent = "Continue to Workspace";
      workspaceReturn.append(workspaceNote, workspaceButton);
      accountDashboard?.prepend(workspaceReturn);
      // A fresh account may return to a selected test project without a wallet.
      const returnToWorkspace = (manual = false) => {
        if (leavingForWorkspace) return true;
        if (!currentUser || onboardingRequired || accountStatus !== "ready") return false;
        const pending = workspaceAccountReturn(win, "pending");
        if (!pending) return false;
        if (!verifiedWallets.length && workspaceReturnNeedsWallet(pending.target, win.location.origin)) return false;
        if (pending.bounced && !manual) {
          workspaceNote.textContent = "Your account is ready, but the Workspace sent you back here. Select Continue to Workspace to try again.";
          return false;
        }
        workspaceNote.textContent = "Your account is ready. Returning to the Workspace…";
        leavingForWorkspace = Boolean(workspaceAccountReturn(win, "complete", { manual }));
        return leavingForWorkspace;
      };
      workspaceButton.addEventListener("click", () => returnToWorkspace(true));

      const returnToPreparedPost = (details = {}) => {
        if (leavingForWorkspace) return true;
        if (!currentUser || onboardingRequired || accountStatus !== "ready" || !postingAuth?.pending(win) || win.location.hash === "#account") return false;
        setStatus("Your account is ready. Returning to the prepared project…");
        return postingAuth.complete(win, details);
      };

      const setStatus = (message) => {
        if (status) status.textContent = message;
      };
      const setWalletStatus = (message) => {
        if (walletStatus) walletStatus.textContent = message;
        if (message) revealWallets();
      };
      const showDialog = () => {
        if (!dialog.open) dialog.showModal();
        openButton.setAttribute("aria-expanded", "true");
      };
      const closeDialog = () => {
        if (dialog.open) dialog.close();
      };
      // Closing the dialog cancels the Workspace onboarding, so a later visit is not redirected.
      dialog.addEventListener("close", () => { if (!leavingForWorkspace) workspaceAccountReturn(win, "clear"); });

      const renderSetup = (state) => {
        accountStatus = state;
        const ready = Boolean(currentUser && state === "ready");
        const previousView = dialog.dataset.view;
        dialog.dataset.view = currentUser ? ready ? "account" : "setup" : accountMode;
        if (previousView !== dialog.dataset.view) applySections();
        dialog.dataset.accountStatus = currentUser ? state : "signed_out";
        // Solving needs a verified wallet; posting does not. Wallet-derived stats
        // and settlement history stay hidden until one is linked.
        const solverReady = ready && verifiedWallets.length > 0;
        dialog.dataset.solverStatus = !currentUser ? "signed_out" : !ready ? state : solverReady ? "ready" : "wallet_required";
        if (heading) heading.textContent = currentUser ? ready ? "Your activity" : state === "checking" ? "Checking your account" : "We couldn’t confirm your account" : accountMode === "signup" ? "Create an account" : "Sign in";
        if (description) description.textContent = currentUser
          ? ready ? "Your projects and payments, all in one place."
            : state === "checking" ? "One moment while we confirm your account."
              : "We couldn’t confirm your account. Check again to continue."
          : accountMode === "signup" ? "Choose a provider to get started." : "Welcome back. Choose your provider.";
        openButton.textContent = currentUser ? "Account" : "Create an account";
        if (modeToggle) modeToggle.textContent = accountMode === "signup" ? "Sign in" : "Create an account";
        if (switchLabel) switchLabel.textContent = accountMode === "signup" ? "Already have an account?" : "New to Agentizable.ai?";
        if (returnButton) returnButton.hidden = !postingAuth?.pending(win);
        const workspacePending = workspaceAccountReturn(win, "pending");
        workspaceReturn.hidden = !ready || !workspacePending;
        const workspaceWalletMissing = !verifiedWallets.length
          && workspaceReturnNeedsWallet(workspacePending?.target, win.location.origin);
        if (!workspaceReturn.hidden && workspaceWalletMissing) {
          workspaceNote.textContent = "Link a wallet below to enter this project. A selected test project can be opened without a wallet. Posting and paying by card need no wallet.";
        }
        workspaceButton.hidden = workspaceWalletMissing;
        if (setupSteps) {
          setupSteps.hidden = ready;
          setupSteps.querySelector("[data-setup-signin]")?.toggleAttribute("data-complete", Boolean(currentUser));
          setupSteps.querySelector("[data-setup-signin]")?.setAttribute("aria-current", currentUser ? "false" : "step");
          setupSteps.querySelector("[data-setup-wallet]")?.setAttribute("aria-current", currentUser ? "step" : "false");
        }
        [accountStats, accountActivity, accountEvidence].forEach(node => { if (node) node.hidden = !solverReady; });
        if (setupNote) {
          setupNote.hidden = ready;
          setupNote.textContent = state === "checking" ? "Checking your account setup…"
            : "We couldn’t check your account. Your setup is saved. Check again to continue.";
        }
        if (setupRetry) setupRetry.hidden = state !== "unavailable";
        if (walletLinkButton) walletLinkButton.hidden = state === "checking" || state === "unavailable";
        if (currentUser && onboardingRequired) {
          dialog.dataset.view = "onboarding";
          if (heading) heading.textContent = "Welcome to Agentizable";
          if (description) description.textContent = "A few questions to help you get started.";
          if (accountDashboard) accountDashboard.hidden = true;
          if (form) form.hidden = true;
          if (setupSteps) setupSteps.hidden = true;
          if (onboardingHost) onboardingHost.hidden = false;
        }
      };

      const replaceActivityList = (list, items, emptyMessage) => {
        if (!list) return;
        list.replaceChildren();
        if (!items.length) {
          const empty = doc.createElement("li");
          empty.className = "account-empty";
          empty.textContent = emptyMessage;
          list.append(empty);
          return;
        }
        items.forEach((item) => {
          const row = doc.createElement("li");
          const title = doc.createElement("strong");
          const itemStatus = doc.createElement("span");
          title.textContent = item.title;
          itemStatus.textContent = item.status;
          row.append(title, itemStatus);
          list.append(row);
        });
      };

      const renderWallets = (wallets, loading = false) => {
        if (!walletList) return;
        if (!loading) verifiedWallets = wallets;
        if (walletCount) walletCount.textContent = wallets.length ? `(${wallets.length})` : "";
        const unverifiedEmbedded = embeddedAddress && !wallets.some((wallet) => wallet.address === embeddedAddress);
        walletList.replaceChildren();
        if (loading && !wallets.length && !unverifiedEmbedded) {
          const item = doc.createElement("li");
          item.className = "wallet-empty";
          item.textContent = "Checking verified wallets…";
          walletList.append(item);
        } else if (!wallets.length && !unverifiedEmbedded) {
          const item = doc.createElement("li");
          item.className = "wallet-empty";
          item.textContent = "No wallet linked. You only need one to work on projects and receive payouts.";
          walletList.append(item);
        } else {
          wallets.forEach((wallet) => {
            const item = doc.createElement("li");
            const address = doc.createElement("code");
            const verified = doc.createElement("span");
            const remove = doc.createElement("button");
            address.textContent = wallet.label;
            address.title = wallet.address;
            verified.className = "wallet-verified";
            const connected = connectedAddresses.has(wallet.address);
            const providerId = wallet.providerId || selectedProviders.get(wallet.address);
            const providerLabel = ({ "coinbase-embedded": "Coinbase embedded wallet", metamask: "MetaMask", "coinbase-wallet": "Base App / Coinbase Wallet", walletconnect: "Phone wallet", "trust-wallet": "Trust Wallet", injected: "Browser wallet" })[providerId] || "Provider not recorded";
            verified.textContent = `Verified ownership · ${connected ? "Connected for this session" : "Signing session not connected"}`;
            remove.className = "wallet-remove";
            remove.type = "button";
            remove.dataset.walletUnlink = wallet.address;
            remove.textContent = "Remove";
            remove.setAttribute("aria-label", `Remove linked wallet ${wallet.label}`);
            item.append(address, verified, remove);
            const metadata = doc.createElement("small");
            const timestamp = Date.parse(wallet.verifiedAt || wallet.linkedAt);
            metadata.textContent = `${providerLabel}${providerId ? " (selected provider)" : ""}${wallet.chainIds.includes(8453) ? " · Base ownership link" : ""}${Number.isFinite(timestamp) ? ` · Verified ${new Date(timestamp).toLocaleString()}` : ""} · Network and funding readiness checked when posting.`;
            item.append(metadata);
            const use = doc.createElement("button");
            use.type = "button";
            use.className = "wallet-remove";
            use.dataset.walletUse = wallet.address;
            use.dataset.walletProvider = providerId || "";
            use.textContent = providerId === "coinbase-embedded" ? "Restore Coinbase signing session" : "Use this wallet";
            item.append(use);
            if (wallet.address === embeddedAddress) {
              const access = doc.createElement("button");
              access.type = "button";
              access.className = "wallet-remove";
              access.dataset.walletAccess = "true";
              access.textContent = "Recovery settings";
              item.append(access);
            }
            walletList.append(item);
          });
        }
        if (unverifiedEmbedded) {
          const item = doc.createElement("li");
          const address = doc.createElement("code");
          address.textContent = shortWalletAddress(embeddedAddress);
          address.title = embeddedAddress;
          const state = doc.createElement("span");
          state.className = "wallet-pending";
          state.textContent = "Ready to verify";
          const finish = doc.createElement("button");
          finish.type = "button";
          finish.className = "wallet-remove";
          finish.dataset.walletFinish = "true";
          finish.textContent = "Finish linking";
          finish.disabled = Boolean(walletLinkButton?.disabled);
          item.append(address, state, finish);
          walletList.append(item);
          revealWallets();
        }
        if (walletLinkButton) walletLinkButton.textContent = wallets.length || unverifiedEmbedded ? "Link another" : "Link wallet";
      };

      const relativeTime = (iso) => {
        const minutes = Math.round((Date.parse(iso) - Date.now()) / 60000);
        const format = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
        if (Math.abs(minutes) < 60) return format.format(minutes, "minute");
        if (Math.abs(minutes) < 1440) return format.format(Math.round(minutes / 60), "hour");
        return format.format(Math.round(minutes / 1440), "day");
      };
      const forgetLocalDraft = (operationId) => {
        // This tab's copy of the deleted draft (its brief and approval) goes too. A wallet
        // journal is never touched: drafts with any wallet step cannot be deleted.
        try {
          const local = JSON.parse(win.sessionStorage.getItem("agent-bounties.guided-journey.v1") || "null");
          if (String(local?.id || "").toLowerCase() === operationId) {
            win.sessionStorage.removeItem("agent-bounties.guided-journey.v1");
            win.sessionStorage.removeItem("agent-bounties.posting-approval.v1");
          }
        } catch (_) { /* Storage can be unavailable; the server copy is already gone. */ }
      };
      const deleteDraft = async (payload, item, row, status) => {
        const requestId = accountLoadId;
        status.textContent = "Deleting…";
        try {
          const response = await win.fetch(authApiPath(`/posting-drafts/${item.operationId}/delete`, win.location), {
            method: "POST", credentials: "include", cache: "no-store",
            headers: { Accept: "application/json", "content-type": "application/json" },
            body: JSON.stringify({ expected_revision: item.revision }),
          });
          const result = await response.json().catch(() => null);
          if (requestId !== accountLoadId || !currentUser) return;
          if (!response.ok) {
            status.textContent = result?.error === "draft_has_wallet_activity" ? "This draft has a recorded wallet step, so it is kept. Open it to check its status."
              : result?.error === "revision_conflict" ? "This draft changed on another device. Close and reopen your activity, then try again."
                : "Couldn’t delete this draft. Try again.";
            row.querySelector("[data-draft-delete]")?.removeAttribute("hidden");
            return;
          }
          forgetLocalDraft(item.operationId);
          renderAccountInbox({ ...payload, saved_drafts: { ...payload.saved_drafts, items: (payload.saved_drafts?.items || []).filter(entry => entry?.id !== item.id) } });
          if (accountInboxStatus) accountInboxStatus.textContent = `Deleted “${item.title}”.`;
        } catch (_) {
          if (requestId === accountLoadId) { status.textContent = "Couldn’t delete this draft. Try again."; row.querySelector("[data-draft-delete]")?.removeAttribute("hidden"); }
        }
      };
      const accountInboxStatus = accountInbox && (() => { const output = doc.createElement("p"); output.className = "account-inbox-status"; output.setAttribute("role", "status"); return output; })();
      // Check visible drafts only. A row or stale inbox status cannot authorize a wallet call.
      let recoveryObserver, recoveryReader;
      const showCreatorRecovery = async (row, draft, wallets, requestId) => {
        try {
          if (!win.AgentBountiesEvm) await import("./evm.js");
          await import("./bounty-recovery.js?v=5");
          const core = win.AgentBountiesRecovery;
          recoveryReader ||= core.create({ rpc: core.createRpc() });
          const result = await recoveryReader.creatorRecovery(draft.contract, draft.bountyId, wallets);
          if (!result || !row.isConnected || requestId !== accountLoadId || !currentUser) return;
          const url = new URL("/recover-bounty.html", win.location.origin);
          url.searchParams.set("network", "base-mainnet");
          url.searchParams.set("bountyContract", result.contract);
          url.searchParams.set("bountyId", result.bountyId);
          const link = doc.createElement("a"), note = doc.createElement("small");
          const es = doc.documentElement.lang === "es";
          link.className = "ab-button ab-button--compact";
          link.href = url.href;
          link.textContent = result.cancelled ? (es ? "Continuar con el reembolso" : "Continue refund")
            : (es ? "Cancelar proyecto y obtener reembolso" : "Cancel project and get refund");
          const amount = core.usdc(result.estimate);
          note.textContent = es ? `Reembolso estimado de ${amount} USDC. El importe será definitivo cuando Base confirme el retiro. El gas se cobra aparte.`
            : `Estimated refund of ${amount} USDC. The amount is final only after Base confirms the withdrawal. Gas is separate.`;
          row.append(note, link);
        } catch (_) { /* Missing or stale Base evidence leaves the original draft accessible. */ }
      };
      const renderAccountInbox = (payload) => {
        if (!accountInbox) return;
        const view = accountInboxView(payload, win.location.origin);
        recoveryObserver?.disconnect();
        const wallets = (Array.isArray(payload?.wallets) ? payload.wallets : []).slice(0, 8)
          .map(w => String(w?.address || "").toLowerCase()).filter(a => /^0x[0-9a-f]{40}$/.test(a));
        const candidates = new WeakMap(), requestId = accountLoadId;
        recoveryObserver = wallets.length && win.IntersectionObserver ? new win.IntersectionObserver((entries, observer) => {
          for (const entry of entries) {
            if (!entry.isIntersecting || !entry.target.isConnected || requestId !== accountLoadId) continue;
            observer.unobserve(entry.target);
            void showCreatorRecovery(entry.target, candidates.get(entry.target), wallets, requestId);
          }
        }) : null;
        accountInbox.replaceChildren(accountInboxStatus);
        accountInboxStatus.textContent = "";
        if (view.message) { const note = doc.createElement("p"); note.className = "account-evidence"; note.textContent = view.message; accountInbox.append(note); }
        for (const group of view.groups) {
          if (!group.items.length) continue;
          const past = ["paid", "completed"].includes(group.id), needsAction = group.id === "needs_action";
          const section = doc.createElement(past || needsAction ? "details" : "section"), title = doc.createElement(past ? "summary" : "h4"), list = doc.createElement("ul");
          section.className = "account-inbox-group"; section.dataset.group = group.id;
          title.textContent = `${group.label} (${group.items.length})`;
          if (needsAction) { const summary = doc.createElement("summary"); summary.append(title); section.open = true; section.append(summary, list); }
          else section.append(title, list);
          group.items.forEach((item, index) => {
            const row = doc.createElement("li"), head = doc.createElement("div"), link = doc.createElement("a"), status = doc.createElement("span"), action = doc.createElement("p"), timing = doc.createElement("small");
            head.className = "account-inbox-row-head"; status.className = "account-inbox-chip";
            link.href = item.href; link.textContent = item.title; status.textContent = item.status;
            action.textContent = `Next: ${item.nextAction}`;
            timing.textContent = [item.deadline ? `Deadline ${new Date(item.deadline).toLocaleString(globalThis.AgentBountiesI18n?.locale?.())}` : "", item.updatedAt ? `Updated ${relativeTime(item.updatedAt)}` : ""].filter(Boolean).join(" · ");
            // Place the confirmed deletion control in the row header.
            head.append(link); if (!item.deletable) head.append(status); row.append(head, action);
            if (timing.textContent) row.append(timing);
            if (item.deletable) {
              const tools = doc.createElement("div"), remove = doc.createElement("button"), confirm = doc.createElement("div"), question = doc.createElement("span"), yes = doc.createElement("button"), keep = doc.createElement("button"), feedback = doc.createElement("small");
              tools.className = "account-inbox-tools"; confirm.className = "account-inbox-confirm"; confirm.hidden = true;
              remove.type = yes.type = keep.type = "button"; remove.dataset.draftDelete = ""; yes.dataset.draftDeleteConfirm = "";
              remove.className = yes.className = "ab-button ab-button--compact ab-button--danger"; keep.className = "ab-button ab-button--compact";
              remove.textContent = "Delete"; remove.setAttribute("aria-label", `Delete draft “${item.title}”`);
              question.textContent = "Delete this draft? This can’t be undone."; yes.textContent = "Delete draft"; keep.textContent = "Keep";
              feedback.setAttribute("role", "status");
              remove.addEventListener("click", () => { remove.hidden = true; confirm.hidden = false; keep.focus(); });
              keep.addEventListener("click", () => { confirm.hidden = true; remove.hidden = false; remove.focus(); });
              yes.addEventListener("click", () => { confirm.hidden = true; void deleteDraft(payload, item, row, feedback); });
              confirm.append(question, yes, keep); head.append(remove); tools.append(confirm, feedback); row.append(tools);
            }
            if (item.recovery && recoveryObserver) {
              candidates.set(row, item.recovery);
              recoveryObserver.observe(row);
            }
            if (index >= 3) row.hidden = true;
            list.append(row);
          });
          if (group.items.length > 3) {
            const more = doc.createElement("button"); more.type = "button"; more.className = "account-inbox-more ab-button ab-button--compact";
            more.textContent = `Show all (${group.items.length})`;
            more.addEventListener("click", () => { for (const row of list.children) row.hidden = false; more.remove(); });
            section.append(more);
          }
          accountInbox.append(section);
        }
        if (!view.groups.some(group => group.items.length) && view.draftsAvailable) {
          const empty = doc.createElement("p"); empty.textContent = view.activityAvailable ? "No saved drafts or task activity to show." : "No saved drafts to show. Canonical activity is not available yet."; accountInbox.append(empty);
        }
        if (view.nextDraftOffset !== null) {
          const more = doc.createElement("button"); more.type = "button"; more.textContent = "Load older drafts";
          more.addEventListener("click", async () => {
            const requestId = accountLoadId; more.disabled = true;
            try {
              const response = await win.fetch(authApiPath(`/posting-drafts?offset=${view.nextDraftOffset}`, win.location), { credentials: "include", cache: "no-store", headers: { Accept: "application/json" } });
              if (!response.ok) throw new Error("unavailable");
              const next = await response.json();
              if (requestId !== accountLoadId || !currentUser) return;
              renderAccountInbox({ ...payload, saved_drafts: { ...next, items: [...(payload.saved_drafts?.items || []), ...(next.items || [])] } });
            } catch (_) { if (requestId === accountLoadId) { more.textContent = "Couldn’t load older drafts. Retry"; more.disabled = false; } }
          });
          accountInbox.append(more);
        }
      };

      const renderAccountDashboard = (payload) => {
        if (onboardingRequired) return;
        renderAccountInbox(payload);
        const view = accountDashboardView(payload);
        renderWallets(view.wallets);
        renderSetup(accountSetupStatus(payload, view.wallets));
        if (accountStats) accountStats.setAttribute("aria-busy", "false");
        if (accountParticipating) accountParticipating.textContent = view.participating;
        if (accountCompletedPosts) accountCompletedPosts.textContent = view.completedPosts;
        if (accountEarned) accountEarned.textContent = view.earned;
        if (accountSpent) accountSpent.textContent = view.spent;
        if (accountRank) accountRank.textContent = view.rank;
        if (accountParticipatingCount) accountParticipatingCount.textContent = view.participatingCount;
        if (accountCompletedCount) accountCompletedCount.textContent = view.completedCount;
        replaceActivityList(
          accountParticipatingList,
          view.participatingItems,
          view.available
            ? "You’re not working on any projects right now."
            : view.wallets.length ? "Canonical activity is temporarily unavailable." : "Wallet activity appears here after you link a wallet. Card orders stay on their order page.",
        );
        replaceActivityList(
          accountCompletedList,
          view.completedItems,
          view.available
            ? "None of your posted projects have been completed yet."
            : view.wallets.length ? "Settlement history is temporarily unavailable." : "Wallet settlements appear here after you link a wallet.",
        );
        if (accountEvidence) accountEvidence.textContent = view.message;
      };

      const renderAccountLoading = () => {
        if (accountInbox) { accountInbox.replaceChildren(); accountInbox.textContent = "Loading your saved work…"; }
        if (accountStats) accountStats.setAttribute("aria-busy", "true");
        [accountParticipating, accountCompletedPosts, accountEarned, accountSpent, accountRank]
          .forEach((node) => { if (node) node.textContent = "—"; });
        if (accountParticipatingCount) accountParticipatingCount.textContent = "— active";
        if (accountCompletedCount) accountCompletedCount.textContent = "— settled";
        replaceActivityList(accountParticipatingList, [], "Checking marketplace activity…");
        replaceActivityList(accountCompletedList, [], "Checking settlement evidence…");
        renderWallets(verifiedWallets, true);
        if (accountEvidence) accountEvidence.textContent = "Verifying marketplace activity…";
      };

      const renderProviderAvailability = () => {
        dialog.querySelector(".auth-providers")?.setAttribute("aria-label", accountMode === "signup" ? "Sign up options" : "Sign in options");
        providerButtons.forEach((button) => {
          const key = String(button.dataset.authProvider || "").toLowerCase();
          const label = AUTH_PROVIDER_LABELS[key] || "Provider";
          const configured = Boolean(authServerReady && providerAvailability[key]);
          button.setAttribute("aria-disabled", String(!configured));
          const actionLabel = `${accountMode === "signup" ? "Sign up" : "Sign in"} with ${label}`;
          button.setAttribute("aria-label", actionLabel);
          const text = button.querySelector("[data-auth-provider-label]");
          if (text) text.textContent = actionLabel;
          button.title = configured
            ? `${accountMode === "signup" ? "Sign up" : "Sign in"} with ${label}`
            : `${label} sign-in is not available right now`;
        });
      };

      const renderSession = (payload) => {
        providerAvailability = payload?.providers || providerAvailability;
        const user = payload?.authenticated ? payload.user : null;
        if (currentUser?.id !== user?.id) {
          verifiedWallets = [];
          embeddedAddress = null;
          connectedAddresses.clear();
          selectedProviders.clear();
        }
        currentUser = user;
        onboardingRequired = Boolean(user && payload.onboarding_required === true);
        if (onboardingHost) onboardingHost.hidden = !onboardingRequired;
        if (!onboardingRequired) onboardingWidget?.reset();
        reviewEmails.setAccount(user?.id || null);
        push?.setAccount(user?.id || null);
        win.dispatchEvent(new win.CustomEvent("agentbounties:account-session", { detail: { authenticated: Boolean(user), user } }));
        if (form) form.hidden = Boolean(user);
        if (accountDashboard) accountDashboard.hidden = !user || onboardingRequired;
        renderSetup("checking");
        openButton.title = user?.name ? `Signed in as ${user.name}` : "Create an account";
        if (!user) {
          accountInbox?.replaceChildren();
          accountLoadId += 1;
          embeddedAddress = null;
          renderWallets([]);
          setWalletStatus("");
          renderProviderAvailability();
          return;
        }
        if (onboardingRequired) {
          accountLoadId += 1;
          showDialog();
          if (onboardingWidget) onboardingWidget.begin(user.id);
          else if (onboardingHost) onboardingHost.textContent = "Profile setup is temporarily unavailable. Reload this page to try again.";
          return;
        }
        renderAccountLoading();
        if (sessionName) sessionName.textContent = user.name || "Signed in";
        if (sessionEmail) {
          sessionEmail.textContent = user.email || "Email not shared";
          sessionEmail.hidden = false;
        }
        if (sessionProvider) {
          const label = AUTH_PROVIDER_LABELS[user.provider] || user.provider || "OAuth";
          sessionProvider.textContent = `Connected with ${label}`;
        }
        if (sessionAvatar) {
          const avatar = String(user.avatar || "");
          const safeAvatar = /^https:\/\//i.test(avatar);
          sessionAvatar.hidden = !safeAvatar;
          if (safeAvatar) sessionAvatar.src = avatar;
          else sessionAvatar.removeAttribute("src");
        }
        if (sessionAvatarFallback) {
          const initials = String(user.name || user.email || "A")
            .split(/\s+/)
            .filter(Boolean)
            .slice(0, 2)
            .map((part) => part[0])
            .join("")
            .toUpperCase();
          sessionAvatarFallback.textContent = initials || "A";
        }
        renderProviderAvailability();
      };

      const postAccountJson = async (path, body) => {
        const response = await win.fetch(authApiPath(path, win.location), {
          method: "POST",
          credentials: "include",
          headers: { Accept: "application/json", "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw { reason: payload.error || `http_${response.status}` };
        return payload;
      };

      const onboardingWidget = onboardingHost && accountOnboarding?.create ? accountOnboarding.create(win, onboardingHost, {
        endpoint: authApiPath("/onboarding", win.location),
        onComplete: async (person) => {
          if (currentUser?.id !== person) throw new Error("Account changed");
          // Do not let an older prepared-post intent supersede this signed OAuth return.
          const explicitReturn = onboardingReturnTarget(win);
          const payload = await recoverSession();
          if (!payload?.authenticated || payload.user?.id !== person || payload.onboarding_required === true) throw new Error("Session not confirmed");
          if (!leavingForWorkspace && !explicitReturn) returnToPreparedPost();
        },
      }) : null;

      const loadAccount = async () => {
        if (!currentUser || onboardingRequired) return null;
        reviewEmails.load();
        push?.load();
        const requestId = ++accountLoadId;
        renderAccountLoading();
        try {
          const response = await win.fetch(authApiPath("/account", win.location), {
            credentials: "include",
            headers: { Accept: "application/json" },
          });
          if (!response.ok) throw new Error(`account ${response.status}`);
          const payload = await response.json();
          if (requestId !== accountLoadId || !currentUser) return null;
          renderAccountDashboard(payload);
          returnToWorkspace();
          if (Array.isArray(payload.wallets) && payload.wallets.length === 0) {
            win.agentBountiesAnalytics?.track("wallet_missing_detected");
          }
          return payload;
        } catch (error) {
          if (requestId === accountLoadId && currentUser) renderAccountDashboard({
            wallets: verifiedWallets,
            account_status: accountStatus === "ready" ? "ready" : "unavailable",
            account_complete: accountStatus === "ready",
            solver_status: accountStatus !== "ready" ? "unavailable" : verifiedWallets.length ? "ready" : "wallet_required",
            solver_ready: accountStatus === "ready" && verifiedWallets.length > 0,
          });
          return null;
        }
      };

      setupRetry?.addEventListener("click", () => loadAccount());

      const loadSession = () => {
        if (pendingSession) return pendingSession;
        sessionRetry.disabled = true;
        setStatus("Checking sign-in options…");
        pendingSession = (async () => {
          try {
            const payload = await fetchAuthSession(win);
            authServerReady = true;
            sessionFailed = false;
            sessionRetry.hidden = true;
            setStatus("");
            renderSession(payload);
            if (payload.authenticated && !onboardingRequired) await loadAccount();
            return payload;
          } catch (error) {
            authServerReady = false;
            sessionFailed = true;
            providerAvailability = {};
            renderProviderAvailability();
            sessionRetry.hidden = false;
            setStatus(unavailableMessage);
            return null;
          } finally {
            sessionRetry.disabled = false;
            pendingSession = null;
          }
        })();
        return pendingSession;
      };
      sessionRetry.addEventListener("click", () => recoverSession());

      // The header link opens the same dialog in sign-in mode and gets focus back on close.
      const headerLogin = doc.querySelector("[data-site-header] [data-account-link]");
      let returnFocus = null;
      headerLogin?.addEventListener("click", (event) => {
        event.preventDefault();
        returnFocus = headerLogin;
        if (!currentUser) win.history?.replaceState?.(null, "", `${win.location.pathname}${win.location.search}#login`);
        openButton.click();
      });
      openButton.addEventListener("click", (event) => {
        event.preventDefault();
        // A person who opened the dialog from the footer gets focus back there; a scripted open
        // (header link, #login/#account) or the return from sign-in falls back to the header link.
        if (!returnFocus && event.isTrusted) returnFocus = openButton;
        if (currentUser && new URLSearchParams(win.location.search).get("postReturn") !== "1") {
          win.history?.replaceState?.(null, "", `${win.location.pathname}${win.location.search}#account`);
        }
        if (!currentUser) { accountMode = win.location.hash === "#login" ? "signin" : "signup"; renderSetup("signed_out"); renderProviderAvailability(); }
        setStatus(sessionFailed ? unavailableMessage : pendingSession ? "Checking sign-in options…" : "");
        setWalletStatus("");
        showDialog();
        if (currentUser) loadAccount();
        win.requestAnimationFrame(() => {
          if (currentUser) closeButton?.focus();
          else providerButtons.find(button => button.getAttribute("aria-disabled") !== "true")?.focus();
        });
      });
      closeButton?.addEventListener("click", closeDialog);
      dialog.addEventListener("close", () => {
        openButton.setAttribute("aria-expanded", "false");
        // Never move the page: after signing in, closing the dialog used to focus the footer link
        // and scroll to the bottom of the home page.
        (returnFocus || headerLogin || openButton).focus({ preventScroll: true });
        returnFocus = null;
        if (["#login", "#account"].includes(win.location.hash)) win.history?.replaceState?.(null, "", `${win.location.pathname}${win.location.search}`);
      });
      dialog.addEventListener("click", (event) => {
        if (event.target !== dialog) return;
        const bounds = dialog.getBoundingClientRect();
        const inside = event.clientX >= bounds.left && event.clientX <= bounds.right
          && event.clientY >= bounds.top && event.clientY <= bounds.bottom;
        if (!inside) closeDialog();
      });
      const linkWallet = async (resuming = false, expectedAddress = null, expectedProvider = null) => {
        if (!currentUser || walletLinkButton.disabled) return;
        const linkingUser = currentUser;
        walletLinkButton.disabled = true;
        revealWallets();
        setWalletStatus("");
        let selection;
        try {
          if (!win.AgentBountiesWalletLink) throw { reason: "wallet_selector_unavailable" };
          if (resuming) {
            expectedAddress = expectedAddress || win.AgentBountiesWalletLink.pendingAddress(linkingUser.id);
            showDialog();
            setWalletStatus("Restoring your wallet after sign-in…");
            const provider = await win.AgentBountiesWalletLink.loadEmbedded();
            const accounts = await provider.request({ method: "eth_accounts" });
            if (!accounts?.length) throw { code: 4001 };
            selection = { provider, accounts, kind: "embedded" };
          } else if (expectedProvider === "coinbase-embedded") {
            setWalletStatus("Restoring your Coinbase embedded wallet. Use its original sign-in method…");
            selection = { provider: await win.AgentBountiesWalletLink.loadEmbedded(), kind: "embedded", label: "Coinbase embedded wallet" };
          } else selection = await win.AgentBountiesWalletLink.select();
          const linkProvider = selection.provider;
          if (currentUser !== linkingUser) throw { code: 4001 };
          if (selection.kind === "embedded") win.AgentBountiesWalletLink.beginPending(linkingUser.id, expectedAddress);
          win.agentBountiesAnalytics?.track("wallet_link_started");
          setWalletStatus("Choose the wallet address you want to link…");
          const accounts = selection.accounts || await linkProvider.request({ method: "eth_requestAccounts" });
          if (currentUser !== linkingUser) throw { code: 4001 };
          const address = String(Array.isArray(accounts) ? accounts[0] : "").trim().toLowerCase();
          if (!/^0x[0-9a-fA-F]{40}$/.test(address)) throw { reason: "invalid_wallet_address" };
          if (expectedAddress && address !== expectedAddress) throw { reason: "wallet_address_mismatch" };
          connectedAddresses.add(address);
          const forgetConnection = (accounts) => {
            if (!Array.isArray(accounts) || !accounts.some(value => String(value).toLowerCase() === address)) {
              connectedAddresses.delete(address);
              if (currentUser === linkingUser) renderWallets(verifiedWallets);
              linkProvider.removeListener?.("accountsChanged", forgetConnection);
              linkProvider.removeListener?.("disconnect", forgetConnection);
            }
          };
          linkProvider.on?.("accountsChanged", forgetConnection);
          linkProvider.on?.("disconnect", forgetConnection);
          const providerId = selection.kind === "embedded" ? "coinbase-embedded" : selection.kind === "phone" ? "walletconnect"
            : selection.provider?.isMetaMask ? "metamask" : selection.provider?.isCoinbaseWallet ? "coinbase-wallet" : "injected";
          selectedProviders.set(address, providerId);
          const walletLabel = selection.kind === "phone" ? "Phone wallet"
            : selection.kind === "embedded" ? "Coinbase embedded wallet" : selection.label || "Wallet";
          setWalletStatus(`${walletLabel} ${shortWalletAddress(address)} connected. Preparing the ownership-only confirmation…`);
          if (selection.kind === "embedded") {
            embeddedAddress = address;
            renderWallets(verifiedWallets);
            showDialog();
            setWalletStatus("Your wallet is ready. Confirm ownership to finish linking it to your account.");
          }
          if (verifiedWallets.some((wallet) => wallet.address === address)) {
            setWalletStatus(`${shortWalletAddress(address)} has verified ownership and is connected for this session. Funding readiness is checked separately when posting.`);
            if (returnToWorkspace(true)) return;
            returnToPreparedPost({ walletKind: selection.kind, address });
            return;
          }
          const challenge = await postAccountJson("/wallet/challenge", { address });
          if (currentUser !== linkingUser) throw { code: 4001 };
          setWalletStatus(`${walletLabel} ${shortWalletAddress(address)} connected. Review the ownership-only message in your wallet; it cannot move funds or approve tokens.`);
          const signature = await linkProvider.request({
            method: "personal_sign",
            params: [utf8Hex(challenge.message), address],
          });
          if (currentUser !== linkingUser) throw { code: 4001 };
          setWalletStatus(`${walletLabel} approval received. Verifying the account link…`);
          const verification = await postAccountJson("/wallet/verify", {
            challenge_id: challenge.challenge_id,
            address,
            signature,
            provider_id: providerId,
          });
          if (currentUser !== linkingUser) throw { code: 4001 };
          const linkedWallets = accountDashboardView(verification).wallets;
          if (verification.linked !== true || solverSetupStatus(verification, linkedWallets) !== "ready"
            || !linkedWallets.some(wallet => wallet.address === address)) {
            throw { reason: "wallet_link_store_unavailable" };
          }
          // The successful verify response is authoritative even if activity refresh fails.
          verifiedWallets = linkedWallets;
          renderWallets(verifiedWallets);
          renderSetup("ready");
          await loadAccount();
          // Linking a wallet is the step the Workspace asked for, so it returns even after a bounce.
          if (currentUser !== linkingUser || returnToWorkspace(true)) return;
          showDialog();
          setWalletStatus(accountStatus === "ready" && verifiedWallets.some(wallet => wallet.address === address)
            ? `${shortWalletAddress(address)} is verified and linked. You can now claim projects and receive payouts.`
            : "Wallet ownership was confirmed. Recheck your account setup to continue.");
          win.agentBountiesAnalytics?.track("wallet_link_confirmed");
          returnToPreparedPost({ walletKind: selection.kind, address });
        } catch (error) {
          if (currentUser === linkingUser) setWalletStatus(embeddedAddress && !verifiedWallets.some((wallet) => wallet.address === embeddedAddress)
            ? `Your wallet is ready, but account linking is not finished. ${walletLinkErrorMessage(error)} Select Finish linking to retry.`
            : walletLinkErrorMessage(error));
        } finally {
          win.AgentBountiesWalletLink?.clearPending();
          walletLinkButton.disabled = false;
          if (currentUser === linkingUser) renderWallets(verifiedWallets);
          if (dialog.open) walletLinkButton.focus();
        }
      };
      walletLinkButton?.addEventListener("click", () => linkWallet());
      win.addEventListener("agent-bounties:phone-wallet-state", (event) => {
        const snapshot = event.detail;
        if (!currentUser || !walletLinkButton?.disabled || !snapshot?.connected || !/^0x[0-9a-fA-F]{40}$/.test(snapshot.address || "")) return;
        setWalletStatus(`Phone wallet ${shortWalletAddress(snapshot.address)} connected. Preparing the ownership-only confirmation…`);
      });
      walletList?.addEventListener("click", async (event) => {
        const use = event.target.closest?.("[data-wallet-use]");
        if (use) { await linkWallet(false, use.dataset.walletUse, use.dataset.walletProvider); return; }
        if (event.target.closest?.("[data-wallet-finish]")) { await linkWallet(true); return; }
        if (event.target.closest?.("[data-wallet-access]")) { await win.AgentBountiesCoinbaseEmbeddedWallet?.manageAccess(); return; }
        const button = event.target.closest?.("[data-wallet-unlink]");
        if (!button || button.disabled || !currentUser) return;
        if (button.dataset.confirming !== "true") {
          button.dataset.confirming = "true";
          button.textContent = "Remove?";
          setWalletStatus(verifiedWallets.length === 1
            ? "Removing your last wallet returns your account to setup. Select Remove? to confirm."
            : "Select Remove? again to unlink this address. No onchain action will occur.");
          win.setTimeout(() => {
            if (!button.isConnected) return;
            button.dataset.confirming = "false";
            button.textContent = "Remove";
          }, 5000);
          return;
        }
        button.disabled = true;
        const unlinkingUser = currentUser;
        try {
          const result = await postAccountJson("/wallet/unlink", { address: button.dataset.walletUnlink });
          if (currentUser !== unlinkingUser) return;
          if (result.unlinked !== true) throw { reason: "wallet_link_store_unavailable" };
          renderAccountDashboard(result);
          if (embeddedAddress === button.dataset.walletUnlink) embeddedAddress = null;
          await loadAccount();
          if (currentUser === unlinkingUser) setWalletStatus(verifiedWallets.length
            ? "Wallet removed from this account."
            : "Wallet removed. You can still post and pay by card. Link a wallet again before you work on projects.");
        } catch (error) {
          if (currentUser === unlinkingUser) setWalletStatus(walletLinkErrorMessage(error));
          button.disabled = false;
        }
      });
      providerButtons.forEach((button) => {
        button.addEventListener("click", () => {
          const key = String(button.dataset.authProvider || "").toLowerCase();
          const label = AUTH_PROVIDER_LABELS[key] || "That provider";
          const path = authProviderPath(key, win.location);
          if (!authServerReady) {
            setStatus("The authentication service is temporarily unavailable.");
            return;
          }
          if (!path || !providerAvailability[key]) {
            setStatus(`${label} sign-in is awaiting its OAuth credentials.`);
            return;
          }
          button.setAttribute("aria-busy", "true");
          setStatus(`Opening ${label} sign-in…`);
          const viaWorkspace = !currentUser && workspaceAccountReturn(win, "handoff");
          win.location.assign(viaWorkspace ? workspaceLoginPath(path) : path);
        });
      });
      logoutButton?.addEventListener("click", async () => {
        logoutButton.disabled = true;
        setStatus("Signing out…");
        try {
          await push?.disable();
          const response = await win.fetch(authApiPath("/logout", win.location), {
            method: "POST",
            credentials: "include",
          });
          if (!response.ok) throw new Error(`logout ${response.status}`);
          renderSession({ authenticated: false, user: null, providers: providerAvailability });
          win.AgentBountiesWalletLink?.clearPending();
          setStatus("Signed out from this session.");
        } catch (error) {
          setStatus("The session could not be signed out. Please try again.");
        } finally {
          logoutButton.disabled = false;
        }
      });
      modeToggle?.addEventListener("click", () => {
        accountMode = accountMode === "signup" ? "signin" : "signup";
        renderSetup("signed_out");
        renderProviderAvailability();
        setStatus(sessionFailed ? unavailableMessage : "");
      });

      renderProviderAvailability();
      // Interior pages use the same real login entry point, without duplicating auth.
      const openLoginHash = () => { if (["#login", "#account"].includes(win.location.hash)) openButton.click(); };
      win.addEventListener("hashchange", openLoginHash);
      openLoginHash();
      const recoverSession = createSessionRecovery(win, {
        loadSession,
        getState: () => ({ currentUser, accountStatus, leavingForWorkspace, onboardingRequired }),
        resumeWallet: () => linkWallet(true),
        returnToPreparedPost, setStatus, showDialog,
      });
      recoverSession();
    }

    function setupBountyLauncher() {
      const dialog = doc.querySelector("[data-bounty-launcher]");
      const openButtons = Array.from(doc.querySelectorAll("[data-bounty-open], [data-footer-post]"));
      let openButton = openButtons[0];
      const postingRequest = parseCompetitionPostingRequest(win.location.search);
      // "Post a project" opens the posting form directly. The "Choose how to start" dialog is kept only
      // for a competition's qualifying bounty, whose prompt binds the verified parent contract.
      if (!postingRequest.requested) {
        const formUrl = new URL("post.html?mode=manual#project", win.location.href).href;
        for (const button of openButtons) {
          for (const name of ["aria-haspopup", "aria-controls", "aria-expanded"]) button.removeAttribute(name);
          button.addEventListener("click", event => { event.preventDefault(); win.location.assign(formUrl); });
        }
        // Older links still point to #post-a-bounty on this page.
        const followPostingHash = () => { if (win.location.hash === "#post-a-bounty") win.location.replace(formUrl); };
        win.addEventListener("hashchange", followPostingHash);
        followPostingHash();
        return;
      }
      if (!dialog || !openButton || typeof dialog.showModal !== "function") return;
      const closeButton = dialog.querySelector("[data-bounty-close]");
      const assistantButtons = Array.from(dialog.querySelectorAll("[data-bounty-assistant]"));
      const promptPreview = dialog.querySelector("[data-bounty-prompt]");
      const status = dialog.querySelector("[data-bounty-launch-status]");
      const customActions = dialog.querySelector("[data-bounty-custom-actions]");
      const copyButton = dialog.querySelector("[data-bounty-copy]");
      const webFallback = dialog.querySelector("[data-bounty-web-fallback]");
      const promptDetails = dialog.querySelector(".bounty-prompt-preview");
      const launcherTitle = dialog.querySelector("#bounty-launcher-title");
      const launcherDescription = dialog.querySelector("#bounty-launcher-description");
      const manualLink = dialog.querySelector("[data-bounty-manual]");
      if (manualLink) manualLink.hidden = postingRequest.requested;
      let launcherPrompt = BOUNTY_POSTING_PROMPT;
      let fallbackProvider = null;
      const reviewDestination = () => win.agentBountiesAnalytics?.handoffUrl?.("https://agentizable.ai/post.html?from=webmcp") || null;
      const currentLauncherPrompt = () => postingPrompt.withReviewUrl(launcherPrompt, reviewDestination());
      let contextReady = !postingRequest.requested;
      let contextStatus = postingRequest.requested ? "Verifying the parent competition and reviewed child-bounty brief…" : "";

      if (promptPreview) promptPreview.textContent = currentLauncherPrompt();

      const setStatus = (message) => {
        if (status) status.textContent = message;
      };
      const resetLauncher = () => {
        fallbackProvider = null;
        assistantButtons.forEach((button) => button.removeAttribute("aria-current"));
        if (customActions) customActions.hidden = true;
        if (webFallback) {
          webFallback.hidden = true;
          webFallback.removeAttribute("href");
        }
        promptDetails?.removeAttribute("open");
        assistantButtons.forEach((button) => { button.disabled = !contextReady; });
        if (copyButton) copyButton.disabled = !contextReady;
        setStatus(contextStatus);
      };
      const showDialog = () => {
        if (!postingRequest.requested) {
          const task = doc.querySelector("#home-task")?.value?.trim();
          launcherPrompt = task ? `${BOUNTY_POSTING_PROMPT}\n\nMy task: ${task}` : BOUNTY_POSTING_PROMPT;
        }
        resetLauncher();
        if (promptPreview) promptPreview.textContent = currentLauncherPrompt();
        if (!dialog.open) dialog.showModal();
        openButton.setAttribute("aria-expanded", "true");
        win.requestAnimationFrame?.(() => (manualLink && !manualLink.hidden ? manualLink : assistantButtons[0])?.focus());
      };
      const closeDialog = () => {
        if (dialog.open) dialog.close();
      };
      const copyPrompt = async () => {
        const prompt = currentLauncherPrompt();
        if (promptPreview) promptPreview.textContent = prompt;
        try {
          await win.navigator.clipboard.writeText(prompt);
          return true;
        } catch (error) {
          const textarea = doc.createElement("textarea");
          textarea.value = prompt;
          textarea.setAttribute("readonly", "");
          textarea.style.position = "fixed";
          textarea.style.opacity = "0";
          doc.body.append(textarea);
          textarea.select();
          const copied = Boolean(doc.execCommand?.("copy"));
          textarea.remove();
          return copied;
        }
      };
      const attemptDesktop = (desktopUrl) => {
        const anchor = doc.createElement("a");
        anchor.href = desktopUrl;
        anchor.hidden = true;
        doc.body.append(anchor);
        anchor.click();
        anchor.remove();
      };

      openButtons.forEach(button => button.addEventListener("click", event => {
        event.preventDefault();
        openButton = button;
        showDialog();
      }));
      closeButton?.addEventListener("click", closeDialog);
      dialog.addEventListener("close", () => {
        openButton.setAttribute("aria-expanded", "false");
        openButton.focus();
        if (win.location.hash === "#post-a-bounty") win.history?.replaceState?.(null, "", `${win.location.pathname}${win.location.search}`);
      });
      dialog.addEventListener("click", (event) => {
        const rect = dialog.getBoundingClientRect();
        const outside = event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom;
        if (outside) closeDialog();
      });
      assistantButtons.forEach((button) => {
        button.addEventListener("click", async () => {
          const key = String(button.dataset.bountyAssistant || "").toLowerCase();
          const links = bountyAssistantLinks(key, launcherPrompt, reviewDestination());
          if (!links) return;
          // Only an installed desktop app can receive a custom scheme; elsewhere it dead-ends.
          const desktopUrl = supportsDesktopHandoff(win.navigator || {}) ? links.desktopUrl : null;
          assistantButtons.forEach((item) => item.removeAttribute("aria-current"));
          button.setAttribute("aria-current", "true");
          if (customActions) customActions.hidden = key !== "custom" && key !== "gpt";
          if (webFallback) webFallback.hidden = true;

          if (key === "custom") {
            const copied = await copyPrompt();
            promptDetails?.setAttribute("open", "");
            setStatus(copied
              ? "Instructions copied. Open your preferred signed-in assistant and paste them into a new chat."
              : "Copy the initialization message above into a new chat with your preferred assistant.");
            return;
          }

          const promptCopy = copyPrompt();
          if (webFallback) {
            fallbackProvider = key;
            webFallback.href = links.webUrl;
            webFallback.textContent = links.webPrefillsPrompt
              ? `Use ${links.label} web instead`
              : `Use ${links.label} web instead — prompt copied`;
            webFallback.hidden = !desktopUrl;
          }
          if (!desktopUrl) {
            if (!links.webPrefillsPrompt) {
              const copied = await promptCopy;
              setStatus(copied
                ? `Opening your signed-in ${links.label} session. The posting instructions are copied and ready to paste.`
                : `Opening ${links.label}. Copy the initialization message above before continuing.`);
            } else {
              setStatus(`Opening ${links.label} in this browser with the posting instructions prefilled…`);
            }
            win.location.assign(links.webUrl);
            return;
          }
          setStatus(desktopHandoffStatus(links));
          attemptDesktop(desktopUrl);
          setStatus(desktopHandoffStatus(links, await promptCopy));
        });
      });
      copyButton?.addEventListener("click", async () => {
        const copied = await copyPrompt();
        setStatus(copied ? "Initialization message copied." : "Select the message above and copy it manually.");
      });
      webFallback?.addEventListener("click", () => {
        const links = bountyAssistantLinks(fallbackProvider, launcherPrompt, reviewDestination());
        if (links?.webUrl) webFallback.href = links.webUrl;
        if (promptPreview) promptPreview.textContent = currentLauncherPrompt();
      });
      const openPostingHash = () => { if (win.location.hash === "#post-a-bounty") win.requestAnimationFrame?.(showDialog); };
      win.addEventListener("hashchange", openPostingHash);
      openPostingHash();
      if (postingRequest.requested) {
        void (async () => {
          if (!postingRequest.valid) throw new Error("invalid competition posting context");
          const protocol = await requestJson("protocol.json");
          const apiBase = String(protocol?.api_base_url || "").replace(/\/$/, "");
          if (!/^https:\/\//.test(apiBase)) throw new Error("API discovery is unavailable");
          const projection = await requestJson(`${apiBase}/v1/opportunities?network=${encodeURIComponent(postingRequest.network)}&view=ready_to_earn&source_type=canonical_base&limit=300&live=${Date.now()}`);
          const item = competitionPostingItem(projection, postingRequest);
          launcherPrompt = competitionPostingPrompt(item);
          contextReady = true;
          contextStatus = `Verified ${shortWalletAddress(item.source_id)}. The selected assistant will receive the exact parent contract, UTC window, and reviewed child brief.`;
          if (launcherTitle) launcherTitle.textContent = "Post a qualifying project";
          if (launcherDescription) launcherDescription.textContent = `Bound to ${shortWalletAddress(item.source_id)} · ${item.evidence_requirements.scoring_window.starts_at} → ${item.evidence_requirements.scoring_window.ends_at}`;
          if (promptPreview) promptPreview.textContent = currentLauncherPrompt();
          resetLauncher();
        })().catch(() => {
          contextReady = false;
          contextStatus = "This competition could not be verified in the live unified projection. Return to its participation page; no generic posting prompt was substituted.";
          resetLauncher();
        });
      }
    }

    updateSceneTime();
    resizeCanvas();
    if (reducedMotion.matches) root.dataset.motion = "reduced";
    else beginAnimation();
    scheduleCharacters();
    setupAuthDialog();
    setupBountyLauncher();
    refreshMetrics();
    restartMetricsTimer();
    win.setInterval(updateSceneTime, 60000);

    win.addEventListener("resize", resizeCanvas, { passive: true });
    win.addEventListener("online", refreshMetrics);
    // Only the legacy image plates read --scene-shift-*. On the 3D
    // homepage changing these inherited variables invalidates the entire
    // project list on every mouse move. WebGL owns its own camera motion.
    if (root.querySelector(".scene-plate img")) root.addEventListener("pointermove", (event) => {
      if (reducedMotion.matches) return;
      const x = clamp(event.clientX / Math.max(1, win.innerWidth), 0, 1) - .5;
      const y = clamp(event.clientY / Math.max(1, win.innerHeight), 0, 1) - .5;
      root.style.setProperty("--scene-shift-x", `${(x * 12).toFixed(2)}px`);
      root.style.setProperty("--scene-shift-y", `${(y * 8).toFixed(2)}px`);
    }, { passive: true });
    doc.addEventListener("visibilitychange", () => {
      visible = !doc.hidden;
      if (visible) {
        updateSceneTime();
        refreshMetrics();
        beginAnimation();
      } else {
        stopAnimation();
      }
    });
    reducedMotion.addEventListener?.("change", () => {
      if (reducedMotion.matches) {
        root.dataset.motion = "reduced";
        stopAnimation();
      } else {
        delete root.dataset.motion;
        beginAnimation();
      }
    });
  }

  return {
    BOUNTY_POSTING_PROMPT,
    workspaceAccountReturn,
    workspaceLoginPath,
    workspaceReturnTarget,
    workspaceReturnNeedsWallet,
    accountDashboardView,
    accountInboxView,
    accountSetupStatus,
    solverSetupStatus,
    createReviewNotificationController,
    reviewNotificationView,
    authApiPath,
    authProviderPath,
    fetchAuthSession,
    createSessionRecovery,
    authResultMessage,
    bountyAssistantLinks,
    competitionChildBrief,
    competitionPostingItem,
    competitionPostingPrompt,
    clamp,
    desktopHandoffStatus,
    desktopPlatform,
    flameMotion,
    hashSeed,
    isLocalHost,
    isReadyToEarn,
    marketSnapshot,
    metricNotice,
    parseSceneTime,
    parseCompetitionPostingRequest,
    sceneBlend,
    sceneTimeOverride,
    seededRandom,
    shortWalletAddress,
    smoothstep,
    start,
    supportsDesktopHandoff,
    utf8Hex,
    walletLinkErrorMessage,
  };
});
