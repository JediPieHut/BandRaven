import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const load = () => import('../extension/workflow.js');
const artist = { url: 'https://www.discogs.com/artist/123-Fictional-Artist', name: 'Fictional Artist', kind: 'artist' };
const label = { url: 'https://www.discogs.com/label/456-Fictional-Label', name: 'Fictional Label', kind: 'label' };
const response = (data, status = 200) => Response.json(data, { status });

function transport(...replies) {
  const calls = [];
  return {
    calls,
    async fetch(url, options) {
      calls.push({ url, ...options, body: JSON.parse(options.body) });
      assert.ok(replies.length, 'Unexpected API request');
      const reply = replies.shift();
      if (reply instanceof Error) throw reply;
      return reply;
    },
  };
}

function request(path, body) {
  return {
    url: `https://bandraven.com/library/${path}`,
    method: 'POST', credentials: 'include', redirect: 'manual',
    headers: { 'Content-Type': 'application/json' }, body,
  };
}

test('one open saves a resolved Discogs artist with the existing session', async () => {
  const { openPage, post } = await load();
  const api = transport(response({ candidates: [artist] }), response({ status: 'added', name: artist.name, kind: 'artist', id: 1 }));
  const result = await openPage(`${artist.url}?utm_source=test#credits`, (path, body) => post(path, body, api.fetch), () => assert.fail('No injection needed'));
  assert.deepEqual(result, { state: 'saved', status: 'added', name: artist.name, kind: 'artist' });
  assert.deepEqual(api.calls, [request('resolve-link', { url: artist.url }), request('import-link', artist)]);
});

test('Discogs releases and masters only save a selected artist or label', async () => {
  const { openPage, post, saveChoice } = await load();
  for (const path of ['release/789-Fictional-Release', 'master/789-Fictional-Release']) {
    const url = `https://www.discogs.com/${path}`;
    const api = transport(response({ candidates: [artist, { ...artist, url: 'https://discogs.com/artist/123' }, label, { ...label, url }] }),
      response({ status: 'linked', name: label.name, kind: 'label', id: 2 }));
    const send = (endpoint, body) => post(endpoint, body, api.fetch);
    const result = await openPage(url, send);
    assert.deepEqual(result, { state: 'pick', choices: [artist, label] });
    assert.deepEqual(api.calls, [request('resolve-link', { url })]);
    assert.deepEqual(await saveChoice(result.choices[1], send), { state: 'saved', status: 'linked', name: label.name, kind: 'label' });
    assert.deepEqual(api.calls[1], request('import-link', label));
  }
});

test('a Discogs profile matches its numeric ID regardless of slug or locale', async () => {
  const { openPage } = await load();
  const calls = [];
  await openPage('https://discogs.com/de/artist/123-Old-Slug/', (path, body) => {
    calls.push([path, body]);
    return path === 'resolve-link' ? { candidates: [artist] } : { status: 'added', ...artist };
  });
  assert.deepEqual(calls, [['resolve-link', { url: 'https://www.discogs.com/artist/123-Old-Slug' }], ['import-link', artist]]);
});

test('a different Discogs profile returned by the resolver cannot be saved', async () => {
  const { openPage } = await load();
  const result = await openPage(artist.url, (path) => {
    assert.equal(path, 'resolve-link');
    return { candidates: [label, { ...artist, url: 'https://www.discogs.com/artist/1234-Prefix' }] };
  });
  assert.deepEqual(result, { state: 'empty' });
});

test('unsupported pages make no API request', async () => {
  const { openPage } = await load();
  for (const url of [undefined, 'http://discogs.com/artist/123', 'https://discogs.com.evil.test/artist/123',
    'https://evil.test@www.discogs.com/artist/123', 'https://www.discogs.com/artist/Fictional-Artist',
    'https://www.discogs.com/artist/123%2Ffake', 'https://www.discogs.com/artist/123/extra',
    'https://www.discogs.com/sell/item/123', 'https://daily.bandcamp.com/', 'https://bandcamp.com/',
    'https://fictional-band.bandcamp.com/merch/poster', 'chrome://extensions/']) {
    assert.deepEqual(await openPage(url, () => assert.fail(`Unexpected API request for ${url}`)), { state: 'unsupported' });
  }
});

