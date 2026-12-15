import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const scripts = Object.fromEntries(['demo', 'releases', 'purchase', 'apple-sync'].map(name =>
  [name, readFileSync(new URL(`../br/${name}.js`, import.meta.url), 'utf8')]));
const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

function load({ demo = true } = {}) {
  const state = { queue: new Set(), purchase: [], dismissed: new Set(), libArtists: [], libLabels: [] };
  const storage = new Map([['br_rel_types', '["ALBUM"]'], ['br_rel_srcs', '["APPLE"]']]);
  const localStorage = { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) };
  const routes = [], opened = [], previews = [], toasts = [];
  const sheet = { querySelectorAll: () => [] };
  const elements = new Map();
  const document = { querySelector: sel => sel === '#sheet' ? sheet : null, querySelectorAll: () => [], getElementById: id => elements.get(id) || (id === 'sheetClose' || id === 'scrim' ? {} : null) };
  const BR = {
    pages: {}, state, IC: {}, DATA: {}, esc, player: { show() {}, setExpanded() {}, playPreview: (...args) => previews.push(args) },
    $: (sel, scope = document) => scope.querySelector(sel), $$: (sel, scope) => scope?.querySelectorAll(sel) ?? [],
    goTo: route => routes.push(route), openReleaseDetail: id => opened.push(id),
    openSheet: html => { sheet.innerHTML = html; }, toast: (...args) => toasts.push(args),
    persist() {}, renderRail() {}, countUp() {},
  };
  const window = { BR, location: { search: demo ? '?demo=1' : '' }, localStorage };
  const context = vm.createContext({ window, document, localStorage, URLSearchParams, console,
    fetch() { assert.fail('Unexpected live fetch'); }, setTimeout() { assert.fail('Unexpected timer'); } });
  const run = name => vm.runInContext(scripts[name], context, { filename: `${name}.js` });
  run('demo');
  if (demo) window.API = window.BRDemo.api;
  return { window, BR, routes, opened, previews, toasts, state, storage, run, sheet, elements };
}

const flush = () => new Promise(resolve => setImmediate(resolve));

test('sample playlist shows matches before saving, skips saved releases and adds only checked rows', async () => {
  const { window, BR, state, run, routes } = load();
  run('apple-sync');
  const page = BR.pages['apple-sync'];
  const html = page.render();
  assert.match(html, /Apple Music is not connected/);
  assert.match(html, /After Hours/);
  assert.doesNotMatch(html, /data-route="settings"|id="weeklySync"|id="refreshPlaylists"/);

  const selected = [];
  const matches = { querySelector: () => null, querySelectorAll: sel => sel === '.demo-playlist-match:checked' ? selected : [] };
  const status = {}, show = {}, add = { disabled: true }, view = { focus() {} };
  const nodes = { '#demoPlaylistMatches': matches, '#demoPlaylistStatus': status, '#demoPlaylistMatch': show,
    '#demoPlaylistAdd': add, '#demoPlaylistPurchase': view };
  const node = { querySelector: sel => nodes[sel] };
  page.init(node);
  show.onclick();
  await flush();
  assert.equal((await window.API.getPurchaseItems()).items.length, 1, 'matching does not write');
  assert.match(matches.innerHTML, /Pilot Tone[\s\S]*Already in purchase list/);
  assert.equal((matches.innerHTML.match(/type="checkbox"/g) || []).length, 3);
  assert.match(status.textContent, /4 releases found for 5 tracks/);
  selected.push({ value: 'demo-release-fm-042' });
  matches.onchange();
  assert.equal(add.disabled, false);
  add.onclick();
  await flush();
  assert.deepEqual(Array.from((await window.API.getPurchaseItems()).items, it => it.title), ['Pressure Lines', 'Pilot Tone']);
  assert.equal(state.purchase.length, 2);
  assert.match(status.textContent, /Added 1 release/);
  view.onclick();
  assert.deepEqual(routes, ['purchase']);
});

test('demo purchase list has no marketplace search or bulk store action', async () => {
  const demo = load();
  demo.run('purchase');
  demo.state.purchase = (await demo.window.API.getPurchaseItems()).items;
  const html = demo.BR.pages.purchase.render();
  assert.match(html, /Pilot Tone/);
  assert.match(html, /No orders are placed/);
  assert.doesNotMatch(html, /beatport\.com|discogs\.com|plOpenAll/);
  const live = load({ demo: false });
  live.run('purchase');
  live.state.purchase = [{ id: 'real', releaseId: 'live-release', artist: 'Artist', title: 'Release' }];
  assert.match(live.BR.pages.purchase.render(), /beatport\.com/);
  assert.match(live.BR.pages.purchase.render(), /plOpenAll/);
  assert.match(live.BR.pages.purchase.render(), /discogs\.com/);
});

