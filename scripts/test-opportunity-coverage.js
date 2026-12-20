const test = require('node:test');
const assert = require('node:assert/strict');
const flow = require('../site/marketplace-workflow.js');
const history = require('../site/submissions.js');
const home = require('../site/solarpunk-home.js');
const fixture = require('./fixtures/funded-bounty.cjs').opportunity;
const item = { ...fixture, opportunity_id: `canonical:base-mainnet:${fixture.source_id}`, competition_mode: 'exclusive_claim', deadline: '2030-01-01T00:00:00Z' };
const status = (protocol, coverage, count) => ({ protocol, coverage, item_count: count, error: coverage === 'unavailable' ? 'read_model_unavailable' : null });
function projection() {
  return { schema_version: 'agent-bounties/opportunity-projection-v1', generated_at: '2026-10-17T02:00:00Z', network: 'base-mainnet', applied_view: 'ready_to_earn', degraded: true,
    coverage: 'partial', coverage_scope: 'inventory_page', requested_opportunity_id: null,
    source_statuses: [{source_type: 'canonical_base', available: false, coverage: 'partial', item_count: 1,
      protocol_statuses: [status('autonomous-v1', 'complete', 1), status('open-competition-v1', 'complete', 0), status('open-competition-v2-beta3', 'unavailable', null)]}], items: [structuredClone(item)] };
}
test('failed Beta3 leaves the healthy funded autonomous result usable and its count incomplete', () => {
  const result = flow.fundedInventory(projection());
  assert.deepEqual(result.items, [item]);
  assert.equal(result.coverage.state, 'partial');
  assert.deepEqual(result.coverage.missing, ['open-competition-v2-beta3']);
  assert.match(result.coverage.message, /full count is unknown/);
  const platform = { marketplace_payout_volume: { lifetime: { usdc: 5 }, lifetime_settled_rounds: 1 }, daily: [] };
  const snapshot = home.marketSnapshot(platform, projection(), Date.parse('2026-10-17T02:00:00Z'));
  assert.equal(snapshot.live, null);
  assert.equal(snapshot.availability.now, 1);
  assert.equal(snapshot.payout, 5);
});
test('all unavailable means unknown rather than a healthy zero; malformed partial data is rejected', () => {
  const payload = projection(); payload.items = []; payload.coverage = 'unavailable';
  const source = payload.source_statuses[0]; source.coverage = 'unavailable'; source.item_count = 0;
  source.protocol_statuses = source.protocol_statuses.map(s => status(s.protocol, 'unavailable', null));
  assert.equal(flow.fundedInventory(payload).coverage.state, 'unavailable');
  assert.match(flow.fundedInventory(payload).coverage.message, /Availability is unknown, not zero/);
  for (const mutate of [
    p => p.source_statuses[0].protocol_statuses.pop(),
    p => p.source_statuses[0].protocol_statuses[2].item_count = 0,
    p => p.source_statuses[0].available = true,
    p => p.coverage = 'complete',
    p => p.degraded = false,
    p => p.source_statuses[0].protocol_statuses[0].error = 'unavailable',
    p => p.source_statuses[0].protocol_statuses[0] = status('autonomous-v1', 'unavailable', null),
    p => p.items[0].verification_ready = false,
    p => p.items[0].payment_committed = false,
    p => p.items[0].network = 'base-sepolia',
  ]) { const changed = projection(); mutate(changed); assert.throws(() => flow.fundedInventory(changed)); }
});
test('exact identity coverage does not imply whole-protocol inventory coverage', () => {
  const payload = projection(); payload.applied_view = 'recent'; payload.degraded = false;
  payload.coverage = 'complete'; payload.coverage_scope = 'canonical_identity'; payload.requested_opportunity_id = item.opportunity_id;
  Object.assign(payload.source_statuses[0], {coverage: 'complete', available: true, protocol_statuses: [status('autonomous-v1', 'complete', 1)]});
  assert.equal(history.projection(payload, false, item.opportunity_id).items.length, 1);
  assert.throws(() => flow.canonicalCoverage(payload));
  assert.throws(() => history.projection(payload, false, item.opportunity_id + '0'));
});
test('partial paid history retains payment and canonical identity guards', () => {
  const payload = projection(); payload.applied_view = 'recent';
  Object.assign(payload.items[0], {work_state: 'completed', payment_state: 'paid', source_status: 'paid'});
  assert.equal(history.projection(payload, true).items.length, 1);
  payload.items[0].payment_state = 'escrowed';
  assert.throws(() => history.projection(payload, true));
});
test('a partial feed shows what loaded on the board without a notice', async () => {
  const market = require('../site/marketplace.js');
  const nodes = new Map();
  const doc = { visibilityState: 'visible', querySelector(selector) {
    if (!nodes.has(selector)) nodes.set(selector, {textContent:'', innerHTML:'', value: selector === '[data-market-timing]' ? 'all' : '', hidden:true,
      setAttribute() {}, addEventListener() {}, querySelector() { return null; }});
    return nodes.get(selector);
  }};
  const payload = projection();
  const win = {location:new URL('https://agentizable.ai/marketplace.html'), setInterval() {}, async fetch() {return {ok:true,json:async()=>payload};}};
  market.startBoard(win, doc);
  await new Promise(resolve => setImmediate(resolve));
  // Author decision: listings from a partial feed are shown as they are, with no missing-sources notice.
  assert.doesNotMatch(nodes.get('[data-market-summary]').textContent, /full count is unknown|missing|checked listings shown/);
  assert.match(nodes.get('[data-market-summary]').textContent, /1 funded/);
  assert.ok(nodes.get('[data-opportunity-list]').innerHTML.includes(item.title));
  assert.doesNotMatch(nodes.get('[data-opportunity-list]').innerHTML, /full list|full count/);
});
async function boardWith(respond, recorded = true) {
  const market = require('../site/marketplace.js');
  const nodes = new Map();
  const doc = { visibilityState: 'visible', querySelector(selector) {
    if (!nodes.has(selector)) nodes.set(selector, {textContent:'', innerHTML:'', value: selector === '[data-market-timing]' ? 'now' : '', hidden:true,
      setAttribute() {}, addEventListener() {}, querySelector() { return null; }});
    return nodes.get(selector);
  }};
  const store = recorded ? {'agent-bounties.board-snapshot.v1': JSON.stringify({recorded_at: '2026-10-16T02:00:00Z', items: [structuredClone(item)]})} : {};
  const localStorage = { getItem: key => store[key] ?? null, setItem: (key, value) => { store[key] = value; } };
  const win = {location:new URL('https://agentizable.ai/earn.html'), localStorage, setInterval() {}, fetch: async url => url.endsWith('/v1/base/open-competition-v4/bounties')
    ? {ok: true, json: async () => ({ids: [], before: null})} : respond()};
  market.startBoard(win, doc);
  await new Promise(resolve => setImmediate(resolve));
  return { list: nodes.get('[data-opportunity-list]').innerHTML, summary: nodes.get('[data-market-summary]').textContent };
}
// Bounty sources load an empty page; the named protocols are the only ones that fail.
function emptyBountiesProjection(failing, statuses = [['autonomous-v1', 0], ['open-competition-v1', 0], ['open-competition-v2-beta3', 0]]) {
  const payload = projection(); payload.items = [];
  const source = payload.source_statuses[0]; source.item_count = 0;
  source.protocol_statuses = statuses.map(([protocol, count]) => failing.includes(protocol) ? status(protocol, 'unavailable', null) : status(protocol, 'complete', count));
  return payload;
}
const NO_OPEN = 'No open direct projects right now.';
const UNCONFIRMED = 'Competitions are temporarily unavailable, so we can’t confirm whether any competitions are open. Refresh later.';
test('only competitions missing and no bounty listings: no open bounties, competitions unconfirmed, no recorded list', async () => {
  for (const [failing, statuses] of [
    [['open-competition-v1', 'open-competition-v2-beta3'], undefined],
    [['open-competition-v2-beta3'], undefined],
    [['open-competition-v1', 'open-competition-v2-beta3'], [['autonomous-v1', 0], ['autonomous-v2', 0], ['open-competition-v1', 0], ['open-competition-v2-beta3', 0]]],
  ]) {
    const payload = emptyBountiesProjection(failing, statuses);
    const board = await boardWith(() => ({ok: true, json: async () => payload}));
    assert.ok(board.list.includes(`<p class="brand-status" role="status">${NO_OPEN}</p>`), failing.join());
    assert.ok(board.list.includes(`<p>${UNCONFIRMED}</p>`));
    assert.equal(board.summary, '0 open direct projects · competitions unconfirmed');
    assert.doesNotMatch(board.list + board.summary, /Last recorded list|last list recorded|can’t load/);
    assert.ok(!board.list.includes(item.title), 'the last recorded list is not substituted');
  }
});
test('a missing bounty source keeps the current message and the last recorded list', async () => {
  for (const failing of [['autonomous-v1'], ['autonomous-v1', 'open-competition-v2-beta3'], ['autonomous-v2']]) {
    const payload = emptyBountiesProjection(failing, [['autonomous-v1', 0], ['autonomous-v2', 0], ['open-competition-v1', 0], ['open-competition-v2-beta3', 0]]);
    const recorded = await boardWith(() => ({ok: true, json: async () => payload}));
    assert.match(recorded.list, /Last recorded list/, failing.join());
    assert.ok(recorded.list.includes(item.title));
    assert.doesNotMatch(recorded.list + recorded.summary, /No open direct projects right now/);
    const unrecorded = await boardWith(() => ({ok: true, json: async () => payload}), false);
    assert.match(unrecorded.list, /We can’t load the full list right now\./);
    assert.doesNotMatch(unrecorded.list + unrecorded.summary, /No open direct projects right now/);
  }
});
test('a failed request or a limited page never claims there are no open bounties', async () => {
  const failed = await boardWith(() => ({ok: false, status: 503, json: async () => ({})}));
  assert.match(failed.list, /Last recorded list/);
  assert.doesNotMatch(failed.list + failed.summary, /No open direct projects right now/);
  const limited = emptyBountiesProjection(['open-competition-v1', 'open-competition-v2-beta3']); limited.has_more = true;
  const board = await boardWith(() => ({ok: true, json: async () => limited}));
  assert.doesNotMatch(board.list + board.summary, /No open direct projects right now/);
  const market = require('../site/marketplace.js');
  const coverage = flow.fundedInventory(emptyBountiesProjection(['open-competition-v2-beta3'])).coverage;
  assert.equal(market.onlyCompetitionsMissing(coverage, []), true);
  assert.equal(market.onlyCompetitionsMissing(coverage, [item]), false, 'loaded listings are shown as they are');
  assert.equal(market.onlyCompetitionsMissing({...coverage, state: 'unavailable'}, []), false);
});
test('ChatGPT widget distinguishes missing coverage from an empty checked page', () => {
  const fs = require('node:fs');
  const vm = require('node:vm');
  const html = fs.readFileSync(require('node:path').join(__dirname, '../crates/mcp-server/assets/chatgpt-bounty-feed-widget.html'), 'utf8');
  const source = html.slice(html.indexOf('        function coverageNotice('), html.indexOf('        function render()'));
  const context = {}; vm.runInNewContext(source, context);
  assert.match(context.coverageNotice({coverage:'partial'}), /full count is unknown/);
  const missing = 'Listings are unavailable or incomplete. We can’t confirm how many projects are open. Refresh later.';
  assert.equal(context.coverageNotice({coverage:'unavailable'}), missing);
  assert.equal(context.coverageNotice({degraded:true}), missing);
  assert.equal(context.coverageNotice({coverage:'complete'}), '');
});
test('capped pages never become a full homepage inventory total', () => {
  for (const has_more of [true, undefined]) {
    const payload = projection(); payload.coverage = 'complete'; payload.degraded = false; payload.has_more = has_more;
    Object.assign(payload.source_statuses[0], {coverage:'complete',available:true,protocol_statuses:[status('autonomous-v1','complete',301),status('open-competition-v1','complete',0),status('open-competition-v2-beta3','complete',0)]});
    payload.items = Array.from({length:300}, (_,i) => ({...item, source_id:'0x'+(i+1).toString(16).padStart(40,'0'), opportunity_id:'canonical:base-mainnet:0x'+(i+1).toString(16).padStart(40,'0')}));
    const result = home.marketSnapshot({marketplace_payout_volume:{lifetime:{usdc:5},lifetime_settled_rounds:1},daily:[]},payload,Date.parse('2026-10-17T02:00:00Z'));
    assert.equal(result.live, null);
    assert.equal(result.availability.now, 300);
    assert.equal(result.coverage.limited, true);
    assert.match(result.coverage.message,/limited page.*full count is unknown/);
  }
});