test('unauthorized and login redirects never read or save the active page', async () => {
  const { openPage, post } = await load();
  for (const reply of [response({ error: 'Unauthorized' }, 401), { type: 'opaqueredirect', status: 0 }]) {
    const api = transport(reply);
    assert.deepEqual(await openPage(artist.url, (path, body) => post(path, body, api.fetch), () => assert.fail('Unexpected injection')),
      { state: 'login' });
    assert.deepEqual(api.calls, [request('resolve-link', { url: artist.url })]);
  }
});

test('a rejected or unrecognized save is never shown as success or retried', async () => {
  const { openPage, post } = await load();
  for (const [reply, expected] of [
    [response({ error: 'Library limit reached' }, 409), { state: 'error', message: 'Library limit reached' }],
    [response({ error: 'artist_limit_reached' }, 403), { state: 'error', message: 'Your library has reached its artist limit.' }],
    [response({ error: 'Unauthorized' }, 401), { state: 'login' }],
    [response({ status: 'pending', ...artist }), { state: 'error', message: 'BandRaven returned an unexpected response.' }],
    [new TypeError('Network error'), { state: 'error', message: 'Couldn’t reach BandRaven. Check your connection.' }],
  ]) {
    const api = transport(response({ candidates: [artist] }), reply);
    assert.deepEqual(await openPage(artist.url, (path, body) => post(path, body, api.fetch)), expected);
    assert.equal(api.calls.length, 2);
  }
});

test('blocked Discogs profile resolution uses the confirmed profile heading, not its URL slug', async () => {
  const { openPage, post } = await load();
  const expected = { ...artist, name: 'Fictional Artist (2)' };
  const api = transport(response({ error: 'Discogs is unavailable' }, 502), response({ status: 'added', ...expected }));
  assert.deepEqual(await openPage(artist.url, (path, body) => post(path, body, api.fetch), async () => ({
    url: artist.url, canonical: artist.url, heading: expected.name,
  })), { state: 'saved', status: 'added', name: expected.name, kind: 'artist' });
  assert.deepEqual(api.calls[1], request('import-link', expected));
});

test('Discogs release fallback only offers explicit linked credits from the same page', async () => {
  const { openPage } = await load();
  const url = 'https://www.discogs.com/release/123-Title';
  const send = (path) => { assert.equal(path, 'resolve-link'); return { candidates: [] }; };
  const snapshot = { url, canonical: url, heading: 'Release title', credits: [artist, label, { ...artist, url: 'https://elsewhere.test/' }] };
  assert.deepEqual(await openPage(url, send, () => snapshot), { state: 'pick', choices: [artist, label] });
  assert.deepEqual(await openPage(url, send, () => ({ ...snapshot, url: artist.url })), { state: 'empty' });
  assert.deepEqual(await openPage(url, send, () => ({ ...snapshot, canonical: undefined })), { state: 'empty' });
  assert.deepEqual(await openPage(url, send, () => { throw new Error('Cannot access this tab'); }), { state: 'empty' });
});

test('an empty profile without verified DOM data is never guessed from a slug', async () => {
  const { openPage } = await load();
  assert.deepEqual(await openPage(artist.url, () => ({ candidates: [] }), () => ({ url: artist.url, heading: 'Access denied' })), { state: 'empty' });
});

