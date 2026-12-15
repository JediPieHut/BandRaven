import assert from 'node:assert/strict';
import test from 'node:test';
import { Hono } from 'hono';
import { db } from '../dist/db/index.js';
import { canonicalProfile } from '../dist/utils/profileLinks.js';
import { profileLinkRoutes } from '../dist/routes/profileLinks.js';

function fixture(t, responses, { authenticated = true, token } = {}) {
  const app = new Hono();
  app.route('/', profileLinkRoutes);
  let reads = 0;
  const userId = `fixture-user-${t.name}`;
  t.mock.method(db, 'select', () => ({ from: () => ({ where: () => ({
    limit: () => [{ userId, id: userId }],
  }) }) }));
  const calls = [];
  const originalToken = process.env.DISCOGS_TOKEN;
  if (token) process.env.DISCOGS_TOKEN = token;
  else delete process.env.DISCOGS_TOKEN;
  t.after(() => {
    if (originalToken === undefined) delete process.env.DISCOGS_TOKEN;
    else process.env.DISCOGS_TOKEN = originalToken;
    assert.equal(reads, responses.length, 'all expected upstream calls were made');
  });
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url: String(url), options });
    const next = responses[reads++];
    assert.ok(next, `unexpected provider request: ${url}`);
    assert.equal(String(url), next.url);
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    return next.response;
  });
  return {
    calls,
    post: (url, options = {}) => app.request('/library/resolve-link', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(authenticated ? { Cookie: 'bg_session=fixture' } : {}) },
      body: JSON.stringify({ url }), ...options,
    }),
  };
}

const discogs = (path, data) => ({ url: `https://api.discogs.com/${path}`, response: Response.json(data) });
const candidate = (kind, id, name) => ({ kind, name, url: `https://www.discogs.com/${kind}/${id}` });

test('resolves a localized Discogs profile using its declared kind and public API', async (t) => {
  const { calls, post } = await fixture(t, [discogs('labels/23', { id: 23, name: 'Fictional Records' })]);
  const res = await post('https://www.discogs.com/es/label/23-fictional?track=1');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { candidates: [candidate('label', 23, 'Fictional Records')] });
  assert.equal(new Headers(calls[0].options.headers).has('Authorization'), false);
});

test('resolves credited Discogs release artists and labels without following resource URLs', async (t) => {
  const artist = { id: 12, name: 'Example Band (2)', resource_url: 'https://other.invalid/artist' };
  const { calls, post } = await fixture(t, [discogs('releases/91', {
    artists: [{ id: 194, name: 'Various' }, artist, artist],
    labels: [{ id: 3, name: 'Example Records' }, { id: 0, name: 'Not a record' }],
    extraartists: [{ id: 41, name: 'Engineer' }],
  })], { token: 'fictional-test-token' });
  const res = await post('https://discogs.com/release/91-fixture');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { candidates: [candidate('artist', 12, 'Example Band (2)'), candidate('label', 3, 'Example Records')] });
  assert.equal(new Headers(calls[0].options.headers).get('Authorization'), 'Discogs token=fictional-test-token');
});

test('gets missing Discogs master labels from the numeric main release', async (t) => {
  const { calls, post } = await fixture(t, [
    discogs('masters/9', { artists: [{ id: 5, name: 'Master Band' }], main_release: 15, main_release_url: 'https://other.invalid/release' }),
    discogs('releases/15', { artists: [{ id: 7, name: 'Version Band' }], labels: [{ id: 8, name: 'Main Imprint' }] }),
  ]);
  const res = await post('https://discogs.com/fr/master/9-master');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { candidates: [candidate('artist', 5, 'Master Band'), candidate('label', 8, 'Main Imprint')] });
  assert.equal(calls[0].options.signal, calls[1].options.signal, 'both requests share one deadline');
});

test('requires a valid session before calling a provider', async (t) => {
  const { post } = await fixture(t, [], { authenticated: false });
  const res = await post('https://discogs.com/artist/123');
  assert.equal(res.status, 401);
  assert.equal(typeof (await res.json()).error, 'string');
});