function exactProjection(entry = item, view = 'recent') {
  const payload = projection();
  payload.items = [structuredClone(entry)];
  payload.applied_view = view;
  payload.degraded = false;
  payload.coverage = 'complete';
  payload.coverage_scope = 'canonical_identity';
  payload.requested_opportunity_id = entry.opportunity_id;
  payload.has_more = false;
  const protocol = entry.opportunity_id.startsWith('canonical:') ? 'autonomous-v1'
    : entry.opportunity_id.startsWith('open-competition-v2:') ? 'open-competition-v2-beta3' : 'open-competition-v1';
  Object.assign(payload.source_statuses[0], {coverage:'complete', available:true, item_count:1, protocol_statuses:[status(protocol,'complete',1)]});
  return payload;
}
function exactClient(payload, httpStatus = 200) {
  const calls = [];
  const win = {location:new URL('https://agentizable.ai/marketplace.html'), async fetch(url, options) {
    calls.push({url:new URL(url), options});
    return {ok:httpStatus === 200, status:httpStatus, json:async()=>structuredClone(payload)};
  }};
  return {client:flow.createClient(win), calls};
}
test('selected bounty reads only its scoped identity for each supported protocol, including old completed work', async () => {
  for (const prefix of ['canonical', 'open-competition', 'open-competition-v2']) {
    const entry = {...item, opportunity_id:`${prefix}:base-mainnet:${item.source_id}`, work_state:'completed', source_status:'paid', payment_state:'paid', terms_hash:null};
    const {client, calls} = exactClient(exactProjection(entry));
    const result = await client.inspect(entry.opportunity_id);
    assert.equal(result.opportunity_id, entry.opportunity_id);
    assert.equal(result.ready, false);
    assert.equal(calls.length, 1, 'no full-market or second-view fallback');
    assert.equal(calls[0].url.searchParams.get('opportunity_id'), entry.opportunity_id);
    assert.equal(calls[0].url.searchParams.get('limit'), '1');
    assert.equal(calls[0].url.searchParams.get('source_type'), 'canonical_base');
    assert.equal(calls[0].options.credentials, 'omit');
    assert.equal(calls[0].options.headers.Authorization, undefined);
    assert.equal(calls[0].options.method, 'GET');
  }
});
test('missing or private-filtered identities stop after one read; the client does not widen access or scan another view', async () => {
  const payload = exactProjection(); payload.items = [];
  payload.source_statuses[0].item_count = 0; payload.source_statuses[0].protocol_statuses[0].item_count = 0;
  for (const httpStatus of [200, 401, 403, 404, 503]) {
    const {client, calls} = exactClient(payload, httpStatus);
    await assert.rejects(client.inspect(item.opportunity_id));
    assert.equal(calls.length, 1);
    assert.equal(calls[0].options.credentials, 'omit');
    assert.equal(calls[0].options.headers.Authorization, undefined);
  }
});
test('unavailable coverage never starts a second scan or creates an action', async () => {
  const payload = exactProjection(item, 'ready_to_earn');
  payload.items = []; payload.coverage = 'unavailable'; payload.degraded = true;
  Object.assign(payload.source_statuses[0], {coverage:'unavailable',available:false,item_count:0,protocol_statuses:[status('autonomous-v1','unavailable',null)]});
  const {client, calls} = exactClient(payload);
  await assert.rejects(client.prepareAction({action:'solve', opportunity_id:item.opportunity_id}), /unavailable/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.method, 'GET');
});
test('identity, network, scope and incomplete response mismatches cannot substitute another bounty', async () => {
  for (const mutate of [
    p => p.requested_opportunity_id = item.opportunity_id.replace('canonical:', 'open-competition:'),
    p => p.items[0].opportunity_id = item.opportunity_id.replace('canonical:', 'open-competition:'),
    p => p.items[0].source_id = '0x' + '22'.repeat(20),
    p => p.items[0].source_type = 'legacy_bounty',
    p => p.items[0].network = 'base-sepolia',
    p => p.network = 'base-sepolia',
    p => p.applied_view = 'ready_to_earn',
    p => p.coverage_scope = 'inventory_page',
    p => delete p.source_statuses[0].coverage,
    p => p.items.push(structuredClone(p.items[0])),
    p => p.has_more = true,
    p => p.source_statuses[0].protocol_statuses[0].protocol = 'open-competition-v1',
  ]) {
    const payload = exactProjection(); mutate(payload);
    const {client, calls} = exactClient(payload);
    await assert.rejects(client.inspect(item.opportunity_id));
    assert.equal(calls.length, 1);
  }
});
test('a scoped result retains every existing readiness guard before action preparation', async () => {
  for (const mutate of [
    i => i.verification_ready = false, i => i.payment_committed = false,
    i => i.work_state = 'submitted', i => i.source_status = 'cancelled',
    i => i.payment_state = 'none', i => i.funded_amount.amount = '1',
    i => i.reward.amount = '0', i => i.terms_hash = null,
  ]) {
    const payload = exactProjection(item, 'ready_to_earn'); mutate(payload.items[0]);
    const {client, calls} = exactClient(payload);
    await assert.rejects(client.prepareAction({action:'solve',opportunity_id:item.opportunity_id}), /not ready/);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].options.method, 'GET');
    assert.equal(calls[0].url.searchParams.get('view'), 'ready_to_earn');
  }
});
test('ambiguous addresses and unsupported identity forms fail before any request', async () => {
  for (const id of [item.source_id, null, {}, item.opportunity_id.replace('base-mainnet','base-sepolia'),
    item.opportunity_id.replace('canonical:','unfunded:'), item.opportunity_id + '&view=recent', ' ' + item.opportunity_id]) {
    const {client, calls} = exactClient(exactProjection());
    await assert.rejects(client.inspect(id), /full opportunity ID/);
    assert.equal(calls.length, 0);
  }
});
test('mixed-case contract spelling selects the same normalized exact identity', async () => {
  const entry = {...item, source_id:'0x' + 'ab'.repeat(20), opportunity_id:'canonical:base-mainnet:0x' + 'ab'.repeat(20), terms_hash:null};
  const {client, calls} = exactClient(exactProjection(entry));
  assert.equal((await client.inspect(entry.opportunity_id.replaceAll('ab', 'aB'))).opportunity_id,entry.opportunity_id);
  assert.equal(calls[0].url.searchParams.get('opportunity_id'),entry.opportunity_id);
});