test('a rate limit does not fall back or write to the library', async () => {
  const { openPage, post } = await load();
  const message = 'Too many link lookups. Try again in a minute.';
  const api = transport(response({ error: message }, 429));
  let pageReads = 0;
  assert.deepEqual(await openPage(artist.url, (path, body) => post(path, body, api.fetch), () => {
    pageReads++;
    return { url: artist.url, canonical: artist.url, heading: artist.name };
  }), { state: 'error', message });
  assert.equal(pageReads, 0);
  assert.equal(api.calls.length, 1);
});

const asset = path => readFile(new URL(`../extension/${path}`, import.meta.url));

test('the unpacked MV3 package declares only the needed permissions and usable artwork', async () => {
  const manifest = JSON.parse(await asset('manifest.json'));
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.permissions.sort(), ['activeTab', 'scripting']);
  assert.deepEqual(manifest.host_permissions, ['https://bandraven.com/*']);
  assert.equal(manifest.content_scripts, undefined);
  assert.equal(manifest.externally_connectable, undefined);
  assert.equal(manifest.background.type, 'module');
  await asset(manifest.background.service_worker);
  const html = (await asset(manifest.action.default_popup)).toString();
  assert.match(html, /<script type="module" src="popup\.js"><\/script>/);
  assert.match(html, /aria-live="polite"/);
  for (const size of [16, 32, 48, 128]) {
    const png = await asset(manifest.icons[size]);
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(png.readUInt32BE(16), size);
    assert.equal(png.readUInt32BE(20), size);
  }
  assert.equal(manifest.action.default_icon[16], manifest.icons[16]);
  assert.match((await asset('README.md')).toString(), /Load unpacked/);
});

test('worker requests release sync only for new or newly linked entries', async () => {
  for (const status of ['added','linked','duplicate']) {
    const f = await fixture(artist.url, response({ candidates: [artist] }), response({ status, name:artist.name, kind:'artist', id:'abc-123' }), response({ok:true}));
    await f.open();
    assert.equal(f.api.calls.length, status === 'duplicate' ? 2 : 3);
    if (status !== 'duplicate') assert.match(JSON.stringify(f.api.calls[2]), /artists\/abc-123\/sync/);
  }
});

function node() {
  return {
    textContent: '', hidden: false, children: [], events: {},
    replaceChildren(...children) { this.children = children; },
    append(...children) { this.children.push(...children); },
    addEventListener(name, callback) { this.events[name] = callback; },
    focus() { this.focused = true; },
  };
}

async function fixture(url, ...replies) {
  const { attachWorker } = await import('../extension/worker.js');
  const { startPopup } = await import('../extension/popup.js');
  const api = transport(...replies);
  let listener;
  const getURL = path => `chrome-extension://fixture/${path}`;
  const chrome = {
    runtime: {
      id: 'fixture', getURL,
      onMessage: { addListener: fn => { listener = fn; } },
      sendMessage: message => new Promise(resolve => {
        assert.equal(listener(message, { id: 'fixture', url: getURL('popup.html') }, resolve), true);
      }),
    },
    tabs: { query: async query => {
      assert.deepEqual(query, { active: true, currentWindow: true });
      return [{ id: 8, url }];
    } },
    scripting: { executeScript: () => assert.fail('Unexpected injection') },
  };
  const elements = Object.fromEntries(['status', 'choices', 'account'].map(key => [key, node()]));
  const doc = { getElementById: key => elements[key], createElement: node };
  attachWorker(chrome, api.fetch);
  return { api, elements, chrome, listener, open: () => startPopup(chrome, doc) };
}

test('popup opens on a profile and shows the imported name without a second click', async () => {
  const name = '<Fake & Artist>';
  const f = await fixture(artist.url, response({ candidates: [artist] }), response({ status: 'added', name, kind: 'artist' }));
  await f.open();
  assert.equal(f.elements.status.textContent, `Added ${name} to your library.`);
  assert.equal(f.elements.status.className, 'saved');
  assert.equal(f.api.calls.length, 2);
});

