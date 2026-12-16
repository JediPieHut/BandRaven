import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { Hono } from 'hono';
import { PgDialect } from 'drizzle-orm/pg-core';
import { db, pool } from '../dist/db/index.js';
import { libraryRoutes } from '../dist/routes/library.js';
import { matchArtist } from '../dist/services/artistMatch.js';
import { watchlistArtists, releases } from '../dist/db/schema.js';

// Test processes never load an Apple key from the ambient environment.
delete process.env.APPLE_PRIVATE_KEY;
delete process.env.APPLE_PRIVATE_KEY_PATH;

// Run the actual Hono handlers without starting the app or connecting to a DB.
// Individual tests replace DB operations and every fetch is an in-memory fixture.
const app = new Hono();
app.use('*', async (c, next) => {
  c.set('userId', 'fixture-user');
  c.set('user', { subscriptionStatus: 'free' });
  await next();
});
app.route('/', libraryRoutes);
const request = (path, method, json) => app.request(`/library/${path}`, {
  method,
  ...(json ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(json) } : {}),
});
const noNetwork = (t, fetch = async () => { throw new Error('Unexpected provider fetch'); }) => {
  t.mock.method(globalThis, 'fetch', fetch);
  for (const name of ['query', 'connect']) {
    t.mock.method(pool, name, () => { throw new Error('Unexpected database connection'); });
  }
};

function selection(rows) {
  return {
    from() { return this; },
    where() { return this; },
    limit() { return this; },
    for() { return this; },
    then(resolve, reject) { return Promise.resolve(rows).then(resolve, reject); },
  };
}

const syncResponse = async (result) => ({ status: result.status, body: await result.json() });
const dialect = new PgDialect();

test('add artist accepts literal comma and Unicode names, returns saved IDs on replay, and keeps string input', async (t) => {
  noNetwork(t);
  const stored = [];
  t.mock.method(db, 'transaction', async (fn) => fn({
    execute: async () => {},
    select: (fields) => fields.count ? selection([{ count: stored.length }]) : ({
      from() { return this; },
      where(condition) {
        const { params } = dialect.sqlToQuery(condition);
        return selection(stored.filter(row => params.includes(row.normalizedName)));
      },
    }),
    update: () => ({ set(fields) { return { where(condition) {
      const { params } = dialect.sqlToQuery(condition);
      assert.deepEqual(fields, { explicitFollow: true });
      const row = stored.find(r => params.includes(r.id) && params.includes(r.userId));
      assert.ok(row, 'repeat follows target the existing artist in this account');
      Object.assign(row, fields);
    } }; } }),
    insert: () => ({ values(row) {
      stored.push(row);
      return { returning: async () => [row] };
    } }),
  }));
  const payload = { names: [' Earth, Wind & Fire ', '宇多田ヒカル', '  '] };
  const created = await syncResponse(await request('artists/ingest', 'POST', payload));
  assert.equal(created.status, 200);
  assert.equal(created.body.added, 2);
  assert.deepEqual(stored.map(x => x.name), ['Earth, Wind & Fire', '宇多田ヒカル']);
  assert.deepEqual(created.body.results.map(x => x.status), ['created', 'created', 'invalid']);
  const replay = await syncResponse(await request('artists/ingest', 'POST', payload));
  assert.equal(replay.body.added, 0);
  assert.deepEqual(replay.body.results.slice(0, 2).map(x => [x.status, x.id]), stored.map(x => ['existing', x.id]));
  const legacy = await syncResponse(await request('artists/ingest', 'POST', { names: 'One, Two\nThree' }));
  assert.equal(legacy.body.added, 3);
});

