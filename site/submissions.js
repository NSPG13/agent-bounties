(function (root, factory) {
  const api = factory(typeof module === 'object' && module.exports ? require('./marketplace-workflow.js') : root.AgentBountiesWorkflow);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.AgentBountiesSubmissions = api;
  if (root?.document) api.start(root, root.document);
})(typeof window !== 'undefined' ? window : globalThis, function (flow) {
  'use strict';
  const HASH = /^0x[0-9a-f]{64}$/i;
  const lower = value => String(value || '').toLowerCase();
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  function canonical(item) {
    return item?.network === flow.NETWORK && item.source_type === 'canonical_base' && flow.ADDRESS.test(item.source_id)
      && ['canonical', 'open-competition', 'open-competition-v2'].some(prefix => item.opportunity_id === `${prefix}:${flow.NETWORK}:${item.source_id}`);
  }
  function completed(item) {
    return canonical(item) && item.work_state === 'completed' && item.payment_state === 'paid'
      && item.payment_committed === true && ['paid', 'settled'].includes(item.source_status);
  }
  function pageUrl(item) {
    // Some older clients use a short opportunity ID; always construct the full ID from validated identity.
    if (!flow.ADDRESS.test(item?.source_id) || item.network !== flow.NETWORK) throw new Error('We couldn’t identify this project.');
    const prefix = flow.isV2(item) ? 'open-competition-v2' : String(item.opportunity_id).startsWith('open-competition:') ? 'open-competition' : 'canonical';
    return `submissions.html?opportunity=${encodeURIComponent(`${prefix}:${flow.NETWORK}:${item.source_id}`)}`;
  }
  function safeUrl(value) {
    try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : null; }
    catch (_) { return null; }
  }
  function txUrl(event) { return HASH.test(event?.tx_hash) ? `https://basescan.org/tx/${event.tx_hash}` : null; }
  async function request(win, path, allowMissing = false) {
    const response = await win.fetch(`${flow.apiBase(win.location)}${path}`, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', headers: { Accept: 'application/json' } });
    if (allowMissing && response.status === 404) return null;
    if (!response.ok) throw new Error(`Public records could not load (${response.status}). Try Refresh.`);
    return response.json();
  }
  function projection(payload, paidOnly = false, expectedIdentity = null) {
    if (payload?.schema_version !== 'agent-bounties/opportunity-projection-v1' || payload.network !== flow.NETWORK
      || payload.applied_view !== 'recent' || !Array.isArray(payload.items)
      || payload.items.some(item => !canonical(item) || (paidOnly && !completed(item)))) throw new Error('Public project history is unavailable. Try Refresh.');
    const coverage = flow.canonicalCoverage(payload, expectedIdentity);
    return { payload, items: payload.items, coverage };
  }
  const recentPath = '/v1/opportunities?network=base-mainnet&view=recent&source_type=canonical_base';
  async function loadCompleted(win) { return projection(await request(win, `${recentPath}&limit=300&work_state=completed&payment_state=paid`), true); }
  async function loadOpportunity(win, id) {
    if (!/^(canonical|open-competition|open-competition-v2):base-mainnet:0x[0-9a-f]{40}$/i.test(id || '')) throw new Error('Open View Submissions from a project summary.');
    const { items } = projection(await request(win, `${recentPath}&opportunity_id=${encodeURIComponent(id)}&limit=1`), false, id);
    if (items.length > 1 || items.some(item => item.opportunity_id !== id)) throw new Error('We couldn’t look up this project. Try Refresh.');
    const item = items[0];
    if (!item) throw new Error('This project is not available in the public history.');
    return item;
  }
  function protocol(item) { return item.opportunity_id.split(':')[0]; }
  function sequence(event) { return event.data?.round ?? event.data?.submission_sequence ?? event.data?.sequence ?? event.data?.winning_sequence; }
  function confirmed(event) {
    return Boolean(event?.id) && HASH.test(event.tx_hash) && HASH.test(event.bounty_id)
      && Number.isSafeInteger(event.block_number) && event.block_number >= 0 && Number.isSafeInteger(event.log_index) && event.log_index >= 0;
  }
  function sameSubmission(a, b) {
    return Number.isSafeInteger(sequence(a)) && sequence(a) > 0 && sequence(a) === sequence(b)
      && flow.ADDRESS.test(a.data?.solver) && lower(a.data.solver) === lower(b.data?.solver)
      && ['submission_hash', 'evidence_hash'].every(key => HASH.test(a.data?.[key]) && lower(a.data[key]) === lower(b.data?.[key]))
      && a.bounty_id === b.bounty_id && lower(a.contract_address) === lower(b.contract_address);
  }
  function after(a, b) { return a.block_number > b.block_number || (a.block_number === b.block_number && a.log_index > b.log_index); }
  function roundResult(submission, events) {
    const results = events.filter(result => ['submission_expired', 'submission_rejected'].includes(result.kind)
      && sequence(result) === sequence(submission) && lower(result.data?.solver) === lower(submission.data.solver)
      && after(result, submission));
    return { result: results.length === 1 ? results[0] : null, conflict: results.length > 1 };
  }
  function usdcAmount(value) {
    if (!(typeof value === 'string' && /^\d+$/.test(value)) && !(Number.isSafeInteger(value) && value >= 0)) return null;
    const amount = BigInt(value), fraction = (amount % 1000000n).toString().padStart(6, '0').replace(/0+$/, '');
    return `${amount / 1000000n}${fraction ? `.${fraction}` : ''} USDC`;
  }
  function buildHistory(item, sourceEvents, bountyId) {
    if (!canonical(item) || !HASH.test(bountyId) || !Array.isArray(sourceEvents)) throw new Error('Project evidence is incomplete.');
    const version = protocol(item);
    const events = sourceEvents.filter(event => confirmed(event) && lower(event.contract_address) === lower(item.source_id) && event.bounty_id === bountyId
      && (version === 'canonical' || event.protocol_version === `agent-bounties/${version === 'open-competition' ? 'open-competition-v1' : 'open-competition-v2-beta3'}`));
    const unique = [...new Map(events.map(event => [`${event.tx_hash}:${event.log_index}`, event])).values()];
    const submissionKind = version === 'canonical' ? 'submission_added' : version === 'open-competition' ? 'solution_revealed' : 'entry_qualified';
    const settlementKind = version === 'open-competition-v2' ? 'competition_settled' : 'bounty_settled';
    const settlements = unique.filter(event => event.kind === settlementKind);
    const settlement = completed(item) && settlements.length === 1 ? settlements[0] : null;
    const entries = unique.filter(event => event.kind === submissionKind && Number.isSafeInteger(sequence(event)) && sequence(event) > 0
      && flow.ADDRESS.test(event.data?.solver) && HASH.test(event.data?.submission_hash) && HASH.test(event.data?.evidence_hash))
      .sort((a, b) => sequence(b) - sequence(a)).map(event => {
        const outcome = version === 'canonical' ? roundResult(event, unique) : { result: null, conflict: false };
        const expired = outcome.result?.kind === 'submission_expired';
        const rejected = event.data.passed === false || outcome.result?.kind === 'submission_rejected';
        const winning = Boolean(!expired && !rejected && !outcome.conflict && (version !== 'open-competition' || event.data.passed === true)
          && settlement && sameSubmission(event, settlement)
          && after(settlement, event));
        const conflictingSettlement = Boolean(outcome.result && settlement && sameSubmission(event, settlement));
        return { event, number: sequence(event), winning, settlement: winning ? settlement : null,
          outcome: conflictingSettlement ? null : outcome.result,
          status: outcome.conflict || conflictingSettlement ? 'Result needs review' : winning ? 'Winning submission' : expired ? 'Review expired' : rejected ? 'Did not pass' : completed(item) ? 'Not selected' : 'Submitted', evidence: null, evidenceState: 'missing' };
      });
    // Conflicting submission records cannot produce multiple winning badges.
    if (entries.filter(entry => entry.winning).length > 1) entries.forEach(entry => { entry.winning = false; entry.settlement = null; entry.status = 'Result needs review'; });
    return { entries, winner: entries.find(entry => entry.winning) || null, settlement };
  }
  function matchingEvidence(item, entry, record) {
    return record?.network === flow.NETWORK && lower(record.bounty_contract) === lower(item.source_id)
      && record.bounty_id === entry.event.bounty_id && record.round === entry.number
      && lower(record.solver_wallet) === lower(entry.event.data.solver)
      && lower(record.artifact_hash) === lower(entry.event.data.submission_hash)
      && lower(record.evidence_hash) === lower(entry.event.data.evidence_hash);
  }
  async function loadHistory(win, item) {
    let terms = null, termsUnavailable = false, sourceEvents, bountyId;
    if (protocol(item) === 'canonical') {
      const feed = await request(win, `/v1/base/autonomous-bounties/feed?network=base-mainnet&claimable_only=false&bounty_contract=${item.source_id}`);
      if (!Array.isArray(feed) || feed.length > 1 || feed.some(row => lower(row.bounty_contract) !== lower(item.source_id))) throw new Error('Project history lookup is unavailable. Try Refresh.');
      const bounty = feed[0];
      if (!bounty) throw new Error('This project is not available in the public history.');
      termsUnavailable = bounty.terms_valid !== true || Boolean(bounty.validation_errors?.length) || !HASH.test(item.terms_hash) || bounty.terms_hash !== item.terms_hash || !bounty.terms?.document;
      if (!termsUnavailable) terms = bounty.terms.document;
      sourceEvents = bounty.events; bountyId = bounty.bounty_id;
    } else {
      const path = protocol(item) === 'open-competition' ? 'open-competition-v1' : 'open-competition-v2-beta3';
      const payload = await request(win, `/v1/base/${path}/events?network=base-mainnet&bounty_contract=${item.source_id}`);
      const version = `agent-bounties/${path}`;
      if (payload.network !== flow.NETWORK || !flow.ADDRESS.test(payload.factory_contract) || !Array.isArray(payload.events)) throw new Error('Competition records could not be verified.');
      const creations = payload.events.filter(event => confirmed(event) && event.protocol_version === version
        && event.kind === 'canonical_competition_created' && lower(event.contract_address) === lower(payload.factory_contract)
        && lower(event.data?.[protocol(item) === 'open-competition' ? 'bounty_contract' : 'competition']) === lower(item.source_id));
      const identities = new Set(creations.map(event => event.bounty_id));
      if (identities.size !== 1) throw new Error('Competition identity could not be verified.');
      bountyId = [...identities][0];
      if (payload.events.some(event => event.bounty_id !== bountyId || event.protocol_version !== version
        || ![lower(item.source_id), lower(payload.factory_contract)].includes(lower(event.contract_address)))) throw new Error('Competition records could not be verified.');
      sourceEvents = payload.events;
    }
    const history = buildHistory(item, sourceEvents, bountyId);
    if (protocol(item) === 'canonical') {
      // Bound concurrent reads while preserving every recorded attempt.
      for (let i = 0; i < history.entries.length; i += 4) await Promise.all(history.entries.slice(i, i + 4).map(async entry => {
        try {
          const record = await request(win, `/v1/base/autonomous-bounties/submission-evidence/${item.source_id}/${entry.number}?network=base-mainnet`, true);
          if (record && matchingEvidence(item, entry, record)) { entry.evidence = record; entry.evidenceState = 'available'; }
          else entry.evidenceState = record ? 'mismatch' : 'missing';
        } catch (_) { entry.evidenceState = 'unavailable'; }
      }));
    }
    return { item, terms, termsUnavailable, ...history };
  }
  function link(url, label, className = '') { const safe = safeUrl(url); return safe ? `<a class="${className}" href="${escape(safe)}" target="_blank" rel="noopener noreferrer">${escape(label)} ↗</a>` : ''; }
  function workPanel(record, artifact, unavailable) {
    if (!artifact) return `<section class="submission-work" data-work><h3>${record ? 'Work reference' : 'No public work link available'}</h3>
      ${record ? `<code>${escape(record.artifact_reference)}</code>` : `<p>${escape(unavailable)}</p>`}</section>`;
    const url = new URL(artifact);
    const path = url.pathname.toLowerCase();
    const apk = path.endsWith('.apk');
    const action = apk ? 'Download Android app (.apk)' : path.endsWith('.pdf') ? 'Open PDF' : path.endsWith('.zip') ? 'Download ZIP' : 'Open submitted work';
    const kind = /\.(png|jpe?g|gif|webp|avif)$/.test(path) ? 'img' : /\.(mp4|webm|mov)$/.test(path) ? 'video' : /\.(mp3|wav|ogg|m4a)$/.test(path) ? 'audio' : null;
    const demo = safeUrl(record.evidence?.demo_url);
    return `<section class="submission-work" data-work>
      <h3>${apk ? 'Android app' : 'Submitted work'}</h3>
      <p data-i18n-skip>${escape(url.hostname)} · ${escape(url.pathname.split('/').pop() || 'Website')}</p>
      ${kind && url.protocol === 'https:' ? `<button type="button" class="market-button market-button-secondary" data-preview="${kind}">Preview here</button>` : ''}
      ${link(artifact, action, 'market-button market-button-primary')}
      ${demo && demo !== artifact && demo.startsWith('https:') ? link(demo, 'Open demo') : ''}
      ${apk ? '<p>Use an Android device or emulator. Only install apps from sources you trust.</p>' : ''}
    </section>`;
  }
  function preview(button, doc) {
    const kind = button.dataset.preview;
    if (!['img', 'video', 'audio'].includes(kind)) return;
    const media = doc.createElement(kind);
    if (kind === 'img') media.alt = 'Submitted work';
    else { media.controls = true; media.preload = 'metadata'; }
    media.referrerPolicy = 'no-referrer';
    media.addEventListener('error', () => media.replaceWith('Preview unavailable. Open the original file instead.'), { once: true });
    media.src = button.nextElementSibling.href;
    button.replaceWith(media);
  }
  function renderEntry(entry, item) {
    const record = entry.evidence;
    const artifact = record && safeUrl(record.artifact_reference);
    const unavailable = entry.evidenceState === 'unavailable' ? 'The work details could not load. Use Refresh to try again.'
      : entry.evidenceState === 'mismatch' ? 'The stored work details do not match this submission. They are hidden until checked.'
        : 'This attempt was recorded without a public work link. Refresh to check for updates.';
    const refund = usdcAmount(entry.outcome?.data?.claim_bond_refunded);
    const outcomeReason = entry.outcome?.kind === 'submission_expired'
      ? `The review deadline expired. ${refund === null ? 'The refund amount is unavailable in this record.' : `${refund} of claim bond was returned to the solver.`} This round did not pay a solver reward. The project reopened for another attempt.`
      : entry.outcome?.kind === 'submission_rejected' ? 'This submission did not pass review. The solver bond paid the review cost, and the project reopened fully funded for another attempt.' : '';
    const reason = entry.winning ? `<section class="submission-result"><h3>Why this won</h3><p>${escape(protocol(item) === 'open-competition' ? 'This was the first confirmed passing reveal under the published competition rules.' : protocol(item) === 'open-competition-v2' ? 'The contract selected this qualified entry under its published winner rule.' : 'The project’s recorded review accepted this submission and released the reward.')}</p><p>See the original success criteria and review method below. A written review for each criterion is not available in this public record.</p>${link(txUrl(entry.settlement), 'View confirmed payment')}</section>`
      : outcomeReason ? `<section class="submission-result"><h3>Round outcome</h3><p>${escape(outcomeReason)}</p><p>Confirmed ${escape(new Date(entry.outcome.occurred_at).toLocaleString(globalThis.AgentBountiesI18n?.locale?.()))}</p>${link(txUrl(entry.outcome), 'View confirmed round outcome')}</section>` : '';
    return `<article class="submission-card${entry.winning ? ' submission-winner' : ''}" id="submission-${entry.number}"><header><h2>Submission ${entry.number}</h2><strong>${escape(entry.status)}</strong></header><p>Recorded ${escape(new Date(entry.event.occurred_at).toLocaleString())}</p>${entry.event.data.score !== undefined ? `<p>Recorded score: <strong>${escape(entry.event.data.score)}</strong></p>` : ''}${workPanel(record, artifact, unavailable)}${reason}<details><summary>Submission evidence</summary><p class="submission-wallet">By ${escape(entry.event.data.solver)}</p>${record ? `<p>Evidence supplied by the solver. This is not a written verdict from the reviewer.</p><pre>${escape(JSON.stringify(record.evidence, null, 2))}</pre>` : ''}<dl><dt>Submission hash</dt><dd>${escape(entry.event.data.submission_hash)}</dd><dt>Evidence hash</dt><dd>${escape(entry.event.data.evidence_hash)}</dd></dl>${link(txUrl(entry.event), 'View submission transaction')}</details></article>`;
  }
  function reviewMethod(item) {
    const method = item.verification_method || '';
    if (method === 'deterministic_module' || method.startsWith('approved deterministic verifier:')) return 'An automatic test checked the work against the published rules.';
    if (method.startsWith('sp1_')) return 'A proof checked that the work met the published computer-test rules.';
    if (method === 'ai_judge_quorum') return 'The chosen AI reviewers checked the work against the published rules.';
    return method ? `Recorded review method: ${method}` : 'The review method is not available in this record.';
  }
  function renderHistory(data) {
    const { item, terms, termsUnavailable, entries, winner } = data;
    const criteria = Array.isArray(terms?.acceptance_criteria) ? terms.acceptance_criteria : [];
    const rules = terms ? { benchmark: terms.benchmark, review_policy: terms.verification_policy } : item.evidence_requirements;
    const sourceUrl = safeUrl(terms?.source_url || item.source_url);
    const github = sourceUrl && new URL(sourceUrl).hostname === 'github.com';
    const source = link(sourceUrl, github ? 'View proposals on GitHub' : 'Open original project source');
    return `<section class="submission-overview"><h1 data-i18n-skip>${escape(item.title)}</h1><p>${entries.length} recorded ${entries.length === 1 ? 'submission' : 'submissions'}</p>${winner ? `<a class="market-button market-button-primary" href="#submission-${winner.number}">View Winning Submission</a>` : `<p>${completed(item) ? 'Payment is recorded, but a matching winning submission could not be verified here.' : 'No confirmed winner yet.'}</p>`}</section>${entries.length ? entries.map(entry => renderEntry(entry, item)).join('') : '<section class="submission-card"><h2>No confirmed submissions yet</h2><p>Once a solution is submitted and recorded, it will appear here. You can still read proposals in the original discussion.</p></section>'}<section class="submission-criteria"><p${item.goal ? ' data-i18n-skip' : ''}>${escape(item.goal || 'Review the original rules and recorded result below.')}</p>${source}${github ? '<p>GitHub proposals and discussion are separate from confirmed submissions.</p>' : ''}<h2>Success criteria</h2>${criteria.length ? `<ol>${criteria.map(criterion => `<li>${escape(criterion)}</li>`).join('')}</ol>` : termsUnavailable ? '<p>The original criteria could not be verified. Confirmed submissions and payment records are still shown above.</p>' : '<p>A written checklist was not published in this record. The available test rules are below.</p>'}<h3>How the work was checked</h3><p>${escape(reviewMethod(item))}</p>${item.decision_authority ? `<details><summary>Who decided the result?</summary><p>${escape(item.decision_authority)}</p></details>` : ''}${item.competition_mode === 'best_score' ? '<p>Winner rule: best qualifying score under the published policy.</p>' : ''}${termsUnavailable ? '' : `<details><summary>Original test and review rules</summary><pre>${escape(JSON.stringify(rules, null, 2))}</pre></details>`}</section>`;
  }
  async function start(win, doc) {
    const page = doc.querySelector('[data-submissions-page]');
    if (!page) return;
    const status = doc.querySelector('[data-submissions-status]'), refresh = doc.querySelector('[data-submissions-refresh]');
    page.addEventListener('click', event => {
      const button = event.target.closest('button[data-preview]');
      if (button) preview(button, doc);
    });
    let busy = false;
    async function load() {
      if (busy) return;
      busy = true; refresh.disabled = true; page.setAttribute('aria-busy', 'true'); page.innerHTML = '<h1>Project submissions</h1>'; status.textContent = 'Loading public submissions…';
      try {
        const awardId = new URLSearchParams(win.location.search).get('award');
        if (awardId !== null) {
          const awards = win.AgentBountiesAwards;
          if (!awards) throw new Error('Award records could not load. Try Refresh.');
          const row = awards.summarize(await awards.load(win)).rows.find(candidate => candidate.id === awardId);
          if (!row) throw new Error('This award is not available in the public record.');
          page.innerHTML = awards.renderDetail(row);
          status.textContent = 'Separate creator award. Review findings and payment receipt are linked below.';
          doc.title = `Award: ${row.title} | Agentizable.ai`;
          return;
        }
        const id = new URLSearchParams(win.location.search).get('opportunity');
        if (id === null) {
          const { items, payload } = projection(await request(win, `${recentPath}&limit=300&work_state=submitted`));
          const submitted = items.filter(row => row.work_state === 'submitted');
          page.innerHTML = `<h1>Recent submissions</h1><label>Find a project <input type="search" data-find></label>
            ${submitted.map(row => `<article class="submission-card submission-list-item"><h2 data-i18n-skip>${escape(row.title)}</h2>
              <a class="market-button market-button-primary" href="${escape(pageUrl(row))}">View submission</a></article>`).join('')}
            <p data-empty hidden>No matching submissions.</p>`;
          const search = page.querySelector('[data-find]');
          function filter() {
            const query = lower(search.value.trim());
            page.querySelectorAll('article').forEach((card, index) => { card.hidden = !lower(submitted[index].title).includes(query); });
            page.querySelector('[data-empty]').hidden = !!page.querySelector('article:not([hidden])');
          }
          search.addEventListener('input', filter);
          filter();
          status.textContent = payload.degraded || payload.has_more ? 'Some recent submissions may be missing.' : 'Choose a project to see the work awaiting review.';
          return;
        }
        const item = await loadOpportunity(win, id);
        const history = await loadHistory(win, item);
        page.innerHTML = renderHistory(history);
        win.dispatchEvent(new win.CustomEvent('submissions-rendered', { detail: history }));
        status.textContent = 'Public records checked. Private work is not shown here.';
        if (/^#submission-\d+$/.test(win.location.hash)) doc.getElementById(win.location.hash.slice(1))?.scrollIntoView();
        doc.title = `Submissions: ${item.title} | Agentizable.ai`;
      } catch (error) { status.textContent = error.message; }
      finally { busy = false; refresh.disabled = false; page.setAttribute('aria-busy', 'false'); }
    }
    refresh.addEventListener('click', load);
    await load();
  }
  return { canonical, completed, pageUrl, safeUrl, projection, loadCompleted, loadOpportunity, buildHistory, matchingEvidence, loadHistory, renderHistory, start };
});
