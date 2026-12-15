import assert from 'node:assert/strict';
import test from 'node:test';
import { Hono } from 'hono';
import { db } from '../dist/db/index.js';
import { createMusicBrainzClient, createMusicBrainzIntelligence } from '../dist/services/musicbrainz.js';
import { createIntelligenceRoutes } from '../dist/routes/intelligence.js';

const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const artist = { id: uuid(1), name: 'Fictional Tide', disambiguation: 'from Fixture City' };
const label = { id: uuid(2), name: 'Tide Records' };
const person = { id: uuid(9), name: 'Another Artist' };
const credits = a => [{ name: a.name, artist: a, joinphrase: '' }];
const edition = (n, date, a = artist, l = label) => ({ id: uuid(n), date, title: 'Undertow', 'artist-credit': credits(a), 'label-info': [{ label: l }] });

function fixture(t, responder) {
  const calls = [];
  let now = Date.parse('2026-12-15T12:00:00Z');
  const client = createMusicBrainzClient({ now: () => now, sleep: async ms => { now += ms; }, fetcher: async (target, options) => {
    const url = new URL(target);
    calls.push({ url, time: now });
    assert.equal(url.origin, 'https://musicbrainz.org');
    assert.equal(url.searchParams.get('fmt'), 'json');
    assert.equal(options.redirect, 'error');
    assert.match(new Headers(options.headers).get('User-Agent'), /BandRaven\/.*https:\/\/bandraven.com/);
    const value = responder(url, calls.length);
    return value instanceof Response ? value : Response.json(value);
  } });
  const service = createMusicBrainzIntelligence(client, () => new Date(now));
  const app = new Hono();
  app.route('/intelligence', createIntelligenceRoutes(service));
  const user = `fixture-${t.name}`;
  t.mock.method(db, 'select', () => ({ from: () => ({ where: () => ({ limit: () => [{ userId: user, id: user }] }) }) }));
  return { calls, service, client, advance: ms => { now += ms; }, request: (path, session = true) => app.request(`/intelligence${path}`, { headers: session ? { Cookie: 'bg_session=fixture' } : {} }) };
}

test('search is authenticated, quotes Lucene input, preserves both kinds, caches and spaces provider calls', async t => {
  const f = fixture(t, url => url.pathname.endsWith('/artist') ? { artists: [{ ...artist, aliases: [{ name: 'Tide' }], score: 100 }] } : { labels: [{ ...label, score: 98 }] });
  assert.equal((await f.request('/search?q=Tide', false)).status, 401);
  assert.equal((await f.request('/search?q=%00')).status, 400);
  assert.equal(f.calls.length, 0);
  const path = `/search?q=${encodeURIComponent(' Tide "OR" : [abc] ')}`;
  const data = await (await f.request(path)).json();
  assert.deepEqual(data.results, [
    { ...artist, id: undefined, kind: 'artist', mbid: artist.id, links: { musicbrainz: `https://musicbrainz.org/artist/${artist.id}` } },
    { kind: 'label', name: label.name, mbid: label.id, disambiguation: '', links: { musicbrainz: `https://musicbrainz.org/label/${label.id}` } },
  ].map(({ id: _id, ...x }) => x));
  assert.equal(f.calls[0].url.searchParams.get('query'), 'artist:"Tide \\"OR\\" : [abc]" OR alias:"Tide \\"OR\\" : [abc]"');
  assert.ok(f.calls[1].time - f.calls[0].time >= 1000);
  await f.request(path);
  assert.equal(f.calls.length, 2);
});

test('artist history keeps distinct editions, excludes title/label collision and old releases, includes track credits and upcoming', async t => {
  const album = edition(10, '2026-12-11');
  const vinyl = edition(11, '2027-01-03');
  const compilation = edition(12, '2026-12-12', person);
  const f = fixture(t, url => {
    if (url.pathname.endsWith(`/artist/${artist.id}`)) return {
      ...artist, aliases: [{ name: 'Low Tide' }], relations: [
        { type: 'discogs', 'target-type': 'url', url: { resource: 'https://www.discogs.com/artist/19' } },
        { type: 'bandcamp', 'target-type': 'url', url: { resource: 'https://fixture.bandcamp.com/' } },
        { type: 'bogus', 'target-type': 'url', url: { resource: 'javascript:alert(0)' } },
        { type: 'collaboration', direction: 'forward', 'target-type': 'artist', artist: person },
      ],
    };
    if (url.pathname.endsWith('/recording')) return { recordings: [{ id: uuid(81), title: 'Guest Track', 'artist-credit': credits(artist), releases: [compilation] }] };
    assert.match(url.searchParams.get('query'), /^arid:.* AND date:\[2025-12-15 TO \*\]/);
    return { releases: [album, vinyl, { ...edition(13, '2026-12-11', person), title: artist.name }, edition(14, '2025-12-14')] };
  });
  const res = await f.request(`/history?kind=artist&mbid=${artist.id}`);
  assert.equal(res.status, 200);
  const history = await res.json();
  assert.deepEqual(history.releases.map(r => [r.mbid, r.artist, r.label, r.upcoming]), [
    [vinyl.id, artist.name, label.name, true], [compilation.id, person.name, label.name, false], [album.id, artist.name, label.name, false],
  ]);
  assert.equal(history.releases[1].trackCredits[0].title, 'Guest Track');
  assert.equal(history.releases[0].url, `https://musicbrainz.org/release/${vinyl.id}`);
  assert.deepEqual(history.aliases, ['Low Tide']);
  assert.equal(history.links.bandcamp, 'https://fixture.bandcamp.com/');
  assert.equal(history.links.discogs, 'https://www.discogs.com/artist/19');
  assert.ok(history.relationships.some(r => r.mbid === person.id));
  assert.deepEqual(history.labels.map(l => [l.mbid, l.releaseCount]), [[label.id, 3]]);
  assert.equal(history.partial, false);
});