test('matcher claims stranded rows conditionally and resets a failed completion for retry', async (t) => {
  noNetwork(t, async () => Response.json({ results: [] }));
  const warning = t.mock.method(console, 'warn', () => {});
  const row = { id: 'm1', name: 'Stranded', matchStatus: 'matching', version: '41' };
  let eligibility;
  let updates = [];
  let done;
  const reset = new Promise((resolve) => { done = resolve; });
  t.mock.method(db, 'select', () => ({ ...selection([row]), where(condition) {
    eligibility = condition;
    return this;
  } }));
  t.mock.method(db, 'update', () => ({ set(data) {
    return { where(condition) {
      updates.push([data, condition]);
      if (data.matchStatus === 'matching') return { returning: async () => [{ version: '42' }] };
      if (data.matchStatus === 'not_found') return Promise.reject(Error('fixture failed terminal write'));
      if (data.matchStatus === 'unmatched') done();
      return Promise.resolve([]);
    } };
  } }));

  assert.equal((await syncResponse(await request('artists/sync', 'POST'))).body.total, 1);
  const eligible = dialect.sqlToQuery(eligibility);
  assert.ok(eligible.params.includes('matching'), 'selection must consider stranded matching rows');
  assert.match(eligible.sql, /"last_checked" is null/);
  assert.match(eligible.sql, /interval '5 minutes'/);
  assert.match(eligible.sql, /locked_identity/);
  await Promise.race([reset, delay(1000).then(() => assert.fail('no retry reset'))]);
  const claim = dialect.sqlToQuery(updates[0][1]);
  assert.match(claim.sql, /xmin/);
  assert.ok(claim.params.includes('41'));
  for (const [, predicate] of updates.slice(1)) {
    const query = dialect.sqlToQuery(predicate);
    assert.match(query.sql, /xmin/);
    assert.ok(query.params.includes('42'));
  }
  assert.equal(warning.mock.callCount(), 1);
});

test('manual Apple correction locks the new slugless identity and normalizes a rename atomically', async (t) => {
  noNetwork(t);
  const artist = { id: 'a1', name: 'Old', normalizedName: 'old', matchStatus: 'matching', matchedProvider: 'apple_music', matchedProviderId: '10', matchedLinks: { apple_music: 'https://music.apple.com/us/artist/old/10' }, matchedArtwork: 'old-art', discogsId: 456 };
  let write;
  t.mock.method(db, 'select', () => selection([artist]));
  t.mock.method(db, 'update', () => ({ set(data) {
    write = data;
    return { where: async () => [] };
  } }));
  t.mock.method(db, 'transaction', async (fn) => fn({ execute: async () => {},
    select: (fields) => selection(fields ? [] : [artist]), update: () => ({ set(data) {
      write = data;
      return { where: async () => [] };
    } }),
  }));
  const response = await syncResponse(await request('artists/a1', 'PATCH', { name: 'New Artist', matchedLinks: { apple_music: 'https://music.apple.com/us/artist/20' } }));
  assert.deepEqual(response, { status: 200, body: { ok: true } });
  assert.equal(write.matchedProviderId, '20');
  assert.equal(write.normalizedName, 'new artist');
  assert.equal(write.lockedIdentity, true);
  assert.equal(write.matchStatus, 'matched');
  assert.equal(write.ambiguousCandidates, null);
  assert.equal(write.matchedArtwork, null);
  assert.equal(write.discogsId, 456);
});

test('Discogs disambiguation suffix stays out of cross-provider name lookup',async () => {
  const {artistLookupName} = await import('../dist/routes/library.js');
  const row = {name:'Relay',matchedName:'Relay (2)',matchedProvider:'discogs'};
  assert.equal(artistLookupName(row),'Relay');
  assert.equal(artistLookupName({...row,matchedProvider:'apple_music'}),'Relay (2)');
  assert.equal(artistLookupName({...row,matchedName:'Relay Orchestra'}),'Relay Orchestra');
});

test('overlapping bulk starts share one snapshot and one progress entry', async (t) => {
  noNetwork(t);
  let selected = 0;
  let release;
  const snapshot = new Promise(resolve => { release = resolve; });
  t.mock.method(db, 'select', () => ({ ...selection([]), async then(resolve, reject) {
    selected++;
    await snapshot;
    return Promise.resolve([]).then(resolve, reject);
  } }));
  const first = request('releases/sync', 'POST');
  const second = request('releases/sync', 'POST');
  await delay(10);
  release();
  const responses = await Promise.all([first, second].map(async (response) => syncResponse(await response)));
  assert.deepEqual(responses[0], responses[1]);
  assert.equal(selected, 2, 'one artist query and one label query');
});

