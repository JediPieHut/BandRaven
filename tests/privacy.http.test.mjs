import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { once } from "node:events";
import { access, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import bcrypt from "bcrypt";
import pg from "pg";

// Opt in with the directory containing initdb and pg_ctl. Always create a new
// cluster and scrub the app environment rather than using any existing PG URL.
const bin = process.env.BANDRAVEN_TEST_PG_BIN;
const finitePlans = process.env.BANDRAVEN_TEST_FINITE_PLANS === "1";
const browserGate = process.env.BANDRAVEN_TEST_E2E === "1";
const catalogueBrowser = process.env.BANDRAVEN_TEST_CATALOGUE_BROWSER === "1";

test("privacy boundaries on HTTP with a disposable Postgres cluster", { skip: !bin, timeout: browserGate || catalogueBrowser ? 150_000 : 45_000 }, async (t) => {
  // Use a short socket path even when TMPDIR is a long scratch path.
  const dir = await mkdtemp(join(tmpdir(), "brp."));
  const data = join(dir, "data");
  const username = "fixture";
  const pgPort = 5432;
  const execPg = (tool, args) => execFileSync(join(bin, tool), args, {
    env: { PATH: process.env.PATH, LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH, LC_ALL: "C", TZ: "UTC" },
    stdio: ["ignore", "pipe", "pipe"], timeout: 15_000,
  });
  let clusterStarted = false;
  let app;
  let client;
  t.after(async () => {
    try {
      if (app && app.exitCode === null && app.signalCode === null) {
        app.kill();
        await once(app, "exit");
      }
      if (client) await client.end();
      if (clusterStarted) execPg("pg_ctl", ["-D", data, "-m", "immediate", "-w", "stop"]);
    } finally { await rm(dir, { force: true, recursive: true }); }
  });
  execPg("initdb", ["-D", data, "-U", username, "-A", "trust", "--no-locale", "--no-sync"]);
  execPg("pg_ctl", ["-D", data, "-l", join(dir, "pg.log"), "-o", `-h '' -k '${dir}' -p ${pgPort}`, "-w", "start"]);
  clusterStarted = true;
  const socket = join(dir, `.s.PGSQL.${pgPort}`);
  const listener = createServer().listen(0, "127.0.0.1");
  await once(listener, "listening");
  const { port } = listener.address();
  await new Promise((resolve) => listener.close(resolve));
  const base = `http://127.0.0.1:${port}`;
  const guard = join(dir, "guard.cjs");
  await writeFile(guard, `
    const net = require('node:net');
    ${finitePlans ? `
    // Test the production plan table with the portfolio override disabled in
    // this fixture process only; leave the checkout and compiled build intact.
    require('node:module').registerHooks({ load(url, context, next) {
      const loaded = next(url, context);
      if (!url.endsWith('/dist/utils/plans.js')) return loaded;
      const source = loaded.source.toString();
      if (!source.includes('PORTFOLIO_MODE = true')) throw Error('Fixture plan override not found');
      return { ...loaded, source: source.replace('PORTFOLIO_MODE = true', 'PORTFOLIO_MODE = false') };
    } });` : ""}
    globalThis.fetch = async (input, options) => {
      const url = new URL(input);

      if (url.origin === 'https://api.discogs.com' && ['/artists/88401/releases','/labels/88402/releases','/artists/88403/releases'].includes(url.pathname)) {
        const fixture = JSON.parse(require('node:fs').readFileSync(${JSON.stringify(join(dir, "previous-releases.json"))}, 'utf8'));
        const label = url.pathname.includes('/labels/');
        const second = url.searchParams.get('page') === '2';
        if (label && second && !fixture.recovered) return new Response(null, {status:500});
        const edition = (id, title, released) => ({id, title, released, year:Number(released.slice(0,4)), artist:'Backfill Act', role:'Main',type:'release'});
        return Response.json({ pagination:{ pages: label ? 2 : 1 }, releases: url.pathname.includes('88403')
          ? [edition(88430,'New follow, original window',fixture.since)]
          : label && second ? [edition(88421,'Label only',fixture.until)]
          : [edition(88420,'Shared edition',fixture.since),edition(88422,'Outside window',fixture.outside)] });
      }

      if (url.href.startsWith('https://itunes.apple.com/search?') && url.searchParams.get('term') === 'Mëra, Æ & Co.') {
        return Response.json({ results: [
          { wrapperType: 'artist', artistName: 'Mëra, Æ & Co.', artistId: 9001 },
          { wrapperType: 'artist', artistName: 'Mëra, Æ & Co.', artistId: 9002 },
          { wrapperType: 'track', artistName: 'Not a credit', artistId: 9003 },
        ] });
      }

      if (url.origin === 'https://itunes.apple.com' && url.pathname === '/search' && url.searchParams.get('term') === 'identity fixture') {
        return Response.json({ results: [{ artistId: 7482, artistName: 'Identity Fixture', wrapperType: 'artist' }] });
      }
      if (url.origin === 'https://itunes.apple.com' && url.pathname === '/search' && url.searchParams.get('term') === 'Luke Slater') {
        return Response.json({ results: [1480003458, 32314650].map(artistId => ({ artistId, artistName: 'Luke Slater', wrapperType: 'artist' })) });
      }
      if (url.origin === 'https://itunes.apple.com' && url.pathname === '/lookup' && ['1480003458', '32314650'].includes(url.searchParams.get('id'))) {
        const artistId = Number(url.searchParams.get('id'));
        const album = (collectionName, releaseDate) => ({ wrapperType:'collection', collectionType:'Album', artistId, collectionName, releaseDate });
        return Response.json({ results: artistId === 32314650 ? [album('Freek Funk','1997-10-20T07:00:00Z'), album('Alright on Top','2002-04-08T07:00:00Z')]
          : [album('Not the same artist','2020-03-17T07:00:00Z'), album('Freek Funk','1997-10-20T07:00:00Z')] });
      }
      if (url.origin === 'https://api.discogs.com' && url.pathname === '/artists/1579') {
        return Response.json({id:1579, name:'Luke Slater', urls:['https://lukeslater.bandcamp.com', 'https://mote-evolver.bandcamp.com/album/something']});
      }
      if (url.origin === 'https://api.discogs.com' && url.pathname === '/labels/60165') {
        return Response.json({id:60165, name:'Mote-Evolver', urls:['https://mote-evolver.bandcamp.com/music']});
      }
      if (url.origin === 'https://api.discogs.com' && url.pathname === '/database/search') {
        const q = url.searchParams.get('q')?.toLowerCase();
        if (q === 'identity fixture') return Response.json({ pagination: { pages: 1 }, results: [{ id: 7481, title: 'Identity Fixture' }] });
        if (q === 'identity press') return Response.json({ pagination: { pages: 1 }, results: [{ id: 7483, title: 'Identity Press' }] });
      }
      if (url.origin === 'https://api.discogs.com' && url.pathname === '/artists/7481/releases') {
        return Response.json({ releases: [{ id: '7484', role: 'Main', title: 'Verified Artist Release', released: new Date().toISOString().slice(0,10) }] });
      }
      if (url.origin === 'https://api.discogs.com' && url.pathname === '/labels/4401/releases') {
        return Response.json({ pagination: { pages: 2 }, releases: [{id:4410,title:'Scoped Label Pressing',artist:'Fixture Artist',released:new Date().toISOString().slice(0,10)}] });

      }
      if (url.origin === 'https://api.discogs.com' && url.pathname === '/releases/4410') {
        return Response.json({id:4410, title:'Scoped Label Pressing', year:2020, artists:[{name:'Fixture Artist'}], tracklist:[{type_:'track',title:'Title Track'}]});
      }
      if (url.origin === 'https://itunes.apple.com' && url.pathname === '/search' && url.searchParams.get('term') === 'Fixture Artist Scoped Label Pressing') {
        return Response.json({results:[{wrapperType:'collection',collectionType:'Album',collectionId:9090,collectionName:'Scoped Label Pressing - Single',artistName:'Fixture Artist',trackCount:1,releaseDate:'2020-03-04'}]});
      }
      if (url.origin === 'https://itunes.apple.com' && url.pathname === '/lookup' && url.searchParams.get('id') === '9090') {
        return Response.json({results:[{wrapperType:'track',kind:'song',collectionId:9090,trackName:'Title Track'}]});
      }
      if (url.origin === 'https://api.discogs.com' && url.pathname === '/artists/4466/releases') {
        return Response.json({ pagination: { pages: 1 }, releases: [{ id: 4467, role:'Main', title:'Selected Catalog', artist:'Fixture Release Artist',
          label:'Fixture Label', thumb:'https://i.discogs.com/fixture.jpg', catno:'FIX-01', released:new Date().toISOString().slice(0,10) }] });
      }
      if (url.hostname === 'bandcamp.com' || url.hostname.endsWith('.bandcamp.com')) {
        require('node:fs').appendFileSync(${JSON.stringify(join(dir, "bandcamp-attempts"))}, 'attempt\\n');
        throw Error('Bandcamp lookup is forbidden');
      }
      if (url.origin === 'https://musicbrainz.org') {
        const candidate = { id: '44444444-4444-4444-8444-444444444444', name: 'Identity Fixture' };
        const luke = { id:'2dea2870-5f17-42f7-ac32-d76ccde70dbd', name:'Luke Slater' };
        const discogs = 'https://www.discogs.com/artist/1579';
        if (url.pathname === '/ws/2/url' && url.searchParams.get('resource') === discogs) {
          return Response.json({ resource:discogs, relations:[{ type:'discogs','target-type':'artist', artist:luke }] });
        }
        if (url.pathname === '/ws/2/url') return new Response(null, {status:404});
        if (url.pathname === '/ws/2/artist/' + luke.id) return Response.json({ ...luke, relations:[{ type:'discogs', url:{resource:discogs} }] });
        if (url.pathname === '/ws/2/release-group' && url.searchParams.get('artist') === luke.id) {
          return Response.json({ 'release-groups':[['Freek Funk','1997-10-20'],['Alright on Top','2002-04-08']].map(([title,date]) => ({ title,'first-release-date':date,'artist-credit':[{artist:luke}] })) });
        }
        if (url.pathname === '/ws/2/artist' && url.searchParams.get('query') === 'artist:"identity fixture"') {
          return Response.json({ count: 1, artists: [candidate] });
        }
        if (url.pathname === '/ws/2/artist/' + candidate.id && url.searchParams.get('inc') === 'url-rels') {
          return Response.json({ ...candidate, relations: [
            { type: 'discogs', url: { resource: 'https://www.discogs.com/artist/7481' } },
            { type: 'streaming music', url: { resource: 'https://music.apple.com/gb/artist/7482' } },
          ] });
        }
        const artist = '11111111-1111-4111-8111-111111111111';
        const label = '22222222-2222-4222-8222-222222222222';
        const other = '33333333-3333-4333-8333-333333333333';
        const ids = ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','cccccccc-cccc-4ccc-8ccc-cccccccccccc'];
        const act = { id: artist, name: 'Fixture Release Artist' };
        const press = { id: label, name: 'Fixture Label' };
        if (url.pathname === '/ws/2/artist/' + artist) return Response.json(act);
        if (url.pathname === '/ws/2/label/' + label) return Response.json(press);
        if (url.pathname === '/ws/2/label/' + other) return Response.json({ ...press, id: other });
        if (url.pathname === '/ws/2/artist') return Response.json({ count: 1, artists: [act] });
        if (url.pathname === '/ws/2/label') return Response.json({ count: 2, labels: [press, { ...press, id: other }] });
        if (url.pathname === '/ws/2/recording') return Response.json({ count: 1, recordings: [{
          id:'dddddddd-dddd-4ddd-8ddd-dddddddddddd', title:'Fixture compilation track', 'artist-credit':[{ artist:act }], releases:[{
            id:'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', title:'Fixture Track-Only Compilation', date:new Date().toISOString().slice(0,10),
            'artist-credit':[{ artist:{...act,id:other,name:'Various Artists'} }], 'label-info':[{label:press}],
          }],
        }] });
        if (url.pathname === '/ws/2/release') {
          const records = ids.map((id, i) => ({ id, title: 'Selected Catalog',
            date: i === 1 ? new Date().toISOString().slice(0,7) : new Date().toISOString().slice(0,10),
            'artist-credit': [{ artist: i === 2 ? { ...act, id: other } : act }],
            'label-info': [{ label: i === 2 ? { ...press, id: other } : press, 'catalog-number': i === 0 ? 'FIX-01' : '' }],
          }));
          const query = url.searchParams.get('query');
          if (query.startsWith('laid:' + other)) return Response.json({ count: 0, releases: [] });
          if (query.startsWith('arid:' + artist)) records.push({ ...records[0], id:'ffffffff-ffff-4fff-8fff-ffffffffffff', title:'Fixture Future Edition', date:'2099-12-01' });
          if (query.startsWith('laid:' + label) || query.startsWith('arid:' + artist)) return Response.json({ count: records.length, releases: records });
        }
      }
      throw Error('Fixture blocks provider fetch');
    };
    const connect = net.Socket.prototype.connect;
    net.Socket.prototype.connect = function (...args) {
      const opts = Array.isArray(args[0]) ? args[0][0] : args[0];
      if (opts !== ${JSON.stringify(socket)} && opts?.path !== ${JSON.stringify(socket)}) throw Error('Fixture blocks provider sockets');
      return connect.apply(this, args);
    };
    const listen = net.Server.prototype.listen;
    net.Server.prototype.listen = function (port, _host, callback) {
      return listen.call(this, port, '127.0.0.1', callback);
    };
  `);
  const ownerEmail = "owner@example.test";
  const testerEmail = "tester@example.test";
  const memberEmail = "member@example.test";
  const otherEmail = "different@example.test";
  const digestSecret = "fixture-digest-token";
  app = spawn(process.execPath, ["--require", guard, "dist/index.js"], {
    cwd: new URL("../", import.meta.url),
    env: {
      PATH: process.env.PATH, NODE_ENV: "test", PORT: String(port), PUBLIC_HOST: `127.0.0.1:${port}`,
      DOTENV_CONFIG_PATH: join(dir, "unused.env"),
      DATABASE_URL: `postgresql://${username}@localhost/postgres?host=${encodeURIComponent(dir)}&port=${pgPort}`,
      BANDRAVEN_ADMIN_EMAIL: " OWNER@EXAMPLE.TEST ",
      BANDRAVEN_FEATURE_TESTER_EMAILS: " Tester@Example.Test, UNVERIFIED@EXAMPLE.TEST, ",
      ADMIN_SECRET: digestSecret,
    },
    stdio: "ignore",
  });
  let ready;
  for (let i = 0; i < 80 && app.exitCode === null; i++) {
    ready = await fetch(`${base}/ready`, { signal: AbortSignal.timeout(1000) }).catch(() => null);
    if (ready?.ok) break;
    await sleep(100);
  }
  assert.equal(ready?.status, 200, "disposable app starts and migrates the fixture database");
  client = new pg.Client({ host: dir, port: pgPort, user: username, database: "postgres" });
  await client.connect();
  const password = "synthetic-password";
  const hash = await bcrypt.hash(password, 4);
  for (const [id, email, verified, legacyAdmin] of [
    ["owner", ownerEmail, true, false], ["tester", testerEmail, true, false],
    ["member", memberEmail, true, true], ["unverified", "unverified@example.test", false, false],
  ]) {
    await client.query(`INSERT INTO users (id, email, username, display_name, password_hash, email_verified, is_admin, preferences)
      VALUES ($1,$2,$1::text,$3,$4,$5,$6,$7)`,
    [id, email, `${id} fixture`, hash, verified, legacyAdmin, { digest: { email: otherEmail, enabled: false, hour: 8 } }]);
  }
  await client.query(`INSERT INTO imap_connections (id,user_id,host,username,password_encrypted,last_error)
    VALUES ('imap','tester','imap.example.test',$1,'fake',$2)`, [testerEmail, `provider rejected ${otherEmail}`]);
  await client.query(`INSERT INTO bandcamp_email_imports (id,user_id,message_uid,message_id,subject,artist_name,normalized_artist_name,release_title)
    VALUES ('receipt','tester',1,$1,$2,'Fixture Artist','fixture artist','Fixture Release')`,
  [`<${otherEmail}>`, `A receipt addressed to ${otherEmail}`]);

  function request(path, { cookie, method = "GET", body, headers = {}, timeout = 5_000 } = {}) {
    if (cookie) headers.cookie = cookie;
    if (body !== undefined) headers["content-type"] = "application/json";
    return fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(timeout) });
  }
  async function login(id, ip) {
    const response = await request("/auth/login", { method: "POST", body: { emailOrUsername: id, password },
      headers: ip ? { 'x-forwarded-for': ip } : {} });
    assert.equal(response.status, 200);
    return { user: (await response.json()).user, cookie: response.headers.getSetCookie()[0].split(";")[0] };
  }
  const owner = await login("owner");
  const tester = await login("tester");
  const member = await login("member");
  const unverified = await login("unverified");

  const { testOrganise } = await import("./fixtures/organise.mjs");
  await testOrganise(t, { base, client, request, owner, tester });

  const importLink = (body, account = owner) => request("/library/import-link", { ...account, method: "POST", body });
  async function importSuccess(body, status, account = owner) {
    const response = await importLink(body, account);
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.deepEqual(Object.keys(result).sort(), ["id", "kind", "name", "status"]);
    assert.equal(result.kind, body.kind);
    assert.equal(result.status, status);
    assert.equal(typeof result.id, "string");
    assert.ok(result.id);
    return result;
  }
  async function importError(body, status, account = owner) {
    const response = await importLink(body, account);
    assert.equal(response.status, status, JSON.stringify(body));
    const result = await response.json();
    assert.deepEqual(Object.keys(result), ["error"]);
    assert.equal(typeof result.error, "string");
  }

  await t.test("profile import requires a session and saves only canonical profiles", async () => {
    const body = { kind: "artist", name: "夜の海, Live", url: "https://discogs.com/artist/7351-Night-Sea" };
    await importError(body, 401, {});
    const imported = await importSuccess(body, "added");
    assert.equal(imported.name, body.name);
    const { artists } = await (await request("/library/artists", await login("owner"))).json();
    assert.equal(artists.length, 1);
    assert.equal(artists[0].id, imported.id);
    assert.deepEqual(artists[0].matchedLinks, { discogs: "https://www.discogs.com/artist/7351" });
    assert.equal(artists[0].lockedIdentity, true);
    assert.equal(artists[0].matchedProviderId, "7351");
    assert.deepEqual((await (await request("/library/artists", tester)).json()).artists, []);
    for (const invalid of [null, { ...body, kind: "release" }, { ...body, name: " " },
      { ...body, name: "name\u0000" }, { ...body, url: "https://discogs.com/release/7351-Night-Sea" },
      { ...body, kind: "label" }, { ...body, url: "https://night-sea.bandcamp.com/album/something" },
      { ...body, url: "https://discogs.com.evil.test/artist/7351" }]) {
      await importError(invalid, 400);
    }
    const broken = await fetch(`${base}/library/import-link`, { method: "POST", headers: { cookie: owner.cookie, "content-type": "application/json" }, body: "{" });
    assert.equal(broken.status, 400);
    assert.equal(typeof (await broken.json()).error, "string");
    const plain = await fetch(`${base}/library/import-link`, { method: "POST", headers: { cookie: owner.cookie, "content-type": "text/plain" }, body: JSON.stringify(body) });
    assert.equal(plain.status, 400);
    assert.deepEqual((await (await request("/library/artists", owner)).json()).artists, artists);
  });

  await t.test("profile import links exact names without replacing identities or releases", async (sub) => {
    const root = "/library/artists";
    const oldDiscogs = "https://discogs.com/de/artist/7761-Legacy-Artist";
    const apple = "https://music.apple.com/de/artist/legacy-artist/81";
    await client.query(`INSERT INTO watchlist_artists
      (id,user_id,name,normalized_name,matched_links,matched_provider,matched_provider_id,matched_name,matched_artwork,track_count,sync_enabled)
      VALUES ('profile-artist','owner','Café Artist','caf artist',$1,'apple_music','81','Café Artist','https://fixture.invalid/art',5,false)`, [{ discogs: oldDiscogs, apple_music: apple }]);
    await client.query(`INSERT INTO releases (id,user_id,artist_id,artist_name,title,dismissed)
      VALUES ('profile-release','owner','profile-artist','Café Artist','Already tracked',true)`);

    const discogs = { kind: "artist", name: "Different provider name", url: "https://www.discogs.com/artist/7761" };
    assert.deepEqual(await importSuccess(discogs, "duplicate"), { status: "duplicate", kind: "artist", id: "profile-artist", name: "Café Artist" });
    const bandcamp = { kind: "artist", name: "  CAFE\u0301    ARTIST ", url: "https://profile-artist.bandcamp.com/music" };
    assert.deepEqual(await importSuccess(bandcamp, "linked"), { status: "linked", kind: "artist", id: "profile-artist", name: "Café Artist" });
    const duplicate = await importSuccess({ ...bandcamp, name: "Other alias" }, "duplicate");
    assert.equal(duplicate.id, "profile-artist");
    await importError({ ...bandcamp, url: "https://conflicting-artist.bandcamp.com/" }, 409);
    await importError({ ...discogs, name: "Café Artist", url: "https://discogs.com/artist/7762" }, 409);

    const { artists } = await (await request(root, await login("owner"))).json();
    const saved = artists.find(row => row.id === duplicate.id);
    assert.deepEqual(saved.matchedLinks, { discogs: oldDiscogs, apple_music: apple, bandcamp: "https://profile-artist.bandcamp.com/" });
    assert.equal(saved.matchedProvider, "apple_music");
    assert.equal(saved.matchedProviderId, "81");
    assert.equal(saved.matchedArtwork, "https://fixture.invalid/art");
    assert.equal(saved.trackCount, 5);
    assert.equal(saved.syncEnabled, false);
    assert.deepEqual((await client.query("SELECT artist_id, title, dismissed FROM releases WHERE id='profile-release'")).rows,
      [{ artist_id: "profile-artist", title: "Already tracked", dismissed: true }]);

    sub.after(() => client.query("DELETE FROM watchlist_artists WHERE user_id='tester' AND normalized_name='café artist'"));
    const otherAccount = await importSuccess(bandcamp, "added", tester);
    assert.notEqual(otherAccount.id, saved.id);
    assert.equal((await (await request(root, tester)).json()).artists[0].id, otherAccount.id);
    const otherKind = await importSuccess({ ...bandcamp, kind: "label" }, "added");
    assert.notEqual(otherKind.id, saved.id);
    assert.equal((await (await request("/library/labels", owner)).json()).labels[0].matchedLinks.bandcampManual, "true");
  });

  await t.test("profile import refuses ambiguous rows and honors legacy provider IDs", async () => {
    await client.query(`INSERT INTO watchlist_artists (id,user_id,name,normalized_name,discogs_id,matched_links)
      VALUES ('ambiguous-a','owner','Ambiguous Fixture','ambiguous fixture',null,null),
             ('ambiguous-b','owner','AMBIGUOUS   FIXTURE','ambiguous fixture legacy',null,null),
             ('legacy-id','owner','Legacy ID','legacy id',7763,null),
             ('identity-a','owner','Identity A','identity a',7764,null),
             ('identity-b','owner','Identity B','identity b',null,'{"discogs":"https://discogs.com/artist/7764-Identity"}')`);
    const body = { kind: "artist", name: "Ambiguous Fixture", url: "https://ambiguous-fixture.bandcamp.com/" };
    await importError(body, 409);
    await importError({ ...body, name: "Identity C", url: "https://discogs.com/artist/7764" }, 409);
    assert.deepEqual((await client.query("SELECT id, matched_links FROM watchlist_artists WHERE id LIKE 'ambiguous-%' ORDER BY id")).rows,
      [{ id: "ambiguous-a", matched_links: null }, { id: "ambiguous-b", matched_links: null }]);
    await importError({ ...body, name: "Legacy ID", url: "https://discogs.com/artist/7765" }, 409);
    const legacy = { ...body, name: "Legacy Alias", url: "https://discogs.com/artist/7763" };
    assert.equal((await importSuccess(legacy, "linked")).id, "legacy-id");
    assert.equal((await importSuccess(legacy, "duplicate")).id, "legacy-id");
  });

  await t.test("concurrent profile imports serialize identity, name, and provider-slot changes", async () => {
    const race = (items) => Promise.all(items.map(body => importLink(body).then(async response => ({ code: response.status, ...(await response.json()) }))));
    const [first, second] = await race([
      { kind: "artist", name: "Parallel First", url: "https://discogs.com/artist/7771-Parallel" },
      { kind: "artist", name: "Parallel Alias", url: "https://www.discogs.com/artist/7771" },
    ]);
    assert.deepEqual([first.status, second.status].sort(), ["added", "duplicate"]);
    assert.equal(first.id, second.id);

    const name = "Parallel Label";
    const incoming = [
      { kind: "label", name, url: "https://discogs.com/label/7772-Parallel" },
      { kind: "label", name: " PARALLEL   LABEL ", url: "https://parallel-label.bandcamp.com/" },
    ];
    const paired = await race(incoming);
    assert.deepEqual(paired.map(row => row.status).sort(), ["added", "linked"]);
    assert.equal(paired[0].id, paired[1].id);
    const { labels } = await (await request("/library/labels", await login("owner"))).json();
    assert.deepEqual(labels.find(row => row.id === paired[0].id).matchedLinks, {
      discogs: "https://www.discogs.com/label/7772", bandcamp: "https://parallel-label.bandcamp.com/", bandcampManual: "true",
    });

    const contested = { kind: "artist", name: "Contested Artist" };
    const outcomes = await race([
      { ...contested, url: "https://discogs.com/artist/7773" }, { ...contested, url: "https://discogs.com/artist/7774" },
    ]);
    assert.deepEqual(outcomes.map(row => row.code).sort(), [200, 409]);
    assert.equal(outcomes.find(row => row.code === 200).status, "added");
    const { artists } = await (await request("/library/artists", owner)).json();
    assert.deepEqual(artists.filter(row => row.name === contested.name).map(row => row.id), [outcomes.find(row => row.code === 200).id]);
  });

  await t.test("parallel artist adds persist once across sessions and remove cleanly", async () => {
    const path = "/library/artists";
    const add = names => request(path + "/ingest", { ...member, method: "POST", body: { names } });
    const results = await Promise.all([add("Night Relay"), add(" NIGHT RELAY ")]);
    const counts = await Promise.all(results.map(async r => { assert.equal(r.status, 200); return (await r.json()).added; }));
    assert.deepEqual(counts.sort(), [0, 1]);
    const rows = async user => (await (await request(path, user)).json()).artists;
    const returning = await login("member");
    const saved = await rows(returning);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].name.toLowerCase(), "night relay");
    assert.deepEqual(await rows(tester), []);
    assert.deepEqual(await (await request(`${path}/${saved[0].id}/releases`, member)).json(), { releases: [] });
    assert.equal((await request(path, { ...returning, method: "DELETE", body: { ids: [saved[0].id] } })).status, 200);
    assert.deepEqual(await rows(member), []);
  });

  await t.test("literal artist names, interrupted matching and manual correction on PostgreSQL", async () => {
    const root = "/library/artists";
    const post = (path, body) => request(root + path, { ...member, method: "POST", body });
    const read = async () => (await (await request(root, member)).json()).artists;
    const names = ["Unit, Zero", "夜の海"];
    const result = await (await post("/ingest", { names })).json();
    assert.equal(result.added, 2);
    assert.deepEqual(result.results.map(row => row.name), names);
    const ids = result.results.map(row => row.id);
    await client.query("UPDATE watchlist_artists SET match_status='matching', last_checked=now()-interval '10 minutes' WHERE id=$1", [ids[0]]);
    await client.query("UPDATE watchlist_artists SET match_status='matching', last_checked=now() WHERE id=$1", [ids[1]]);
    assert.equal((await (await post("/sync", {})).json()).total, 1);
    for (let i=0;i<60 && (await read()).find(row=>row.id===ids[0]).matchStatus==='matching';i++) await sleep(50);
    const rows = await read();
    assert.notEqual(rows.find(row=>row.id===ids[0]).matchStatus,'matching');
    assert.equal(rows.find(row=>row.id===ids[1]).matchStatus,'matching');
    const correct = matchedLinks => request(root + '/' + ids[0], { ...member, method: 'PATCH', body: { matchedLinks } });
    const discogs = 'https://www.discogs.com/artist/123-Unit';
    assert.equal((await correct({discogs})).status,200);
    assert.equal((await correct({bandcamp:'https://unit-zero.bandcamp.com/'})).status,200);
    const fixed = (await read()).find(row=>row.id===ids[0]);
    assert.equal(fixed.matchedLinks.discogs,discogs);
    assert.equal(fixed.lockedIdentity,true);
    assert.equal((await (await post('/sync', {})).json()).total,0);
    assert.equal((await request(root, {...member, method:'DELETE',body:{ids}})).status,200);
    assert.deepEqual(await read(),[]);
  });

  await t.test("authenticated catalogue search returns distinct same-name artists without following either", async () => {
    const name = "Mëra, Æ & Co.";
    const path = "/library/artists/search?name=" + encodeURIComponent(name);
    assert.equal((await request(path)).status, 401);
    const { results } = await (await request(path, member)).json();
    assert.deepEqual(results.map(row => [row.name, row.id]), [[name, "9001"], [name, "9002"]]);
    const { artists } = await (await request("/library/artists", member)).json();
    assert.ok(!artists.some(row => row.name === name));
  });

  await t.test("literal label ingest preserves full names without attaching guessed provider links", async () => {
    const names = ["Écho, Ltd.", "音圧"];
    const add = (auth, list) => request("/library/labels/ingest", { ...auth, method: "POST", body: { names: list } });
    assert.equal((await add({}, names)).status, 401);
    assert.deepEqual(await (await add(member, names)).json(), { ok: true, added: 2 });
    assert.deepEqual(await (await add(member, ["e\u0301CHO, LTD.", "音圧"])).json(), { ok: true, added: 0 });
    const { labels } = await (await request("/library/labels", member)).json();
    assert.deepEqual(labels.filter(row => names.includes(row.name)).map(row => [row.name, row.matchStatus, row.matchedLinks]).sort(),
      names.map(name => [name, "unmatched", null]).sort());
    assert.ok(!labels.some(row => row.name === "Écho" || row.name === "Ltd."));
    const other = await (await request("/library/labels", tester)).json();
    assert.ok(!other.labels.some(row => names.includes(row.name)));
    await client.query("DELETE FROM library_labels WHERE user_id='member' AND name=ANY($1)", [names]);
  });

  await t.test("label URL patches are owner-only, validate both fields, and preserve omitted links", async () => {
    await client.query(`INSERT INTO library_labels (id, user_id, name, normalized_name, matched_links)
      VALUES ('manual-label','member','Fixture Label','fixture label',$1)`, [{ other: "keep", bandcamp: "https://old.bandcamp.com", bandcampUrl: "https://old.bandcamp.com", bandcampArtistId: "501" }]);
    const root = "/library/labels";
    const patch = (matchedLinks, account = member, id = "manual-label") => request(`${root}/${id}`, { ...account, method: "PATCH", body: { matchedLinks } });
    const read = async () => (await (await request(root, member)).json()).labels[0];
    const discogs = "https://www.discogs.com/label/123-Fixture-Label";
    const bandcamp = "https://manual-catalog.bandcamp.com";
    const anon = await patch({ bandcamp }, {});
    assert.equal(anon.status, 401);
    for (const [account, id] of [[tester, "manual-label"], [member, "missing-label"]]) {
      const response = await patch({ bandcamp }, account, id);
      assert.equal(response.status, 404);
      assert.equal(typeof (await response.json()).error, "string");
    }
    for (const links of [null, [], { bandcamp: false }, { other: "no" },
      { bandcamp: "https://manual-catalog.bandcamp.com/album/no" },
      { bandcamp: "https://manual-catalog.bandcamp.com.evil.test" },
      { bandcamp: "https://manual-catalog.bandcamp.com:8443" },
      { bandcamp: "https://manual-catalog.bandcamp.com/?redirect=elsewhere" },
      { bandcamp: "https://manual-catalog.bandcamp.com@elsewhere.test" },
      { bandcamp: "http://manual-catalog.bandcamp.com" },
      { discogs: "https://discogs.com/artist/123", bandcamp },
      { discogs: "https://discogs.com.evil.test/label/123" }]) {
      const response = await patch(links);
      assert.equal(response.status, 400, JSON.stringify(links));
      assert.equal(typeof (await response.json()).error, "string");
    }
    const before = await read();
    assert.equal(before.matchedLinks.bandcamp, "https://old.bandcamp.com");
    const saves = await Promise.all([patch({ discogs }), patch({ bandcamp })]);
    for (const response of saves) {
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { ok: true });
    }
    const saved = await read();
    assert.equal(saved.name, before.name);
    assert.equal(saved.matchedLinks.other, "keep");
    assert.equal(saved.matchedLinks.discogs, discogs);
    assert.equal(saved.matchedLinks.bandcamp, bandcamp);
    assert.equal(saved.matchedLinks.bandcampArtistId, undefined);
    assert.equal(saved.matchStatus, 'matched');
    assert.equal(saved.matchedProvider, 'bandcamp');
    await patch({bandcamp: ''});
    assert.equal((await read()).matchedProviderId, '123');
    await patch({discogs: ''});
    assert.equal((await read()).matchStatus, 'unmatched');
    await patch({discogs, bandcamp});
  });

  await t.test("confirmed MusicBrainz profiles drive both scans, keep editions, and leave Bandcamp link-only", async () => {
    const root = "/library/labels/manual-label";
    const mbid = "22222222-2222-4222-8222-222222222222";
    const profile = `https://musicbrainz.org/label/${mbid}`;
    const artistMbid = "11111111-1111-4111-8111-111111111111";
    const artistUrl = `https://musicbrainz.org/artist/${artistMbid}`;
    const searchPath = "/intelligence/search?q=Fixture";
    assert.equal((await request(searchPath)).status, 401);
    const found = await (await request(searchPath, member)).json();
    assert.equal(found.results.filter(row => row.kind === 'label').length, 2);
    const historyPath = `/intelligence/history?kind=label&mbid=${mbid}`;
    assert.equal((await request(historyPath)).status, 401);
    const history = await (await request(historyPath, member)).json();
    assert.equal(history.mbid, mbid);
    assert.equal(history.releases.length, 2);
    const releases = async () => (await (await request(`${root}/releases`, member)).json()).releases;
    const linked = await request(root, { ...member, method: 'PATCH', body: { matchedLinks: { musicbrainz: profile } } });
    assert.equal(linked.status, 200);
    const sync = (path, account = member) => request(path, { ...account, method: 'POST' });
    const one = await sync(`${root}/sync?count=1`);
    assert.deepEqual(await one.json(), { ok: true, added: 1 });
    assert.equal((await releases()).length, 1);
    await client.query("DELETE FROM releases WHERE user_id='member' AND label='Fixture Label'");
    assert.deepEqual(await (await request("/library/releases/sync", { ...member, method: "POST", body: { months: 1 } })).json(), { ok: true, total: 1, added: 0 });
    let progress;
    for (let i = 0; i < 80; i++) {
      progress = await (await request('/library/releases/sync/progress', member)).json();
      if (progress.phase === 'done') break;
      await sleep(50);
    }
    assert.equal(progress.phase, 'done');
    const saved = await releases();
    assert.deepEqual(saved.map(row => row.title), ['Selected Catalog', 'Selected Catalog']);
    assert.deepEqual(saved.map(row => row.deepLinks.musicbrainz.split('/').at(-1)).sort(), [
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    ]);
    assert.deepEqual(await (await sync(`${root}/sync`)).json(), { ok: true, added: 0 });
    const follow = (body, account = member) => request('/library/follow', { ...account, method: 'POST', body });
    const namesake = await (await follow({ kind:'label', name: 'Fixture Label', links: {musicbrainz: 'https://musicbrainz.org/label/33333333-3333-4333-8333-333333333333'} })).json();
    assert.notEqual(namesake.id, 'manual-label');
    assert.deepEqual((await (await request(`/library/labels/${namesake.id}/releases`, member)).json()).releases, []);
    const act = await (await follow({ kind:'artist', name:'Fixture Release Artist', links:{musicbrainz:artistUrl} }, tester)).json();
    const artistPath = `/library/artists/${act.id}`;
    assert.deepEqual(await (await sync(artistPath + '/sync', tester)).json(), { ok: true, added: 3 });
    assert.equal((await (await request(artistPath, tester)).json()).matchedLinks.musicbrainz, artistUrl);
    const savedArtist = (await (await request(artistPath+'/releases', tester)).json()).releases;
    assert.deepEqual(savedArtist.map(r => r.title), ['Fixture Future Edition', 'Selected Catalog', 'Selected Catalog']);
    const feed = (await (await request('/library/releases', tester)).json()).releases.filter(r => r.artistId === act.id);
    assert.deepEqual(feed.map(r => r.releaseDate), [new Date().toISOString().slice(0,10)]);
    const artistHistory = (await (await request(`/intelligence/history?kind=artist&mbid=${artistMbid}`, tester)).json()).releases;
    assert.equal(artistHistory.find(r => r.title === 'Fixture Track-Only Compilation').credit, 'track');
    assert.equal(artistHistory.find(r => r.title === 'Fixture Future Edition').upcoming, true);
    assert.equal((await request(artistPath, member)).status, 404);
    assert.deepEqual(await (await sync(artistPath + '/sync', tester)).json(), { ok: true, added: 0 });
    assert.equal((await client.query("SELECT count(*)::int AS n FROM release_catalog WHERE artist_normalized=$1", ['mb:'+artistMbid])).rows[0].n, 3);
    const label = async () => (await (await request(`${root}/releases`, member)).json()).label;
    assert.equal((await label()).matchedLinks.bandcamp, "https://manual-catalog.bandcamp.com");
    for (const clear of [{ bandcamp: "" }, { discogs: "" }, { musicbrainz: "" }]) {
      const response = await request(root, { ...member, method: "PATCH", body: { matchedLinks: clear } });
      assert.deepEqual(await response.json(), { ok: true });
      assert.equal((await label()).matchedLinks[Object.keys(clear)[0]], undefined);
      if ("bandcamp" in clear) assert.match((await label()).matchedLinks.discogs, /\/label\/123/);
    }
    assert.equal((await sync(`${root}/sync`)).status, 422);
    assert.equal((await (await request(`${root}/sync/progress`, member)).json()).phase, 'error');
    assert.equal((await label()).matchedLinks.other, "keep");
    assert.equal((await label()).matchedLinks.bandcampUrl, undefined);
    assert.equal((await request('/library/resolve-link', { ...member, method:'POST', body:{url:'https://manual-catalog.bandcamp.com/music'} })).status, 422);
    for (const path of ['album', 'track']) await importError({kind:'label', name:'Fixture Label', url:`https://manual-catalog.bandcamp.com/${path}/edition`}, 400, member);
    await assert.rejects(access(join(dir,'bandcamp-attempts')), { code:'ENOENT' });
    await client.query("DELETE FROM releases WHERE user_id='member' AND label='Fixture Label'");
    await client.query("DELETE FROM library_labels WHERE id = ANY($1)", [['manual-label', namesake.id]]);
    await client.query("DELETE FROM watchlist_artists WHERE id=$1", [act.id]);
  });

  await t.test("Discogs disambiguators stay out of library names in both import orders", async () => {
    const save = async body => (await request('/library/import-link', { ...owner, method:'POST', body })).json();
    for (const n of [1,2]) {
      const name = `Fixture Mix ${n}`;
      const dc = { name: name + ' (2)', kind:'artist', url:`https://www.discogs.com/artist/9944${n}` };
      const bc = { name, kind:'artist', url:`https://fixture-mix-${n}.bandcamp.com/` };
      const first = await save(n === 1 ? bc : dc);
      const second = await save(n === 1 ? dc : bc);
      assert.equal(first.name, name);
      assert.equal(second.status, 'linked');
      assert.equal(second.id, first.id);
      assert.equal((await save({...dc,url:'https://www.discogs.com/artist/99000'})).error,'A different profile is already saved for this provider');
      await client.query("DELETE FROM watchlist_artists WHERE user_id='owner' AND id=$1",[first.id]);
    }
  });

  await t.test("upgraded shell and JavaScript have fresh URLs and no-store origin headers", async () => {
    const shell = await request("/app.html");
    assert.equal(shell.status, 200);
    assert.equal(shell.headers.get("cache-control"), "no-store");
    const html = await shell.text();
    for (const asset of ["app", "admin", "settings"]) {
      const url = html.match(new RegExp(`src="(br/${asset}\\.js\\?v=[^"]+)"`))?.[1];
      assert.match(url || "", /\?v=privacy1-\d+$/);
      const js = await request(`/${url}`);
      assert.equal(js.status, 200);
      assert.equal(js.headers.get("cache-control"), "no-store");
    }
    assert.equal((await request("/sw.js")).headers.get("cache-control"), "no-store");
  });

  await t.test("login and session projections expose only the current user and computed permissions", async () => {
    const anonymous = await request("/me");
    assert.equal(anonymous.status, 401);
    assert.equal((await anonymous.json()).user, undefined);
    for (const [account, expected] of [[owner, [true, false]], [tester, [false, true]], [member, [false, false]], [unverified, [false, false]]]) {
      const response = await request("/me", account);
      assert.equal(response.headers.get("cache-control"), "private, no-store");
      assert.deepEqual((await response.json()).user, account.user);
      assert.deepEqual([account.user.canAccessAdmin, account.user.canImportBandcampEmail], expected);
      assert.equal("isAdmin" in account.user || "passwordHash" in account.user, false);
      const accountEmails = JSON.stringify(account.user).match(/[\w.+%-]+@[\w.-]+\.[a-z]+/gi);
      assert.deepEqual(accountEmails, [account.user.email]);
    }
  });

  await t.test("a verified passkey returns the same permissions as password login", async () => {
    // Install a fixture authenticator key, then sign the server's real challenge
    // using the standard WebAuthn assertion format. No browser or provider needed.
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const { x, y } = publicKey.export({ format: "jwk" });
    const cose = isoCBOR.encode(new Map([[1, 2], [3, -7], [-1, 1],
      [-2, Buffer.from(x, "base64url")], [-3, Buffer.from(y, "base64url")]]));
    const id = randomBytes(32).toString("base64url");
    await client.query(`INSERT INTO passkeys (id,user_id,credential_id,public_key) VALUES ('passkey','tester',$1,$2)`,
      [id, Buffer.from(cose).toString("base64url")]);
    const { challenge, rpId } = await (await request("/auth/passkey/auth-options", {
      method: "POST", body: { emailOrUsername: "tester" },
    })).json();
    const hash = (value) => createHash("sha256").update(value).digest();
    const clientDataJSON = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge, origin: base }));
    const authenticatorData = Buffer.concat([hash(rpId), Buffer.from([0x01, 0, 0, 0, 1])]);
    const signature = sign("sha256", Buffer.concat([authenticatorData, hash(clientDataJSON)]), privateKey);
    const response = await request("/auth/passkey/verify", { method: "POST", body: {
      challenge, credential: { id, rawId: id, type: "public-key", clientExtensionResults: {}, response: {
        clientDataJSON: clientDataJSON.toString("base64url"),
        authenticatorData: authenticatorData.toString("base64url"),
        signature: signature.toString("base64url"),
      } },
    } });
    assert.equal(response.status, 200);
    const { user } = await response.json();
    assert.deepEqual(user, tester.user);
    assert.equal(user.canImportBandcampEmail, true);
    const cookie = response.headers.getSetCookie()[0].split(";")[0];
    assert.deepEqual((await (await request("/me", { cookie })).json()).user, tester.user);
  });

  await t.test("authenticated admin surfaces no account addresses while keeping ID and username operations", async () => {
    assert.equal((await request("/admin/users", tester)).status, 403);
    assert.equal((await request("/admin/users", member)).status, 403);
    for (const path of ["/admin/overview", "/admin/users", "/admin/users/member", "/admin/users?format=csv", "/admin/diagnostics"]) {
      const response = await request(path, owner);
      assert.equal(response.status, 200, path);
      const text = await response.text();
      assert.doesNotMatch(text, /@example\.test/i, path);
      if (path.includes("format=csv")) assert.doesNotMatch(text.split("\n")[0], /\bemail\b/i);
    }
    assert.equal((await (await request("/admin/users?q=member%40example.test", owner)).json()).users.length, 0);
    assert.equal((await (await request("/admin/users?q=member", owner)).json()).users[0].id, "member");
    assert.equal((await request("/admin/users/member", { ...owner, method: "PATCH", body: { subscriptionStatus: "beta" } })).status, 200);
    assert.equal((await (await request("/admin/users/member", owner)).json()).user.subscription_status, "beta");
  });

  await t.test("Bandcamp API gates by tester permission and omits receipt headers and provider diagnostics", async () => {
    const path = "/me/email-import/bandcamp";
    assert.equal((await request(path, owner)).status, 404);
    assert.equal((await request(path, member)).status, 404);
    assert.equal((await request(path, unverified)).status, 404);
    assert.equal((await request(`${path}/connect`, { ...unverified, method: "POST" })).status, 404);
    assert.equal((await request(`${path}/sync`, { ...member, method: "POST", body: {} })).status, 404);
    assert.equal((await request(path, { ...member, method: "DELETE" })).status, 404);
    const response = await request(path, tester);
    assert.equal(response.status, 200);
    const status = await response.json();
    assert.equal(status.username, testerEmail);
    assert.equal(status.recentImports[0].releaseTitle, "Fixture Release");
    assert.doesNotMatch(JSON.stringify(status), /different@example\.test/i);
    assert.equal("subject" in status.recentImports[0], false);
  });

  await t.test("manual digest requires an owner session and only returns delivery counts", async () => {
    const path = "/admin/digest";
    const trigger = { method: "POST", headers: { "x-admin-secret": digestSecret } };
    assert.equal((await request(path, { ...member, ...trigger })).status, 403);
    assert.equal((await request(path, { ...owner, method: "POST" })).status, 403);
    const response = await request(path, { ...owner, ...trigger });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, sent: 0, skipped: 4, failed: 0 });
  });

  await t.test("ignored legacy digest recipient does not appear in profile or preference payloads", async () => {
    const profile = await (await request("/me/profile", member)).json();
    assert.equal(profile.email, memberEmail);
    assert.deepEqual(profile.preferences.digest, { enabled: false, hour: 8 });
    const prefs = await (await request("/me/preferences", member)).json();
    assert.deepEqual(prefs.digest, { enabled: false, hour: 8 });
    const next = await (await request("/me/preferences", { ...member, method: "PATCH", body: { digest: { email: otherEmail, enabled: false, hour: 10 } } })).json();
    assert.deepEqual(next.preferences.digest, { enabled: false, hour: 10 });
    assert.deepEqual((await client.query("SELECT preferences FROM users WHERE id = 'member'")).rows[0].preferences.digest, { enabled: false, hour: 10 });
  });

  await t.test("changing account email refreshes the session projection immediately", async () => {
    const response = await request("/me/profile", { ...tester, method: "PATCH", body: { email: "updated@example.test" } });
    assert.equal(response.status, 200);
    const { user, emailChanged } = await response.json();
    assert.equal(emailChanged, true);
    assert.equal(user?.email, "updated@example.test");
    assert.equal(user.emailVerified, false);
    assert.equal(user.canImportBandcampEmail, false);
    assert.deepEqual((await (await request("/me", tester)).json()).user, user);
  });

  await t.test("profile import applies creation limits atomically without blocking links at capacity", { skip: !finitePlans }, async () => {
    await client.query("UPDATE users SET subscription_status='free' WHERE id='member'");
    for (const [kind, table, cap] of [["artist", "watchlist_artists", 10], ["label", "library_labels", 2]]) {
      await client.query(`INSERT INTO ${table} (id,user_id,name,normalized_name)
        SELECT $1::text || i,'member','Cap Fixture ' || i,'cap fixture ' || i FROM generate_series(1, $2::int) AS i`, [kind, cap - 1]);
      const entries = [
        { kind, name: "Last Slot One", url: `https://discogs.com/${kind}/7791` },
        { kind, name: "Last Slot Two", url: `https://discogs.com/${kind}/7792` },
      ];
      const attempts = await Promise.all(entries.map(body => importLink(body, member)));
      assert.deepEqual(attempts.map(r => r.status).sort(), [200, 403]);
      const winnerIndex = attempts.findIndex(r => r.status === 200);
      const winner = await attempts[winnerIndex].json();
      assert.equal(winner.status, "added");
      assert.deepEqual(await attempts[1 - winnerIndex].json(), { error: `${kind}_limit_reached` });
      assert.equal((await importSuccess(entries[winnerIndex], "duplicate", member)).id, winner.id);
      const linked = await importSuccess({ kind, name: "Cap Fixture 1", url: "https://at-capacity.bandcamp.com/" }, "linked", member);
      assert.equal(linked.id, `${kind}1`);
      assert.equal((await client.query(`SELECT count(*)::int AS count FROM ${table} WHERE user_id='member'`)).rows[0].count, cap);
    }
  });
  await t.test("confirmed follow keeps distinct Apple identities, literal names, and account-owned links", async () => {
    await client.query(`INSERT INTO users (id,email,username,display_name,password_hash,email_verified)
      VALUES ('follow-fixture','follow-fixture@example.test','follow-fixture','Follow Fixture',$1,true)`, [hash]);
    const account = await login('follow-fixture');
    const body = { kind: 'artist', name: '夜, Radio (2)', links: {
      apple_music: 'https://music.apple.com/de/artist/1234',
      musicbrainz: 'https://musicbrainz.org/artist/12345678-1234-1234-1234-123456789abc',
    } };
    const send = (payload, session = account) => request('/library/follow', { ...session, method:'POST', body:payload });
    assert.equal((await send(body, {})).status, 401);
    const responses = await Promise.all([send(body), send(body)]);
    assert.deepEqual(responses.map(r => r.status), [200, 200]);
    const results = await Promise.all(responses.map(r => r.json()));
    assert.deepEqual(results.map(r => r.status).sort(), ['added','duplicate']);
    assert.equal(results[0].id, results[1].id);
    const namesake = await (await send({ ...body, links:{apple_music:'https://music.apple.com/de/artist/3456'} })).json();
    assert.equal(namesake.status, 'added');
    assert.notEqual(namesake.id, results[0].id);
    const label = await (await send({ kind:'label', name:body.name, links:{} })).json();
    assert.equal(label.status, 'added');
    const fresh = await login('follow-fixture');
    const {artists} = await (await request('/library/artists', fresh)).json();
    assert.deepEqual(artists.find(a => a.id === results[0].id)?.matchedLinks, body.links);
    assert.equal(artists.find(a => a.id === namesake.id)?.name, body.name);
    const {labels} = await (await request('/library/labels', fresh)).json();
    assert.equal(labels.find(l => l.id === label.id)?.name, body.name);
    const other = await (await request('/library/artists', member)).json();
    assert.equal(other.artists.some(a => a.id === namesake.id), false);
    assert.equal((await send({ ...body, links:{apple_music:'https://music.apple.com/de/artist/999',musicbrainz:body.links.musicbrainz} })).status, 409);
    if (finitePlans) {
      const attempts = await Promise.all(['Cap Label 1','Cap Label 2'].map(name => send({name,kind:'label',links:{}})));
      assert.deepEqual(attempts.map(r => r.status).sort(), [200,403]);
      assert.equal((await (await send({kind:'label',name:body.name,links:{}})).json()).status, 'duplicate');
      assert.equal((await (await request('/library/labels', fresh)).json()).labels.length, 2);
    }
  });
  await t.test('exact lookup is read-only and name-only bulk sync requires the selected provider ID', async () => {
    await client.query(`INSERT INTO users (id,email,username,display_name,password_hash,email_verified)
      VALUES ('identity-fixture','identity-fixture@example.test','identity-fixture','Identity Fixture',$1,true)`, [hash]);
    const account = await login('identity-fixture', '192.0.2.41');
    const post = (path, body) => request(path, { ...account, method: 'POST', body });
    const read = async () => (await (await request('/library/artists', account)).json()).artists;
    const path = '/library/follow/search?' + new URLSearchParams({ q: 'Identity Fixture', kind: 'artist' });
    assert.equal((await request(path)).status, 401);
    const lookup = await (await request(path, account)).json();
    assert.deepEqual(lookup.sources, { discogs: 'ok', appleMusic: 'ok', musicbrainz: 'ok' });
    assert.deepEqual(lookup.results.find(row => row.mbid).links, {
      musicbrainz: 'https://musicbrainz.org/artist/44444444-4444-4444-8444-444444444444',
      discogs: 'https://www.discogs.com/artist/7481', apple_music: 'https://music.apple.com/gb/artist/7482',
    });
    for (let i = 0; i < 24; i++) {
      const cached = await request(path, account);
      assert.equal(cached.status, 200);
      assert.deepEqual(await cached.json(), lookup);
    }
    assert.deepEqual(await read(), []);
    const ingested = await (await post('/library/artists/ingest', { names: ['Identity Fixture'] })).json();
    const id = ingested.results[0].id;
    const manual = await (await post('/library/follow', { kind: 'artist', name: 'Deliberate Profile', links: { discogs: 'https://www.discogs.com/artist/8111' } })).json();
    assert.equal(manual.status, 'added');
    assert.equal((await post('/library/labels/ingest', { names: 'Identity Press' })).status, 200);
    const { labels } = await (await request('/library/labels', account)).json();
    assert.equal(labels[0].matchStatus, 'unmatched');
    assert.equal(labels[0].matchedLinks, null);
    assert.equal((await (await post('/library/artists/sync')).json()).total, 1);
    let rows = [];
    for (let i = 0; i < 50; i++) {
      rows = await read();
      if (rows.some(row => row.id === id && row.matchStatus === 'ambiguous')) break;
      await sleep(30);
    }
    const unresolved = rows.find(row => row.id === id);
    assert.deepEqual([unresolved.matchStatus, unresolved.matchedLinks, unresolved.lockedIdentity], ['ambiguous', null, false]);
    assert.deepEqual(unresolved.ambiguousCandidates.map(row => row.providerId), ['7481']);
    assert.equal((await post(`/library/artists/${id}/sync`)).status, 200);
    const releases = async () => (await (await request(`/library/artists/${id}/releases`, account)).json()).releases;
    assert.deepEqual(await releases(), []);
    assert.equal((await post(`/library/artists/${id}/resolve`, { candidateIndex: 0, provider: 'discogs', providerId: '7999' })).status, 404);
    assert.equal((await post(`/library/artists/${id}/resolve`, { candidateIndex: 0, provider: 'discogs', providerId: '7481' })).status, 200);
    const { artists } = await (await request('/library/artists', await login('identity-fixture', '192.0.2.41'))).json();
    const selected = artists.find(row => row.id === id);
    assert.deepEqual([selected.lockedIdentity, selected.matchedProviderId, selected.matchedLinks], [true, '7481', { discogs: 'https://www.discogs.com/artist/7481' }]);
    assert.deepEqual(artists.find(row => row.id === manual.id).matchedLinks, { discogs: 'https://www.discogs.com/artist/8111' });
    assert.equal((await post(`/library/artists/${id}/sync`)).status, 200);
    assert.deepEqual((await releases()).map(row => row.title), ['Verified Artist Release']);
    const linked = await (await post('/library/follow', { kind: 'artist', name: selected.name, links: lookup.results.find(row => row.mbid).links })).json();
    assert.deepEqual([linked.status, linked.id], ['linked', id]);
    assert.deepEqual((await read()).find(row => row.id === id).matchedLinks, {
      musicbrainz: 'https://musicbrainz.org/artist/44444444-4444-4444-8444-444444444444',
      discogs: 'https://www.discogs.com/artist/7481', apple_music: 'https://music.apple.com/gb/artist/7482',
    });
  });
  await t.test('selected Discogs profiles enrich without writing, and confirmation persists only edited links', async () => {
    await client.query(`INSERT INTO users (id,email,username,display_name,password_hash,email_verified)
      VALUES ('follow-review','follow-review@example.test','follow-review','Follow Review',$1,true)`, [hash]);
    const account = await login('follow-review', '192.0.2.42');
    const path = '/library/follow/enrich?kind=artist&id=1579';
    assert.equal((await request(path)).status, 401);
    assert.equal((await request('/library/follow/enrich?kind=artist&id=1579oops', account)).status, 400);
    const response = await request(path, { ...account, timeout:15_000 });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const { links } = await response.json();
    assert.deepEqual(links, { discogs:'https://www.discogs.com/artist/1579', musicbrainz:'https://musicbrainz.org/artist/2dea2870-5f17-42f7-ac32-d76ccde70dbd',
      bandcamp:'https://lukeslater.bandcamp.com/', apple_music:'https://music.apple.com/de/artist/32314650' });
    const label = await (await request('/library/follow/enrich?kind=label&id=60165', account)).json();
    assert.deepEqual(label.links, { discogs:'https://www.discogs.com/label/60165', bandcamp:'https://mote-evolver.bandcamp.com/' });
    assert.deepEqual((await (await request('/library/artists', account)).json()).artists, []);
    assert.deepEqual((await (await request('/library/labels', account)).json()).labels, []);
    const edit = { ...links, apple_music:'https://music.apple.com/gb/artist/luke-slater/32314650' };
    const save = () => request('/library/follow', { ...account, method:'POST', body:{kind:'artist',name:'Luke Slater',links:edit} });
    const saves = await Promise.all([save(), save()]);
    assert.deepEqual((await Promise.all(saves.map(r => r.json()))).map(r => r.status).sort(), ['added','duplicate']);
    const fresh = await login('follow-review', '192.0.2.42');
    const { artists } = await (await request('/library/artists', fresh)).json();
    assert.deepEqual(artists.map(row => [row.name,row.matchedLinks]), [['Luke Slater',{...links, apple_music:'https://music.apple.com/gb/artist/32314650'}]]);
    const savedLabel = await request('/library/follow', { ...account, method:'POST', body:{kind:'label',name:'Mote-Evolver',links:label.links} });
    assert.equal((await savedLabel.json()).status, 'added');
    const { labels } = await (await request('/library/labels', fresh)).json();
    assert.deepEqual(labels.map(row => [row.name,row.matchedLinks]), [['Mote-Evolver',{...label.links, bandcampManual:'true'}]]);
    await assert.rejects(access(join(dir,'bandcamp-attempts')), { code:'ENOENT' });
  });
  await t.test('scoped history is authenticated and read-only for a non-followed label', async () => {
    const path = '/library/history?' + new URLSearchParams({ name:'Never followed', kind:'label', source:'discogs', link:'https://www.discogs.com/label/4401', page:'2' });
    assert.equal((await request(path)).status,401);
    const { labels: before } = await (await request('/library/labels', owner)).json();
    const response = await request(path, owner);
    assert.equal(response.status,200);
    const { releases, nextPage } = await response.json();
    assert.deepEqual(releases.map(r => r.title), ['Scoped Label Pressing']);
    assert.equal(nextPage, null);
    const playback = '/library/history/playback?type=release&id=4410';
    assert.equal((await request(playback)).status,401);
    assert.equal((await request(playback.replace('4410', '04410'), owner)).status,400);
    const matched = await request(playback, owner);
    assert.equal(matched.status,200);
    assert.equal(matched.headers.get('cache-control'),'no-store');
    assert.deepEqual(await matched.json(), {status:'matched',title:'Scoped Label Pressing - Single',artist:'Fixture Artist',appleMusicUrl:'https://music.apple.com/de/album/9090'});
    assert.deepEqual((await (await request('/library/labels', owner)).json()).labels, before);
  });
  await t.test('catalogue sync points to missing profiles and uses a legacy Discogs label ID', async () => {
    await client.query(`INSERT INTO watchlist_artists (id,user_id,name,normalized_name,locked_identity,matched_provider,matched_links)
      VALUES ('locked-catalogue','owner','Locked Catalogue','locked catalogue',true,'bandcamp','{"bandcamp":"https://fixture-catalogue.bandcamp.com"}');
      INSERT INTO library_labels (id,user_id,name,normalized_name,matched_provider,matched_provider_id)
      VALUES ('legacy-catalogue','owner','Legacy Catalogue','legacy catalogue','discogs',null),
             ('discogs-catalogue','owner','Discogs Catalogue','discogs catalogue','discogs','4401');`);
    const get = async path => (await request(path, owner)).json();
    const post = path => request(path, { ...owner, method: 'POST' });
    const artist = (await get('/library/artists')).artists.find(r => r.id === 'locked-catalogue');
    assert.match(artist.syncIssue, /Bandcamp.*MusicBrainz/);
    const labels = (await get('/library/labels')).labels;
    assert.match(labels.find(r => r.id === 'legacy-catalogue').syncIssue, /MusicBrainz or Discogs/);
    assert.equal(labels.find(r => r.id === 'discogs-catalogue').syncIssue, null);
    assert.equal((await post('/library/artists/locked-catalogue/sync')).status, 422);
    assert.equal((await post('/library/labels/legacy-catalogue/sync?count=5')).status, 422);
    assert.equal((await post('/library/labels/discogs-catalogue/sync?count=5')).status, 200);
    assert.deepEqual((await get('/library/labels/discogs-catalogue/releases')).releases.map(r => [r.title, r.artistName]), [['Scoped Label Pressing','Fixture Artist']]);
    await post('/library/releases/sync');
    let progress;
    for (let i = 0; i < 160; i++) {
      progress = await get('/library/releases/sync/progress');
      if (progress.phase === 'done') break;
      await sleep(50);
    }
    assert.equal(progress.phase, 'done');
    assert.ok(progress.issues.some(r => r.id === 'locked-catalogue' && r.kind === 'artist'));
    assert.ok(progress.issues.some(r => r.id === 'legacy-catalogue' && r.kind === 'label'));
    const patch = await request('/library/artists/locked-catalogue', { ...owner, method:'PATCH', body:{ matchedLinks:{
      musicbrainz:'https://musicbrainz.org/artist/11111111-1111-4111-8111-111111111111', discogs:'https://www.discogs.com/artist/4466',
    } } });
    assert.equal(patch.status, 200);
    assert.equal((await get('/library/artists')).artists.find(r => r.id === 'locked-catalogue').syncIssue, null);
    assert.equal((await post('/library/artists/locked-catalogue/sync')).status, 200);
    const artistRows = (await get('/library/artists/locked-catalogue/releases')).releases;
    assert.equal(artistRows.length, 3);
    const enriched = artistRows.find(r => r.deepLinks.discogs);
    assert.match(enriched.deepLinks.musicbrainz, /aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa$/);
    assert.equal(enriched.coverUrl, 'https://i.discogs.com/fixture.jpg');
    assert.equal((await get('/library/artists/locked-catalogue')).matchedLinks.bandcamp, 'https://fixture-catalogue.bandcamp.com');
    await client.query(`INSERT INTO releases (id,user_id,artist_id,artist_name,title,release_date,source,deep_links)
      VALUES ('old-track-credit','owner','locked-catalogue','Various Artists','Fixture Track-Only Compilation',$1,'musicbrainz',$2)`,
      [new Date().toISOString().slice(0,10), { musicbrainz:'https://musicbrainz.org/release/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' }]);
    assert.equal((await post('/library/artists/locked-catalogue/sync')).status, 200);
    assert.equal((await client.query("SELECT artist_id FROM releases WHERE id='old-track-credit'")).rows[0].artist_id, null);
    await assert.rejects(access(join(dir,'bandcamp-attempts')), { code:'ENOENT' });
  });
  if (catalogueBrowser) await t.test('Chromium repairs a label profile and opens fixture-only demo history', async () => {
    const { chromium } = await import('playwright');
    const { expect } = await import('@playwright/test');
    const browser = await chromium.launch({ args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
    try {
      const context = await browser.newContext({ baseURL: base, serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
      await context.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
      const split = owner.cookie.indexOf('=');
      await context.addCookies([{ name: owner.cookie.slice(0, split), value: owner.cookie.slice(split + 1), url: base }]);
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto('/app.html#releases');
      await page.locator('[data-rel-tab=labels]').click();
      await page.locator('.lbl-card[data-label-id=legacy-catalogue] .lbl-art').click();
      const denied = page.waitForResponse(response => response.url().includes('/library/labels/legacy-catalogue/sync?') && response.status() === 422);
      await page.locator('#lblFetchMore').click();
      await denied;
      await expect(page.locator('#lblFetchMoreWrap [role=status]')).toContainText('Save a MusicBrainz or Discogs label profile');
      await page.locator('#relSyncBtn').click();
      const bulk = page.getByRole('region', { name:'Catalogue sync results' });
      await expect(bulk).toContainText('Legacy Catalogue', { timeout: 15_000 });
      await bulk.locator('li').filter({ hasText:'Legacy Catalogue' }).getByRole('button', { name:'Edit profile links' }).click();
      const field = page.getByRole('textbox', { name:'MusicBrainz label URL' });
      const mbid = '22222222-2222-4222-8222-222222222222';
      const profile = `https://musicbrainz.org/label/${mbid}`;
      await expect(field).toBeFocused();
      await field.fill(profile);
      await page.getByRole('button', { name:'Save links' }).click();
      await expect(page.getByText('Label links saved', { exact:true })).toBeVisible();
      const saved = (await (await request('/library/labels', owner)).json()).labels.find(r => r.id === 'legacy-catalogue');
      assert.equal(saved.matchedLinks.musicbrainz, profile);
      assert.equal(saved.syncIssue, null);
      await page.locator('.lib-row[data-id=legacy-catalogue] .lib-history-link').click();
      await expect(page.locator('[data-source=musicbrainz]')).toContainText('Selected Catalog');
      await page.locator('[data-history-follow]').click();
      await expect(field).toHaveValue(profile);
      await page.goto('/app.html#releases');
      await page.locator('[data-rel-tab=labels]').click();
      await page.locator('.lbl-card[data-label-id=legacy-catalogue] .lbl-art').click();
      await page.locator('#lblFetchMore').click();
      await expect(page.locator('#labelsGrid')).toContainText('Selected Catalog');

      await page.route('**/intelligence/history?kind=artist&mbid=*', async route => {
        const response = await route.fetch();
        await route.fulfill({ response, json: { ...await response.json(), partial: true } });
      });
      await page.goto('/app.html#history?kind=artist&name=Locked+Catalogue&id=locked-catalogue');
      const history = page.locator('[data-source=musicbrainz]');
      await expect(history).toContainText('This source returned an incomplete catalogue');
      await expect(history.getByRole('heading', { name:'Upcoming' })).toBeVisible();
      await expect(history.getByRole('article').filter({ hasText:'Fixture Track-Only Compilation' })).toContainText('Track credit only');
      await expect(history.getByRole('article').filter({ hasText:'Fixture Track-Only Compilation' })).toContainText('Various Artists');

      const demoCalls = [];
      page.on('request', req => { if (/^\/(me|library|intelligence|auth)(\/|$)/.test(new URL(req.url()).pathname)) demoCalls.push(req.url()); });
      await page.goto('/app.html?demo=1#releases');
      const link = page.locator('.rel-card[data-id=demo-release-fm-042] a[href^="#history?"]').first();
      await link.click();
      await expect(page.locator('[data-history-status]')).toHaveText('Demo catalogue');
      await expect(page.locator('[data-history-catalogues]')).toContainText('Pressure Lines');
      await page.reload();
      await expect(page.locator('[data-history-catalogues]')).toContainText('Tidal Switch');
      await page.getByRole('searchbox', { name:'Filter releases' }).fill('missing demo title');
      await expect(page.locator('[data-history-catalogues]')).toHaveText('No demo releases match this view.');
      assert.deepEqual(demoCalls, []);
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  });
  if (browserGate) await t.test('focused browser journeys on the isolated app', async () => {
    const print = output => { if (output) process.stdout.write(output); };
    try {
      const { stdout, stderr } = await promisify(execFile)(process.execPath, [
        'node_modules/@playwright/test/cli.js', 'test', '--workers=3', '--reporter=line', '--output', join(dir, 'browser'),
        'tests/e2e/library.spec.ts', 'tests/e2e/player-dock.spec.ts', 'tests/e2e/link-import.spec.ts', 'tests/e2e/tracklist-import.spec.ts',
      ], { cwd: new URL('../', import.meta.url), env: { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: dir, BANDRAVEN_E2E_URL: base }, timeout: 100_000 });
      print(stdout); print(stderr);
    } catch (error) { print(error.stdout); print(error.stderr); throw error; }
  });

  await t.test("historical feed checkpoints partial provider pages, dedupes artist and label, and rewinds for a new follow", async () => {
    await client.query(`INSERT INTO users (id,email,username,display_name,password_hash,email_verified)
      VALUES ('history','history@example.test','history','History Fixture',$1,true)`, [hash]);
    const account = await login("history", "192.0.2.83");
    const path = "/library/releases/previous";
    const get = async () => {
      const r = await request(path, account);
      assert.equal(r.status, 200);
      return r.json();
    };
    const post = (body) => request(path, { ...account, method:"POST", body, timeout:25_000 });
    assert.equal((await request(path)).status, 401);
    assert.equal((await request(path, {method:"POST",body:{}})).status, 401);
    const follow = (kind, name, url) => request('/library/import-link', { ...account, method:'POST', body:{kind,name,url} });
    assert.equal((await follow('artist','Backfill Act','https://www.discogs.com/artist/88401')).status,200);
    assert.equal((await follow('label','Backfill Press','https://www.discogs.com/label/88402')).status,200);
    await client.query(`INSERT INTO watchlist_artists (id,user_id,name,normalized_name,discogs_id)
      VALUES ('history-unverified','history','Unverified','unverified',88499)`);
    const first = await get();
    await client.query('SELECT pg_advisory_lock(29310913, 1)');
    try { assert.equal((await post(first)).status,409); }
    finally { await client.query('SELECT pg_advisory_unlock(29310913, 1)'); }
    assert.match(first.since,/^\d{4}-\d{2}-\d{2}$/);
    assert.ok(first.since < first.until);
    const outside = new Date(Date.parse(first.until) + 86_400_000).toISOString().slice(0,10);
    const fixture = join(dir,"previous-releases.json");
    await writeFile(fixture,JSON.stringify({...first,outside}));
    const r = await post(first);
    assert.equal(r.status,200);
    const partial = await r.json();
    assert.equal(partial.partial,true);
    assert.equal(partial.added,1);
    assert.equal(partial.unlinked,1);
    assert.deepEqual(partial.next,first);
    assert.deepEqual(await get(),first);
    const jobs = await client.query(`SELECT target,cursor FROM release_backfill_jobs WHERE user_id = 'history' AND until_day = $1 ORDER BY target`,[first.until]);
    assert.deepEqual(jobs.rows.map(row => [JSON.parse(row.target)[0],row.cursor]),[['artist',null],['label',{page:2,entry:0}]]);
    await writeFile(fixture,JSON.stringify({...first,outside,recovered:true}));
    const complete = await (await post(first)).json();
    assert.equal(complete.partial,false);
    assert.equal(complete.added,1);
    assert.equal(new Date(Date.parse(complete.next.until) + 86_400_000).toISOString().slice(0,10),first.since);
    assert.deepEqual(await get(),complete.next);
    const replay = await (await post(first)).json();
    assert.equal(replay.added,0);
    assert.deepEqual(replay.next,complete.next);
    const fresh = await login('history', '192.0.2.83');
    const feed = await (await request('/library/releases?months=1',fresh)).json();
    assert.deepEqual(feed.releases.map(r => [r.title,r.isNew,r.deepLinks.discogs]),[
      ['Label only',false,'https://www.discogs.com/release/88421'],['Shared edition',false,'https://www.discogs.com/release/88420']]);
    assert.deepEqual((await (await request('/library/releases',tester)).json()).releases,[]);
    assert.equal((await follow('artist','Another Backfill Act','https://www.discogs.com/artist/88403')).status,200);
    assert.deepEqual(await get(),first);
    const rewound = await (await post(first)).json();
    assert.equal(rewound.partial,false);
    assert.equal(rewound.added,1);
    assert.deepEqual(await get(),complete.next);

    await client.query(`INSERT INTO releases (id,user_id,artist_name,title,source,release_date)
      SELECT 'page-' || n, 'history', 'Fixture', 'Fixture', 'musicbrainz', $1 FROM generate_series(1,205) n`,[first.since]);
    await client.query(`INSERT INTO release_backfill_membership (release_id,target)
      SELECT 'page-' || n, $1 FROM generate_series(1,205) n`,[jobs.rows[0].target]);
    await client.query(`INSERT INTO releases (id,user_id,artist_id,artist_name,title,source,release_date)
      SELECT 'ordinary-' || n, 'history', 'history-unverified', 'Fixture', 'Fixture', 'musicbrainz', CURRENT_DATE::text FROM generate_series(1,30) n`);
    const ids = new Set();
    let cursor = null, pages = 0;
    do {
      const { releases, nextCursor } = await (await request('/library/releases?months=1' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''),fresh)).json();
      for (const row of releases) { assert.ok(!ids.has(row.id)); ids.add(row.id); }
      cursor = nextCursor;
      assert.ok(++pages < 12);
    } while (cursor);
    assert.equal(ids.size,208 + (finitePlans ? 25 : 30));
    assert.ok(pages > 1);
    assert.equal((await request('/me/data', { ...fresh, method:'DELETE' })).status,200);
    assert.deepEqual(await get(),first);
    assert.equal((await client.query("SELECT 1 FROM release_backfill WHERE user_id = 'history'")).rowCount,0);
  });
});
