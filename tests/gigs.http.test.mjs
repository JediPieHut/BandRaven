import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';

const bin = process.env.BANDRAVEN_TEST_PG_BIN;
const ics = (shows) => ['BEGIN:VCALENDAR','VERSION:2.0', ...shows.flatMap(lines => ['BEGIN:VEVENT',...lines,'END:VEVENT']), 'END:VCALENDAR',''].join('\r\n');
const future = new Date(Date.now() + 14 * 864e5).toISOString().slice(0,10);
const profile = 'https://www.discogs.com/artist/900';
const show = (uid, extra = []) => [`UID:${uid}`, 'SUMMARY:Fixture Live', 'X-ARTIST:Confirmed Act',
  `X-ARTIST-URL:${profile}`, `DTSTART;TZID=Europe/Berlin:${future.replaceAll('-','')}T223000`, 'LOCATION:Fixture Room', ...extra];

test('gigs over real HTTP and disposable Unix-socket Postgres', { skip: !bin, timeout: 180_000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'brg.'));
  const data = join(dir, 'pg');
  const dbPort = 5432;
  const socket = join(dir, `.s.PGSQL.${dbPort}`);
  const run = (tool, args) => execFileSync(join(bin, tool), args, {
    env: { PATH: process.env.PATH, LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH, LC_ALL: 'C', TZ: 'UTC' }, timeout: 12_000,
  });
  let started, app, client;
  t.after(async () => {
    try {
      if (app?.exitCode === null && app.signalCode === null) { app.kill(); await once(app, 'exit'); }
      if (client) await client.end();
      if (started) run('pg_ctl', ['-D',data,'-m','immediate','-w','stop']);
    } finally { await rm(dir, {recursive:true, force:true}); }
  });
  run('initdb',['-D',data,'-U','fixture','-A','trust','--no-locale','--no-sync']);
  run('pg_ctl',['-D',data,'-l',join(dir,'pg.log'),'-o',`-h '' -k '${dir}' -p ${dbPort}`,'-w','start']);
  started = true;
  const listener = createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const { port } = listener.address();
  await new Promise(resolve => listener.close(resolve));
  const guard = join(dir, 'guard.cjs');
  const feeds = ['test','redirect','private'].map(key => ({ key, name: key, kind: 'venue', city: 'Berlin', area:'Mitte', zone: 'Europe/Berlin', url: `https://${key}.example.test/live.ics` }));
  const feedFile = join(dir, 'public.ics');
  const feedStarted = join(dir, 'feed-started');
  const releaseFeed = join(dir, 'release-feed');
  const jobKey = 'events-refresh-fixture-not-a-production-key';
  await writeFile(feedFile, ics([show('remote', ['SEQUENCE:1'])]));
  await writeFile(guard, `
    const net = require('node:net'), dns = require('node:dns/promises'), https = require('node:https');
    const {Readable} = require('node:stream'), {EventEmitter} = require('node:events'), fs = require('node:fs');
    globalThis.fetch = async (target, options) => {
      const url = new URL(target);
      if (url.origin !== 'https://festivalbeats.de' || url.pathname !== '/api/v1/public/festivals') throw Error('Fixture blocks provider fetch');
      const today = new Date().toLocaleDateString('sv-SE', { timeZone:'Europe/Berlin' });
      if (url.search !== '?page=1&per_page=100&include_past=1&von='+today || options.redirect !== 'error' || options.credentials !== 'omit') throw Error('Unexpected public catalogue request');
      const base = { date_start: ${JSON.stringify(future)}, date_end: ${JSON.stringify(future)}, event_status:'scheduled', city:'Berlin',
        country:'DE', venue_name:'Lineup room' };
      const show = (id, name, slug, artists, overrides) => ({...base, id, name, url:'https://festivalbeats.de/festival/'+slug, artists, ...overrides});
      const act = { id:101, name:'Confirmed Act' };
      const data = [show(1,'Provider lineup fixture','provider-lineup-fixture',[act]),
        show(2,'Confirmed Act in the title only','not-a-credit',[{id:102,name:'Different Act'}]),
        show(3,'Cancelled provider fixture','cancelled',[act],{event_status:'cancelled'}),
        show(4,'Past provider fixture','past',[act],{date_start:'2000-01-01',date_end:'2000-01-01'}),
        show(5,'Receipt lineup','receipt-lineup',[{id:103,name:'Receipt Act'}]),
        show(6,'Manual lineup','manual-lineup',[{id:104,name:'Manual Act'}]),
        show(7,'New receipt lineup','new-receipt-lineup',[{id:105,name:'New Receipt Act'}])];
      return Response.json({data, meta:{current_page:1,last_page:1,per_page:100,total:data.length}});
    };
    const connect = net.Socket.prototype.connect;
    net.Socket.prototype.connect = function (...args) {
      const opts = Array.isArray(args[0]) ? args[0][0] : args[0];
      if (opts !== ${JSON.stringify(socket)} && opts?.path !== ${JSON.stringify(socket)}) throw Error('Fixture blocks provider sockets');
      return connect.apply(this, args);
    };
    net.Server.prototype.listen = ((listen) => function (port, _host, callback) { return listen.call(this, port, '127.0.0.1', callback); })(net.Server.prototype.listen);
    const fixtureRequire = require('node:module').createRequire(process.cwd() + '/package.json');
    fixtureRequire('imapflow').ImapFlow = class extends EventEmitter {
      constructor(options) {
        super();
        if (options.host !== 'imap.gmail.com' || !options.secure || options.port !== 993) throw Error('Unexpected mailbox');
      }
      async connect() {}
      async mailboxOpen(_name, options) { if (!options.readOnly) throw Error('Mailbox was not opened read-only'); }
      async search(query) { if (query.from !== 'bandcamp.com' || !query.since) throw Error('Unexpected scan'); return [1, 2]; }
      async *fetch(_uids, options) {
        if (options.source.maxLength !== 512000) throw Error('Unbounded message');
        for (const [i, subject] of ['Fixture Act released Indigo', 'Your purchase of Indigo by Fixture Act'].entries()) {
          yield { uid: i+1, source: Buffer.from('From: noreply@bandcamp.com\\r\\nSubject: ' + subject + '\\r\\n\\r\\nhttps://label.bandcamp.com/album/indigo\\r\\n') };
        }
      }
      async logout() {}
      close() {}
    };
    dns.Resolver.prototype.resolve4 = async name => {
      if (name === 'private.example.test.') return ['127.0.0.1'];
      if (name === 'test.example.test.' || name === 'redirect.example.test.') return ['8.8.8.8'];
      throw Error('Unexpected DNS name');
    };
    https.request = (opts, callback) => {
      if (opts.hostname !== '8.8.8.8' || !opts.rejectUnauthorized || opts.port !== 443 || opts.path !== '/live.ics' || opts.method !== 'GET' || opts.headers.Host !== opts.servername || opts.headers.Cookie) throw Error('Unexpected transport options');
      const req = new EventEmitter();
      req.end = () => queueMicrotask(async () => {
        const content = fs.readFileSync(${JSON.stringify(feedFile)});
        if (content.includes('STATUS:CANCELLED')) {
          fs.writeFileSync(${JSON.stringify(feedStarted)}, '1');
          for (let i=0; i<200 && !fs.existsSync(${JSON.stringify(releaseFeed)}); i++) await new Promise(resolve => setTimeout(resolve, 20));
        }
        const res = Readable.from([content]);
        res.statusCode = opts.servername === 'test.example.test' ? 200 : 302;
        res.headers = res.statusCode === 200 ? {} : { location: 'https://private.example.test/live.ics' };
        res.complete = true;
        callback(res);
      });
      return req;
    };
    require('node:module').syncBuiltinESMExports();
  `);
  app = spawn(process.execPath, ['--require',guard,'dist/index.js'], {
    cwd: new URL('../', import.meta.url), stdio: ['ignore','ignore','pipe'], env: {
      PATH: process.env.PATH, NODE_ENV:'test', PORT:String(port), PUBLIC_HOST:`127.0.0.1:${port}`,
      DOTENV_CONFIG_PATH:join(dir,'nonexistent'), DATABASE_URL:`postgresql://fixture@localhost/postgres?host=${encodeURIComponent(dir)}&port=${dbPort}`,
      BANDRAVEN_GIG_FEEDS: JSON.stringify(feeds), BANDRAVEN_EVENTS_REFRESH_GIGS:'1', BANDRAVEN_EVENTS_REFRESH_SIGNALS:'1',
      BANDRAVEN_EVENTS_REFRESH_TOKEN:jobKey, BANDRAVEN_FEATURE_TESTER_EMAILS:'a@example.test,b@example.test', APPLE_TOKEN_ENCRYPTION_KEY:'11'.repeat(32),
    },
  });
  let stderr = '';
  app.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-2000); });
  const base = `http://127.0.0.1:${port}`;
  const request = async (path, method, user, body, status = 200) => {
    const headers = {};
    if (user) headers.cookie = `bg_session=fixture-${user}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(6000) });
    const json = await res.json();
    assert.equal(res.status, status, `${method} ${path}: ${JSON.stringify(json)} ${stderr}`);
    if (path.startsWith('/gigs')) assert.equal(res.headers.get('cache-control'), 'private, no-store');
    return json;
  };
  let ready;
  for (let i=0; i<80 && app.exitCode === null; i++) {
    ready = await fetch(base + '/ready').catch(() => null);
    if (ready?.ok) break;
    await sleep(100);
  }
  assert.equal(ready?.status, 200, stderr);
  client = new pg.Client({host:dir,port:dbPort,user:'fixture',database:'postgres'});
  await client.connect();
  await client.query(`INSERT INTO users (id,email,username,display_name,password_hash) VALUES ('a','a@example.test','a','A','fixture'),('b','b@example.test','b','B','fixture'),('member','member@example.test','member','Member','fixture');
    INSERT INTO sessions (id,user_id,expires_at) VALUES ('fixture-a','a',NOW()+interval '1 hour'),('fixture-b','b',NOW()+interval '1 hour'),('fixture-member','member',NOW()+interval '1 hour');
    INSERT INTO watchlist_artists (id,user_id,name,normalized_name,locked_identity,match_status) VALUES
      ('act1','a','Confirmed Act','confirmed act',true,'matched'),('act2','a','Unconfirmed Act','unconfirmed act',false,'unmatched');
    UPDATE watchlist_artists SET discogs_id=900 WHERE id='act1';`);
  const get = (user = 'a') => request('/gigs','GET',user);
  const save = (path, body, user = 'a', status = 200) => request('/gigs' + path,'POST',user,body,status);
  await request('/gigs','GET',null,undefined,401);
  await t.test('discovery is private and matches explicit upcoming lineup credits only', async () => {
    await request('/gigs/discovery','GET',null,undefined,401);
    const empty = await request('/gigs/discovery','GET','b');
    assert.equal(empty.status, 'no-follows');
    assert.deepEqual(empty.events, []);
    const discoveries = await request('/gigs/discovery','GET','a');
    assert.equal(discoveries.status, 'ready');
    assert.deepEqual(discoveries.events.map(g => [g.title,g.artists,g.artistMatch,g.followed,g.mode]),
      [['Provider lineup fixture',['Confirmed Act'],'possible',false,'discovery']]);
    assert.equal(discoveries.events[0].url, 'https://festivalbeats.de/festival/provider-lineup-fixture');
    assert.equal((await client.query('SELECT count(*)::int AS n FROM gig_events')).rows[0].n, 0);
  });
  await t.test('receipt imports do not drive auto discovery until explicitly followed by name', async () => {
    const manual = await request('/library/follow','POST','b',{kind:'artist',name:'Manual Act',links:{}});
    assert.equal(manual.status,'added');
    await client.query('UPDATE watchlist_artists SET sync_enabled=false WHERE id=$1', [manual.id]);
    await client.query(`INSERT INTO watchlist_artists (id,user_id,name,normalized_name,match_status,explicit_follow) VALUES
      ('receipt-act','b','Receipt Act','receipt act','matched',NULL),('new-receipt-act','b','New Receipt Act','new receipt act','unmatched',false);
      INSERT INTO bandcamp_email_imports (id,user_id,message_uid,artist_name,normalized_artist_name,release_title,bandcamp_url)
      VALUES ('fixture-receipt','b',101,'Receipt Act','receipt act','Fixture album','https://fixture.bandcamp.com/album/fixture'),
        ('later-manual-receipt','b',102,'Manual Act','manual act','Fixture album','https://fixture.bandcamp.com/album/fixture');`);
    const titles = async () => (await request('/gigs/discovery','GET','b')).events.map(gig => gig.title);
    assert.deepEqual(await titles(),['Manual lineup']);
    assert.equal((await request('/library/follow','POST','b',{kind:'artist',name:'Receipt Act',links:{}})).status,'duplicate');
    assert.deepEqual(await titles(),['Manual lineup','Receipt lineup']);
    const ingest = await request('/library/artists/ingest','POST','b',{names:['New Receipt Act']});
    assert.equal(ingest.results[0].status,'existing');
    assert.deepEqual(await titles(),['Manual lineup','New receipt lineup','Receipt lineup']);
    await client.query(`DELETE FROM bandcamp_email_imports WHERE id IN ('fixture-receipt','later-manual-receipt');
      DELETE FROM watchlist_artists WHERE user_id='b' AND normalized_name IN ('receipt act','manual act','new receipt act');`);
  });
  await save('/preferences',{enabled:true,city:'berlin',areas:['Mitte']});
  const opts = { kind:'venue', name:'Fixture Nights', city:'Berlin', area:'Mitte', zone:'Europe/Berlin' };
  const withFile = (events) => save('/import',{...opts, calendar:ics(events)});
  const first = await withFile([show('one',['SEQUENCE:1']),show('two',['SEQUENCE:1']),
    ['UID:unconfirmed','SUMMARY:Unconfirmed Act','DTSTART:20990601T210000Z'],
    ['UID:namesake','SUMMARY:Namesake Live','X-ARTIST:Confirmed Act','DTSTART:20990601T220000Z'],
    ['UID:wrong-area','SUMMARY:Confirmed Act','X-AREA:Wedding','DTSTART:20990602T210000Z'],
    ['UID:past','SUMMARY:Confirmed Act','DTSTART:20000601T210000Z']]);
  let result = await get();
  assert.equal(result.events.length, 4);
  assert.equal(result.events.find(g => g.title === 'Fixture Live').artistMatch, 'confirmed');
  assert.equal(result.events.find(g => g.title === 'Namesake Live').artistMatch, 'possible');
  assert.equal(result.events.find(g => g.title === 'Namesake Live').followed, false);
  assert.equal(result.alerts.length, 1);
  assert.equal(result.unseen, 1);
  await client.query(`INSERT INTO gig_alerts (id,user_id,event_id,kind,gig) SELECT gen_random_uuid(),'a',id,'new',gig
    FROM gig_events WHERE external_id='namesake'`);
  assert.equal((await request('/gigs/badge','GET','a')).unseen, 1, 'a legacy name-only alert never reaches the unread badge');
  await save('/seen', {alerts:result.alerts.map(({id,revision}) => ({id,revision}))});
  await withFile([show('one',['SEQUENCE:1']),show('two',['SEQUENCE:1'])]);
  assert.equal((await get()).unseen, 0);
  assert.equal((await get('b')).events.length, 0);
  await request(`/gigs/sources/${first.sourceId}`,'DELETE','b',undefined,404);
  const cancellation = (uid, sequence) => [`UID:${uid}`,`SEQUENCE:${sequence}`,'STATUS:CANCELLED'];
  const representative = (await client.query(`SELECT e.external_id AS uid FROM gig_alerts a JOIN gig_events e ON a.event_id=e.id WHERE a.user_id='a'`)).rows[0].uid;
  await withFile([cancellation(representative,2)]);
  assert.equal((await get()).alerts[0].kind, 'new', 'a second copy keeps the gig and its alert active');
  assert.equal((await get()).unseen, 0);
  await withFile([cancellation(representative === 'one' ? 'two' : 'one',2)]);
  result = await get();
  assert.equal(result.alerts[0].kind, 'cancelled');
  assert.equal(result.unseen, 1);
  await withFile([show('one',['SEQUENCE:1'])]);
  assert.equal((await get()).events.some(g => g.title === 'Fixture Live'), false);
  await save('/events',{ title:'Private show',artist:'Confirmed Act',artistProfile:profile,city:'Berlin',area:'Mitte',venue:'Side Room',start:`${future}T20:00`,zone:'Europe/Berlin' });
  result = await get();
  const direct = result.events.find(event => event.title === 'Private show');
  assert.ok(direct);
  const newAlert = result.alerts.find(alert => alert.gig.title === 'Private show');
  await request(`/gigs/events/${direct.id}`,'PATCH','a',{title:'Private show',artist:'Confirmed Act',artistProfile:profile,city:'Berlin',area:'Mitte',venue:'Side Room',start:`${future}T21:00`,zone:'Europe/Berlin'});
  await save('/seen', {alerts:[{id:newAlert.id,revision:newAlert.revision}]});
  const updated = (await get()).alerts.find(alert => alert.id === newAlert.id);
  assert.equal(updated.kind, 'updated');
  assert.equal(updated.seen, false);
  assert.equal(updated.revision, newAlert.revision + 1);
  await client.query(`UPDATE watchlist_artists SET locked_identity=true,match_status='matched' WHERE id='act2'`);
  assert.equal((await request('/gigs/badge','GET','a')).unseen, 2, 'locking a Library name cannot verify a title-only event');
  await client.query(`INSERT INTO watchlist_artists (id,user_id,name,normalized_name,matched_name,locked_identity,match_status,discogs_id)
    VALUES ('act3','a','Another Act','another act','Confirmed Act',true,'matched',901)`);
  assert.equal((await get()).events.find(g => g.title === 'Namesake Live').artistMatch, 'ambiguous');
  assert.equal((await get()).events.find(g => g.title === 'Private show').artistMatch, 'confirmed');
  await client.query(`UPDATE watchlist_artists SET discogs_id=900 WHERE id='act3'`);
  assert.equal((await get()).events.find(g => g.title === 'Private show').artistMatch, 'ambiguous');
  assert.ok(!(await get()).alerts.some(a => a.gig.title === 'Private show'));
  await client.query(`DELETE FROM watchlist_artists WHERE id='act3'`);
  await save('/events',{ title:'Conflicting credit',artist:'Unconfirmed Act',artistProfile:profile,city:'Berlin',area:'Mitte',venue:'Side Room',start:`${future}T20:00`,zone:'Europe/Berlin' });
  assert.equal((await get()).events.find(g => g.title === 'Conflicting credit').artistMatch, 'ambiguous');
  assert.ok(!(await get()).alerts.some(a => a.gig.title === 'Conflicting credit'));
  await save('/feeds',{key:'arbitrary',url:'https://test.example.test/live.ics'},'a',404);
  await save('/feeds',{key:'redirect'},'a',502);
  await save('/feeds',{key:'private'},'a',502);
  const remote = await save('/feeds',{key:'test'});
  const remoteResult = await get();
  assert.ok(remoteResult.events.some(g => g.sourceId === remote.sourceId));
  const remoteAlert = remoteResult.alerts.find(a => a.kind === 'new' && a.gig.title === 'Fixture Live');
  assert.ok(remoteAlert);
  await writeFile(feedFile, ics([cancellation('remote',2)]));
  await client.query("UPDATE gig_sources SET attempted_at=NULL WHERE id=$1",[remote.sourceId]);
  const cipher = execFileSync(process.execPath, ['--input-type=module','-e',
    `import {encryptToken} from './dist/utils/apple.js'; console.log(encryptToken('fixture-mail-password'));`], {
    cwd: new URL('../',import.meta.url), env:{APPLE_TOKEN_ENCRYPTION_KEY:'11'.repeat(32)},
  }).toString().trim();
  await client.query("UPDATE users SET email_verified=true");
  await client.query(`INSERT INTO imap_connections (id,user_id,host,username,password_encrypted,auto_sync,signal_mode) VALUES
    ('imap-a','a','imap.gmail.com','a@example.test',$1,false,'scheduled'),
    ('imap-b','b','imap.gmail.com','b@example.test','broken',false,'scheduled')`, [cipher]);
  const job = async (token, status) => {
    const res = await fetch(base + '/jobs/events-refresh', { method:'POST', headers: {
      ...(token ? {Authorization:`Bearer ${token}`} : {Cookie:'bg_session=fixture-a'}),
    }, signal:AbortSignal.timeout(6000) });
    const text = await res.text();
    assert.equal(res.status, status, text);
    assert.match(res.headers.get('cache-control') || '', /no-store/);
    return JSON.parse(text);
  };
  await job(null, 401);
  await job('not-the-token', 401);
  assert.equal((await client.query('SELECT count(*)::int AS n FROM imap_connections WHERE signal_attempt_at IS NOT NULL')).rows[0].n, 0);
  assert.equal((await client.query('SELECT attempted_at FROM gig_sources WHERE id=$1', [remote.sourceId])).rows[0].attempted_at, null);
  const pass = job(jobKey, 200);
  // Hold real fixture transport open while another request tries the same job.
  const { access } = await import('node:fs/promises');
  try {
    let active = false;
    for (let i=0; i<100 && !active; i++) {
      active = await access(feedStarted).then(() => true, () => false);
      if (!active) await sleep(20);
    }
    assert.ok(active, 'calendar pass reached fixture transport');
    assert.deepEqual(await job(jobKey, 409), { status:'busy' });
  } finally { await writeFile(releaseFeed, '1'); }
  assert.deepEqual(await pass, { status:'partial', jobs:{
    gigs:{status:'ok', due:1, refreshed:1, failed:0},
    signals:{status:'partial', attempted:2, added:1, duplicates:0, skipped:0, failed:1},
  }});
  assert.equal((await request('/signals/inbox','GET','a')).items[0].title, 'Indigo');
  assert.equal((await request('/signals/inbox','GET','b')).items.length, 0);
  assert.equal((await client.query('SELECT count(*)::int AS n FROM bandcamp_email_imports')).rows[0].n, 0);
  // An unrelated database session competes for the same lock as another app process would.
  await client.query('SELECT pg_advisory_lock(16978, 17750)');
  try { assert.deepEqual(await job(jobKey, 409), { status:'busy' }); }
  finally { await client.query('SELECT pg_advisory_unlock(16978, 17750)'); }
  assert.deepEqual(await job(jobKey, 200), { status:'ok', jobs:{
    gigs:{status:'ok', due:0, refreshed:0, failed:0},
    signals:{status:'ok', attempted:0, added:0, duplicates:0, skipped:0, failed:0},
  }});
  result = await get();
  assert.equal(result.events.some(g => g.sourceId === remote.sourceId), false);
  assert.equal(result.alerts.find(a => a.id === remoteAlert.id).kind, 'cancelled');
  await save('/preferences',{enabled:true,city:'Berlin',areas:[]},'b');
  await save('/import',{...opts,calendar:ics([show('b-event')])},'b');
  assert.equal((await get('b')).events.length, 1);
  assert.equal((await get('b')).unseen, 0);
  await request('/me/data','DELETE','b');
  assert.deepEqual((await get('b')).preferences, {enabled:false,city:'',areas:[]});
  assert.equal((await get('b')).events.length, 0);
  assert.ok((await get()).events.length > 0);

  if (process.env.BANDRAVEN_TEST_GIG_BROWSER === '1') await t.test('browser journeys at phone and desktop widths', async () => {
    const config = join(dir,'playwright.config.mjs');
    const outputDir = process.env.BANDRAVEN_TEST_GIG_SCREENSHOTS || join(dir,'browser');
    await writeFile(config, `export default ${JSON.stringify({
      testDir: resolve('tests/e2e'), outputDir, workers: 1,
      use: { baseURL: base, launchOptions: { executablePath: process.env.BANDRAVEN_TEST_CHROMIUM || undefined,
        args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] } },
    })};`);
    const browser = spawn(process.execPath, ['node_modules/@playwright/test/cli.js','test','--config',config,'gigs.spec.ts'], {
      cwd: new URL('../',import.meta.url), env:{PATH:process.env.PATH,HOME:process.env.HOME,BANDRAVEN_TEST_GIG_ACCOUNTS:'1'},
    });
    let log = '';
    browser.stdout.on('data', x => { log += x; });
    browser.stderr.on('data', x => { log += x; });
    const status = await once(browser,'exit');
    t.diagnostic(log);
    assert.deepEqual(status,[0,null],log);
  });
});
