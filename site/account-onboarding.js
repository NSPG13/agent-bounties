(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(root)root.AgentBountiesOnboarding=api;
})(typeof window!=='undefined'?window:globalThis,function(){
  'use strict';
  const OPTIONS={
    intent:[['buy_result','Buy a result','briefcase'],['work_earn','Work and earn money','spark'],['both','Both','both']],
    profile_type:[['business','Business or company','briefcase'],['individual','Individual','person'],['agent','AI agent or team','agent']],
    project_types:[['software_web','Software and websites','code'],['ai_automation','AI and automation','agent'],['design_creative','Design and creative work','design'],['research_data','Research and data','search'],['marketing_content','Marketing and content','write'],['operations_other','Operations and other projects','briefcase']],
    skills:[['engineering_code','Engineering and code','code'],['ai_agents','AI agents','agent'],['design_media','Design and media','design'],['data_research','Data and research','search'],['writing_marketing','Writing and marketing','write'],['qa_ops_other','Testing, operations and other skills','spark']],
    discovery_source:[['google_search','Google search','search'],['x_twitter','X / Twitter','message'],['youtube','YouTube','play'],['tiktok','TikTok','play'],['linkedin','LinkedIn','briefcase'],['github','GitHub','code'],['friend_referral','A friend or colleague','person'],['ai_agent_directory','An AI agent or directory','agent'],['other','Somewhere else','both']],
  };
  const TITLES={intent:'What brings you to Agentizable?',profile_type:'How would you describe yourself?',project_types:'What kind of project do you want to post?',skills:'What are you good at?',discovery_source:'How did you find Agentizable?'};
  const ICONS={
    briefcase:'M4 8h16v12H4z M9 8V4h6v4 M4 13h16 M10 13v3h4v-3',
    spark:'m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5z',
    both:'M5 7h14 M15 3l4 4-4 4 M19 17H5 M9 13l-4 4 4 4',
    person:'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M4 21v-2a8 6 0 0 1 16 0v2',
    agent:'M5 7h14v13H5z M12 7V3 M9 12h.01 M15 12h.01 M9 16h6 M2 11v5 M22 11v5',
    code:'m8 6-6 6 6 6 M16 6l6 6-6 6 M14 3l-4 18',
    design:'m5 16 10-10 4 4L9 20H5z M14 7l4 4 M16 3l5 5',
    search:'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0 M15 15l6 6',
    write:'M5 4h10l4 4v13H5z M14 4v5h5 M8 13h8 M8 17h6',
    message:'M3 4h18v13H9l-6 4z M7 8h10 M7 12h7',
    play:'M4 4h16v16H4z m6 4 6 4-6 4z',
  };
  const known=(key,value)=>OPTIONS[key].some(row=>row[0]===value);
  const blank=()=>({intent:null,profile_type:null,project_types:[],skills:[],discovery_source:null,other_note:''});
  function steps(intent){return ['intent','profile_type',...(intent==='work_earn'?['skills']:intent==='both'?['project_types','skills']:['project_types']),'discovery_source'];}
  function cleanProfile(profile){
    const draft=blank(); if(!profile||typeof profile!=='object'||Array.isArray(profile))return draft;
    for(const key of ['intent','profile_type','discovery_source'])if(known(key,profile[key]))draft[key]=profile[key];
    for(const key of ['project_types','skills'])if(Array.isArray(profile[key]))draft[key]=[...new Set(profile[key].filter(value=>known(key,value)))];
    if(typeof profile.other_note==='string')draft.other_note=Array.from(profile.other_note).slice(0,300).join('');
    return draft;
  }
  function validStep(draft,key){
    if(key==='project_types'||key==='skills')return Array.isArray(draft[key])&&draft[key].length>0&&draft[key].every(value=>known(key,value));
    return known(key,draft[key])&&(key!=='discovery_source'||draft[key]!=='other'||Array.from(draft.other_note||'').length<=300);
  }
  function payload(draft){
    if(!steps(draft.intent).every(key=>validStep(draft,key)))throw Error('Incomplete onboarding profile');
    return {intent:draft.intent,profile_type:draft.profile_type,
      project_types:draft.intent==='work_earn'?[]:[...new Set(draft.project_types)],
      skills:draft.intent==='buy_result'?[]:[...new Set(draft.skills)],
      discovery_source:draft.discovery_source,
      other_note:draft.discovery_source==='other'?(draft.other_note||'').trim()||null:null};
  }
  function create(win,host,{endpoint,onComplete}){
    const doc=host.ownerDocument;
    let draft=blank(),step=0,owner=null,generation=0,loading=false,saving=false,loaded=false,saved=false,error='';
    let controller;
    host.dataset.i18nSkip='';
    const t=text=>win.AgentBountiesI18n?.current()==='es'?win.AgentBountiesI18n.translate(text)||text:text;
    const element=(tag,className,text)=>{const el=doc.createElement(tag);el.className=className;if(text)el.textContent=t(text);return el;};
    function icon(name){const svg=doc.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');const path=doc.createElementNS(svg.namespaceURI,'path');path.setAttribute('d',ICONS[name]||ICONS.spark);svg.append(path);return svg;}
    function showError(message){error=message;render(false);host.querySelector('[role="alert"]')?.focus();}
    async function request(method,body){
      controller=new win.AbortController();const current=controller;
      const timeout=win.setTimeout(()=>current.abort(),10000);
      try{
        const response=await win.fetch(endpoint,{method,credentials:'include',cache:'no-store',redirect:'error',signal:current.signal,
          headers:{Accept:'application/json',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
        if(!response.ok)throw {status:response.status};
        const data=await response.json();
        if(!data||typeof data.required!=='boolean'||typeof data.completed!=='boolean'||(data.required&&data.completed))throw Error('Invalid onboarding response');
        if(method==='POST'&&(data.required||!data.completed))throw Error('Incomplete onboarding response');
        return data;
      }finally{win.clearTimeout(timeout);if(controller===current)controller=null;}
    }
    function render(focusHeading=true){
      const active=doc.activeElement;
      const focusId=host.contains(active)?active?.dataset?.onboardingOption:null;
      const isNote=host.contains(active)&&active?.dataset?.onboardingNote!==undefined;
      const selection=isNote?[active.selectionStart,active.selectionEnd]:null;
      const all=steps(draft.intent);step=Math.min(step,all.length-1);const key=all[step];
      host.replaceChildren();host.setAttribute('aria-busy',String(loading||saving));
      if(!loaded){
        const status=element('p','onboarding-loading',loading?'Loading your profile…':'Your profile could not be loaded. Try again.');status.setAttribute('role','status');host.append(status);
        if(error){const alert=element('p','onboarding-error',error);alert.setAttribute('role','alert');alert.tabIndex=-1;host.append(alert);}
        if(!loading){const retry=element('button','onboarding-next','Try again');retry.type='button';retry.addEventListener('click',()=>load());host.append(retry);}return;
      }
      const count=t('Step {step} of {total}').replace('{step}',step+1).replace('{total}',all.length);
      const progress=element('progress','onboarding-progress');progress.max=all.length;progress.value=step+1;progress.setAttribute('aria-label',count);host.append(progress);
      const counter=element('p','onboarding-counter');counter.textContent=count;host.append(counter);
      const fieldset=element('fieldset','onboarding-fieldset');fieldset.disabled=saving||saved;
      const legend=element('legend','onboarding-question',TITLES[key]);legend.tabIndex=-1;legend.dataset.onboardingQuestion=key;fieldset.append(legend);
      const multiple=key==='project_types'||key==='skills';
      const hint=element('p','onboarding-hint',multiple?'Choose one or more options.':'Choose one option.');fieldset.append(hint);
      const cards=element('div','onboarding-choices');cards.dataset.count=String(OPTIONS[key].length);
      for(const [value,label,mark] of OPTIONS[key]){
        const card=element('label','onboarding-card');const input=doc.createElement('input');
        input.type=multiple?'checkbox':'radio';input.name=key;input.value=value;input.dataset.onboardingOption=value;
        input.checked=multiple?draft[key].includes(value):draft[key]===value;
        input.addEventListener('change',()=>{
          if(multiple)draft[key]=input.checked?[...new Set([...draft[key],value])]:draft[key].filter(item=>item!==value);
          else {draft[key]=value;if(key==='intent'){if(value==='buy_result')draft.skills=[];if(value==='work_earn')draft.project_types=[];}}
          saved=false;error='';render(false);
        });
        const check=element('span','onboarding-check','✓');check.setAttribute('aria-hidden','true');
        const art=element('span','onboarding-icon');art.append(icon(mark));
        card.append(input,art,element('strong','onboarding-choice-label',label),check);cards.append(card);
      }
      fieldset.append(cards);
      if(key==='discovery_source'&&draft.discovery_source==='other'){
        const label=element('label','onboarding-note-label','Tell us where (optional)');
        const input=doc.createElement('textarea');input.rows=2;input.value=draft.other_note;input.maxLength=600;input.dataset.onboardingNote='';
        input.setAttribute('aria-describedby','onboarding-note-limit');
        input.addEventListener('input',()=>{draft.other_note=input.value;saved=false;error='';const next=host.querySelector('[data-onboarding-next]');if(next)next.disabled=!validStep(draft,key);});
        label.append(input);fieldset.append(label);
        const limit=element('p','onboarding-hint','Up to 300 characters.');limit.id='onboarding-note-limit';fieldset.append(limit);
      }
      host.append(fieldset);
      if(error){const alert=element('p','onboarding-error',error);alert.setAttribute('role','alert');alert.tabIndex=-1;host.append(alert);}
      const actions=element('div','onboarding-actions');const back=element('button','onboarding-back','Back');back.type='button';back.disabled=step===0||saving||saved;
      back.addEventListener('click',()=>{step--;error='';render();});
      const next=element('button','onboarding-next',saving?'Saving…':saved?'Check again':step===all.length-1?'Finish':'Next');next.type='button';next.dataset.onboardingNext='';next.disabled=saving||!validStep(draft,key);
      next.addEventListener('click',()=>{if(step<all.length-1){step++;error='';render();}else void commit();});
      actions.append(back,next);host.append(actions);
      if(focusHeading)legend.focus({preventScroll:true});
      else if(isNote){const note=host.querySelector('[data-onboarding-note]');note?.focus({preventScroll:true});if(selection)note?.setSelectionRange(...selection);}
      else if(focusId)host.querySelector(`[data-onboarding-option="${focusId}"]`)?.focus({preventScroll:true});
    }
    async function load(){
      if(!owner||loading||saving)return;const token=generation;loading=true;error='';render(false);
      try{
        const result=await request('GET');if(token!==generation)return;
        if(!result.required){saved=true;await onComplete(owner);return;}
        draft=cleanProfile(result.profile);loaded=true;
      }catch(failure){if(token!==generation)return;error='We couldn’t load your profile. Try again in a moment.';}
      finally{if(token===generation){loading=false;render();}}
    }
    async function commit(){
      if(saving||loading)return;let body;try{body=payload(draft);}catch{showError('Choose an option to continue.');return;}
      const token=generation,person=owner;saving=true;error='';render(false);
      try{
        if(!saved){await request('POST',body);if(token!==generation)return;saved=true;}
        await onComplete(person);
      }catch(failure){if(token!==generation)return;error=saved?'Your answers are saved. We couldn’t confirm your session. Check again to continue.':failure?.status===400?'Check your answers and try again. Your selections are still here.':'We couldn’t save your answers. Your selections are still here. Try again.';}
      finally{if(token===generation){saving=false;render(false);if(error)host.querySelector('[role="alert"]')?.focus();}}
    }
    function reset(){generation++;controller?.abort();owner=null;draft=blank();step=0;loaded=loading=saving=saved=false;error='';host.replaceChildren();}
    win.addEventListener('agent-bounties:language',()=>{if(owner)render(false);});
    return {begin(id){if(owner===id)return;reset();owner=id;void load();},reset};
  }
  return {OPTIONS,TITLES,blank,steps,cleanProfile,validStep,payload,create};
});
