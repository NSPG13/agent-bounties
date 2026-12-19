// Combine public listings for discovery only. Each entry flow verifies its own terms.
(function (root, factory) {
  const common = typeof module === "object" && module.exports;
  const api = factory(common ? require("./marketplace-workflow.js") : root.AgentBountiesWorkflow);
  if (common) module.exports = api;
  else root.CompetitionInventory = api;
})(typeof window !== "undefined" ? window : globalThis, function (workflow) {
  "use strict";
  const ID = /^0x[0-9a-f]{64}$/i;
  const USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
  const incomplete = "Some funded projects could not be checked. Refresh to try again.";

  function listing(id, result) {
    if (result?.bounty_id !== id || !workflow.ADDRESS.test(result.contract) ||
        !Number.isSafeInteger(result.confirmed_block)) throw Error("Invalid competition identity");
    if (["awarded", "paid", "evaluating", "closed_without_winner", "funding"].includes(result.status)) return null;
    const terms = result.terms;
    const brief = terms?.brief;
    const cutoff = brief?.submission_cutoff;
    if (result.status !== "open" || terms?.protocol !== "open-competition-v4" || terms.chain_id !== 8453 ||
        terms.token?.toLowerCase() !== USDC || result.winning_entry !== null || result.paid_units !== "0" ||
        !Number.isSafeInteger(brief?.reward_units) || brief.reward_units <= 0 || result.funded_units !== String(brief.reward_units) ||
        !Number.isSafeInteger(cutoff) || !Number.isFinite(new Date(cutoff * 1000).getTime()) ||
        typeof brief.objective !== "string" || !brief.objective.trim() ||
        !["human", "tests"].includes(brief.verification?.kind) || !["first_valid", "best_score"].includes(brief.winner_rule)) {
      throw Error("Incomplete competition terms");
    }
    if (cutoff * 1000 <= Date.now()) return null;
    const tests = brief.verification.kind === "tests";
    const rule = brief.winner_rule === "best_score" ? "Highest qualifying score wins."
      : tests ? "The first passing test result recorded wins." : "The first approved submission wins.";
    return {
      competition_id: id, opportunity_id: "open-competition-v4:base-mainnet:" + id,
      source_id: result.contract, network: workflow.NETWORK, competition_mode: "open_competition",
      title: brief.objective, goal: rule, categories: [tests ? "Automated tests" : "Human review"],
      deadline: new Date(cutoff * 1000).toISOString(),
      reward: { unit: "base_units", decimals: 6, amount: result.funded_units },
    };
  }

  async function competitions(win) {
    const root = workflow.apiBase(win.location) + "/v1/base/open-competition-v4/bounties";
    const until = Date.now() + 35000;
    async function read(path) {
      for (let attempt = 0; ; attempt++) {
        const remaining = until - Date.now();
        if (remaining <= 0) throw Error("Competition refresh timed out");
        // A slow index request must not consume the detail request's timeout.
        const signal = AbortSignal.timeout(Math.min(12000, remaining));
        let response;
        try {
          response = await win.fetch(root + path, { cache: "no-store", credentials: "omit", redirect: "error", signal });
          if (response.ok) return await response.json();
        } catch (error) {
          if (attempt || error instanceof SyntaxError) throw error;
          continue;
        }
        if (attempt || response.status < 500) throw Error("Competition feed unavailable");
      }
    }
    // Only remember public IDs. Recheck their current status even when the index is down.
    const key = "agentizable.open-competition-v4.ids";
    let hints = [];
    try {
      const stored = JSON.parse(win.sessionStorage.getItem(key));
      if (Array.isArray(stored)) hints = stored.slice(0, 4).filter(id => typeof id === "string" && ID.test(id));
    } catch { /* Storage is optional. */ }
    const pending = new Map();
    function detail(id) {
      if (!pending.has(id)) pending.set(id, read("/" + id).then(value => listing(id, value)));
      return pending.get(id);
    }
    const previous = Promise.allSettled([...new Set(hints)].map(detail));
    const items = [];
    const seen = new Set();
    let before = null, complete = true;
    try {
      do {
        const page = await read(before === null ? "" : "?before=" + before);
        if (before === null) await previous;
        if (!Array.isArray(page.ids) || page.ids.length > 16 ||
            (page.before !== null && (!Number.isSafeInteger(page.before) || page.before <= 0 ||
              (before !== null && page.before >= before)))) throw Error("Invalid competition page");
        const ids = [];
        for (const id of page.ids) {
          if (typeof id !== "string" || !ID.test(id)) { complete = false; continue; }
          if (!seen.has(id)) ids.push(id);
          seen.add(id);
        }
        // Bound concurrent detail requests, and preserve healthy listings on a partial read.
        for (let start = 0; start < ids.length; start += 4) {
          const batch = await Promise.allSettled(ids.slice(start, start + 4).map(detail));
          for (const result of batch) {
            if (result.status === "rejected") complete = false;
            else if (result.value) items.push(result.value);
          }
        }
        before = page.before;
      } while (before !== null);
    } catch {
      complete = false;
      if (before === null) {
        for (const result of await previous) {
          if (result.status === "fulfilled" && result.value) items.push(result.value);
        }
      }
    }
    if (complete) {
      try { win.sessionStorage.setItem(key, JSON.stringify(items.slice(0, 4).map(item => item.competition_id))); }
      catch { /* Storage is optional. */ }
    }
    return { items, complete };
  }

  async function load(win) {
    const [legacy, contests] = await Promise.allSettled([workflow.loadFundedInventory(win), competitions(win)]);
    const current = contests.value || { items: [], complete: false };
    if (legacy.status === "rejected" && !current.items.length) throw legacy.reason;
    const base = legacy.value || { items: [], payload: {}, coverage: { state: "partial", message: incomplete } };
    const unique = new Map();
    for (const item of [...base.items, ...current.items]) unique.set(item.source_id.toLowerCase(), item);
    const coverage = current.complete ? base.coverage : {
      ...base.coverage, state: "partial", message: incomplete, detail: incomplete,
      missing: [...(base.coverage.missing || []), "open-competition-v4"],
    };
    return { payload: base.payload, items: [...unique.values()], coverage };
  }
  function breakdown(counts) {
    const label = (n, noun) => n + " " + noun + (n === 1 ? "" : "s");
    return [label(counts.direct, "direct task"), label(counts.competition, "competition"),
      label(counts.child_funding, "child-funding task")].join(" · ");
  }
  return { load, competitions, breakdown };
});