test('demo queue shows saved releases, opens their details and supports removal', () => {
  const { BR, state, opened, run } = load();
  state.queue.add('demo-release-fm-042');
  run('apple-sync');
  const html = BR.pages['apple-sync'].render();
  assert.match(html, /Pressure Lines/);
  const queue = { innerHTML: html, querySelector: () => null };
  const node = { querySelector: sel => sel === '#demoPlaylistQueue' ? queue : null };
  const action = (name) => ({ target: { closest: sel => sel === `[data-demo-queue-${name}]` ? { dataset: { demoQueueOpen: 'demo-release-fm-042', demoQueueRemove: 'demo-release-fm-042' } } : null } });
  BR.pages['apple-sync'].init(node);
  queue.onclick(action('open'));
  assert.deepEqual(opened, ['demo-release-fm-042']);
  queue.onclick(action('remove'));
  assert.equal(state.queue.size, 0);
  assert.match(queue.innerHTML, /Queue is empty/);
});

test('demo release toolbar identifies local discovery and offers a preview filter', async () => {
  const { BR, storage, run } = load();
  run('releases');
  const page = BR.pages.releases;
  assert.match(page.render(), /Refresh demo releases/);
  const grid = {};
  const node = { isConnected: true, querySelector: sel => sel === '#relGrid' ? grid : null, querySelectorAll: () => [] };
  page.init(node);
  await flush();
  assert.match(grid.innerHTML, /Pressure Lines/);
  assert.match(grid.innerHTML, /With previews/);
  assert.doesNotMatch(grid.innerHTML, /rel-src-pill/);
  const preview = { focus() {} };
  node.querySelector = sel => sel === '#relGrid' ? grid : sel === '#relPreviewOnly' ? preview : null;
  page.init(node);
  preview.onclick();
  assert.match(grid.innerHTML, /Pressure Lines/);
  assert.doesNotMatch(grid.innerHTML, /Tidal Switch/);
  assert.equal(storage.get('br_rel_srcs'), '["APPLE"]');
  assert.equal(storage.get('bandraven:demo:br_rel_preview'), '1');
});

test('demo release detail plays the local preview and labels tracks without clips honestly', async () => {
  const { BR, run, sheet, previews } = load();
  const play = { dataset: { preview: '/br/demo-audio/1.mp3' }, classList: { add() {} }, querySelector: () => ({ textContent: 'Pressure Lines' }) };
  sheet.querySelectorAll = sel => sel === '.track-playable' ? [play] : [];
  run('releases');
  BR.openReleaseDetail('demo-release-fm-042');
  await flush();
  assert.match(sheet.innerHTML, /<button[^>]+aria-label="Play preview: Pressure Lines"/);
  assert.doesNotMatch(sheet.innerHTML, /30s preview|<iframe/);
  play.onclick({ target: { closest: () => true }, stopPropagation() {} });
  assert.deepEqual(previews.map(([rel, track, url]) => [rel.id, track, url]), [['demo-release-fm-042', 'Pressure Lines', '/br/demo-audio/1.mp3']]);
  BR.openReleaseDetail('demo-release-fm-039');
  await flush();
  assert.match(sheet.innerHTML, /No preview clips for this release/);
});

test('real inline, empty feed and detail follow do not claim a failed artist write succeeded', async () => {
  const fixture = load();
  const item = (await fixture.window.API.getRelease('demo-release-fm-042')).release;
  const { window, BR, state, run, elements, toasts } = load({ demo: false });
  const follow = { classList: { add: () => assert.fail('Failed follow activated') } };
  elements.set('sheetFollowArtist', follow);
  let releaseRows = [];
  let writes = 0, readbacks = 0, matches = 0;
  window.API = {
    getReleases: async () => ({ releases: releaseRows }), getRelease: async () => ({ release: item }),
    ingestArtists: async () => { writes++; return { error: 'server_error' }; },
    getArtists: async () => { readbacks++; return { artists: [] }; },
    syncArtists: async () => { matches++; return { ok: true }; },
  };
  run('releases');
  const search = { value: 'Missing Artist' }, inline = {}, seedButton = {}, seed = { value: 'Another Artist' }, grid = {};
  const els = { '#relSearch': search, '#relAddFromSearch': inline, '#relGrid': grid, '#emptyAddSync': seedButton, '#emptySeed': seed };
  const node = { isConnected: true, querySelector: sel => els[sel], querySelectorAll: () => [] };
  BR.pages.releases.init(node);
  await flush();
  inline.onclick();
  seedButton.onclick();
  await flush();
  assert.equal(search.value, 'Missing Artist');
  assert.equal(seed.value, 'Another Artist');
  releaseRows = [item];
  BR.pages.releases.init(node);
  await flush();
  BR.openReleaseDetail(item.id);
  await flush();
  follow.onclick();
  await flush();
  assert.equal(writes, 3);
  assert.equal(readbacks, 0, 'no readback after definitive write failure');
  assert.equal(matches, 0, 'no matching after a failed write');
  assert.equal(follow.disabled, false);
  assert.equal(state.libArtists.length, 0);
  assert.equal(toasts.length, 3);
  assert.ok(toasts.every(([, , kind]) => kind === 'err'));
});
