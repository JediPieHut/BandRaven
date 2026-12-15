import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const source = (name) => readFileSync(new URL(`../br/${name}.js`, import.meta.url), 'utf8');
const settle = () => new Promise((resolve) => setImmediate(resolve));

function mount({ demo = true, initLive = false, disk = new Map(), api = (client) => client } = {}) {
  const forbidden = () => assert.fail('Unexpected live capability');
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const state = { libArtists: [], libLabels: [], selected: new Set() };
  const BR = { state, pages: {}, IC: {}, esc, $: (s, n = document) => n.querySelector(s), $$: () => [],
    persist: demo ? forbidden : () => {}, renderRail() {}, toast: (...args) => toasts.push(args), goTo: (route) => routes.push(route),
    openSheet(markup) { sheet = htmlNodes(markup); }, closeSheet() { sheet = {}; },
  };
  const toasts = [], routes = [];
  const window = { BR, location: { search: demo ? '?demo=1' : '' }, localStorage: {
    getItem: (key) => disk.get(key) ?? null,
    setItem: (key, value) => disk.set(key, value),
  } };
  let elements = {}, sheet = {};
  const document = {
    activeElement: null, body: {}, querySelector: (s) => elements[s.slice(1)] || null,
    querySelectorAll: () => [], getElementById: (id) => sheet[id] || elements[id] || null,
  };
  const FileReader = class {
    readAsArrayBuffer(file) { this.result = new TextEncoder().encode(file.text).buffer; this.onload(); }
  };
  const vm = { window, document, URLSearchParams, fetch: forbidden, confirm: forbidden, FileReader, TextDecoder };
  runInNewContext(source('demo'), vm);
  window.API = api(window.BRDemo?.api);
  for (const name of ['library', 'artist']) runInNewContext(source(name), vm);

  function htmlNodes(markup) {
    return Object.fromEntries([...markup.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => [id, {
      value: '', innerHTML: '', textContent: '', hidden: false, focus() { document.activeElement = this; },
      classList: { toggle() {} }, style: {}, isConnected: true,
    }]));
  }
  function render(route) {
    const page = BR.pages[route];
    const markup = page.render();
    const nodes = elements = htmlNodes(markup);
    nodes.scrim = {};
    const node = { isConnected: true, querySelector: (selector) => nodes[selector.slice(1)] || null };
    if (demo || initLive) page.init(node);
    return { markup, nodes };
  }
  const lib = render('library');
  const results = () => lib.nodes.libDemoContent.innerHTML;
  const type = async (value) => {
    lib.nodes.libSearch.value = value;
    lib.nodes.libSearch.oninput();
    await settle();
  };
  const click = async (action, kind, id) => {
    assert.ok(results().includes(`data-demo-action="${action}" data-kind="${kind}" data-id="${id}"`));
    const button = { dataset: { demoAction: action, kind, id } };
    lib.nodes.libDemoContent.onclick({ target: { closest: () => button } });
    await settle();
  };
  return { ...lib, results, type, click, render, state, routes, toasts, api: window.BRDemo?.api, sheet: () => sheet };
}

test('demo Library suggests and adds a matching artist from a partial search', async () => {
  const app = mount();
  await settle();
  assert.match(app.results(), /data-demo-action="add"[^>]+data-id="demo-artist-relay"/);
  assert.match(app.results(), /data-demo-action="add"[^>]+data-id="demo-label-yard"/);
  assert.doesNotMatch(app.markup + app.results(), /libUpload|libSyncIdentities|libUnmatchedToggle|lib-edit-btn|Apple Music/);
  await app.type(' Night   Rel ');
  assert.match(app.results(), /Night Relay/);
  assert.doesNotMatch(app.results(), /Signal Yard/);
  await app.click('add', 'artist', 'demo-artist-relay');
  assert.ok((await app.api.getArtists()).artists.some((artist) => artist.name === 'Night Relay'));
  assert.match(app.results(), /data-demo-action="open"[^>]+data-id="demo-artist-relay"/);
  assert.equal(app.nodes.libSearch.value, '');
  assert.deepEqual(app.toasts.at(-1), ['Artist added', 'Night Relay', 'ok']);
});

test('artists and labels open catalogue details and can be removed and re-added', async () => {
  const app = mount();
  await settle();
  await app.click('add', 'artist', 'demo-artist-relay');
  await app.click('open', 'artist', 'demo-artist-relay');
  assert.equal(app.routes.at(-1), 'artist');
  const artist = app.render('artist');
  await settle();
  assert.match(artist.markup, /Night Relay/);
  assert.match(artist.nodes.artistGrid.innerHTML, /Service Entrance/);
  assert.doesNotMatch(artist.nodes.artistGrid.innerHTML, /Chalk Circuit/);

  await app.type('Signal');
  await app.click('add', 'label', 'demo-label-yard');
  await app.click('open', 'label', 'demo-label-yard');
  assert.equal(app.routes.at(-1), 'artist');
  const label = app.render('artist');
  await settle();
  assert.match(label.markup, /data-demo-library-detail="label"[\s\S]+Signal Yard/);
  assert.match(label.nodes.artistGrid.innerHTML, /Chalk Circuit/);
  assert.doesNotMatch(label.nodes.artistGrid.innerHTML, /Pressure Lines/);
  label.nodes.libDemoBack.onclick();
  assert.equal(app.routes.at(-1), 'library');
  await app.click('remove', 'label', 'demo-label-yard');
  assert.ok(!(await app.api.getLabels()).labels.some((label) => label.name === 'Signal Yard'));
  assert.match(app.results(), /data-demo-action="add"[^>]+data-id="demo-label-yard"/);
  await app.click('remove', 'artist', 'demo-artist-relay');
  assert.ok(!(await app.api.getArtists()).artists.some((artist) => artist.name === 'Night Relay'));
});

