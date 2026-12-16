import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Hono } from 'hono';

const bin = process.env.BANDRAVEN_TEST_PG_BIN;

test('previous-release routes isolate incomplete sources, keep shared history, and fill the rolling gap', {skip:!bin,timeout:50_000}, async t => {
  const dir = await mkdtemp(join(tmpdir(),'brhistory.'));
  const data = join(dir,'data');
  const run = (cmd, args) => execFileSync(join(bin,cmd),args,{timeout:15_000,stdio:['ignore','pipe','pipe']});
  let cluster, pool;
  const oldDb = process.env.DATABASE_URL;
  t.after(async () => {
    try {
      await pool?.end();
      if (cluster) run('pg_ctl',['-D',data,'-m','immediate','-w','stop']);
    } finally {
      if (oldDb === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = oldDb;
      await rm(dir,{recursive:true,force:true});
    }
  });
  run('initdb',['-D',data,'-U','fixture','-A','trust','--no-locale','--no-sync']);
  run('pg_ctl',['-D',data,'-l',join(dir,'pg.log'),'-o',`-h '' -k '${dir}' -p 5432`,'-w','start']);
  cluster = true;
  process.env.DATABASE_URL = `postgresql://fixture@localhost/postgres?host=${encodeURIComponent(dir)}&port=5432`;
  ({pool} = await import('../dist/db/index.js'));
  await (await import('../dist/db/migrate.js')).migrate();
  const {libraryRoutes} = await import('../dist/routes/library.js');
  const app = new Hono();
  app.use('*',async (c,next) => {
    c.set('userId','history-account');
    c.set('user',{id:'history-account',subscriptionStatus:'pro'});
    await next();
  });
  app.route('/',libraryRoutes);
  await pool.query(`INSERT INTO users (id,email,username,display_name,password_hash)
    VALUES ('history-account','history@example.test','history','History','unused')`);
  const req = async (path, method='GET', body) => {
    const r = await app.request(path,{method,headers:{'content-type':'application/json'},body:JSON.stringify(body)});
    assert.equal(r.status,200,await r.clone().text());
    return r.json();
  };
  const feed = '/library/releases';
  const previous = feed+'/previous?months=';
  const follow = (kind,name,url) => req('/library/import-link','POST',{kind,name,url});
  const a = await follow('artist','First Act','https://www.discogs.com/artist/61501');
  const b = await follow('artist','Second Act','https://www.discogs.com/artist/61502');
  const label = await follow('label','Shared Press','https://www.discogs.com/label/61503');
  await pool.query(`INSERT INTO watchlist_artists (id,user_id,name,normalized_name,explicit_follow,locked_identity,matched_links)
    VALUES ('missing-artist','history-account','Unavailable Act','unavailable act',true,true,
      '{"musicbrainz":"https://musicbrainz.org/artist/12345678-1234-4234-8234-123456789abc"}')`);
  const three = await req(previous+'3');
  let providerCalls = 0;
  let gap;
  t.mock.method(globalThis,'fetch',async input => {
    const url = new URL(input);
    if (url.origin === 'https://musicbrainz.org') {
      providerCalls++;
      if (!gap) return new Response(null,{status:500});
      assert.match(url.searchParams.get('query'),new RegExp(`date:\\[${gap.since} TO ${gap.until}\\]`));
      return Response.json({count:2,releases:[
        '33333333-3333-4333-8333-333333333338','44444444-4444-4444-8444-444444444448',
      ].map((id, i) => ({id, title:'Bridge Release', date:i ? gap.until : gap.since,
        'release-group':{id:'33333333-3333-4333-8333-333333333333'},
        'artist-credit':[{artist:{id:'12345678-1234-4234-8234-123456789abc',name:'Unavailable Act'}}]}))});
    }
    assert.equal(url.origin,'https://api.discogs.com');
    assert.match(url.pathname,/^\/(artists|labels)\/6150[123]\/releases$/);
    return Response.json({pagination:{pages:1},releases:[{id:61504,type:'release',role:'Main',title:'Shared edition',artist:'First Act & Second Act',released:three.since}]});
  });
  for (let n=1;n<=3;n++) {
    const r = await req(previous+'3','POST',three);
    assert.equal(r.continueWindow,false);
    assert.equal(r.partial,true);
    assert.equal(r.skippedSources,n===3 ? 1 : 0);
    assert.equal(r.added,n===1 ? 1 : 0);
    assert.equal(r.next.until===three.until,n<3);
  }
  assert.equal(providerCalls,3);
  const replay = await req(previous+'3','POST',three);
  assert.equal(replay.skippedSources,1);
  assert.equal(replay.partial,true);
  const older = await req(previous+'3');
  gap = await req(previous+'2');
  assert.equal(gap.since,new Date(Date.parse(three.until)+86400000).toISOString().slice(0,10));
  assert.ok(gap.until>three.until);
  assert.notDeepEqual(gap,older);
  const bridge = await req(previous+'2','POST',gap);
  assert.equal(bridge.partial,false);
  assert.equal(bridge.added,1);
  assert.deepEqual(bridge.next,older);
  assert.deepEqual(await req(previous+'1'),older);
  assert.equal((await req(feed)).releases.filter(row => row.title === 'Bridge Release').length,1);
  for (const id of [a.id,b.id]) {
    const {releases} = await req(`/library/artists/${id}/releases`);
    assert.deepEqual(releases.map(row => row.title),['Shared edition']);
    assert.equal(releases[0].artistId,id);
  }
  await req(`/library/artists/${a.id}/releases`,'DELETE');
  assert.deepEqual((await req(`/library/artists/${a.id}/releases`)).releases,[]);
  assert.equal((await req(`/library/artists/${b.id}/releases`)).releases.length,1);
  await req('/library/artists','DELETE',{ids:[a.id,b.id]});
  const shared = async () => (await req(feed)).releases.filter(row => row.title === 'Shared edition');
  assert.equal((await shared()).length,1);
  assert.equal((await shared())[0].artistId,null);
  await req(`/library/labels/${label.id}`,'PATCH',{matchedLinks:{discogs:'https://www.discogs.com/label/61505'}});
  assert.deepEqual(await shared(),[]);
  await req(`/library/labels/${label.id}`,'PATCH',{matchedLinks:{discogs:'https://www.discogs.com/label/61503'}});
  assert.deepEqual(await shared(),[]);
  assert.deepEqual((await req(`/library/labels/${label.id}/releases`)).releases,[]);
  assert.deepEqual(await req(feed+'/artwork','POST'),{ok:true,total:0});

  await pool.query(`INSERT INTO releases (id,user_id,artist_id,artist_name,title,release_date)
    SELECT id,'history-account','missing-artist','fixture','legacy',CURRENT_DATE::text
    FROM unnest(ARRAY['legacy:id with spaces!','a','z']) AS id`);
  const nextPage = await req(`${feed}?cursor=${encodeURIComponent(new Date().toISOString().slice(0,10)+':legacy:id with spaces!')}`);
  assert.deepEqual(nextPage.releases.filter(row => row.title === 'legacy').map(row => row.id),['a']);

  await pool.query(`INSERT INTO releases (id,user_id,artist_name,title,release_date,created_at,am_embed_url,backfill_only)
    VALUES ('regular-apple','history-account','fixture','Older, normally synced','2020-01-02','2026-04-14','regular',false),
      ('historical-apple','history-account','fixture','Only backfilled','2020-01-03','2026-04-15','historical',true),
      ('prior-apple','history-account','fixture','Prior week','2020-01-04','2026-04-12','prior',false)`);
  const {weeklyAppleReleases} = await import('../dist/db/releaseQueries.js');
  assert.deepEqual(await weeklyAppleReleases('history-account',new Date('2026-04-13T00:00:00Z')),[{amEmbedUrl:'regular',deepLinks:null}]);
});
