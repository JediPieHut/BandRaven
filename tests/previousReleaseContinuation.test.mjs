import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import test from 'node:test';
import { Hono } from 'hono';
import { db, pool } from '../dist/db/index.js';
import { libraryLabels, releaseBackfill, releaseBackfillJobs, users, watchlistArtists } from '../dist/db/schema.js';
import { libraryRoutes } from '../dist/routes/library.js';

test('previous releases only offers same-window continuation after a budget stop with forward progress', async t => {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve:'prime256v1' });
  for (const [k,v] of Object.entries({ APPLE_KEY_ID:'fixture-key', APPLE_TEAM_ID:'fixture-team', APPLE_PRIVATE_KEY_PATH:undefined,
    APPLE_PRIVATE_KEY:privateKey.export({ type:'pkcs8', format:'pem' }) })) {
    const prior = process.env[k];
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
    t.after(() => { if (prior === undefined) delete process.env[k]; else process.env[k] = prior; });
  }
  let state, job, outage = false, followed = true;
  const artist = { id:'fixture', name:'Fixture Artist', lockedIdentity:true, explicitFollow:true,
    matchedLinks:{ apple_music:'https://music.apple.com/de/artist/456' } };
  const select = () => ({ from(table) {
    return { where() { return this; }, for() { return this; }, limit() { return this; }, then(resolve, reject) {
      const rows = table === watchlistArtists ? (followed ? [artist] : []) : table === libraryLabels ? []
        : table === releaseBackfill ? (state ? [state] : []) : table === releaseBackfillJobs ? (job ? [job] : [])
        : table === users ? [{ id:'fixture' }] : assert.fail('Unexpected table');
      return Promise.resolve(rows).then(resolve, reject);
    } };
  } });
  t.mock.method(pool,'connect',() => assert.fail('Unexpected database connection'));
  t.mock.method(pool,'query',() => assert.fail('Unexpected database query'));
  t.mock.method(db,'select',select);
  t.mock.method(db,'transaction',async perform => perform({ select, execute:async () => ({ rows:[{ allowed:true }] }),
    insert:table => ({ values(row) { return { onConflictDoUpdate:async () => {
      if (table === releaseBackfill) state = row;
      else if (table === releaseBackfillJobs) job = row;
      else assert.fail('Unexpected insert');
    } }; } }) }));
  t.mock.method(globalThis,'fetch',async input => {
    const url = new URL(input);
    assert.equal(url.origin,'https://api.music.apple.com');
    assert.equal(url.pathname,'/v1/catalog/de/artists/456/albums');
    const offset = Number(url.searchParams.get('offset'));
    if (outage && offset === 375) return new Response(null,{ status:500 });
    return Response.json({ data:[{ id:String(offset + 1), attributes:{ name:'Fixture Edition',releaseDate:'2000-01-01' },
      relationships:{ artists:{ data:[{ id:'456' }] } } }], ...(offset < 375 ? { next:`${url.pathname}?offset=${offset + 25}` } : {}) });
  });
  const app = new Hono();
  app.use('*', async (c,next) => { c.set('userId','continuation-fixture'); c.set('user',{ subscriptionStatus:'free' }); await next(); });
  app.route('/',libraryRoutes);
  const path = '/library/releases/previous';
  const dates = await (await app.request(path)).json();
  const post = async body => {
    const r = await app.request(path,{ method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify(body) });
    return [r.status,await r.json()];
  };
  const [firstCode, first] = await post(dates);
  assert.equal(firstCode,200);
  assert.equal(first.partial,true);
  assert.equal(first.added,0);
  assert.equal(first.continueWindow,true);
  assert.deepEqual(first.next,dates);
  assert.deepEqual(job.cursor,{page:9,entry:0});

  outage = true;
  const [, error] = await post(dates);
  assert.equal(error.partial,true);
  assert.equal(error.continueWindow,false);
  assert.deepEqual(job.cursor,{page:16,entry:0},'failure on the last budgeted read must stop continuation despite earlier progress');

  followed = false;
  const [, noTargets] = await post(dates);
  assert.equal(noTargets.partial,true);
  assert.equal(noTargets.continueWindow,false);
  followed = true;
  outage = false;
  const [, completed] = await post(dates);
  assert.equal(completed.partial,false);
  assert.equal(completed.continueWindow,false);
  assert.notDeepEqual(completed.next,dates);
  const [, replay] = await post(dates);
  assert.equal(replay.continueWindow,false);
  const [staleCode, stale] = await post({ since:'2004-01-01', until:'2004-01-02' });
  assert.equal(staleCode,409);
  assert.equal(stale.continueWindow,false);
});