test('rejects unsupported URLs, malformed JSON and oversized bodies before fetching', async (t) => {
  const { post } = await fixture(t, []);
  for (const [response, status] of [
    [await post('https://other.invalid/artist/123'), 400],
    [await post('unused', { body: '{broken' }), 400],
    [await post('unused', { body: JSON.stringify({ url: 'z'.repeat(9000) }) }), 413],
  ]) {
    assert.equal(response.status, status);
    assert.equal(typeof (await response.json()).error, 'string');
  }
});

test('does not follow a provider redirect or expose provider errors', async (t) => {
  const { post } = await fixture(t, [{ url: 'https://api.discogs.com/artists/123', response: new Response('private upstream text', {
    status: 302, headers: { Location: 'https://other.invalid/' },
  }) }]);
  const res = await post('https://discogs.com/artist/123');
  assert.equal(res.status, 502);
  assert.deepEqual(Object.keys(await res.json()), ['error']);
});

test('Bandcamp profiles and releases return manual instructions without a provider request', async (t) => {
  const { calls, post } = await fixture(t, []);
  for (const [path, message] of [['/music', /profile name and type/], ['/album/fixture', /copy its link/], ['/track/fixture', /copy its link/]]) {
    const res = await post('https://fictional-label.bandcamp.com' + path);
    assert.equal(res.status, 422);
    assert.match((await res.json()).error, message);
  }
  assert.deepEqual(calls, []);
});

test('stops reading an oversized upstream stream', async (t) => {
  let canceled = false;
  const body = new ReadableStream({
    pull(controller) { controller.enqueue(new Uint8Array(1024 * 1024)); },
    cancel() { canceled = true; },
  });
  const { post } = await fixture(t, [{ url: 'https://api.discogs.com/artists/123', response: new Response(body) }]);
  const res = await post('https://discogs.com/artist/123');
  assert.equal(res.status, 502);
  assert.ok(canceled);
});

test('returns a JSON error when session validation itself fails', async (t) => {
  const { post } = await fixture(t, []);
  // The actual session middleware runs, but the fixture database is unavailable.
  db.select.mock.mockImplementation(() => { throw new Error('test database unavailable'); });
  const res = await post('https://discogs.com/artist/123');
  assert.equal(res.status, 500);
  assert.equal(typeof (await res.json()).error, 'string');
});

test('canonicalProfile stores only supported provider identities', () => {
  assert.equal(typeof canonicalProfile, 'function');
  assert.equal(canonicalProfile(' http://discogs.com/de/artist/123-B%C3%A4nd?ref=foo#x ', 'artist'), 'https://www.discogs.com/artist/123');
  assert.equal(canonicalProfile('https://www.discogs.com/pt_BR/label/456-label/', 'label'), 'https://www.discogs.com/label/456');
  assert.equal(canonicalProfile('https://www.discogs.com/label/456-label', 'artist'), null);
  assert.equal(canonicalProfile('https://www.discogs.com/release/123-title', 'artist'), null);
  assert.equal(canonicalProfile('https://Example-Label.bandcamp.com/music?x', 'label'), 'https://example-label.bandcamp.com/');
  assert.equal(canonicalProfile('https://example-label.bandcamp.com/track/title', 'artist'), 'https://example-label.bandcamp.com/');
  for (const url of [
    'https://www.discogs.com.evil.invalid/artist/12', 'https://x.bandcamp.com.evil.invalid/',
    'https://someone@www.discogs.com/artist/12', 'https://www.discogs.com:443/artist/12',
    'https://www.discogs.com./artist/12', 'ftp://www.discogs.com/artist/12',
    'https://bandcamp.com/user', 'https://www.bandcamp.com/', 'https://a.b.bandcamp.com/',
    'https://x.bandcamp.com/album/%2e%2e', 'https://x.bandcamp.com/unrelated',
    'https://www.discogs.com/foo/../artist/12', 'https://www.discogs.com/artist/12abc',
    'https://www.discogs.com/artist/12%2Flabel', 'https://x.bandcamp.com/track/1%2F2',
  ]) assert.equal(canonicalProfile(url, 'artist'), null, url);
});