test('popup lets a release label be selected once and shows the duplicate result', async () => {
  const f = await fixture('https://www.discogs.com/release/123', response({ candidates: [artist, label] }),
    response({ status: 'duplicate', name: label.name, kind: 'label' }));
  await f.open();
  assert.equal(f.elements.status.textContent, 'Choose an artist or label to save.');
  const [artistButton, labelButton] = f.elements.choices.children;
  assert.match(artistButton.textContent, /Artist/);
  assert.match(labelButton.textContent, /Label/);
  assert.equal(f.api.calls.length, 1);
  await Promise.all([labelButton.events.click(), artistButton.events.click()]);
  assert.equal(f.elements.status.textContent, `${label.name} is already in your library.`);
  assert.deepEqual(f.api.calls[1], request('import-link', label));
  assert.equal(f.api.calls.length, 2);
});

test('popup shows sign-in without attempting import, and ignores messages from other pages', async () => {
  const f = await fixture(artist.url, response({ error: 'Unauthorized' }, 401));
  assert.equal(f.listener({ path: 'import-link', body: artist }, { id: 'fixture', url: 'https://www.discogs.com/' },
    () => assert.fail('Untrusted sender received a response')), undefined);
  assert.equal(f.api.calls.length, 0);
  await f.open();
  assert.equal(f.elements.account.hidden, false);
  assert.match(f.elements.status.textContent, /Sign in/);
  assert.equal(f.api.calls.length, 1);
});

test('popup uses only the top-frame script on the active tab when fallback is needed', async () => {
  const f = await fixture(artist.url, response({ candidates: [] }), response({ status: 'linked', ...artist }));
  f.chrome.scripting.executeScript = async ({ target, func, args }) => {
    assert.deepEqual(target, { tabId: 8 });
    assert.deepEqual(args, ['discogs', 'artist']);
    const { runInNewContext } = await import('node:vm');
    const doc = { querySelector: selector => ({ 'link[rel="canonical"]': { href: artist.url }, 'main h1': { textContent: artist.name } })[selector] };
    const snapshot = runInNewContext(`(${func.toString()})(...args)`, { document: doc, location: { href: artist.url }, args });
    return [{ frameId: 0, result: snapshot }];
  };
  await f.open();
  assert.equal(f.elements.status.textContent, `Linked ${artist.name} to its library entry.`);
});

test('Bandcamp popup requires manual consent, then posts only the confirmed profile', async () => {
  const url = 'https://fictional-label.bandcamp.com/';
  const f = await fixture(`${url}music`, response({ status: 'linked', name: label.name, kind: 'label', id: 'label-1' }));
  await f.open();
  assert.equal(f.elements.status.className, 'manual');
  assert.equal(f.api.calls.length, 0);
  const [form] = f.elements.choices.children;
  const [profile, name, kind] = form.children;
  assert.equal(profile.textContent, url);
  const event = { preventDefault() {} };
  await form.events.submit(event);
  assert.equal(f.api.calls.length, 0);
  name.children[0].value = label.name;
  kind.children[0].value = 'label';
  await form.events.submit(event);
  assert.equal(f.elements.status.className, 'saved');
  assert.deepEqual(f.api.calls, [request('import-link', { ...label, url })]);
});

test('Bandcamp release asks for a real profile and does not inject a reader', async () => {
  const f = await fixture('https://fictional-label.bandcamp.com/album/tune');
  await f.open();
  assert.equal(f.elements.status.className, 'bandcampRelease');
  assert.match(f.elements.status.textContent, /Open the artist or label/);
  assert.equal(f.api.calls.length, 0);
});

test('worker refuses to send release URLs to the import endpoint', async () => {
  const f = await fixture(artist.url);
  const result = await f.chrome.runtime.sendMessage({ path: 'import-link', body: { ...artist, url: 'https://www.discogs.com/release/123' } });
  assert.equal(result.problem.state, 'error');
  assert.equal(f.api.calls.length, 0);
});
