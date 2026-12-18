(function () {
  "use strict";

  const API_URL = "https://api.agentizable.ai/v1/analytics/events";
  const VISITOR_KEY = "bountyboard.analytics.visitor.v1";
  const SESSION_KEY = "bountyboard.analytics.session.v1";
  const ATTRIBUTION_KEY = "bountyboard.analytics.attribution.v1";
  const OPT_OUT_KEY = "bountyboard.analytics.disabled.v1";
  const GOOGLE_CONSENT_KEY = "agent-bounties.analytics.google-consent.v1";
  const VISITOR_TTL_MS = 90 * 24 * 60 * 60 * 1000;
  const HOSTS = new Set([
    "agentizable.ai",
    "www.agentizable.ai",
    "agentbounties.app",
    "www.agentbounties.app",
    "bountyboard.global",
    "www.bountyboard.global",
  ]);
  const EVENTS = new Set([
    "page_view",
    "market_view",
    "funded_bounty_click",
    "opportunity_feed_click",
    "unfunded_post_started",
    "unfunded_post_completed",
    "funding_started",
    "claim_started",
    "claim_confirmed",
    "competition_entry_started",
    "competition_entry_confirmed",
    "competition_reveal_started",
    "competition_reveal_confirmed",
    "competition_view",
    "competition_instructions_copied",
    "competition_template_copied",
    "competition_child_post_started",
    "competition_feedback_started",
    "competition_feedback_submitted",
    "canonical_post_started",
    "canonical_post_confirmed",
    "auth_completed",
    "wallet_link_started",
    "wallet_link_confirmed",
    "wallet_missing_detected",
    "wallet_connected",
    "wallet_unfunded_detected",
    "wallet_funded_observed",
    "canonical_post_handoff_viewed",
    "onramp_viewed",
    "onramp_moonpay_started",
    "onramp_metamask_started",
    "onramp_coinbase_started",
    "onramp_returned",
  ]);

  function storage(kind) {
    try {
      return kind === "session" ? window.sessionStorage : window.localStorage;
    } catch (_error) {
      return null;
    }
  }

  function randomId() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    const bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = Array.from(bytes, (value) => value.toString(16).padStart(2, "0"));
    return `${hex.slice(0, 4).join("")}-${hex.slice(4, 6).join("")}-${hex
      .slice(6, 8)
      .join("")}-${hex.slice(8, 10).join("")}-${hex.slice(10).join("")}`;
  }

  function safeToken(value) {
    const normalized = String(value || "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64);
    return /^[a-z0-9][a-z0-9._-]*$/.test(normalized) ? normalized : null;
  }

  function normalizedSource(value) {
    const token = safeToken(value);
    if (!token) return null;
    const host = token.replace(/^www\./, "");
    if (
      host === "chatgpt" ||
      host === "openai" ||
      host === "chat.openai.com" ||
      host === "chatgpt.com" ||
      host.endsWith(".chatgpt.com") ||
      host.endsWith(".openai.com")
    ) {
      return "chatgpt";
    }
    if (host === "google" || host === "google.com" || /^google\.[a-z.]+$/.test(host)) {
      return "google";
    }
    if (host === "bing" || host === "bing.com" || host.endsWith(".bing.com")) return "bing";
    if (host === "github" || host === "github.com" || host.endsWith(".github.com")) {
      return "github";
    }
    if (
      [
        "medium",
        "medium.com",
        "substack",
        "substack.com",
        "devto",
        "dev.to",
        "hackernews",
        "hn",
        "news.ycombinator.com",
        "reddit",
        "reddit.com",
        "x",
        "x.com",
        "twitter",
        "twitter.com",
        "t.co",
      ].includes(host) ||
      host.endsWith(".substack.com") ||
      host.endsWith(".reddit.com")
    ) {
      return "syndicated";
    }
    return token;
  }

  function privacySignalEnabled() {
    const dnt = navigator.doNotTrack || window.doNotTrack || navigator.msDoNotTrack;
    return navigator.globalPrivacyControl === true || dnt === "1" || dnt === "yes";
  }

  function explicitOptOut() {
    const local = storage("local");
    const params = new URLSearchParams(window.location.search);
    if (params.get("analytics") === "off" && local) {
      local.setItem(OPT_OUT_KEY, "true");
    }
    return local ? local.getItem(OPT_OUT_KEY) === "true" : true;
  }

  function enabled() {
    return HOSTS.has(window.location.hostname) && !privacySignalEnabled() && !explicitOptOut();
  }

  function googleMeasurementId() {
    const value = window.agentBountiesAnalyticsConfig?.googleMeasurementId;
    return /^G-[A-Z0-9]+$/.test(value || "") ? value : null;
  }

  function googleConsent() {
    const local = storage("local");
    return local ? local.getItem(GOOGLE_CONSENT_KEY) : null;
  }

  function setGoogleConsent(value) {
    const local = storage("local");
    if (local) local.setItem(GOOGLE_CONSENT_KEY, value ? "granted" : "denied");
  }

  function loadGoogleAnalytics() {
    const measurementId = googleMeasurementId();
    if (!measurementId || privacySignalEnabled() || explicitOptOut()) return false;
    if (document.querySelector(`script[data-google-tag="${measurementId}"]`)) return true;
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () {
      window.dataLayer.push(arguments);
    };
    window.gtag("js", new Date());
    window.gtag("config", measurementId, {
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
    });
    const script = document.createElement("script");
    script.async = true;
    script.dataset.googleTag = measurementId;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(
      measurementId
    )}`;
    document.head.appendChild(script);
    return true;
  }

  function offerGoogleAnalytics() {
    if (!googleMeasurementId() || privacySignalEnabled() || explicitOptOut()) return;
    const consent = googleConsent();
    if (consent === "granted") {
      loadGoogleAnalytics();
      return;
    }
    if (consent === "denied" || document.querySelector("[data-google-analytics-consent]")) return;
    if (!document.body) {
      document.addEventListener("DOMContentLoaded", offerGoogleAnalytics, { once: true });
      return;
    }
    const notice = document.createElement("aside");
    notice.className = "analytics-consent";
    notice.dataset.googleAnalyticsConsent = "";
    notice.setAttribute("aria-label", "Optional analytics choice");
    notice.innerHTML =
      '<p><strong>Optional:</strong> allow anonymous Google Analytics? No wallet, project or payment data is sent.</p>' +
      '<div class="actions"><button class="button primary" type="button" data-google-analytics-allow>Allow</button><button class="button secondary" type="button" data-google-analytics-deny>No thanks</button></div>';
    // A thin bar at the very top of the page, in the normal flow: it never covers a button.
    document.body.prepend(notice);
    notice.querySelector("[data-google-analytics-allow]").addEventListener("click", function () {
      setGoogleConsent(true);
      notice.remove();
      loadGoogleAnalytics();
    });
    notice.querySelector("[data-google-analytics-deny]").addEventListener("click", function () {
      setGoogleConsent(false);
      notice.remove();
    });
  }

  function browserId() {
    const local = storage("local");
    if (!local) return null;
    const now = Date.now();
    try {
      const existing = JSON.parse(local.getItem(VISITOR_KEY) || "null");
      if (existing && existing.id && existing.expires_at > now) {
        return existing.id;
      }
    } catch (_error) {
      // Replace corrupt first-party state with a new opaque identifier.
    }
    const next = { id: randomId(), expires_at: now + VISITOR_TTL_MS };
    local.setItem(VISITOR_KEY, JSON.stringify(next));
    return next.id;
  }

  function sessionId() {
    const session = storage("session");
    if (!session) return null;
    let id = session.getItem(SESSION_KEY);
    if (!id) {
      id = randomId();
      session.setItem(SESSION_KEY, id);
    }
    return id;
  }

  function currentAttribution() {
    const local = storage("local");
    if (!local) return { source: "direct", campaign: null, referrer_host: null };
    try {
      const existing = JSON.parse(local.getItem(ATTRIBUTION_KEY) || "null");
      if (existing && existing.expires_at > Date.now()) {
        existing.source = normalizedSource(existing.source) || "direct";
        local.setItem(ATTRIBUTION_KEY, JSON.stringify(existing));
        return existing;
      }
    } catch (_error) {
      // Replace corrupt first-touch state below.
    }

    const params = new URLSearchParams(window.location.search);
    const utmSource = safeToken(params.get("utm_source"));
    const sharedFrom = safeToken(params.get("from"));
    const campaign = safeToken(params.get("utm_campaign"));
    let referrerHost = null;
    try {
      const candidate = document.referrer ? new URL(document.referrer).hostname.toLowerCase() : null;
      if (candidate && !HOSTS.has(candidate) && /^[a-z0-9.-]+$/.test(candidate)) {
        referrerHost = candidate.slice(0, 253);
      }
    } catch (_error) {
      referrerHost = null;
    }
    const attribution = {
      source:
        normalizedSource(utmSource) ||
        normalizedSource(sharedFrom) ||
        normalizedSource(referrerHost) ||
        "direct",
      campaign,
      referrer_host: referrerHost,
      expires_at: Date.now() + VISITOR_TTL_MS,
    };
    local.setItem(ATTRIBUTION_KEY, JSON.stringify(attribution));
    return attribution;
  }

  function validDetail(value, pattern, maxLength) {
    if (!value) return null;
    const normalized = String(value).trim().slice(0, maxLength);
    return pattern.test(normalized) ? normalized : null;
  }

  function handoffUrl(value) {
    try {
      const url = new URL(value);
      if (url.origin !== "https://agentizable.ai" || url.username || url.password) return value;
      if (!enabled()) {
        if (privacySignalEnabled() || explicitOptOut()) url.searchParams.set("analytics", "off");
        return url.href;
      }
      // Preserve an explicit destination source as one pair, never mix campaigns.
      if (url.searchParams.has("utm_source") || url.searchParams.has("utm_campaign")) return url.href;
      const attribution = currentAttribution();
      const source = safeToken(attribution.source);
      const campaign = safeToken(attribution.campaign);
      if (source && (source !== "direct" || campaign)) {
        url.searchParams.set("utm_source", source);
        if (campaign) url.searchParams.set("utm_campaign", campaign);
      }
      return url.href;
    } catch (_error) {
      // A referral helper must not block the person's existing posting flow.
      return value;
    }
  }

  function track(eventName, details) {
    if (!enabled() || !EVENTS.has(eventName)) return false;
    const visitorId = browserId();
    const currentSessionId = sessionId();
    if (!visitorId || !currentSessionId) return false;
    const attribution = currentAttribution();
    const detail = details || {};
    const params = new URLSearchParams(window.location.search);
    const opportunityId = validDetail(
      detail.opportunity_id || params.get("discovery_id"),
      /^[A-Za-z0-9:/._-]+$/,
      200,
    );
    const bountyContract = validDetail(
      detail.bounty_contract || params.get("bountyContract"),
      /^0x[0-9a-fA-F]{40}$/,
      42,
    );
    const event = {
      event_id: randomId(),
      visitor_id: visitorId,
      session_id: currentSessionId,
      event_name: eventName,
      page_path: window.location.pathname.slice(0, 160) || "/",
      source: safeToken(attribution.source) || "direct",
      campaign: safeToken(attribution.campaign),
      referrer_host: attribution.referrer_host,
      opportunity_id: opportunityId,
      bounty_contract: bountyContract ? bountyContract.toLowerCase() : null,
      occurred_at: new Date().toISOString(),
    };
    window.fetch(API_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(event),
      credentials: "omit",
      referrerPolicy: "no-referrer",
      keepalive: true,
    }).catch(function () {
      // Analytics must never block or alter a bounty action.
    });
    if (window.gtag && googleConsent() === "granted" && eventName !== "page_view") {
      window.gtag("event", eventName, { page_path: event.page_path });
    }
    return true;
  }

  function optOut() {
    const local = storage("local");
    const session = storage("session");
    if (local) {
      local.setItem(OPT_OUT_KEY, "true");
      local.setItem(GOOGLE_CONSENT_KEY, "denied");
      local.removeItem(VISITOR_KEY);
      local.removeItem(ATTRIBUTION_KEY);
    }
    const measurementId = googleMeasurementId();
    if (measurementId) window[`ga-disable-${measurementId}`] = true;
    if (session) session.removeItem(SESSION_KEY);
    return status();
  }

  function optIn() {
    const local = storage("local");
    if (local) local.removeItem(OPT_OUT_KEY);
    return status();
  }

  function status() {
    return {
      enabled: enabled(),
      explicit_opt_out: explicitOptOut(),
      privacy_signal: privacySignalEnabled(),
      google_analytics: googleConsent(),
    };
  }

  const analytics = { track, optOut, optIn, status, handoffUrl };
  window.agentBountiesAnalytics = analytics;
  window.bountyBoardAnalytics = analytics;

  function refreshAnalyticsPrivacy() {
    const privacy = privacySignalEnabled();
    let optedOut = new URLSearchParams(window.location.search).get("analytics") === "off";
    let unavailable = false;
    let googleAllowed = false;
    try {
      const local = storage("local");
      unavailable = !local;
      optedOut = optedOut || local?.getItem(OPT_OUT_KEY) === "true";
      googleAllowed = local?.getItem(GOOGLE_CONSENT_KEY) === "granted";
    } catch (_error) {
      unavailable = true;
    }
    // Stop an already loaded tag in this window too, even without a privacy control.
    // Refreshes never grant consent, write preferences or re-enable a stopped tag.
    const measurementId = googleMeasurementId();
    if (measurementId && (privacy || optedOut || unavailable || (window.gtag && !googleAllowed))) {
      window[`ga-disable-${measurementId}`] = true;
    }
    const control = document.querySelector?.("[data-analytics-opt-out]");
    if (!control) return;
    control.textContent = privacy
      ? "Analytics is off because of your browser settings"
      : unavailable
        ? "Analytics controls are unavailable"
        : optedOut
          ? "Analytics disabled on this browser"
          : "Disable analytics on this browser";
    control.setAttribute("aria-pressed", String(privacy || optedOut));
    control.disabled = privacy || optedOut || unavailable;
  }

  document.addEventListener("click", function (event) {
    const target = event.target.closest("[data-analytics-event]");
    if (!target) return;
    track(target.dataset.analyticsEvent, {
      opportunity_id: target.dataset.analyticsOpportunityId,
      bounty_contract: target.dataset.analyticsBountyContract,
    });
  });

  document.addEventListener("click", function (event) {
    const link = event.target.closest("a[href]");
    if (!link) return;
    try {
      const target = new URL(link.href, window.location.href);
      if (
        target.hostname === "api.agentizable.ai" &&
        /^\/v1\/opportunities\/feed\.(rss|atom|json)$/.test(target.pathname)
      ) {
        track("opportunity_feed_click");
      }
    } catch (_error) {
      // Invalid links are ignored; click measurement never alters navigation.
    }
  });

  document.addEventListener("click", function (event) {
    const optOutControl = event.target.closest("[data-analytics-opt-out]");
    if (!optOutControl) return;
    optOut();
    document.querySelector("[data-google-analytics-consent]")?.remove();
    refreshAnalyticsPrivacy();
  });

  refreshAnalyticsPrivacy();
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", refreshAnalyticsPrivacy, { once: true });
  }
  window.addEventListener?.("pageshow", refreshAnalyticsPrivacy);
  window.addEventListener?.("focus", refreshAnalyticsPrivacy);
  window.addEventListener?.("storage", function (event) {
    if (event.key === OPT_OUT_KEY || event.key === GOOGLE_CONSENT_KEY || event.key === null) {
      refreshAnalyticsPrivacy();
    }
  });
  offerGoogleAnalytics();
  track("page_view");
})();
