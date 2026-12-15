import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import { createExactFollowSearch } from '../dist/services/entityHistory.js';
import { createMusicBrainzClient, createMusicBrainzIntelligence } from '../dist/services/musicbrainz.js';

const source = readFileSync(new URL('../br/follow.js', import.meta.url), 'utf8');
const mb = (n, kind = 'artist') => `https://musicbrainz.org/${kind}/30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const dg = n => `https://www.discogs.com/artist/${n}`;
const candidate = (links, name = 'Mirror Circuit', kind = 'artist') => ({ name, kind, links });

async function search(main, discovery) {
  const window = { BR: {}, API: { searchFollowCandidates: async () => main, searchDiscoveryCandidates: async () => discovery } };
  runInNewContext(source, { window, URL });
  return JSON.parse(JSON.stringify(await window.BR.follow.search('Mirror Circuit')));
}

test('follow search folds shared canonical provider IDs transitively, not shared names', async () => {
  const apple = 'https://music.apple.com/de/artist/123';
  const result = await search({ results: [candidate({ discogs: dg(45) + '-Mirror-Circuit' }), candidate({ apple_music: apple }), candidate({ discogs: dg(46) })] }, {
    results: [candidate({ musicbrainz: mb(1), discogs: dg(45), apple_music: 'https://music.apple.com/gb/artist/mirror-circuit/123' }),
      candidate({ musicbrainz: mb(2, 'label') }, 'Mirror Circuit', 'label')], truncated: true,
  });
  assert.equal(result.results.length, 3);
  assert.deepEqual(result.results.find(row => row.links.musicbrainz === mb(1)).links, { discogs: dg(45), apple_music: apple, musicbrainz: mb(1) });
  assert.equal(result.partial, false);
  assert.equal(result.truncated, true);
});

test('conflicting links cannot transitively combine distinct profiles', async () => {
  const result = await search({ results: [candidate({ discogs: dg(45) })] }, { results: [
    candidate({ musicbrainz: mb(1), discogs: dg(45) }), candidate({ musicbrainz: mb(2), discogs: dg(45) }),
  ] });
  assert.deepEqual(result.results.flatMap(row => row.links.musicbrainz || []), [mb(1), mb(2)]);
  assert.ok(result.results.length >= 2);
});

function exactFixture() {
  let time = 0;
  let rateLimit = false;
  const calls = [];
  const clock = { now: () => time, sleep: async ms => { time += ms; } };
  const fetcher = async input => {
    const url = new URL(input);
    calls.push({ host: url.hostname, path: url.pathname, time });
    if (url.hostname === 'musicbrainz.org') {
      assert.equal(url.pathname.split('/')[3], 'artist');
      const id = url.pathname.split('/')[4];
      if (id) {
        assert.equal(url.searchParams.get('inc'), 'url-rels');
        const n = Number(id.slice(-12));
        return Response.json({ id, name: `Night Operator ${n}`, relations: [
          { type: 'discogs', url: { resource: `https://www.discogs.com/artist/${1000 + n}-Night-Operator` } },
          { type: 'streaming music', url: { resource: `https://music.apple.com/gb/artist/night-operator/${2000 + n}` } },
        ] });
      }
      const match = /^artist:"night operator (\d+)"$/.exec(url.searchParams.get('query'));
      assert.ok(match, 'use only the scoped exact query, not alias/fuzzy lanes');
      const n = Number(match[1]);
      return Response.json({ count: 2, artists: [
        { id: mb(n).split('/').at(-1), name: `Night Operator ${n}` }, { id: mb(500).split('/').at(-1), name: 'Fuzzy Operator' },
      ] });
    }
    if (url.hostname === 'api.discogs.com') {
      assert.equal(url.searchParams.get('type'), 'artist');
      const n = Number(url.searchParams.get('q').split(' ').at(-1));
      return Response.json({ pagination: { pages: n === 25 ? 2 : 1 }, results: [
        { id: 1000 + n, title: `Night Operator ${n}` },
        ...(n === 26 ? [{ id: 701, title: 'Night Operator 26 (2)' }] : []),
      ] });
    }
    assert.equal(url.hostname, 'itunes.apple.com');
    if (rateLimit) return new Response(null, { status: 429, headers: { 'Retry-After': '60' } });
    const n = Number(url.searchParams.get('term').split(' ').at(-1));
    return Response.json({ results: [{ wrapperType: 'artist', artistId: 2000 + n, artistName: `Night Operator ${n}` }] });
  };
  const service = createExactFollowSearch({ ...clock, fetcher, mb: createMusicBrainzIntelligence(createMusicBrainzClient({ ...clock, fetcher })) });
  const lookup = (name) => service('artist', name);
  return { calls, lookup, rateLimit: on => { rateLimit = on; }, advance: ms => { time += ms; } };
}

test('24 exact credits return real URL relationships from the ID lookup and repeat without upstream calls', async () => {
  const f = exactFixture();
  const names = Array.from({ length: 24 }, (_, i) => `Night Operator ${i + 1}`);
  for (let i = 0; i < names.length; i += 2) await Promise.all(names.slice(i, i + 2).map(async (name, j) => {
    const n = i + j + 1;
    const [data, duplicate] = await Promise.all([f.lookup(name), f.lookup(name.toUpperCase())]);
    assert.deepEqual(duplicate, data);
    assert.deepEqual(Object.values(data.sources), ['ok', 'ok', 'ok']);
    assert.equal(data.truncated, false);
    const merged = (await search(data, { results: [] })).results;
    assert.equal(merged.length, 1);
    assert.deepEqual(merged[0].links, { discogs: dg(1000 + n), apple_music: `https://music.apple.com/de/artist/${2000 + n}`, musicbrainz: mb(n) });
  }));
  for (const [host, count, spacing] of [['musicbrainz.org', 48, 1100], ['api.discogs.com', 24, 2500], ['itunes.apple.com', 24, 3100]]) {
    const calls = f.calls.filter(call => call.host === host);
    assert.equal(calls.length, count);
    calls.slice(1).forEach((call, i) => assert.ok(call.time - calls[i].time >= spacing));
  }
  const count = f.calls.length;
  await Promise.all(names.map(name => f.lookup(` ${name.toUpperCase()} `)));
  assert.equal(f.calls.length, count);
});

test('exact truncation, Discogs namesakes, and rate-limited provider recovery remain distinct', async () => {
  const f = exactFixture();
  assert.equal((await f.lookup('Night Operator 25')).truncated, true);
  const namesake = await f.lookup('Night Operator 26');
  assert.equal(namesake.truncated, false);
  assert.equal((await search(namesake, { results: [] })).results.length, 2);
  f.rateLimit(true);
  const unavailable = await f.lookup('Night Operator 27');
  assert.equal(unavailable.sources.appleMusic, 'unavailable');
  assert.equal(unavailable.sources.musicbrainz, 'ok');
  const before = f.calls.length;
  await f.lookup('Night Operator 27');
  assert.equal(f.calls.length, before, 'reuse healthy lanes and respect Retry-After');
  f.rateLimit(false);
  f.advance(60_000);
  const recovered = await f.lookup('Night Operator 27');
  assert.equal(recovered.sources.appleMusic, 'ok');
  assert.equal((await search(recovered, { results: [] })).results.length, 1);
  assert.deepEqual(f.calls.slice(before).map(call => call.host), ['itunes.apple.com']);
});
