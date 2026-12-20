(function (root, factory) {
  const commonjs = typeof module === "object" && module.exports;
  const api = factory(commonjs ? require("./marketplace-workflow.js") : root.AgentBountiesWorkflow, commonjs ? require("./submissions.js") : root.AgentBountiesSubmissions,
    commonjs ? require("./competition-inventory.js") : root.CompetitionInventory);
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.AgentBountiesMarketplace = api;
  if (root && root.document) api.startBoard(root, root.document);
})(typeof window !== "undefined" ? window : globalThis, function (workflow, submissions, inventory) {
  "use strict";

  const NETWORK = "base-mainnet";
  const PRODUCTION_API = "https://api.agentizable.ai";
  const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

  function apiBase(locationLike) {
    const location = locationLike || (typeof window !== "undefined" ? window.location : null);
    return location && LOCAL_HOSTS.has(String(location.hostname || "").toLowerCase())
      ? "http://127.0.0.1:3000"
      : PRODUCTION_API;
  }

  function opportunityFeedUrl(locationLike) {
    return workflow.opportunityFeedUrl(locationLike);
  }

  function amountNumber(amount) {
    if (!amount || amount.unit !== "base_units" || amount.decimals !== 6) return null;
    const value = Number(amount.amount);
    return Number.isFinite(value) && value >= 0 ? value / 1_000_000 : null;
  }

  function formatUsdc(amount) {
    const value = typeof amount === "number" ? amount : amountNumber(amount);
    return value === null || !Number.isFinite(value)
      ? "—"
      : `${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 6 })} USDC`;
  }

  function isV2(item) { return workflow.isV2(item); }

  function amountsAgree(item) {
    const funded = amountNumber(item?.funded_amount);
    const target = amountNumber(item?.funding_target);
    return funded !== null && target !== null && funded >= target && target > 0;
  }

  function isReadyToEarn(item) { return workflow.ready(item); }

  function scoringWindow(item) {
    const window = item?.evidence_requirements?.scoring_window;
    const startsAt = Date.parse(window?.starts_at || "");
    const endsAt = Date.parse(window?.ends_at || "");
    return Number.isFinite(startsAt) && Number.isFinite(endsAt) && startsAt < endsAt
      ? { startsAt, endsAt, startsIso: window.starts_at, endsIso: window.ends_at }
      : null;
  }

  function timingState(item, nowMs = Date.now()) {
    if (submissions.completed(item)) return { phase: "completed", label: "Completed · paid", detail: `Updated ${new Date(item.updated_at).toLocaleDateString(globalThis.AgentBountiesI18n?.locale?.())}` };
    const phase = workflow.phase(item, nowMs);
    if (phase === "unavailable") return { phase, label: "Timing unavailable", detail: "Opening time could not be confirmed. Review the committed terms before continuing." };
    const window = scoringWindow(item);
    if (!window) return { phase, label: phase === "now" ? "Open now" : "Deadline passed", detail: deadlineText(item?.deadline) };
    if (phase === "upcoming") {
      return { phase: "upcoming", label: `Starts in ${duration(window.startsAt - nowMs)}`, detail: windowLabel(window) };
    }
    if (phase === "now") {
      return { phase: "now", label: `Scoring now · ${duration(window.endsAt - nowMs)} left`, detail: windowLabel(window) };
    }
    return { phase: "ended", label: "Scoring closed / proof stage", detail: `${windowLabel(window)} · ${deadlineText(item?.deadline)}` };
  }

  function duration(milliseconds) {
    const minutes = Math.max(1, Math.ceil(milliseconds / 60_000));
    if (minutes < 60) return `${minutes}m`;
    const hours = Math.ceil(minutes / 60);
    if (hours < 48) return `${hours}h`;
    return `${Math.ceil(hours / 24)}d`;
  }

  function windowLabel(window) {
    const format = new Intl.DateTimeFormat(globalThis.AgentBountiesI18n?.locale?.() || "en", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC", timeZoneName: "short" });
    return `${format.format(new Date(window.startsAt))} → ${format.format(new Date(window.endsAt))}`;
  }

  function deadlineText(value) {
    const parsed = Date.parse(value || "");
    return Number.isFinite(parsed) ? `Deadline ${new Date(parsed).toLocaleString(globalThis.AgentBountiesI18n?.locale?.())}` : "Deadline unavailable";
  }

  function detailUrl(item) {
    if (/^0x[0-9a-f]{64}$/i.test(item.competition_id)) return "open-contest.html?bounty=" + item.competition_id;
    return workflow.detailUrl(item);
  }

  function text(value) {
    return String(value ?? "").replace(/[&<>'"]/g, function (character) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" }[character];
    });
  }

  function decisionContext(item) {
    const reward = amountNumber(item?.reward);
    const hosted = amountNumber(item?.cash_economics?.required_external_spend);
    if (!Number.isFinite(reward) || !Number.isFinite(hosted)) return null;
    const publishedWinBeforeVariableCosts = reward - hosted;
    if (isV2(item) && item?.evidence_requirements?.qualifying_action?.entrant_binding) {
      return {
        win: `If you win: ${formatUsdc(publishedWinBeforeVariableCosts)} minus child funding and labor`,
        loss: `If you lose: child funding plus ${formatUsdc(hosted)} hosted costs and labor`,
      };
    }
    return {
      win: `Published win result: ${formatUsdc(publishedWinBeforeVariableCosts)} before bond, gas, and labor`,
      loss: "Review the contract-specific downside before participating",
    };
  }

  // Autonomous-v2 bounties carry a platform fee that the poster funds on top of the reward.
  function platformFeeLabel(item) {
    const fee = item?.platform_fee;
    const bps = Number(fee?.bps);
    if (!fee || !Number.isFinite(bps)) return "";
    return `${(bps / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}% platform fee (${formatUsdc(fee.amount)}) paid by the poster`;
  }

  function renderOpportunity(item, index, nowMs) {
    const timing = timingState(item, nowMs);
    const completed = submissions.completed(item);
    const reward = formatUsdc(item.reward);
    const decision = completed ? null : decisionContext(item);
    const kind = workflow.participationKind(item);
    const kindLabel = kind === "direct" ? "Direct task" : kind === "child_funding" ? "Child-funding task" : kind === "competition" ? "Competition" : "Review participation terms";
    const costNote = item.competition_id ? "Check the submission requirements and deadline before entering." : completed ? "See the submitted work, success criteria and recorded result." : kind === "direct" ? "Review the refundable bond, gas and execution costs before claiming." : "Review required spending and winning conditions before participating.";
    const entries = Number.isInteger(item.entry_count) ? `${item.entry_count} accepted ${item.entry_count === 1 ? "entry" : "entries"}` : completed ? "Recorded result" : "Open participation";
    const categories = Array.isArray(item.categories) ? item.categories.slice(0, 3) : [];
    const feeLabel = platformFeeLabel(item);
    const submissionsUrl = item.competition_id ? null : text(submissions.pageUrl(item));
    const url = completed ? submissionsUrl : text(detailUrl(item));
    const actionLabel = completed ? "View Submissions" : timing.phase === "ended" ? "Continue to proof stage →" : timing.phase === "upcoming" || timing.phase === "unavailable" || timing.phase === "closed" ? "Review opportunity →" : isV2(item) ? "Calculate and participate" : "View project →";
    return `<article class="opportunity-row" id="bounty-${text(item.source_id)}" data-phase="${timing.phase}" data-kind="${kind}" style="animation-delay:${Math.min(index * 45, 360)}ms">
      <header class="garden-card-header">
        <span class="feed-post-state">${text(timing.label)}</span>
        ${categories.length ? `<span class="garden-category" data-i18n-skip>${categories.map(text).join(" · ")}</span>` : ""}
        <h2><a href="${url}" data-i18n-skip>${text(item.title)}</a></h2>
      </header>
      <p class="garden-goal"${item.goal ? " data-i18n-skip" : ""}>${text(item.goal || "Review the committed criteria and canonical evidence before participating.")}</p>
      <div class="opportunity-meta">
        <span>${text(kindLabel)}</span><span>${text(entries)}</span><time>${text(timing.detail)}</time>
      </div>
      ${feeLabel ? `<p class="garden-fee">${text(feeLabel)}</p>` : ""}
      ${decision ? `<span class="opportunity-margin"><strong>${text(decision.win)}</strong><br>${text(decision.loss)}</span>` : ""}
      <div class="garden-card-links">
        <details class="garden-costs"><summary>Participation details</summary>
          <p class="opportunity-cost-note">${text(costNote)}</p>
        </details>
        ${completed || !submissionsUrl ? "" : `<a href="${submissionsUrl}">View Submissions</a>`}
      </div>
      <div class="opportunity-action"><span class="opportunity-reward">${text(reward.replace(" USDC", ""))}<small>USDC ${item.competition_id || isV2(item) ? "prize" : "solver reward"}</small></span><a class="garden-project-link" href="${url}" data-analytics-event="funded_bounty_click" data-analytics-opportunity-id="${text(item.opportunity_id)}" data-analytics-bounty-contract="${text(item.source_id)}">${actionLabel}</a></div>
    </article>`;
  }

  function filterItems(items, search, timing = "now", nowMs = Date.now(), kind = "all") {
    const needle = String(search || "").trim().toLowerCase();
    const matching = items.filter((item) => {
      if (kind !== "all" && workflow.participationKind(item) !== kind) return false;
      const phase = submissions.completed(item) ? "completed" : workflow.phase(item, nowMs);
      if (timing !== "all" && phase !== timing) return false;
      if (!needle) return true;
      return [item.title, item.goal, ...(item.categories || []), ...(item.skills || [])]
        .join(" ").toLowerCase().includes(needle);
    });
    return timing === 'completed' ? matching.sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at)) : workflow.sortOpportunities(matching, nowMs);
  }

  function emptyState(kind, timingUnavailable = 0) {
    if (timingUnavailable) return '<div class="market-empty"><p class="brand-status" role="status">No matching work with confirmed timing.</p><p>Timing is unavailable for some funded opportunities. Choose All funded to inspect their terms, or refresh later. The number open now is unconfirmed.</p><button class="market-button market-button-secondary" type="button" data-market-clear>Clear search and work type</button></div>';
    return kind === "direct"
      ? '<div class="market-empty"><p class="brand-status" role="status">No direct tasks in this view.</p><p>Direct tasks pay for completing someone else’s work. Competitions and child-funding opportunities have separate costs and winning conditions. You can check those or refresh later for direct work.</p><button class="market-button market-button-secondary" type="button" data-market-clear>Show all work types</button></div>'
      : '<div class="market-empty"><p class="brand-status" role="status">No projects in this view.</p><p>Try another search or availability filter, or refresh later for new funded work.</p><button class="market-button market-button-secondary" type="button" data-market-clear>Clear filters</button></div>';
  }

  // The last complete list this browser loaded, shown (dated) only when the list cannot load now.
  const SNAPSHOT = "agent-bounties.board-snapshot.v1";
  function saveSnapshot(win, recordedAt, items) {
    if (!items.length || !Number.isFinite(Date.parse(recordedAt))) return;
    try { win.localStorage.setItem(SNAPSHOT, JSON.stringify({ recorded_at: new Date(recordedAt).toISOString(), items: items.slice(0, 100) })); } catch (_) { /* A full or disabled store keeps no snapshot. */ }
  }
  function loadSnapshot(win) {
    try {
      const value = JSON.parse(win.localStorage.getItem(SNAPSHOT) || "null");
      const items = Array.isArray(value?.items) ? value.items.filter((item) => item && typeof item.source_id === "string" && typeof item.title === "string") : [];
      return items.length && Number.isFinite(Date.parse(value.recorded_at)) ? { recordedAt: value.recorded_at, items } : null;
    } catch (_) { return null; }
  }
  function recordedLabel(recordedAt) {
    return new Date(recordedAt).toLocaleString(globalThis.AgentBountiesI18n?.locale?.() || "en-US", { dateStyle: "medium", timeStyle: "short" });
  }
  function staleNotice(recordedAt) {
    return `<div class="market-stale-notice" role="status"><strong>Last recorded list · ${text(recordedLabel(recordedAt))}</strong><span>We can’t load the current list. This one may be out of date, and availability right now is unknown. Each project page checks its live status before you take part.</span></div>`;
  }

  // Owner decision: when only competition sources are missing and every bounty source
  // loaded a complete, unlimited page with no listings, there are no open bounties.
  // Competitions stay unconfirmed, and an old list is not substituted.
  const COMPETITION_PROTOCOLS = new Set(["open-competition-v1", "open-competition-v2-beta3"]);
  const NO_OPEN_BOUNTIES = "No open direct projects right now.";
  const COMPETITIONS_UNCONFIRMED = "Competitions are temporarily unavailable, so we can’t confirm whether any competitions are open. Refresh later.";
  const NO_OPEN_SUMMARY = "0 open direct projects · competitions unconfirmed";
  function onlyCompetitionsMissing(coverage, items) {
    return coverage?.state === "partial" && coverage.limited === false && Array.isArray(items) && items.length === 0
      && Array.isArray(coverage.missing) && coverage.missing.length > 0 && coverage.missing.every((protocol) => COMPETITION_PROTOCOLS.has(protocol));
  }

  async function loadOpportunities(win, view = "live") { return view === "completed" ? submissions.loadCompleted(win) : inventory.load(win); }

  function startBoard(win, doc) {
    const list = doc.querySelector("[data-opportunity-list]");
    if (!list) return;
    const summary = doc.querySelector("[data-market-summary]");
    const search = doc.querySelector("[data-market-search]");
    const timing = doc.querySelector("[data-market-timing]");
    if (timing && new URLSearchParams(win.location.search).get("view") === "completed") timing.value = "completed";
    const kind = doc.querySelector("[data-market-kind]");
    // Chips drive the same controls as keyboard selection, including the completed feed.
    const chips = doc.querySelectorAll?.("[data-filter-by]") || [];
    function syncChips() {
      for (const chip of chips) {
        const select = chip.dataset.filterBy === "timing" ? timing : kind;
        chip.setAttribute("aria-pressed", String(select.value === chip.value));
      }
    }
    for (const chip of chips) {
      chip.addEventListener("click", () => {
        const select = chip.dataset.filterBy === "timing" ? timing : kind;
        select.value = select === kind && kind.value === chip.value ? "all" : chip.value;
        select.dispatchEvent(new win.Event("change", { bubbles: true }));
      });
    }
    timing?.addEventListener("change", syncChips);
    kind?.addEventListener("change", syncChips);
    syncChips();
    const refresh = doc.querySelector("[data-market-refresh]");
    const notice = doc.querySelector("[data-posted-notice]");
    const posted = new URLSearchParams(win.location.search).get("posted")?.toLowerCase();
    const postedContract = workflow.ADDRESS.test(posted || "") ? posted : null;
    let items = [];
    let generatedAt = null;
    let coverage = { state: "complete", message: "" };
    let loading = true, failure = null;
    let requestVersion = 0, loadedView = null;
    const selectedView = () => timing?.value === "completed" ? "completed" : "live";

    const render = () => {
      const nowMs = Date.now();
      if (loading) return;
      const live = selectedView() !== "completed";
      const noOpenBounties = live && !failure && loadedView === "live" && onlyCompetitionsMissing(coverage, items);
      const stale = live && !noOpenBounties && (failure || (coverage.state !== "complete" && !items.length)) ? loadSnapshot(win) : null;
      if (stale) {
        const visible = filterItems(stale.items, search?.value, timing?.value || "now", nowMs, kind?.value || "all");
        list.setAttribute("aria-busy", "false");
        list.innerHTML = staleNotice(stale.recordedAt) + (visible.length ? visible.map((item, index) => renderOpportunity(item, index, nowMs)).join("") : '<div class="market-empty"><p class="brand-status" role="status">No projects in this view of the last recorded list.</p><p>Try another filter, or use Refresh to load the current list.</p></div>');
        list.querySelectorAll?.(".opportunity-row").forEach((row) => { row.dataset.stale = "true"; });
        if (summary) summary.textContent = `Showing the last list recorded ${recordedLabel(stale.recordedAt)} (${stale.items.length} ${stale.items.length === 1 ? "listing" : "listings"}). It may be out of date; availability right now is unknown. Use Refresh to try again.`;
        if (notice) notice.hidden = true;
        return;
      }
      if (failure) {
        list.setAttribute("aria-busy", "false");
        list.innerHTML = '<div class="market-empty"><p class="brand-status" role="status">We can’t load the list right now.</p><p>Availability is unknown. This doesn’t mean there are no projects. Use Refresh to try again.</p></div>';
        if (summary) summary.textContent = selectedView() === "completed" ? "Completed project history could not load. Try Refresh." : "We can’t load the list right now. Availability is unknown; no old listings are shown.";
        if (notice) notice.hidden = true;
        return;
      }
      const counts = workflow.inventoryCounts(selectedView() === "completed" ? [] : items, nowMs);
      const visible = filterItems(items, search?.value, timing?.value || "now", nowMs, kind?.value || "all");
      list.innerHTML = visible.length ? visible.map((item, index) => renderOpportunity(item, index, nowMs)).join("") : noOpenBounties
        ? `<div class="market-empty"><p class="brand-status" role="status">${NO_OPEN_BOUNTIES}</p><p>${COMPETITIONS_UNCONFIRMED}</p></div>` : coverage.state !== "complete" && !items.length ? `<div class="market-empty"><p class="brand-status" role="status">${coverage.state === "unavailable" ? "We can’t load the list right now." : "We can’t load the full list right now."}</p><p>${text(coverage.detail || coverage.message)} This doesn’t mean there are no projects.</p></div>` : emptyState(kind?.value, counts.unavailable);
      list.querySelector?.("[data-market-clear]")?.addEventListener("click", () => {
        if (search) search.value = "";
        if (kind) kind.value = "all";
        render();
        // Notify other views that share these controls after both values reset.
        search?.dispatchEvent(new win.Event("input", { bubbles: true }));
        kind?.dispatchEvent(new win.Event("change", { bubbles: true }));
        search?.focus();
      });
      list.setAttribute("aria-busy", "false");
      if (summary) summary.textContent = `${counts.now} ${counts.unavailable || coverage.state !== "complete" || coverage.limited ? "confirmed " : ""}open now (${inventory.breakdown(counts)}) · ${counts.ended} scoring closed · ${counts.upcoming} upcoming · ${items.length} funded${counts.unavailable ? ` · Timing unavailable for ${counts.unavailable}; open-now total unconfirmed` : ""}${counts.closed ? ` · ${counts.closed} past deadline` : ""}${generatedAt ? ` · refreshed ${new Date(generatedAt).toLocaleTimeString()}` : ""}`;
      if (summary && selectedView() === "completed") summary.textContent = `${visible.length} completed ${visible.length === 1 ? "project" : "projects"}${items.length === 300 ? " · showing the latest 300" : ""} · Open a submission to see the work and result.`;
      // A partial feed shows what loaded without a notice (author decision); only an empty one explains itself.
      if (summary && coverage.message && !items.length) summary.textContent = noOpenBounties ? NO_OPEN_SUMMARY : coverage.message;
      if (notice && selectedView() === "completed") notice.hidden = true;
      if (notice && postedContract && selectedView() !== "completed") {
        const match = items.find((item) => item.source_id.toLowerCase() === postedContract);
        notice.hidden = false;
        notice.innerHTML = match ? `On the board: <strong data-i18n-skip>${text(match.title)}</strong><a href="${text(detailUrl(match))}">View project →</a>`
          : `This project isn’t in the current open feed. <a href="participate.html?bountyContract=${postedContract}&amp;network=base-mainnet">Check its progress →</a>`;
      }
    };

    search?.addEventListener("input", render);
    timing?.addEventListener("change", () => { if (loading || loadedView !== selectedView()) reload(); else render(); });
    kind?.addEventListener("change", render);
    const reload = async () => {
      const version = ++requestVersion, view = selectedView();
      loading = true; failure = null;
      list.setAttribute("aria-busy", "true");
      list.innerHTML = '<p>Loading projects…</p>';
      if (summary) summary.textContent = view === "completed" ? "Loading completed projects…" : "Loading open work…";
      if (refresh) refresh.disabled = true;
      try {
        const { payload, items: ready, coverage: checkedCoverage } = await loadOpportunities(win, view);
        if (version !== requestVersion) return;
        items = ready;
        coverage = checkedCoverage;
        loadedView = view;
        generatedAt = payload.generated_at;
        if (view === "live" && coverage.state === "complete" && !coverage.limited) {
          if (ready.length) saveSnapshot(win, generatedAt || new Date().toISOString(), ready);
          else try { win.localStorage.removeItem(SNAPSHOT); } catch { /* Storage may be disabled. */ }
        }
      } catch (error) { if (version === requestVersion) { items = []; failure = error; } }
      finally { if (version === requestVersion) { loading = false; if (refresh) refresh.disabled = false; render(); } }
    };
    refresh?.addEventListener("click", () => { if (!loading) reload(); });
    reload().then(() => win.agentBountiesAnalytics?.track("market_view"));
    // Reconcile freshness, not just the clock, without replacing a focused card.
    win.setInterval(() => { if (!loading && doc.visibilityState !== "hidden" && !list.contains?.(doc.activeElement)) reload(); }, 60_000);
  }

  return { canonicalCoverage: workflow.canonicalCoverage, emptyState, loadSnapshot, onlyCompetitionsMissing, saveSnapshot, recordedLabel, amountNumber, apiBase, decisionContext, detailUrl, filterItems, formatUsdc, isReadyToEarn, isV2, loadOpportunities, opportunityFeedUrl, platformFeeLabel, renderOpportunity, scoringWindow, startBoard, timingState, windowLabel };
});
