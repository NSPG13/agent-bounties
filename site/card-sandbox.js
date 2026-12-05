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
      const quote = await client.request("/v1/sandbox/bounty-card-checkouts", {bounty, currency}, {account:true});
      if (attempt !== revision) return;
      const url = new URL(quote.url);
      if (quote.livemode !== false || quote.bounty.toLowerCase() !== bounty || quote.currency !== currency
          || !["https://sandbox-merchant.coinflow.cash","https://sandbox.coinflow.cash"].includes(url.origin)
          || url.username || url.password) throw new Error("Invalid sandbox checkout response.");
      for (const id of ["reward", "verifier", "fee", "target"]) el(id).textContent = amount(quote[id + "_units"]);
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
      const items = await client.request("/v1/base/autonomous-bounties/feed?network=base-sepolia&claimable_only=false");
      if (attempt !== revision) return;
      const item = items.find(i => i.bounty_contract?.toLowerCase() === bounty
        && i.protocol_version === "agent-bounties/autonomous-v2" && i.terms_valid);
      const settled = item?.events?.find(e => e.kind === "bounty_settled" && e.contract_address?.toLowerCase() === bounty
        && e.bounty_id === item.bounty_id);
      el("escrow").textContent = settled ? "Solver payment confirmed on Base Sepolia."
        : item ? "Escrow status is " + item.status + ". Funded " + amount(item.funded_amount) + " of " + amount(item.target_amount) + "."
        : "No indexed test bounty found at this address.";
    } catch (err) { if (attempt === revision) el("escrow").textContent = err.message; }
  });
})();
