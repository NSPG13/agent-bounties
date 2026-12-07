/* One question per step. Existing draft and payment handlers remain the source of truth. */
(() => {
  "use strict";
  const f=document.getElementById("bounty-composer-form"); if(!f)return;
  const q=s=>f.querySelector(s), mode=q("[data-brief-mode]"), next=q("[data-guided-next]"), back=q("[data-guided-back]"), submit=q("[data-composer-submit]"), count=q("[data-question-count]"), bar=q("progress");
  const find=(sel,closest=".brief-field")=>{const el=q(sel);return closest?el?.closest(closest):el;};
  const steps=[
    ["mode",find("#brief-mode")],["objective",find("#brief-objective")],["description",find("#bounty-composer-input")],["criteria",find("#brief-criteria")],
    ["images",q("[data-bounty-images]")],["evaluation",q(".brief-choice")],["tests",find("#brief-benchmark")],["schema",find("#brief-evidence-schema")],
    ["budget",find("#brief-budget")],["days",find("#brief-days")]
  ].filter(([,el])=>el);
  let active="mode";const isTests=()=>q("[value=code_tests]").checked;
  function list(){const manual=mode.value==="manual";return steps.filter(([key,el])=> (key!=="mode"||!mode.disabled) && (!["objective","criteria","evaluation","tests","schema"].includes(key)||manual) && (!["tests","schema"].includes(key)||isTests()) && (key!=="images"||!el.hidden));}
  function fundingOptions(){
    const picker=q("[data-budget-unit]"), limited=mode.value==="manual" && isTests();
    picker.querySelector('option[value="usd"]').parentElement.disabled=limited;
    q("[data-evaluation-funding-note]").hidden=!limited;
    if(limited && picker.value!=="usdc"){
      picker.value="usdc";picker.dispatchEvent(new Event("change",{bubbles:true}));
    }
  }
  function draw(key,focus=false){
    const l=list();let i=l.findIndex(s=>s[0]===key);if(i<0)i=0; active=l[i][0];
    if(active==="budget")fundingOptions();
    for(const [n,el] of steps)el.toggleAttribute("data-question-off",n!==active);
    for(const sec of f.querySelectorAll(".brief-group"))sec.toggleAttribute("data-question-off",!sec.contains(l[i][1]));
    q("[data-guided-progress]").hidden=false;bar.max=l.length;bar.value=i+1;count.textContent=document.documentElement.lang==="es"?"Pregunta "+(i+1)+" de "+l.length:"Question "+(i+1)+" of "+l.length;
    back.hidden=i===0;next.hidden=i===l.length-1;submit.hidden=!next.hidden;
    const ai=q("[data-ai-options]");if(ai)ai.toggleAttribute("data-question-off",!next.hidden);
    if(focus)l[i][1].querySelector("textarea:not([disabled]), input:not([type=hidden]):not([hidden]):not([disabled]), select:not([disabled]), button:not([hidden])")?.focus();
  }
  function valid(){
    const el=steps.find(([n])=>n===active)[1];
    if(active==="budget"){
      const input=q("[data-guided-amount]"),currency=q("[data-budget-unit]");
      const error=!window.AgentizableBudget?.ready?"Wait for the exchange rate or choose another currency.":mode.value==="manual"&&isTests()&&currency.value!=="usdc"?"Code tests currently require USDC on Base. Choose it here or go back and select human review.":"";
      currency.setCustomValidity(error);if(!currency.reportValidity())return false;
      input.setCustomValidity(!q("[data-brief-budget]").value?"Enter a valid amount for this currency.":"");
    }
    for(const node of el.querySelectorAll("input,textarea,select")) if(!node.disabled && !node.hidden && node.type!=="hidden" && !node.reportValidity())return false;
    return true;
  }
  function step(delta){const l=list(),i=l.findIndex(x=>x[0]===active);if((delta<0||valid())&&l[i+delta])draw(l[i+delta][0],true);}
  next.addEventListener("click",()=>step(1));back.addEventListener("click",()=>step(-1));
  f.addEventListener("input",e=>{if(e.target.matches("[data-guided-amount],[data-budget-unit]")){q("[data-budget-unit]").setCustomValidity("");q("[data-guided-amount]").setCustomValidity("");}});
  f.addEventListener("keydown",e=>{if(e.key!=="Enter"||e.isComposing||e.target.matches("textarea,select,button,summary,[type=file]")||next.hidden)return;e.preventDefault();step(1);});
  document.addEventListener("submit",e=>{if(e.target===f&&!next.hidden){e.preventDefault();e.stopImmediatePropagation();step(1);}},true);
  f.addEventListener("invalid",e=>{const pair=steps.find(([,el])=>el.contains(e.target));if(pair&&active!==pair[0])draw(pair[0]);},true);
  for(const c of [mode,...f.querySelectorAll("[data-brief-evaluation]")])c.addEventListener("change",()=>draw(active));
  document.querySelector("[data-revise-card]")?.addEventListener("click",()=>draw(list()[0][0],true));
  document.querySelector("[data-form-jump]")?.addEventListener("click",()=>draw("objective",true));
  window.addEventListener("agent-bounties:journey",()=>draw(active));
  window.addEventListener("agent-bounties:language",()=>draw(active));
  window.addEventListener("posting-form-filled",e=>{const field=e.detail?.field;draw(({benchmark:"tests",delivery_window_days:"days",delivery_deadline:"days",objective:"objective",budget_currency:"budget",total_budget_usdc:"budget",acceptance_criteria:"criteria"})[field] || (field?"objective":"days"),true);});
  f.dataset.guided="true";draw(active);
})();
