(() => {
  "use strict";
  const client = window.AgentBountiesWorkflow.createClient(window);
  const el = id => document.getElementById(id);
  const contract = () => el("bounty").value.trim().toLowerCase();
  const amount = units => {
    const value = BigInt(units);
    const fraction = (value % 1000000n).toString().padStart(6, "0").replace(/0+$/, "");
    return (value / 1000000n).toString() + (fraction ? "." + fraction : "") + " USDC";
  };
  const initial = new URLSearchParams(location.search).get("bountyContract") || "";
  if (/^0x[0-9a-f]{40}$/i.test(initial)) el("bounty").value = initial;
  let link, revision = 0;
  function reset() {
    revision++;
    link = undefined;
    for (const id of ["review", "payment"]) el(id).hidden = true;
    document.querySelector("iframe").removeAttribute("src");
    el("open").disabled = false;
    el("status").textContent = "";
    el("escrow").textContent = "";
  }
  el("sandbox-form").addEventListener("input", reset);
  el("sandbox-form").addEventListener("submit", async event => {
    event.preventDefault();
    reset();
    const attempt = revision;
    const button = el("sandbox-form").querySelector("button");
    const bounty = contract(), currency = el("currency").value;
    button.disabled = true;
    el("status").textContent = "Checking the bounty and preparing your quote…";
    try {
      const quote = await client.request("/v1/sandbox/bounty-card-checkouts", {bounty, currency, accepts_sandbox_risk: el("risk").checked}, {account:true});
      if (attempt !== revision) return;
      const url = new URL(quote.url);
      if (quote.livemode !== false || quote.bounty.toLowerCase() !== bounty || quote.currency !== currency
          || !["https://sandbox-merchant.coinflow.cash","https://sandbox.coinflow.cash"].includes(url.origin)
          || url.username || url.password) throw new Error("Invalid sandbox checkout response.");
      for (const id of ["reward", "verifier", "fee", "target"]) el(id).textContent = amount(quote[id + "_units"]);
      const rule = {first_proven:"First passing proof wins.", best_score:"Best qualifying score at the deadline wins."}[quote.winner_mode];
      if (!rule) throw new Error("Unknown competition rule.");
      el("winner-rule").textContent = rule + " A winning team shares the reward at its committed amounts.";
      const cents = BigInt(quote.usd_cents);
      el("subtotal").textContent = "The USD subtotal is " + (cents / 100n) + "." + (cents % 100n).toString().padStart(2, "0")
        + ". Your card will be charged in " + currency + " in the sandbox.";
      link = url.href;
      el("review").hidden = false;
      el("status").textContent = "";
    } catch (err) {
      if (attempt === revision) el("status").textContent = ({
        401: "Sign in to your Agentizable account and try again.",
        403: "Link the creator wallet to your signed-in account.",
        409: "This bounty is no longer available for a new card payment.",
        502: "Coinflow or the test network is unavailable. Check escrow status before retrying.",
        503: "Coinflow sandbox checkout is awaiting configuration."
      })[err.status] || err.message;
    } finally { button.disabled = false; }
  });
  el("open").addEventListener("click", () => {
    if (!link) return;
    document.querySelector("iframe").src = link;
    el("payment").hidden = false;
    el("open").disabled = true;
  });
  el("refresh").addEventListener("click", async () => {
    if (!el("bounty").reportValidity()) return;
    const bounty = contract(), attempt = revision;
    try {
      const history = await client.request("/v1/base/open-competition-v2-beta3/events?network=base-sepolia&bounty_contract=" + bounty);
      if (attempt !== revision) return;
      if (history.network !== "base-sepolia" || history.protocol_version !== "agent-bounties/open-competition-v2-beta3")
        throw new Error("Unexpected competition history.");
      const created = history.events.find(e => e.kind === "canonical_competition_created"
        && e.contract_address?.toLowerCase() === history.factory_contract?.toLowerCase()
        && e.data?.competition?.toLowerCase() === bounty);
      const events = history.events.filter(e => created && e.bounty_id === created.bounty_id && e.contract_address?.toLowerCase() === bounty);
      const settled = events.find(e => e.kind === "competition_settled");
      const winner = settled?.data?.solver;
      if (settled && /^0x[0-9a-f]{40}$/i.test(winner)) {
        el("escrow").textContent = "The verified reward reached the winning entry " + winner
          + ". For a team, each member’s payment is recorded separately by its team contract.";
      } else if (events.some(e => e.kind === "competition_cancelled")) {
        el("escrow").textContent = "Competition cancelled. Check the contribution contract for the refundable amount.";
      } else if (events.some(e => e.kind === "competition_activated")) {
        el("escrow").textContent = "Competition funded and open for proofs.";
      } else {
        el("escrow").textContent = created ? "Competition awaiting full funding." : "No indexed test competition found at this address.";
      }
    } catch (err) { if (attempt === revision) el("escrow").textContent = err.message; }
  });
})();
