/* Presentation only: no purchase, signing, or provider-order completion. */
(() => {
  "use strict";
  const $ = selector => document.querySelector(selector);
  let snapshot = null, view = "method", previous = "", lastAccount = null, selectedBrand = null;
  function text(selector, value) { const node = $(selector); if (node && node.textContent !== value) node.textContent = value; }
  function feedback(message, tone) { const output = $("[data-topup-feedback]"); output.textContent = message; output.hidden = !message; output.dataset.tone = tone; }
  let onrampConfigured=false, onrampBusy=false;
  const onramp = $("[data-corp-onramp]");
  if (onramp) {
    fetch("https://api.agentizable.ai/v1/managed-service/funding-options",{cache:"no-store",redirect:"error"})
      .then(r=>r.ok?r.json():{}).then(r=>{onrampConfigured=r.wallet_onramp_configured===true;render();}).catch(()=>{});
    onramp.addEventListener("click",async event=>{
      if (!event.isTrusted || !onrampConfigured || onrampBusy || !snapshot?.fresh || snapshot.usdc===null || !snapshot.account) return;
      const wallet=snapshot.account, short=snapshot.required-snapshot.usdc; if(short<=0n)return;
      const cents=(short+9999n)/10000n;
      onrampBusy=true;onramp.disabled=true;
      try {
        const res=await fetch("https://api.agentizable.ai/v1/managed-service/crypto-onramp/session",{
          method:"POST",credentials:"include",cache:"no-store",redirect:"error",referrerPolicy:"no-referrer",signal:AbortSignal.timeout(20000),
          headers:{"Content-Type":"application/json",Accept:"application/json"},body:JSON.stringify({wallet_address:wallet,destination_amount:(cents/100n)+"."+(cents%100n).toString().padStart(2,"0")})});
        if(!res.ok)throw new Error(res.status===401||res.status===403?"Sign in and link this Base wallet before using Stripe.":"Stripe could not start this purchase. You can still use your wallet app.");
        const r=await res.json(), u=new URL(r.redirect_url);
        if(snapshot.account!==wallet || !r.livemode || r.wallet_address.toLowerCase()!==wallet.toLowerCase() || r.destination_network!=="base" || r.bounty_funded!==false || u.origin!=="https://crypto.link.com" || u.username||u.password||u.pathname!=="/"||u.hash||[...u.searchParams].length!==1||!/^[-_a-zA-Z0-9]+$/.test(u.searchParams.get("session_hash")||""))throw new Error("Stripe did not confirm this wallet and network.");
        window.location.assign(u.href);
      }catch(e){feedback(e.message,"error");}finally{onrampBusy=false;render();}
    });
  }
  function render(s = snapshot) {
    if (!s) return;
    snapshot = s;
    if (s.account !== lastAccount) { view = new URLSearchParams(window.location.search).get("source") === "moonpay" ? "moonpay" : "method"; selectedBrand = null; lastAccount = s.account; }
    const units = value => window.AgentBountiesFundingReadiness.formatUnits(value);
    const short = s.usdc === null ? null : s.required > s.usdc ? s.required - s.usdc : 0n;
    if(onramp){
      onramp.hidden=!onrampConfigured;
      $("[data-corp-onramp-note]").hidden=!onrampConfigured;
      onramp.disabled=onrampBusy||!s.fresh||short===null||short<=0n;
    }
    const ready = s.fresh && short === 0n;
    // Wallet liquidity and provider-order completion are different facts.
    // Keep the uncertain order recorded, but do not trap an adequately funded wallet.
    const active = !s.account ? "wallet" : ready ? "ready" : view === "moonpay" ? "moonpay" : s.pending ? "pending" : view;
    const buying = $("[data-onramp-asset]").value === "eth" ? "ETH" : "USDC";
    const copy = {
      wallet: ["Which wallet will receive the money?", "Use the same wallet as your project."],
      method: ["Add money to your wallet", "Choose how you want to add it."],
      "wallet-buy": selectedBrand ? [selectedBrand === "coinbase" ? "Open your Base app" : selectedBrand === "metamask" ? "Open MetaMask" : "MoonPay is not ready here", selectedBrand === "moonpay" ? "Full project payments are not available here yet." : `Buy ${buying} on Base.`] : ["Choose your wallet app", "Keep using the same wallet."],
      card: ["Buy with a card", "Choose where to buy."],
      moonpay: ["Use money in MoonPay", "Send it to the wallet shown above."],
      pending: ["Waiting for money", "Already paid? Keep this page open."],
      ready: ["Your wallet has enough USDC", "Continue to review your payment for the project."],
    }[active];
    $(".topup-guide").dataset.view = active;
    $(".topup-guide").setAttribute("aria-busy", String(s.busy));
    text("#onramp-title", copy[0]); text("[data-topup-instruction]", copy[1]);
    for (const panel of document.querySelectorAll("[data-topup-panel]")) panel.hidden = panel.dataset.topupPanel !== active;
    const need = short === null || !s.fresh ? "Checking your Base balance…" : short > 0n ? `${units(short)} USDC still needed` : "Base USDC available for project review";
    text("[data-topup-needed]", s.error ? "Balance unavailable" : need);
    text("[data-topup-wallet-detail]", buying === "USDC" ? need : "ETH on Base · for the network fee");
    text("[data-topup-card-asset]", `${buying} on Base`);
    $("[data-topup-wallet-brands]").hidden = Boolean(selectedBrand);
    $("[data-topup-brand-instruction]").hidden = !selectedBrand;
    text("[data-topup-brand-instruction]", selectedBrand === "moonpay"
      ? "MoonPay wallet cannot approve this project here yet. Do not buy more there for this project."
      : `In ${selectedBrand === "coinbase" ? "your Base app (Coinbase Wallet)" : "MetaMask"}, tap Buy. Choose ${buying} on Base. Use the address above. Return here when it arrives.`);
    text("[data-topup-transfer-amount]", !s.fresh || short === null ? "Check your balance for the amount." : short > 0n ? `Send ${units(short)} USDC on Base` : "Enough Base USDC to return to your project");
    text("[data-topup-transfer-instruction]", s.fresh && short === 0n
      ? "Your project wallet has enough USDC. Return to the saved project to check gas sponsorship and sign the exact funding request."
      : "In the MoonPay phone app, tap Send. Choose USDC on Base. Paste the wallet address above.");
    $("[data-topup-wallet]").hidden = !s.account;
    text("[data-topup-address]", s.account || "");
    const connected = s.connection?.connected && s.connection.address?.toLowerCase() === s.account;
    const base = s.connection?.chain_id === "0x2105";
    text("[data-topup-connection]", connected ? base ? "● Wallet connected · Base" : "● Wallet connected · switch to Base for payment" : s.connection?.connected ? "Different wallet connected · saved address below" : "Wallet address saved · not connected");
    $("[data-topup-connection]").dataset.connected = String(Boolean(connected));
    text("[data-topup-balance]", s.usdc !== null && s.fresh ? `${units(s.usdc)} USDC on Base` : "");
    text("[data-topup-ready-amount]", ready ? `${units(s.usdc)} USDC available ✓` : "");
    $("[data-topup-order-note]").hidden = !s.pending;
    const watch = !s.account ? "" : s.error ? "Balance check failed. Trying again…" : s.busy ? "Checking your balance…" : s.received > 0n ? `${units(s.received)} USDC added since the first check.` : "Watching for money · checks every 5 seconds";
    text("[data-topup-watch]", watch);
    const check = $("[data-refresh-balance]"); check.hidden = !s.account; check.disabled = s.busy;
    check.textContent = s.busy ? "Checking…" : "Check my balance";
    $("[data-topup-back]").hidden = !["wallet-buy", "card", "moonpay"].includes(active);
    for (const selector of ["[data-topup-wallet-buy]", "[data-topup-card-buy]"]) $(selector).disabled = !s.fresh;
    if (active !== previous) { previous = active; $("#onramp-title").focus({ preventScroll: true }); }
  }
  function show(method) {
    if (!["method", "wallet", "card", "moonpay"].includes(method)) throw new Error("Choose wallet or card.");
    view = method === "wallet" ? "wallet-buy" : method;
    feedback("", ""); render();
    // User navigation starts the new screen at its wallet/heading, even when
    // the previous choice was below the fold. Background reads never scroll.
    const header = document.querySelector("[data-site-header]")?.getBoundingClientRect().bottom || 0;
    const top = $(".topup-guide").getBoundingClientRect().top + window.scrollY - header - 12;
    window.scrollTo({ top: Math.max(0, top), behavior: "instant" });
    return { view: $(".topup-guide").dataset.view, purchase_opened: false };
  }
  for (const button of document.querySelectorAll("[data-topup-brand]")) button.addEventListener("click", () => {
    selectedBrand = button.dataset.topupBrand; render();
  });
  $("[data-topup-wallet-buy]").addEventListener("click", () => show("wallet"));
  $("[data-topup-card-buy]").addEventListener("click", () => show("card"));
  for (const button of document.querySelectorAll("[data-topup-moonpay-transfer]")) button.addEventListener("click", () => show("moonpay"));
  $("[data-topup-back]").addEventListener("click", () => {
    if (view === "wallet-buy" && selectedBrand) { selectedBrand = null; render(); }
    else { selectedBrand = null; show("method"); }
  });
  $("[data-topup-copy]").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(snapshot.account); feedback("Wallet address copied.", "success"); }
    catch (_) { feedback("Copy the wallet address shown above.", "error"); }
  });
  window.AgentBountiesTopupGuide = Object.freeze({ render, feedback, show });
})();
