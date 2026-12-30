/* One question per step. Existing draft and payment handlers remain the source of truth. */
(() => {
  "use strict";
  const f=document.getElementById("bounty-composer-form"); if(!f)return;
  const q=s=>f.querySelector(s), mode=q("[data-brief-mode]"), next=q("[data-guided-next]"), back=q("[data-guided-back]"), submit=q("[data-composer-submit]"), count=q("[data-question-count]"), bar=q("progress");
  const find=(sel,closest=".brief-field")=>{const el=q(sel);return closest?el?.closest(closest):el;};
  const steps=[
    ["mode",find("#brief-mode")],["assistant",q("[data-ai-choice]")],["objective",find("#brief-objective")],["description",find("#bounty-composer-input")],
    // Who checks the work comes before how it is checked; the test and its evidence schema share one step (owner, Dec 29).
    ["evaluation",q(".brief-choice")],["tests",q("[data-code-tests]")],["criteria",find("#brief-criteria")],
    ["images",q("[data-bounty-images]")],["files",q("[data-brief-files]")],
    ["budget",find("#brief-budget")],["days",find("#brief-days")]
  ].filter(([,el])=>el);
  // Someone who comes back to written work goes to it, not to "How would you like to prepare it?".
  const work=()=>list().find(([key])=>!["mode","assistant"].includes(key))[0];
  const chosen=()=>extension||mode.value==="ai";
  let active="mode";const isTests=()=>q("[value=code_tests]").checked;
  function list(){const manual=mode.value==="manual";return steps.filter(([key,el])=> (key!=="mode"||!mode.disabled) && (key!=="assistant"||(!mode.disabled&&chosen())) && (!["objective","criteria","evaluation","tests"].includes(key)||manual) && (key!=="tests"||isTests()) && (!["images","files"].includes(key)||!el.hidden));}
  // The select says who fills in the form. The extension works on the form itself, so it keeps "manual", and its
  // button is only marked once the person picks it.
  let extension=false;
  function pressed(){
    if(mode.value==="ai")extension=false;
    for(const c of f.querySelectorAll("[data-brief-mode-choice]")){
      const on=c.dataset.briefModeChoice==="ai"?mode.value==="ai":extension;
      c.setAttribute("aria-pressed",String(on));c.disabled=mode.disabled;
    }
    q("[data-ai-extensions]")?.toggleAttribute("hidden",!extension);q("[data-ai-apps]")?.toggleAttribute("hidden",mode.value!=="ai");
  }
  function draw(key,focus=false){
    pressed();
    const l=list();let i=l.findIndex(s=>s[0]===key);if(i<0)i=l.findIndex(s=>s[0]===work()); active=l[i][0];
    for(const [n,el] of steps)el.toggleAttribute("data-question-off",n!==active);
    for(const sec of f.querySelectorAll(".brief-group"))sec.toggleAttribute("data-question-off",!sec.contains(l[i][1]));
    q("[data-guided-progress]").hidden=false;// The logos are a question too, counted before the first choice adds them.
    const total=l.length+(active==="mode"&&!chosen()?1:0);bar.max=total;bar.value=i+1;count.textContent=document.documentElement.lang==="es"?"Pregunta "+(i+1)+" de "+total:"Question "+(i+1)+" of "+total;
    // Choosing answers the first question, so it has no Continue (owner, Dec 30).
    const last=i===l.length-1;back.hidden=i===0;next.hidden=last||active==="mode";submit.hidden=!last;
    // The box for the AI's draft shows at the last step, and with the app logos when "Use my AI app" is chosen.
    const aiNow=active==="assistant"&&mode.value==="ai";
    const ai=q("[data-ai-options]");if(ai)ai.toggleAttribute("data-question-off",!(last||aiNow));
    if(focus)l[i][1].querySelector("textarea:not([disabled]), input:not([type=hidden]):not([hidden]):not([disabled]), select:not([disabled]):not([hidden]), button:not([hidden]):not([disabled])")?.focus({preventScroll:true});
    // The next question starts under the header, with its title in view.
    if(focus){const top=q("[data-guided-progress]").getBoundingClientRect().top,edge=(document.querySelector(".ab-site-header")?.offsetHeight||0)+16;if(top<edge)window.scrollBy({top:top-edge,behavior:"instant"});}
  }
  function valid(){
    const el=steps.find(([n])=>n===active)[1];
    if(active==="budget"){
      const input=q("[data-guided-amount]"),currency=q("[data-budget-unit]");
      const error=!window.AgentizableBudget?.ready?"Wait for the exchange rate or choose another currency.":"";
      currency.setCustomValidity(error);if(!currency.reportValidity())return false;
      input.setCustomValidity(!q("[data-brief-budget]").value?"Enter a valid amount for this currency.":"");
    }
    for(const node of el.querySelectorAll("input,textarea,select")) if(!node.disabled && !node.hidden && node.type!=="hidden" && !node.reportValidity())return false;
    return true;
  }
  function move(delta){const l=list(),i=l.findIndex(x=>x[0]===active);if(l[i+delta])draw(l[i+delta][0],true);}
  function step(delta){
    if(delta>0&&!valid())return;
    // The test file is checked in a dialog before the next question.
    if(delta>0&&active==="tests"&&window.AgentizableTestFile){window.AgentizableTestFile.review(()=>move(1));return;}
    move(delta);
  }
  next.addEventListener("click",()=>step(1));back.addEventListener("click",()=>step(-1));
  f.addEventListener("input",e=>{if(e.target.matches("[data-guided-amount],[data-budget-unit]")){q("[data-budget-unit]").setCustomValidity("");q("[data-guided-amount]").setCustomValidity("");}});
  f.addEventListener("keydown",e=>{if(e.key!=="Enter"||e.isComposing||e.target.matches("textarea,select,button,summary,[type=file]")||next.hidden)return;e.preventDefault();step(1);});
  document.addEventListener("submit",e=>{if(e.target===f&&submit.hidden){e.preventDefault();e.stopImmediatePropagation();if(!next.hidden)step(1);}},true);
  f.addEventListener("invalid",e=>{const pair=steps.find(([,el])=>el.contains(e.target));if(pair&&active!==pair[0])draw(pair[0]);},true);
  for(const c of [mode,...f.querySelectorAll("[data-brief-evaluation]")])c.addEventListener("change",()=>draw(active));
  document.querySelector("[data-revise-card]")?.addEventListener("click",()=>draw(work(),true));
  document.querySelector("[data-form-jump]")?.addEventListener("click",()=>draw("objective",true));
  window.addEventListener("agent-bounties:journey",()=>draw(active));
  window.addEventListener("agent-bounties:language",()=>draw(active));
  window.addEventListener("posting-form-filled",e=>{const field=e.detail?.field;draw(({benchmark:"tests",evidence_schema:"tests",delivery_window_days:"days",delivery_deadline:"days",objective:"objective",budget_currency:"budget",total_budget_usdc:"budget",acceptance_criteria:"criteria"})[field] || (field?"objective":"days"),true);});
  // Buttons for "How would you like to prepare it?" (owner, Dec 29): a browser extension or an AI app, each with its logos.
  const choices=[...f.querySelectorAll("[data-brief-mode-choice]")];
  for(const c of choices)c.addEventListener("click",()=>{
    if(mode.disabled)return;
    extension=c.dataset.briefModeChoice==="manual";
    if(mode.value!==c.dataset.briefModeChoice){mode.value=c.dataset.briefModeChoice;mode.dispatchEvent(new Event("change",{bubbles:true}));}
    if(extension){draw("assistant",true);return;}
    const idea=(q("#bounty-composer-input")?.value||"").trim()||(document.documentElement.lang==="es"?"Quiero publicar un proyecto en Agentizable.ai. Pregúntame qué resultado necesito y prepara el brief.":"I want to post a project on Agentizable.ai. Ask me what result I need, then prepare the brief.");
    try{window.AgentBountyAI?.show(idea);}catch(_){/* The AI panel shows its own status. */}
    draw("assistant",true);
  });
  mode.addEventListener("change",pressed);
  new MutationObserver(pressed).observe(mode,{attributes:true,attributeFilter:["disabled"]});
  const brief=window.AgentBountiesWorkflow?.createClient(window).load()?.brief;
  f.dataset.guided="true";pressed();draw(brief?.objective||brief?.description||brief?.goal?work():active);
})();