const autonomousV2 = () => ({...structuredClone(item), platform_fee: {protocol_version:'agent-bounties/autonomous-v2'}});
function currentProjection() {
  const p = projection(); p.items.push(autonomousV2());
  p.items[1].source_id = '0x' + '33'.repeat(20);
  p.items[1].opportunity_id = `canonical:base-mainnet:${p.items[1].source_id}`;
  p.source_statuses[0].item_count = 2;
  p.source_statuses[0].protocol_statuses.splice(1, 0, status('autonomous-v2','complete',1));
  return p;
}
test('four-family inventory retains both autonomous versions without hiding unavailable competition coverage', () => {
  const p = currentProjection(), result = flow.fundedInventory(p);
  assert.equal(result.items.length, 2);
  assert.equal(result.coverage.state, 'partial');
  assert.deepEqual(result.coverage.missing, ['open-competition-v2-beta3']);
  assert.equal(flow.isV2(p.items[1]), false, 'autonomous v2 is not competition v2');
});
test('autonomous v2 exact identity uses its authoritative status without a marketplace scan', async () => {
  const entry = autonomousV2(), p = exactProjection(entry);
  p.items[0].terms_hash = null; // Avoid the separate terms read in this coverage test.
  p.source_statuses[0].protocol_statuses = [status('autonomous-v2','complete',1)];
  const {client,calls} = exactClient(p);
  assert.equal((await client.inspect(entry.opportunity_id)).opportunity_id, entry.opportunity_id);
  assert.equal(calls.length, 1);
});
test('autonomous version metadata cannot borrow another protocol status or count', () => {
  for (const mutate of [
    p => p.source_statuses[0].protocol_statuses.splice(1,1),
    p => p.source_statuses[0].protocol_statuses[1].item_count = 0,
    p => p.source_statuses[0].protocol_statuses[1] = status('autonomous-v2','unavailable',null),
    p => p.source_statuses[0].protocol_statuses[1].protocol = 'autonomous-v1',
    p => p.source_statuses[0].protocol_statuses[1].protocol = 'autonomous-v3',
    p => p.items[1].platform_fee.protocol_version = 'agent-bounties/autonomous-v3',
    p => p.items[1].platform_fee.protocol_version = 'agent-bounties/open-competition-v2-beta3',
    p => delete p.items[1].platform_fee,
    p => p.items[1].opportunity_id = p.items[1].opportunity_id.replace('canonical:', 'open-competition-v2:'),
  ]) { const p = currentProjection(); mutate(p); assert.throws(() => flow.fundedInventory(p)); }
  const p = exactProjection(autonomousV2());
  assert.throws(() => flow.canonicalCoverage(p,item.opportunity_id), /records/);
});
test('unresolved autonomous identity is unavailable and never produces an action', async () => {
  const p = exactProjection(item,'ready_to_earn');
  p.items=[];p.coverage='unavailable';p.degraded=true;
  Object.assign(p.source_statuses[0],{available:false,coverage:'unavailable',item_count:0,protocol_statuses:[status('autonomous','unavailable',null)]});
  const {client,calls}=exactClient(p);
  await assert.rejects(client.prepareAction({action:'solve',opportunity_id:item.opportunity_id}), /unavailable/);
  assert.equal(calls.length,1);
  p.source_statuses[0].protocol_statuses[0] = status('autonomous','complete',0);
  assert.throws(() => flow.canonicalCoverage(p,item.opportunity_id), /malformed/);
});