test('distinct exact-name IDs on one provider stay individually selectable', async (t) => {
  noNetwork(t, async () => Response.json({ results: [
    { id: 100, title: 'Echo' }, { id: 200, title: 'Echo' }, { id: 100, title: 'Echo' },
  ] }));
  const result = await matchArtist('Echo');
  assert.equal(result.status, 'ambiguous');
  assert.deepEqual(result.candidates.map(c => c.providerId), ['100', '200']);
});

test('one exact result is still a suggestion, not a confirmed artist identity', async (t) => {
  noNetwork(t, async () => Response.json({ results: [{ id: 700, title: 'Echo' }] }));
  const result = await matchArtist('Echo');
  assert.equal(result.status, 'ambiguous');
  assert.deepEqual(result.candidates.map(c => c.providerId), ['700']);
  assert.equal(result.match, undefined);
});

test('bulk and single-artist sync do not race the same insert, and use the corrected Discogs ID', { timeout: 5000 }, async (t) => {
  const date = new Date().toISOString().slice(0, 10);
  const artist = { id: 'release-artist', name: 'Echo', lockedIdentity: true, matchedProvider: 'discogs', matchedProviderId: '10', discogsId: 11,
    matchedLinks: { discogs: 'https://www.discogs.com/artist/20-Echo' } };
  const discogsUrls = [];
  let releaseFirstInsert;
  let signalFirstInsert;
  const firstInsertStarted = new Promise(resolve => { signalFirstInsert = resolve; });
  const firstInsertGate = new Promise(resolve => { releaseFirstInsert = resolve; });
  const stored = [];
  let inserts = 0;
  noNetwork(t, async (input) => {
    const url = new URL(input);
    assert.equal(url.hostname, 'api.discogs.com');
    discogsUrls.push(url.pathname);
    return Response.json({ releases: [{ id: 21, type: 'release', role: 'Main', title: 'The Record', released: date }] });
  });
  t.mock.method(db, 'select', (fields) => ({ from(table) {
    if (table === watchlistArtists) return selection([artist]);
    if (table === releases) return selection([...stored]);
    return selection([]);
  } }));
  t.mock.method(db, 'insert', (table) => ({ values(row) {
    if (table !== releases) return { onConflictDoUpdate: async () => {} };
    return (async () => {
      if (++inserts === 1) {
        signalFirstInsert();
        await firstInsertGate;
      }
      stored.push(row);
    })();
  } }));
  t.mock.method(db, 'update', () => ({ set: () => ({ where: async () => {} }) }));
  t.mock.method(db, 'transaction', async fn => fn({ execute: async () => {}, select: db.select, insert: db.insert, update: db.update }));
  const single = request('artists/release-artist/sync', 'POST');
  let bulk;
  try {
    await Promise.race([firstInsertStarted, delay(1000).then(() => assert.fail('single sync never reached insert'))]);
    bulk = syncResponse(await request('releases/sync', 'POST'));
    assert.equal((await bulk).body.total, 1);
    await delay(30);
  } finally {
    releaseFirstInsert();
    await single;
    if (bulk) {
      for (let i = 0; i < 80; i++) {
        if ((await syncResponse(await request('releases/sync/progress', 'GET'))).body.phase === 'done') break;
        await delay(20);
      }
    }
  }
  assert.equal((await syncResponse(await single)).body.added, 1);
  assert.equal(inserts, 1);
  assert.deepEqual(discogsUrls, ['/artists/20/releases', '/artists/20/releases']);
  const progress = (await syncResponse(await request('releases/sync/progress', 'GET'))).body;
  assert.deepEqual([progress.phase, progress.done, progress.added], ['done', 1, 0]);
});
