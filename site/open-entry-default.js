// Choose a route only for a fresh manual post. Never rewrite signed terms or a
// continuation, and never send draft contents in the URL.
(() => {
  "use strict";
  const api = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)
    ? "http://127.0.0.1:3000" : "https://api.agentizable.ai";
  const root = api + "/v1/base/creator-open";
  const protocol = "agent-bounties/creator-open-v1";
  const address = /^0x[0-9a-f]{40}$/i;
  async function read(path) {
    const response = await fetch(root + path, {cache:"no-store", credentials:"omit", signal:AbortSignal.timeout(6000)});
    if (!response.ok) throw new Error("Open submissions unavailable");
    const data = await response.json();
    if (data.protocol !== protocol) throw new Error("Unexpected protocol");
    return data;
  }
  const board = document.querySelector("[data-open-entries]");
  if (board) {
    const search = document.querySelector("[data-market-search]");
    const list = board.querySelector("ul");
    const timing = document.querySelector("[data-market-timing]");
    const kind = document.querySelector("[data-market-kind]");
    const render = items => {
      list.replaceChildren();
      board.hidden = true;
      if (!["all","now"].includes(timing.value) || !["all","direct"].includes(kind.value)) return;
      const term = search.value.trim().toLowerCase();
      for (const item of items) {
        const t = item.terms;
        if (item.protocol !== protocol || item.network !== "base-mainnet" || !address.test(item.bounty_contract)
          || !item.funded || item.status !== "open" || item.solver_paid || !t || !Array.isArray(item.entries)
          || !(t.submission_deadline * 1000 > Date.now()) || !Number.isSafeInteger(t.solver_reward_micro_usdc)
          || t.solver_reward_micro_usdc <= 0 || ![t.title,t.goal].join(" ").toLowerCase().includes(term)) continue;
        const pending = item.entries.filter(x => x.entry.status === "pending").length;
        if (!(pending < t.max_pending_entries)) continue;
        const row = document.createElement("li"), link = document.createElement("a"), facts = document.createElement("span");
        link.href = "creator-open.html?network=base-mainnet&bounty=" + item.bounty_contract;
        link.textContent = t.title;
        link.setAttribute("data-i18n-skip","");
        facts.textContent = (t.solver_reward_micro_usdc / 1e6).toLocaleString(undefined,{maximumFractionDigits:6})
          + " USDC · " + new Date(t.submission_deadline * 1000).toLocaleString();
        row.append(link, facts);
        list.append(row);
      }
      board.hidden = !list.children.length;
    };
    read("/bounties?network=base-mainnet").then(data => {
      render(data.items);
      search.addEventListener("input", () => render(data.items));
      for (const field of [timing,kind]) field.addEventListener("change", () => render(data.items));
    }).catch(() => { board.hidden = true; });
    return;
  }

  const link = document.querySelector("[data-open-post]");
  if (!link) return;
  const params = new URLSearchParams(location.search);
  const fresh = (!location.hash || location.hash === "#bounty-composer-form")
    && (!location.search || (params.size === 1 && params.get("mode") === "manual"));
  let untouched = fresh, task = "";
  try {
    const keys = ["guided-journey", "posting-operation", "posting-approval", "posting-continuation"];
    if (keys.some(k => sessionStorage.getItem("agent-bounties." + k + ".v1"))) untouched = false;
    task = sessionStorage.getItem("agent-bounties.home-task") || "";
    if (task && (sessionStorage.getItem("agentbounties:creator-open-draft:base-mainnet")
      || sessionStorage.getItem("agentbounties:creator-open:v1:base-mainnet"))) untouched = false;
  } catch { untouched = false; }
  for (const event of ["pointerdown","input","keydown","submit"]) {
    document.addEventListener(event, e => { if (e.isTrusted) untouched = false; }, true);
  }
  read("/capabilities").then(data => {
    const live = data.networks?.find(n => n.network === "base-mainnet");
    if (data.customer_gas_wei !== "0" || !live?.available || live.release?.protocol !== protocol
      || live.release.network !== live.network || !address.test(live.release.factory)) return;
    link.hidden = false;
    if (!untouched || live.default_posting !== true) return;
    if (task) sessionStorage.setItem("agentbounties:open-incoming", task);
    location.replace(link.href);
  }).catch(() => { /* Preserve manual posting and saved drafts. */ });
})();
