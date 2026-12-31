(() => {
  'use strict';
  const ui = name => document.getElementById('contest-' + name);
  const workflow = window.AgentBountiesWorkflow;
  const origin = workflow.apiBase(location);
  const api = origin + '/v1/base/open-competition-v4';
  const word = /^0x[0-9a-f]{64}$/i;
  const status = text => { if (ui('status')) ui('status').textContent = text; };
  const rules = tests => tests
    ? 'Anyone can enter until the deadline or a winner is selected. There is no submission count limit. The first passing test result recorded wins.'
    : 'Up to 64 entries can await review at once. Each has its own 48-hour review window. The first approval wins.';
  async function request(path, body) {
    const response = await fetch(api + path, {
      cache:'no-store', redirect:'error', signal:AbortSignal.timeout(15000),
      credentials:path === '/card-quotes' ? 'include' : 'omit',
      ...(body ? {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)} : {})
    });
    if (!response.ok) throw Error(response.status === 401 ? 'Sign in and try again.' :
      response.status === 422 && (body?.test_document || body?.brief?.test_document) ? 'Check your deadline, prize and test. The brief and compressed test must fit in 24,000 bytes together.' :
      response.status === 422 ? 'Check your prize, acceptance criteria and submission deadline.' :
      'The service could not confirm this request. Refresh to check its status.');
    return response.json();
  }
  const detail = id => 'open-contest.html?bounty=' + encodeURIComponent(id);
  async function board(panel) {
    const button = panel.querySelector('button');
    let cursor = null;
    async function page() {
      button.disabled = true;
      try {
        const batch = await request('/bounties' + (cursor === null ? '' : '?before=' + cursor));
        const items = await Promise.allSettled(batch.ids.filter(id => word.test(id)).map(id => request('/bounties/'+id)));
        for (const {value:b} of items) {
          if (b?.status !== 'open' || !word.test(b.bounty_id) || !b.terms?.brief?.objective) continue;
          const link = document.createElement('a'), item = document.createElement('li');
          link.textContent = b.terms.brief.objective;
          link.href = detail(b.bounty_id);
          item.append(link);
          panel.querySelector('ul').append(item);
        }
        cursor = batch.before;
        button.hidden = !Number.isSafeInteger(cursor) || cursor <= 0;
        panel.hidden = button.hidden && !panel.querySelector('li');
      } finally { button.disabled = false; }
    }
    button.onclick = () => page().catch(() => {button.textContent = 'Try again';});
    await page();
  }
  let release;
  async function wallet() {
    const provider = window.ethereum;
    if (!provider) throw Error('Connect your Base wallet to continue.');
    const [from] = await provider.request({method:'eth_requestAccounts'});
    if (!workflow.ADDRESS.test(from) || Number(await provider.request({method:'eth_chainId'})) !== release.chain_id)
      throw Error('Select the correct Base network in your wallet.');
    return from.toLowerCase();
  }
  // distribute((bytes32,address,uint64)[]) catches individual transfer failures.
  // An RPC estimate can therefore cover allocation alone and still "succeed".
  async function distributionGas(from, {to, data}) {
    const invalid = 'Could not verify the prize distribution. Refresh before trying again.';
    if (typeof data !== 'string' || !/^0xb8cb31df[0-9a-f]+$/i.test(data) ||
        data.slice(10,74) !== '20'.padStart(64,'0') || data.length < 138) throw Error(invalid);
    const count = Number('0x'+data.slice(74,138));
    if (!Number.isSafeInteger(count) || count < 1 || count > 128 || data.length !== 138+192*count)
      throw Error(invalid);
    const estimate = await window.ethereum.request({method:'eth_estimateGas',params:[{from,to,data}]});
    if (!/^0x[0-9a-f]+$/i.test(estimate) || BigInt(estimate) < 21000n || BigInt(estimate) > 16000000n)
      throw Error('Could not estimate payout gas. No transaction was sent.');
    // Reserve extra gas for the first USDC transfer and each additional share.
    // Large rosters may need a second call after the initial allocation.
    return '0x'+Math.min(16000000,Number(estimate)+150000+(count-1)*90000).toString(16);
  }
  const accountPaid = '0xcb6b7953785a2a727cfe1a462df7e8d42a09cce8c6064331fd098573dd3aded1';
  async function send(from, tx, gas) {
    if (from !== await wallet()) throw Error('Your wallet changed. Review the transaction again.');
    const hash = await window.ethereum.request({method:'eth_sendTransaction', params:[{
      chainId:'0x'+release.chain_id.toString(16), from, to:tx.to, data:tx.data, ...(gas ? {gas} : {})
    }]});
    status('Transaction sent. Checking confirmation…');
    for (let attempt=0; attempt<60; attempt++) {
      const receipt = await window.ethereum.request({method:'eth_getTransactionReceipt',params:[hash]});
      if (receipt?.status === '0x1') return receipt;
      if (receipt) throw Error('The transaction failed. Review the receipt in your wallet.');
      await new Promise(done => setTimeout(done, 2000));
    }
    throw Error('Still awaiting confirmation. Check your wallet before trying again.');
  }
  async function show(id) {
    if (!word.test(id)) throw Error('Invalid competition link.');
    ui('refresh').onclick = () => location.reload();
    ui('details').hidden = false;
    const b = await request('/bounties/'+id);
    const brief = b.terms.brief;
    if (id.toLowerCase() !== b.bounty_id.toLowerCase() || !workflow.ADDRESS.test(b.contract)) throw Error('Check the project link.');
    ui('title').textContent = brief.objective;
    ui('prize').textContent = Number(b.funded_units)/1e6 + ' USDC';
    ui('rule').textContent = brief.winner_rule === 'best_score' ? 'Highest qualifying score at close. '+brief.metric : rules(brief.verification.kind === 'tests');
    ui('deadline').textContent = 'Submissions close ' + new Date(brief.submission_cutoff*1000).toLocaleString();
    ui('criteria').replaceChildren(...brief.criteria.map(text => {
      const line = document.createElement('li'); line.textContent = text; return line;
    }));
    const custom=brief.verification.benchmark?.engine==='portable_file_v1';
    if (custom) {
      try {await window.ContestFileTests.solver(b.terms);}
      catch {ui('test').textContent='The published test could not be verified. Reload before preparing an entry.';}
    } else if (brief.verification.kind === 'tests') ui('test').textContent =
      'Submit one JSON file with a files array. Each item must include a relative path and UTF-8 content. Test source: ' +
      brief.verification.benchmark.source.subdirectory;
    ui('enter').href = origin+'/v1/site-auth/workspace/competitions/'+id;
    ui('enter').hidden = b.status !== 'open';
    const award = /^\d+$/.test(b.paid_units)
      ? 'Winner selected. Base has confirmed '+Number(b.paid_units)/1e6+' USDC in payouts.'
      : 'Winner selected. Payment is pending.';
    status(({open:'Open for submissions',evaluating:'Entries closed',awarded:award,paid:'Prize paid',
      closed_without_winner:'Closed without a winner'})[b.status] || 'Waiting for funding');
    const settle = ui('settle');
    settle.hidden = !b.can_finalize && b.status !== 'awarded';
    if (b.can_finalize) settle.textContent = 'Finalize competition';
    settle.onclick = async () => {
      settle.disabled = true;
      try {
        const from = await wallet();
        const plan = await request('/bounties/'+id+'/action', {action:b.can_finalize ? 'finalize' : 'distribute_winner'});
        if (plan.chain_id !== release.chain_id || plan.transaction.to.toLowerCase() !== b.contract.toLowerCase())
          throw Error('The settlement destination changed.');
        if (b.can_finalize && plan.transaction.data !== '0x4bb278f3') throw Error('Unexpected finalization request.');
        const gas = b.can_finalize ? undefined : await distributionGas(from,plan.transaction);
        const receipt = await send(from,plan.transaction,gas);
        const transferred = receipt.logs?.some(log => log.address?.toLowerCase() === b.contract.toLowerCase()
          && log.topics?.[0]?.toLowerCase() === accountPaid);
        status(b.can_finalize ? 'Transaction confirmed. Refresh after Base finalizes the block.' :
          transferred ? 'Transfer recorded. Refresh after Base finalizes the block to check the remaining prize.' :
          'No prize transfer was recorded. Refresh to check pending shares and linked wallets before retrying.');
      } catch (e) { status(e.message); settle.disabled = false; }
    };
  }
  const draftKey = 'agentizable:open-contest:brief:v1';
  function copyBrief() {
    const read = id => document.getElementById(id)?.value?.trim() || '';
    const objective = read('brief-objective'), criteria = read('brief-criteria');
    if (!objective && !criteria) return;
    // The total budget includes charges, so it never becomes the prize. A draft that the person reviewed and
    // approved already states the solver's reward, delivery days, review and payment method: carry those over.
    let agreed = {};
    try {
      const journey = workflow.createClient(window).load(), draft = journey?.draft;
      // Only a currency written in the draft names a payment method. Without one the person chooses it on the form.
      const payment = {usdc:'wallet',usd:'card',mxn:'card',eur:'card',gbp:'card',cad:'card',jpy:'card'};
      if (draft && !journey.draft_stale) agreed = {reward:draft.solver_reward_usdc, days:draft.delivery_window_days,
        mode:{creator:'human',automated:'tests'}[draft.review_mode] || null, funding:payment[draft.budget_currency] || null};
    } catch { /* The objective and criteria are enough. */ }
    sessionStorage.setItem(draftKey, JSON.stringify({objective, criteria, ...agreed, time:Date.now()}));
  }
  function takeBrief(form) {
    if (location.hash !== '#review-brief') return false;
    try {
      const draft = JSON.parse(sessionStorage.getItem(draftKey));
      sessionStorage.removeItem(draftKey);
      if (!draft || !Number.isFinite(draft.time) || Math.abs(Date.now()-draft.time)>300000 ||
          typeof draft.objective!=='string' || typeof draft.criteria!=='string' ||
          draft.objective.length>4000 || draft.criteria.length>20000) return false;
      form.elements.objective.value = draft.objective;
      form.elements.criteria.value = draft.criteria;
      return draft;
    } catch { return false; }
  }
  function compose(form) {
    const f = form.elements, profiles = release.test_profiles || [];
    let busy = false, prepared, draftDays = null;
    const prompt = new Option('Choose how to verify entries', '');
    prompt.disabled = true;
    f.mode.add(prompt, 0);
    f.mode.required = true;
    const tools=window.ContestFileTests;
    const portable=profiles.find(p=>p.benchmark.engine==='portable_file_v1');
    const approved=profiles.filter(p=>p.benchmark.engine!=='portable_file_v1');
    for (const p of approved) f.profile.add(new Option(p.id,p.id));
    const editor=tools?.editor(portable,()=>{prepared=null;sync();});
    if (editor) {
      f.profile.add(new Option('Write or upload my own test','custom'),0);
      f.profile.value=portable?.benchmark.runtime_sha256===tools.pin ? 'custom' : approved[0]?.id || 'custom';
    }
    const custom=()=>tests() && f.profile.value==='custom';
    const tests = () => f.mode.value === 'tests';
    const card = () => f.funding.value === 'card';
    function sync() {
      const can = mode => card() ? release.card_modes?.[mode] : release.wallet && (mode==='human' || release.checks);
      for (const option of f.mode.options) option.disabled = !option.value || !can(option.value) || (option.value==='tests' && !approved.length && !editor);
      if (f.mode.selectedOptions[0]?.disabled) f.mode.value = '';
      ui('profiles').hidden = !tests();
      document.getElementById('ft-edit').hidden=!custom();
      const profile = profiles.find(p => p.id === f.profile.value);
      ui('scope').textContent = tests() && profile ? [profile.claim,profile.limitations].join(' ') : '';
      ui('policy').textContent = rules(tests());
      ui('fees').textContent = card() ? 'Stripe shows the full price and fees before you pay. Card settlement can take several days.' : 'You approve the prize amount, then fund the competition on Base.';
      ui('amount').textContent = card() ? 'Prize in USD' : 'Prize in USDC';
      ui('next').textContent = card() ? 'Pay by card' : 'Review wallet funding';
      if (!card() && !tests()) {
        ui('policy').textContent = 'The first approval wins. You can review up to 64 pending entries, each with its own deadline.';
        ui('fees').textContent = 'Choose the review reserve and submission bond on the next screen. No payment is made here.';
        ui('next').textContent = 'Continue to open wallet review';
      }
      if (!f.mode.value) {
        ui('policy').textContent = [...f.mode.options].some(o => !o.disabled)
          ? 'Choose how entries will be checked for this payment method.'
          : 'No review method is available for this payment method.';
        ui('next').textContent = 'Choose a review method';
        ui('fees').textContent = '';
      }
      ui('next').disabled = busy || !f.mode.value || (custom() && !editor.ready());
      ui('confirm').hidden = !prepared;
      ui('confirm').disabled = busy;
    }
    function capture(creator) {
      const reward = f.reward.value;
      if (!/^\d+(\.\d{1,2})?$/.test(reward) || !Number.isSafeInteger(Math.round(Number(reward)*1e6)))
        throw Error('Enter a prize with up to two decimal places.');
      const criteria = f.criteria.value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
      if (!f.objective.value.trim() || !criteria.length || criteria.length>20 || criteria.some(s=>s.length>1000))
        throw Error('Add an objective and 1 to 20 acceptance criteria.');
      const choice=custom() ? editor.capture() : {verification:tests() ? {kind:'tests',benchmark:approved.find(p=>p.id===f.profile.value).benchmark,evidence_schema:{type:'object'}} : {kind:'human'}};
      return {creator,objective:f.objective.value.trim(),criteria,reward_units:Math.round(Number(reward)*1e6),
        submission_cutoff:Math.floor(new Date(f.deadline.value).getTime()/1000),winner_rule:'first_valid',metric:null,
        ...choice};
    }
    form.oninput = event => {prepared = null; if (event?.target===f.deadline) draftDays = null; sync();};
    form.onchange = form.oninput;
    form.onsubmit = async event => {
      event.preventDefault();
      if (busy || !f.mode.value || f.mode.selectedOptions[0]?.disabled || (custom() && !editor.ready())) return;
      busy=true; sync();
      try {
        const method=f.funding.value;
        if (!card() && !tests()) {
          const network = release.chain_id === 8453 ? 'base-mainnet' : 'base-sepolia';
          const key = 'agentbounties:creator-open-draft:'+network;
          const draft = capture('0x'+'0'.repeat(40));
          const saved = JSON.parse(sessionStorage.getItem(key) || '{}');
          if ((saved.title || saved.goal) && saved.goal !== draft.objective)
            throw Error('A different wallet draft is saved in this tab. Finish it or use a separate tab to keep both drafts.');
          sessionStorage.setItem(key, JSON.stringify({...saved, title:draft.objective.split('\n')[0].slice(0,200),
            goal:draft.objective, criteria:draft.criteria.join('\n'), reward:f.reward.value, deadline:f.deadline.value}));
          location.assign('creator-open.html?network='+network);
          return;
        }
        const brief=capture(card() ? '0x'+'0'.repeat(40) : await wallet());
        const unchanged=()=>method===f.funding.value && JSON.stringify(brief)===JSON.stringify(capture(brief.creator));
        if (method==='card') {await payByCard(brief, draftDays, unchanged); return;}
        const result=await request('/prepare',brief);
        if (!unchanged()) throw Error('Your draft changed. Review it again.');
        if (brief.test_document) {
          const frozen=await tools.published(result.terms);
          if (frozen.source!==brief.test_document || method!==f.funding.value ||
              JSON.stringify(brief)!==JSON.stringify(capture(brief.creator))) throw Error('The test changed. Review it again.');
        }
        const [approval,creation] = result.transactions;
        const token = release.chain_id === 8453 ? '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913' : '0x036cbd53842c5426634e7929541ec2318f3dcf7e';
        const factory = release.factory.toLowerCase();
        if (result.chain_id!==release.chain_id || !word.test(result.bounty_id) || result.transactions.length!==2 ||
            approval.to.toLowerCase()!==token || creation.to.toLowerCase()!==factory || !/^0x231968de[0-9a-f]+$/i.test(creation.data) ||
            approval.data.toLowerCase()!=='0x095ea7b3'+factory.slice(2).padStart(64,'0')+brief.reward_units.toString(16).padStart(64,'0'))
          throw Error('The network, allowance or destination changed.');
        prepared={brief,result};
        status('Review your criteria and deadline. The wallet will approve exactly '+rewardText(brief)+' USDC for this project.');
      } catch(e) {status(e.message);} finally {busy=false;sync();}
    };
    const rewardText = brief => (brief.reward_units/1e6).toFixed(2);
    ui('confirm').onclick = async () => {
      if (!prepared || busy) return;
      busy=true; sync();
      const saved=prepared;
      try {
        for (const tx of saved.result.transactions) {
          if (prepared!==saved || card() || JSON.stringify(capture(saved.brief.creator))!==JSON.stringify(saved.brief))
            throw Error('Your draft changed. Review it again.');
          await send(saved.brief.creator, tx);
        }
        location.assign(detail(saved.result.bounty_id));
      } catch(e) {status(e.message);} finally {prepared=null;busy=false;sync();}
    };
    f.funding.options[0].disabled = !release.card;
    f.funding.options[1].disabled = !release.wallet;
    if (!release.card) f.funding.value='wallet';
    const copied = takeBrief(form);
    let agreed = false;
    if (copied && /^\d{1,9}(\.\d{1,2})?$/.test(copied.reward) && Number(copied.reward)>0 &&
        Number.isInteger(copied.days) && copied.days>=1 && copied.days<=30 && ['card','wallet'].includes(copied.funding)) {
      f.reward.value=copied.reward;
      const end=new Date(Date.now()+copied.days*86400000);
      f.deadline.value=new Date(end-end.getTimezoneOffset()*60000).toISOString().slice(0,16);
      draftDays=copied.days;
      if (release[copied.funding]) {
        f.funding.value=copied.funding; sync();
        const mode=[...f.mode.options].find(o=>o.value===copied.mode);
        if (mode && !mode.disabled) {f.mode.value=copied.mode; agreed=copied.mode==='human';}
      }
    }
    form.hidden=false; sync();
    // The next page shows the full price; nothing is charged or signed here.
    if (agreed && !ui('next').disabled) {status('Preparing your payment…'); form.requestSubmit(); return;}
    status(copied ? 'Only the objective and criteria were copied. Check them, then choose the prize, deadline and review method. Your original draft is unchanged.' :
      'Solvers can enter while other submissions are being checked.');
  }
  // A card competition checked by its owner: the brief, its quote, and whether a quote matches it. The posting page uses it to go
  // straight to Stripe; nothing is accepted or charged here.
  function cardBrief({objective,criteria,reward,days}) {
    if (!/^\d+(\.\d{1,2})?$/.test(reward) || !Number.isInteger(days) || days<1 || days>30 || !objective.trim() || objective.length>4000 ||
        !criteria.length || criteria.length>20 || criteria.some(s=>!s.trim() || s.length>1000)) throw Error('Check your goal, success criteria, budget and days.');
    return {creator:'0x'+'0'.repeat(40),objective:objective.trim(),criteria,reward_units:Math.round(Number(reward)*1e6),
      submission_cutoff:Math.floor(Date.now()/1000)+days*86400,winner_rule:'first_valid',metric:null,verification:{kind:'human'}};
  }
  async function cardQuote(brief) {
    const result=await request('/card-quotes',{currency:'usd',brief});
    if (!workflow.UUID.test(result.quote_id)) throw Error('Invalid quote reference.');
    return result.quote_id;
  }
  const matches = brief => q => q.input.solver_reward_micro_usdc===brief.reward_units && q.input.bounty.verification_setup==='open-competition-v4';
  window.AgentizableCompetition = Object.freeze({cardBrief, cardQuote, matches, card:() => Boolean(release?.available && release.default_posting && release.card && release.card_modes?.human)});
  // One order per buyer and brief in this tab: Back, a second click or an interrupted request continues the same quote and
  // order (review of #2003). A deadline counted in days moves with the clock, so those briefs compare by their days.
  const ORDER_KEY='agent-bounties.contest-order.v1';
  const sameBrief=(a,b,saved,days)=>{
    const {submission_cutoff:x,...left}=a, {submission_cutoff:y,...right}=b;
    return JSON.stringify(left)===JSON.stringify(right) && (x===y || (Boolean(days) && days===saved.days));
  };
  function savedOrder(owner, brief, days) {
    try {
      const saved=JSON.parse(sessionStorage.getItem(ORDER_KEY));
      if (!saved || (saved.owner && owner && saved.owner!==owner) || !sameBrief(saved.brief,brief,saved,days)) return null;
      return window.ManagedService.target('?'+saved.kind+'='+saved.id) && saved;
    } catch { return null; }
  }
  const forget=()=>{try {sessionStorage.removeItem(ORDER_KEY);} catch { /* Nothing was saved. */ }};
  // Straight to Stripe. The order page is only the way back when this browser still has to sign in or Stripe does not answer.
  async function payByCard(brief, days, unchanged) {
    const core=window.ManagedService, call=async (path,body)=>{
      const response=await fetch(origin+path,{method:body===undefined?'GET':'POST',credentials:'include',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(15000),
        headers:body===undefined?{Accept:'application/json'}:{Accept:'application/json','Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
      if (!response.ok) throw Object.assign(Error('Checkout could not be confirmed.'),{status:response.status});
      return response.json();
    };
    let owner=null;
    try {owner=core.session(await call('/v1/site-auth/session'));} catch { /* The order page asks to sign in. */ }
    let saved=savedOrder(owner,brief,days);
    for (let attempt=0; attempt<2; attempt++) {
      const resumed=Boolean(saved);
      const remember=(kind,id)=>{
        saved={owner,brief:saved?.brief || brief,days:saved ? saved.days : days,kind,id};
        try {sessionStorage.setItem(ORDER_KEY,JSON.stringify(saved));} catch { /* The order also stays in the account. */ }
      };
      if (!saved) {
        const id=await cardQuote(brief);
        remember('managed_quote',id); // Before anything is accepted.
        if (!unchanged()) {forget(); throw Error('Your draft changed. Review it again.');}
      }
      status('Opening Stripe Checkout…');
      let result={};
      if (owner) try {
        result=await core.continueCheckout({kind:saved.kind,id:saved.id,owner,live:location.origin==='https://agentizable.ai',request:call,
          remember,current:()=>true,expect:matches(brief)});
      } catch(e) {
        // A quote that expired before it was accepted made no order, so it is replaced. Anything else keeps the same one.
        if (resumed && saved.kind==='managed_quote' && [404,410].includes(e.status)) {forget(); saved=null; continue;}
      }
      // Only a payment the order records as failed or expired gets a new price; a closed Checkout may already be paid.
      if (resumed && ['payment_failed','payment_expired'].includes(result.status)) {forget(); saved=null; continue;}
      location.assign(result.url || 'account.html?'+saved.kind+'='+saved.id);
      return;
    }
  }
  async function start() {
    const link=ui('link');
    let edited=false;
    if (link) document.addEventListener('input',()=>{edited=true;},{once:true});
    release = await request('/release');
    if (!release.available || release.entry_policy_version!==3 || ![8453,84532].includes(release.chain_id)) {
      status('Open competitions are awaiting activation.'); return;
    }
    if (link) {
      link.hidden=false;
      if (release.default_posting && release.card) {
        const info=link.closest('[data-posting-funding-info]');
        info.querySelector('span').textContent='New projects are open competitions. Copy your objective and criteria, then review the prize and deadline before funding.';
        const warning=document.querySelector('[data-card-entry-warning]');
        if (warning) warning.textContent='Anyone can submit while another entry is under review. The first passing entry wins.';
        link.textContent='Continue to open competition';
        link.dataset.openDefault='true';
        link.addEventListener('click',event=>{
          if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
          try {
            sessionStorage.removeItem(draftKey);
            copyBrief();
            if (sessionStorage.getItem(draftKey)) link.hash='review-brief';
            else link.hash='';
          } catch {
            event.preventDefault();
            info.querySelector('span').textContent='Your browser could not copy this draft. Keep this tab open and open the competition form in another tab.';
          }
        });
      }
      if (release.default_posting && release.card && !edited && !location.search && !location.hash &&
          !sessionStorage.getItem(workflow.SESSION_KEY) && ![...document.querySelectorAll('#bounty-composer-form textarea')].some(t=>t.value.trim()))
        location.replace(link.href);
      return;
    }
    if (ui('board')) return board(ui('board'));
    const id = new URLSearchParams(location.search).get('bounty');
    if (id) await show(id); else compose(ui('form'));
  }
  start().catch(e=>status(e.message));
})();