test('unmatched input cannot be added and empty Library offers a way back', async () => {
  const disk = new Map([['bandraven:demo:v1', JSON.stringify({ artists: [], labels: [], purchase: [], dismissed: [], clearedArtists: [] })]]);
  const app = mount({ disk });
  await settle();
  assert.match(app.results(), /No artists followed/);
  assert.match(app.results(), /No labels followed/);
  await app.type('<stranger>');
  assert.match(app.nodes.libDemoStatus.textContent, /No matches/);
  assert.doesNotMatch(app.results(), /<stranger>|data-demo-action="add"/);
  app.nodes.libDemoClear.onclick();
  await settle();
  assert.equal(app.nodes.libSearch.value, '');
  assert.match(app.results(), /Night Relay/);
  await app.click('add', 'artist', 'demo-artist-relay');
  assert.equal((await app.api.getArtists()).artists.length, 1);
});

test('a rejected add never reports success or adds a phantom follow', async () => {
  const app = mount({ api: (client) => ({ getArtists: client.getArtists, getLabels: client.getLabels,
    searchArtists: client.searchArtists, searchLabels: client.searchLabels,
    ingestArtists: async () => ({ ok: false, added: 0, error: 'no_match' }),
  }) });
  await settle();
  await app.click('add', 'artist', 'demo-artist-relay');
  assert.equal(app.toasts.at(-1)?.[2], 'err');
  assert.doesNotMatch(app.results(), /data-demo-action="open"[^>]+data-id="demo-artist-relay"/);
});

test('live Library still renders its original add, upload and match controls', () => {
  const { markup } = mount({ demo: false });
  for (const id of ['libSearch', 'libAddArtistFromSearch', 'libAddLabelFromSearch', 'libUpload', 'libSyncIdentities']) {
    assert.ok(markup.includes(`id="${id}"`));
  }
  assert.doesNotMatch(markup, /libDemoContent/);
});

const unavailable = async () => { throw new Error('offline'); };

for (const [kind, fail] of [['Artist', async () => ({ error: 'unauthorized' })], ['Label', unavailable]]) {
  test(`live ${kind.toLowerCase()} add keeps the input and never shows a phantom row on failed ingest and readback`, async () => {
    const app = mount({ demo: false, initLive: true, api: () => ({
      getArtists: unavailable, getLabels: unavailable, [`ingest${kind}s`]: fail,
    }) });
    await app.type('Try Again');
    app.nodes[`libAdd${kind}FromSearch`].onclick();
    assert.equal(app.state[`lib${kind}s`].length, 0, 'pending input must not appear as a follow');
    await settle();
    assert.equal(app.state[`lib${kind}s`].length, 0);
    assert.equal(app.nodes.libSearch.value, 'Try Again');
    assert.deepEqual(app.toasts.map((toast) => toast[2]), ['err']);
  });
}

test('live import stays open on failure and reports the server count on retry', async () => {
  let attempt = 0;
  const app = mount({ demo: false, initLive: true, api: () => ({
    getArtists: async () => ({ artists: attempt > 1 ? [{ id: 'real-artist', name: 'Safe Name' }] : [] }),
    getLabels: async () => ({ labels: [] }), syncArtists: async () => ({}),
    async ingestArtists() { if (++attempt === 1) throw new Error('offline'); return { ok: true, added: 1 }; },
  }) });
  await settle();
  const upload = app.nodes.libUpload;
  upload.files = [{ name: 'playlist.txt', text: 'Safe Name\nSecond Name' }];
  upload.onchange();
  app.sheet().importConfirm.onclick();
  await settle();
  assert.equal(app.state.libArtists.length, 0);
  assert.equal(app.sheet().importConfirm.disabled, false);
  assert.deepEqual(app.toasts.map((toast) => toast[2]), ['err']);
  app.sheet().importConfirm.onclick();
  await settle();
  assert.equal(app.sheet().importConfirm, undefined);
  assert.equal(app.state.libArtists.map((artist) => artist.id).join(','), 'real-artist');
  assert.deepEqual(app.toasts.at(-1), ['Imported', '1 artist added', 'ok']);
});

test('live inline add with no saved row does not report success when the API returns zero', async () => {
  const app = mount({ demo: false, initLive: true, api: () => ({
    getArtists: async () => ({ artists: [] }), getLabels: async () => ({ labels: [] }),
    ingestArtists: async () => ({ ok: true, added: 0 }),
  }) });
  await app.type('Unknown');
  app.nodes.libAddArtistFromSearch.onclick();
  await settle();
  assert.equal(app.nodes.libSearch.value, 'Unknown');
  assert.equal(app.toasts.at(-1)?.[2], 'warn');
  assert.equal(app.state.libArtists.length, 0);
});

test('live label add uses the saved ID for release sync', async () => {
  let saved = false;
  const synced = [];
  const app = mount({ demo: false, initLive: true, api: () => ({
    getArtists: async () => ({ artists: [] }),
    getLabels: async () => ({ labels: saved ? [{ id: 'real-label', name: 'Test Label' }] : [] }),
    ingestLabels: async () => { saved = true; return { ok: true, added: 1 }; },
    syncLabel: async (id) => synced.push(id),
  }) });
  await app.type('Test Label');
  app.nodes.libAddLabelFromSearch.onclick();
  await settle();
  assert.equal(app.nodes.libSearch.value, '');
  assert.equal(app.state.libLabels[0].id, 'real-label');
  assert.deepEqual(synced, ['real-label']);
  assert.deepEqual(app.toasts.at(-1), ['Label added', 'Test Label', 'ok']);
});
