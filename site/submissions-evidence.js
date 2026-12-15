/* Match retained files to the same verified bounty, round and solver as the visible card. */
(function (win) {
  'use strict';
  if (!win?.document) return;
  const doc = win.document;
  function element(tag, text) {
    const node = doc.createElement(tag);
    node.textContent = text;
    return node;
  }
  function render(entry, base) {
    const panel = doc.createElement('section');
    panel.dataset.durableEvidence = '';
    panel.append(element('h3', 'Saved files and review notes'));
    for (const artifact of entry.files || []) {
      for (const [index, file] of artifact.manifest.files.entries()) {
        const link = element('a', 'Download ' + file.path + ' (' + file.size + ' bytes)');
        link.href = base + '/v1/verification/artifacts/' + encodeURIComponent(artifact.id) + '/files/' + index;
        link.rel = 'noopener noreferrer';
        link.className = 'market-button market-button-secondary';
        panel.append(link);
      }
    }
    for (const report of entry.reviews || []) {
      panel.append(element('p', 'Confirmed review by ' + report.reviewer));
      const list = doc.createElement('ul');
      for (const check of report.assessment.checks || []) {
        list.append(element('li', (check.passed ? 'Pass' : 'Fail') + ': ' + check.criterion + ' — ' + check.reason));
      }
      panel.append(list);
    }
    return panel;
  }
  win.addEventListener('submissions-rendered', async ({ detail }) => {
    const { item, entries } = detail;
    if (!item.opportunity_id.startsWith('canonical:') || !entries.length) return;
    // Keep references to this render. A slow response cannot update refreshed cards.
    const cards = entries.map(entry => ({
      entry, work: doc.getElementById('submission-' + entry.number)?.querySelector('[data-work]')
    }));
    const base = win.AgentBountiesWorkflow.apiBase(win.location);
    try {
      const response = await win.fetch(base + '/v1/verification/bounties/base-mainnet/' + item.source_id + '/submissions',
        { cache: 'no-store', credentials: 'include', referrerPolicy: 'no-referrer' });
      if (!response.ok) throw new Error();
      const history = await response.json();
      if (history.network !== item.network || history.bounty_contract?.toLowerCase() !== item.source_id.toLowerCase()
          || !Array.isArray(history.submissions)) throw new Error();
      for (const { entry, work } of cards) {
        if (!work?.isConnected) continue;
        const matches = history.submissions.filter(row => row.round === entry.number
          && row.solver?.toLowerCase() === entry.event.data.solver.toLowerCase());
        if (matches.length !== 1) continue;
        const row = matches[0];
        if (!row.files?.length && !row.reviews?.length) continue;
        const panel = render(row, base);
        if (history.selection_notice) panel.append(element('p', history.selection_notice));
        if (entry.evidenceState === 'missing' && panel.querySelector('a')) work.replaceWith(panel);
        else work.after(panel);
      }
    } catch {
      const first = cards[0]?.work;
      if (first?.isConnected) first.after(element('p', 'Saved files and review notes could not load. Try Refresh.'));
    }
  });
})(typeof window !== 'undefined' ? window : null);
