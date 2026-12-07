/* The local amount is a budget preference. Only the reviewed quote determines the charge. */
(() => {
  "use strict";
  const q = selector => document.querySelector(selector);
  const unit=q("[data-budget-unit]"), local=q("[data-guided-amount]"), canonical=q("[data-brief-budget]"), help=q("[data-budget-help]"), retry=q("[data-retry-budget]");
  if (!unit || !local) return;
  let epoch=0, valid=null, timer, pending=false;
  const known = value => [...unit.options].some(o=>o.value===value);
  const rounded=(a,b)=>(a+b/2n)/b;
  function sync() {
    canonical.value="";
    if (!valid || local.value==="" || !/^\d+(\.\d+)?$/.test(local.value)) return;
    const [whole,frac=""]=local.value.split("."); if(frac.length>valid.digits || whole.length>12)return;
    const minor=BigInt(whole+frac.padEnd(valid.digits,"0")); if(minor%valid.inc)return;
    const cents=rounded(minor*valid.d*100n,valid.n);
    canonical.value=String(cents/100n)+"."+String(cents%100n).padStart(2,"0");
  }
  function announce(){ sync();window.dispatchEvent(new Event("guided-budget-change")); }
  async function select(keepAmount=false,restoreValue){
    const id=++epoch,code=unit.value;clearTimeout(timer);pending=true;valid=null;retry.hidden=true;
    if(!keepAmount)local.value="";
    if(restoreValue!=null)local.value=restoreValue;
    local.disabled=true;help.textContent="Checking the budget currency…";sync();
    try {
      let n=100,d=1,digits=2,inc=1,ttl=0;
      if(!["usd","usdc"].includes(code)){
        const r=await fetch("https://api.agentizable.ai/v1/managed-service/budget-rate/"+code,{cache:"no-store",signal:AbortSignal.timeout(10000)});
        if(!r.ok)throw Error(); const j=await r.json();if(id!==epoch)return;
        ({digits,increment:inc}=j);({minor_units_per_usdc_numerator:n,minor_units_per_usdc_denominator:d}=j.basis);
        ttl=j.basis.valid_until*1000-Date.now();
        if(j.currency!==code || !(ttl>0 && ttl<=3600000))throw Error();
      }
      if(![n,d,inc].every(k=>Number.isSafeInteger(k)&&k>0)||![0,2,3].includes(digits))throw Error();
      valid={n:BigInt(n),d:BigInt(d),inc:BigInt(inc),digits}; local.disabled=false;local.step=String(inc/(10**digits));
      local.min=String(Number((222n*valid.n+100n*valid.d*valid.inc-1n)/(100n*valid.d*valid.inc)*valid.inc)/10**digits);
      local.placeholder=String(Math.ceil(20*n/d/inc)*inc/(10**digits));
      help.textContent=code==="usdc"?"Your wallet pays USDC on Base and network fees in ETH. The bounty opens after network confirmation.":"Card posting can take several business days. Your quote shows the USD total, including fees. Stripe shows any available currency conversion before payment.";
      if(ttl)timer=setTimeout(()=>select(true),ttl);
    } catch(_){if(id!==epoch)return;help.textContent="Exchange rate unavailable. Retry or select another currency.";retry.hidden=false;}
    if(id===epoch){pending=false;announce();}
  }
  local.addEventListener("input",()=>{sync();canonical.dispatchEvent(new Event("input",{bubbles:true}));});
  unit.addEventListener("change",()=>{select(false);announce();});retry.addEventListener("click",()=>select(true));
  window.AgentizableBudget={get currency(){return unit.value},get local(){return local.value},get ready(){return !!valid&&!pending},restore(code,amount){if(!known(code))return;if(unit.value!==code){unit.value=code;select(false,amount);}else if(document.activeElement!==local && amount!=null){local.value=amount;sync();}},select};
  select(true);
})();