test('label history trusts matching label ID, never similar names or imprints', async t => {
  const impostor = { ...label, id: uuid(64) };
  const f = fixture(t, url => url.pathname.includes('/label/') ? label : { releases: [edition(15, '2026-11-18'), edition(16, '2026-11-17', artist, impostor)] });
  assert.equal((await f.request('/history?kind=artist&mbid=broken')).status, 400);
  assert.equal(f.calls.length, 0);
  const res = await f.request(`/history?kind=label&mbid=${label.id}`);
  assert.deepEqual((await res.json()).releases.map(r => r.mbid), [uuid(15)]);
  assert.equal(f.calls.length, 2);
});

test('partial search survives an unavailable endpoint; 429 cools down and stale cache survives 503', async t => {
  const f = fixture(t, (url, n) => n === 1 ? { artists: [artist] } : n === 2 ? { labels: [label] } : n === 3
    ? new Response(null, { status: 429, headers: { 'Retry-After': '60' } })
    : new Response(null, { status: 503 }));
  assert.equal((await f.service.search('Tide')).results.length, 2);
  f.advance(60 * 60 * 1000);
  const stale = await f.service.search('Tide');
  assert.equal(stale.results.length, 2);
  assert.equal(stale.partial, true);
  assert.equal(f.calls.length, 3);
  assert.equal((await f.request('/search?q=Uncached')).status, 503);
  assert.equal(f.calls.length, 3);
  f.advance(61_000);
  assert.equal((await f.request('/search?q=Still+uncached')).status, 503);
  assert.ok(f.calls.length > 3);
});

test('coalesces requests and returns the available search lane when the other fails', async t => {
  const f = fixture(t, url => url.pathname.endsWith('/artist') ? { artists: [artist] } : new Response(null, { status: 500 }));
  const results = await Promise.all([f.service.search('Tide'), f.service.search('Tide')]);
  assert.deepEqual(results[0], results[1]);
  assert.deepEqual(results[0].results.map(r => r.kind), ['artist']);
  assert.equal(results[0].partial, true);
  assert.equal(f.calls.length, 2);
});

test('a sparse recording result gets date and label from the exact release edition', async t => {
  const release = edition(71, '2026-07-07', person);
  const f = fixture(t, url => {
    if (url.pathname.endsWith(`/artist/${artist.id}`)) return artist;
    if (url.pathname.endsWith('/recording')) return { recordings: [{
      id: uuid(72), title: 'Guest Track', 'artist-credit': credits(artist), releases: [{ id: release.id, title: release.title }],
    }] };
    const query = url.searchParams.get('query');
    if (query.startsWith('arid:')) return { releases: [] };
    assert.ok(query.startsWith(`reid:(${release.id})`));
    return { releases: [release, { ...release, id: uuid(73) }] };
  });
  const history = await f.service.history('artist', artist.id);
  assert.deepEqual(history.releases.map(r => [r.mbid, r.date, r.artist, r.label]), [[release.id, release.date, person.name, label.name]]);
});

test('search abuse is rejected per account even on a cache hit', async t => {
  const f = fixture(t, url => url.pathname.endsWith('/artist') ? { artists: [] } : { labels: [] });
  for (let i = 0; i < 15; i++) assert.equal((await f.request('/search?q=Tide')).status, 200);
  const blocked = await f.request('/search?q=Tide');
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get('Retry-After'), '60');
  assert.equal(f.calls.length, 2);
});

test('fuzzy pagination is not an outage; scoped exact lookup excludes aliases and fuzzy names', async t => {
  const f = fixture(t, url => {
    if (url.pathname.endsWith('/label')) return { labels: [] };
    const query = url.searchParams.get('query');
    if (query.includes('alias:')) return { count: 40, artists: [artist] };
    return { count: 3, artists: [artist, { ...artist, id: uuid(51) }, { ...person, aliases: [{ name: artist.name }] }] };
  });
  const fuzzy = await f.service.search(artist.name);
  assert.equal(fuzzy.truncated, true);
  assert.equal(fuzzy.partial, undefined);
  const exact = await f.service.searchExact('artist', artist.name);
  assert.deepEqual(exact.results.map(row => row.mbid), [artist.id, uuid(51)]);
  assert.equal(exact.truncated, undefined);
  assert.equal(exact.partial, undefined);
  assert.equal(f.calls.length, 3);
  assert.equal(f.calls[2].url.pathname, '/ws/2/artist');
});

test('a malformed exact reply does not poison retry, and label lookup never queries the artist index', async t => {
  const f = fixture(t, (url, n) => {
    assert.equal(url.pathname, '/ws/2/label');
    return n === 1 ? { error: 'temporarily bad response' } : { count: 1, labels: [label] };
  });
  await assert.rejects(() => f.service.searchExact('label', label.name), { status: 503 });
  const retry = await f.service.searchExact('label', label.name);
  assert.deepEqual(retry.results.map(row => row.mbid), [label.id]);
  assert.equal(f.calls.length, 2);
});