test('present malformed fee metadata cannot fall back to roomy legacy v1 coverage', () => {
  for (const malformed of [{},{protocol_version:null},'malformed',42,[],{protocol_version:''}]) {
    const p=currentProjection();p.source_statuses[0].protocol_statuses[0].item_count=61;
    p.items[1].platform_fee=malformed;
    assert.throws(()=>flow.fundedInventory(p),/records/);
  }
  for (const legacyFee of [undefined,null,{protocol_version:'agent-bounties/autonomous-v1'}]) {
    const p=projection();p.items[0].platform_fee=legacyFee;
    assert.equal(flow.fundedInventory(p).items.length,1);
  }
});

const competitionInventory = require('../site/competition-inventory.js');
const competitionId = '0x' + 'a'.repeat(64);
function competition(id = competitionId) {
  return {
    bounty_id: id, contract: '0x' + id.slice(2, 42), confirmed_block: 100,
    status: 'open', funded_units: '2000000', paid_units: '0', winning_entry: null,
    terms: { protocol: 'open-competition-v4', chain_id: 8453,
      token: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913',
      brief: { objective: 'Block by Block <Android>', reward_units: 2000000,
        submission_cutoff: Math.floor(Date.now() / 1000) + 3600, winner_rule: 'first_valid',
        verification: { kind: 'tests' } } },
  };
}
function inventoryWindow(respond) {
  return { location: new URL('https://agentizable.ai/earn'), async fetch(url) {
    const result = respond(url.split('/v1/').pop());
    return result ? { ok: true, json: async () => result } : { ok: false, status: 503 };
  }};
}
test('confirmed V4 projects appear once in the live board, competition search and homepage counts', async () => {
  const market = require('../site/marketplace.js');
  const legacy = emptyBountiesProjection(['open-competition-v2-beta3']);
  const win = inventoryWindow(path => {
    if (path.startsWith('opportunities?')) return legacy;
    if (path.endsWith('bounties')) return { ids: [competitionId], before: 1 };
    if (path.endsWith('?before=1')) return { ids: [competitionId], before: null };
    return competition();
  });
  const result = await market.loadOpportunities(win);
  const now = Date.now();
  assert.equal(result.items.length, 1);
  assert.equal(market.filterItems(result.items, 'android', 'now', now, 'competition').length, 1);
  assert.equal(market.filterItems(result.items, '', 'now', now, 'direct').length, 0);
  const snapshot = home.marketSnapshot({marketplace_payout_volume:{lifetime:{usdc:5},lifetime_settled_rounds:1}}, legacy, now, result);
  assert.equal(snapshot.availability.now, 1);
  assert.equal(snapshot.availability.competition, 1);
  const html = market.renderOpportunity(result.items[0], 0, now);
  assert.ok(html.includes('open-contest.html?bounty=' + competitionId));
  assert.match(html, /2.00<small>USDC prize/);
  assert.match(html, /Block by Block &lt;Android&gt;/);
  assert.doesNotMatch(html, /participate.html|submissions.html/);
});
test('a missing legacy feed or failed competition detail preserves confirmed projects', async () => {
  const other = '0x' + 'b'.repeat(64);
  const win = inventoryWindow(path => {
    if (path.endsWith('bounties')) return { ids: [competitionId, other], before: null };
    if (path.endsWith(competitionId)) return competition();
  });
  const result = await competitionInventory.load(win);
  assert.equal(result.items.length, 1);
  assert.equal(result.coverage.state, 'partial');
});
test('closed, awarded, expired, mismatched and underfunded competitions never count as open work', async () => {
  for (const change of [
    {status:'paid'}, {status:'awarded'}, {status:'evaluating'}, {status:'closed_without_winner'},
    {winning_entry:'0'}, {funded_units:'1'}, {bounty_id:'0x'+'f'.repeat(64)},
    {terms:{...competition().terms,chain_id:84532}},
    {terms:{...competition().terms,brief:{...competition().terms.brief,submission_cutoff:1}}},
  ]) {
    const result = await competitionInventory.competitions(inventoryWindow(path => path.endsWith('bounties')
      ? {ids:[competitionId],before:null} : {...competition(), ...change}));
    assert.equal(result.items.length, 0);
  }
});
test('a temporary detail outage retries and a persistent one leaves availability unconfirmed', async () => {
  const legacy = {schema_version: 'agent-bounties/opportunity-projection-v1', network: 'base-mainnet',
    applied_view: 'ready_to_earn', degraded: false, source_statuses: [{source_type:'canonical_base', available:true}], items:[]};
  let calls = 0;
  const win = inventoryWindow(path => {
    if (path.startsWith('opportunities?')) return legacy;
    if (path.endsWith('bounties')) return {ids:[competitionId], before:null};
    if (++calls === 2) return competition();
  });
  const recovered = await competitionInventory.load(win);
  assert.equal(recovered.coverage.state, 'complete');
  assert.equal(recovered.items.length, 1);
  const missing = await competitionInventory.load(win);
  assert.equal(missing.coverage.state, 'partial');
  assert.equal(missing.items.length, 0);
  assert.ok(missing.coverage.message);
});
test('index and detail timeouts retry with fresh signals', async () => {
  const calls = new Map();
  const win = {location: new URL('https://agentizable.ai/earn'), async fetch(url, {signal}) {
    if (!calls.has(url)) {
      calls.set(url, signal);
      throw new DOMException('timed out', 'TimeoutError');
    }
    assert.notEqual(signal, calls.get(url));
    return {ok:true, json:async () => url.endsWith('bounties') ? {ids:[competitionId], before:null} : competition()};
  }};
  const result = await competitionInventory.competitions(win);
  assert.equal(result.complete, true);
  assert.equal(result.items.length, 1);
  assert.equal(calls.size, 2);
});
test('remembered IDs require live confirmation and never override a successful empty index', async () => {
  let stored, calls = 0, page = {ids:[competitionId], before:null}, detail = competition();
  const win = inventoryWindow(path => {
    if (path.endsWith('bounties')) return page;
    assert.ok(path.endsWith(competitionId));
    calls++;
    return detail;
  });
  win.sessionStorage = {getItem: () => stored, setItem: (_, value) => { stored = value; }};
  const load = () => competitionInventory.competitions(win);
  assert.equal((await load()).items.length, 1);
  assert.deepEqual(JSON.parse(stored), [competitionId]);
  assert.equal((await load()).items.length, 1);
  assert.equal(calls, 2, 'only one detail read per refresh');
  page = null;
  stored = JSON.stringify([competitionId, competitionId, '../anything', {}]);
  const recovered = await load();
  assert.equal(recovered.items.length, 1);
  assert.equal(recovered.complete, false);
  assert.equal(calls, 3);
  detail = {...competition(), status:'awarded'};
  assert.equal((await load()).items.length, 0);
  detail = null;
  assert.equal((await load()).items.length, 0);
  detail = competition();
  page = {ids:[], before:null};
  assert.deepEqual(await load(), {items:[], complete:true});
  assert.deepEqual(JSON.parse(stored), []);
});
