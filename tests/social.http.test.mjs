/* global fetch, AbortSignal, URL */
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import bcrypt from 'bcrypt';
import pg from 'pg';

const bin = process.env.BANDRAVEN_TEST_PG_BIN;
const publicHost = process.env.BANDRAVEN_TEST_PUBLIC_HOST === '1' ? 'bandraven.fixture.invalid' : undefined;

test('Friends and artist sharing: compiled app, disposable Postgres', { skip: !bin, timeout: 150_000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'brs.'));
  const data = join(dir, 'data');
  const socket = join(dir, '.s.PGSQL.5432');
  const pgCmd = (tool, args) => execFileSync(join(bin, tool), args, {
    env: { PATH: process.env.PATH, LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH, LC_ALL: 'C' },
    stdio: 'pipe', timeout: 15_000,
  });
  let started, app, client;
  t.after(async () => {
    try {
      if (app && app.exitCode === null && app.signalCode === null) { app.kill(); await once(app, 'exit'); }
      if (client) await client.end();
      if (started) pgCmd('pg_ctl', ['-D', data, '-m', 'immediate', '-w', 'stop']);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
  pgCmd('initdb', ['-D', data, '-U', 'fixture', '-A', 'trust', '--no-locale', '--encoding=UTF8', '--no-sync']);
  pgCmd('pg_ctl', ['-D', data, '-l', join(dir, 'pg.log'), '-o', `-h '' -k '${dir}'`, '-w', 'start']);
  started = true;
  const listener = createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const { port } = listener.address();
  await new Promise(resolve => listener.close(resolve));
  const base = `http://127.0.0.1:${port}`;
  const linkOrigin = publicHost ? `https://${publicHost}` : base;
  const proxyHeaders = publicHost ? { origin: linkOrigin, 'x-forwarded-host': 'not-the-app.invalid', 'x-forwarded-proto': 'http' } : {};
  const guard = join(dir, 'guard.cjs');
  await writeFile(guard, `
    const net = require('node:net');
    globalThis.fetch = async () => { throw Error('Fixture blocks provider fetch'); };
    const connect = net.Socket.prototype.connect;
    net.Socket.prototype.connect = function (...args) {
      const opts = Array.isArray(args[0]) ? args[0][0] : args[0];
      if (opts !== ${JSON.stringify(socket)} && opts?.path !== ${JSON.stringify(socket)}) throw Error('Fixture blocks external sockets');
      return connect.apply(this, args);
    };
    const listen = net.Server.prototype.listen;
    net.Server.prototype.listen = function (port, _host, callback) {
      return listen.call(this, port, '127.0.0.1', callback);
    };
  `);
  app = spawn(process.execPath, ['--require', guard, 'dist/index.js'], {
    cwd: new URL('../', import.meta.url),
    env: { PATH: process.env.PATH, NODE_ENV: 'test', PORT: String(port),
      ...(publicHost && { PUBLIC_HOST: publicHost }),
      DOTENV_CONFIG_PATH: join(dir, 'none.env'),
      DATABASE_URL: `postgresql://fixture@localhost/postgres?host=${encodeURIComponent(dir)}` }, stdio: 'pipe',
  });
  let logs = '';
  for (const stream of [app.stdout, app.stderr]) stream.on('data', data => { logs = (logs + data).slice(-6000); });
  let ready;
  for (let i = 0; i < 80 && app.exitCode === null; i++) {
    ready = await fetch(`${base}/ready`, { signal: AbortSignal.timeout(1000) }).catch(() => null);
    if (ready?.ok) break;
    await sleep(100);
  }
  assert.equal(ready?.status, 200, logs);
  client = new pg.Client({ host: dir, user: 'fixture', database: 'postgres' });
  await client.connect();
  const password = 'fixture-password-only';
  const hash = await bcrypt.hash(password, 4);
  for (const id of ['amber', 'blue', 'third']) {
    await client.query(`INSERT INTO users (id,email,username,display_name,password_hash,email_verified,preferences)
      VALUES ($1,$2,$1::text,$3,$4,true,'{"autosync":false}')`, [id, `${id}@example.test`, `Private ${id}`, hash]);
  }
  function request(path, cookie, body, options = {}) {
    return fetch(base + path, { method: body === undefined ? 'GET' : 'POST', signal: AbortSignal.timeout(5000), ...options,
      headers: { ...(cookie && { cookie }), ...(body !== undefined && { 'content-type': 'application/json' }), ...options.headers },
      body: body === undefined ? undefined : JSON.stringify(body) });
  }
  async function login(id) {
    const r = await request('/auth/login', null, { emailOrUsername: id, password });
    assert.equal(r.status, 200);
    return r.headers.getSetCookie()[0].split(';')[0];
  }
  const [a, b, x] = await Promise.all(['amber', 'blue', 'third'].map(login));
  async function social(path, cookie, body, status = 200, options) {
    const r = await request('/api/social' + path, cookie, body, options);
    assert.equal(r.status, status, `${path}: ${await r.clone().text()}\n${logs}`);
    assert.match(r.headers.get('cache-control'), /no-store/);
    return r.json();
  }
  await social('/friends', null, undefined, 401);
  assert.deepEqual((await social('/friends', a)).settings, { following: false, listening: false });
  const expired = await social('/invites', a, {});
  await client.query("UPDATE social_invites SET expires_at=now()-INTERVAL '1 second' WHERE user_id='amber'");
  await social('/requests', x, { code: expired.code }, 404);
  const { code,url: inviteUrl } = await social('/invites', a, {}, 200, { headers: proxyHeaders });
  assert.equal(inviteUrl,`${linkOrigin}/app.html#friend=${code}`);
  const { id } = await social('/requests', b, { code });
  const { connections: incoming } = await social('/friends', a);
  assert.deepEqual(incoming,[{ id, state: 'incoming', name: (await social('/friends',b)).alias }]);
  assert.match(incoming[0].name,/^Friend [a-f0-9]+$/);
  await social(`/friends/${id}/accept`, x, {}, 404);
  await social(`/friends/${id}/accept`, b, {}, 404);
  await social(`/friends/${id}/activity`, b, undefined, 404);
  await social(`/friends/${id}/accept`, a, {});
  assert.equal((await social('/friends', b)).connections[0].state, 'accepted');
  assert.deepEqual((await social('/friends', x)).connections, []);
  await social(`/friends/${id}/activity`, x, undefined, 404);
  await social('/requests', x, { code }, 404);
  const { code: next } = await social('/invites', a, {});
  await social('/requests', a, { code: next }, 404);
  await Promise.all([social('/requests', b, { code: next }, 409), social('/requests', b, { code: next }, 409)]);
  const attempts = await Promise.all([request('/api/social/requests', x, { code: next }),request('/api/social/requests', x, { code: next })]);
  assert.deepEqual(attempts.map(r => r.status).sort(),[200,404]);
  const { id: pending } = await attempts.find(r => r.ok).json();
  await social(`/friends/${pending}/decline`, a, {});
  assert.deepEqual((await social('/friends', x)).connections, []);

  const providerLink = 'https://www.discogs.com/artist/7351-Night-Sea?secret=private#hidden';
  const artist = { name: 'Night Sea', identity: { provider: 'discogs', id: '7351', url: 'https://www.discogs.com/artist/7351' } };
  await client.query(`INSERT INTO watchlist_artists (id,user_id,name,normalized_name,matched_name,matched_provider,matched_provider_id,matched_links,locked_identity)
    VALUES ('artist','amber','Private Library Nickname','private library nickname','Night Sea (2)','discogs','7351',$1,true)`, [{ discogs: providerLink, private: 'example.test' }]);
  await client.query(`INSERT INTO releases (id,user_id,artist_id,artist_name,title,release_date,tracks,deep_links)
    VALUES ('release','amber','artist','Night Sea','Fixture EP',$1,$2,$3)`, [new Date().toISOString().slice(0,10),
    JSON.stringify([{ n: 1, name: 'Fixture Track', previewUrl: 'https://preview.invalid/arbitrary.mp3' }]),
    { apple_music: 'https://music.apple.com/de/album/fixture-ep/123456789' }]);
  const activity = `/friends/${id}/activity`;
  assert.deepEqual(Object.values(await social(activity, b)).slice(1), [null,null]);
  await social('/settings', a, { following: true }, 403, { headers: { origin: 'https://unrelated.invalid' } });
  await social('/settings', a, { following: true });
  assert.deepEqual((await social(activity, b)).following, ['Private Library Nickname']);
  assert.equal((await social(activity, b)).listening, null);
  await social('/settings', a, { listening: true });
  assert.deepEqual((await social(activity, b)).listening, []);
  async function grant(cookie) { return (await (await request('/me',cookie)).json()).user.listeningConsent; }
  const consent = await grant(a);
  assert.match(consent, /^[0-9a-f-]{36}$/);
  assert.equal(await grant(b), null);
  const listen = { consent, release: 'release' };
  await social('/listening-shares', a, { ...listen,previewUrl: 'https://preview.invalid/arbitrary.mp3' }, 400);
  await social('/listening', a, { ...listen, event: consent, track: 1 }, 404);
  await social('/listening/consent', a, undefined, 404);
  await social('/listening-shares', b, listen, 403);
  await social('/settings', x, { listening: true });
  await social('/listening-shares', x, { ...listen,consent: await grant(x) }, 404);
  await social('/listening-shares', a, { ...listen,release: 'unknown' }, 404);
  await social('/listening-shares', a, listen);
  await social('/listening-shares', a, listen);
  const { listening } = await social(activity, b);
  assert.deepEqual(listening.map(item => ({ ...item,sharedAt: null })), [{ artist: 'Night Sea', release: 'Fixture EP', kind: 'user-shared', sharedAt: null }]);
  assert.ok(Date.parse(listening[0].sharedAt));
  await social('/settings', a, { listening: false });
  assert.equal((await social(activity, b)).listening, null);
  assert.equal(await grant(a),null);
  assert.deepEqual((await social(activity, b)).following, ['Private Library Nickname']);
  await social('/settings', a, { listening: true });
  await social('/listening-shares', a, listen, 403);
  assert.deepEqual((await social(activity, b)).listening, []);
  await social('/settings', a, { following: false });
  assert.equal((await social(activity, b)).following, null);
  await social('/settings', a, { listening: false });

  await social('/shares', x, { artistId: 'artist' }, 404);
  await social('/shares', x, { artistId: 'artist', friendship: id }, 404);
  const { id: direct } = await social('/shares', a, { artistId: 'artist', friendship: id });
  assert.deepEqual((await social('/friends', b)).inbox, [{ id: direct,artist }]);
  assert.deepEqual((await social('/friends', x)).inbox, []);
  await social(`/shares/${direct}/follow`, x, {}, 404);
  await social(`/shares/${direct}/follow`, a, {}, 404);
  await social(`/shares/${direct}/follow`, b, undefined, 404);
  assert.deepEqual((await client.query("SELECT id FROM watchlist_artists WHERE user_id='blue'")).rows, []);
  const share = await social('/shares', a, { artistId: 'artist' }, 200, { headers: proxyHeaders });
  assert.equal(share.url, `${linkOrigin}/share/artist#${share.code}`);
  const options = { headers: { 'x-br-share': share.code } };
  assert.deepEqual(await social('/preview', null, undefined, 200, options), { artist });
  assert.equal((await request(new URL(share.url).pathname)).status, 200);
  await social('/follow', null, {}, 401, options);
  await social('/preview', null, undefined, 404, { headers: { 'x-br-share': share.code + 'a' } });
  const qr = await request('/api/social/qr', a, undefined, options);
  assert.equal(qr.headers.get('content-type'), 'image/png');
  if (publicHost) {
    const { decodeFixtureQr } = await import('./fixtures/socialBrowser.mjs');
    assert.equal(decodeFixtureQr(Buffer.from(await qr.arrayBuffer())),share.url);
    await social('/invites', a, {}, 403, { headers: { origin: 'https://not-the-app.invalid' } });
  }

  // Previewing a same-name link is not permission to change the existing row.
  await client.query("INSERT INTO watchlist_artists (id,user_id,name,normalized_name) VALUES ('namesake','third','Night Sea','night sea')");
  const confirm = await social('/follow', x, {}, 200, options);
  assert.deepEqual(confirm,{ status: 'confirmation_required',entry: { id: 'namesake',name: 'Night Sea' } });
  const unlinked = () => client.query("SELECT matched_provider_id FROM watchlist_artists WHERE id='namesake'");
  assert.equal((await unlinked()).rows[0].matched_provider_id,null);
  const transient = await social('/shares', a, { artistId: 'artist' });
  const transientOptions = { headers: { 'x-br-share': transient.code } };
  assert.deepEqual(await social('/follow', x, {}, 200, transientOptions),confirm);
  await social(`/shares/${transient.id}/revoke`, a, {});
  await social('/follow', x, { linkExisting: confirm.entry }, 404, transientOptions);
  assert.equal((await unlinked()).rows[0].matched_provider_id,null);
  await social('/follow', b, { linkExisting: confirm.entry }, 409, options);
  await client.query("UPDATE watchlist_artists SET name='Changed since confirmation' WHERE id='namesake'");
  await social('/follow', x, { linkExisting: confirm.entry }, 409, options);
  await client.query("UPDATE watchlist_artists SET name='Night Sea' WHERE id='namesake'");
  assert.equal((await social('/follow', x, { linkExisting: confirm.entry }, 200, options)).status,'linked');
  assert.equal((await unlinked()).rows[0].matched_provider_id,'7351');

  if (process.env.BANDRAVEN_TEST_BROWSER === '1') {
    const { browserFlow } = await import('./fixtures/socialBrowser.mjs');
    await browserFlow({ base, a, b, x, client, artist, social, password });
  } else {
    const outcomes = await Promise.all([
      social(`/shares/${direct}/follow`, b, {}), social('/follow', b, {}, 200, options),
    ]);
    assert.deepEqual(outcomes.map(outcome => outcome.status).sort(), ['added','duplicate']);
  }
  const followed = await (await request('/library/artists', await login('blue'))).json();
  assert.deepEqual(followed.artists.map(row => [row.name,row.matchedProviderId,row.matchedLinks]), [['Night Sea','7351',{ discogs: artist.identity.url }]]);
  await social(`/shares/${share.id}/revoke`, x, {}, 404);
  await social(`/shares/${share.id}/revoke`, a, {});
  await social('/preview', null, undefined, 404, options);
  await social('/follow', b, {}, 404, options);
  assert.equal((await request('/api/social/qr', a, undefined, options)).status, 404);
  const mbid = 'a135d70e-9e90-467d-8a38-1954446447a7';
  const otherMbid = 'b135d70e-9e90-467d-8a38-1954446447a7';
  const mbUrl = `https://musicbrainz.org/artist/${mbid}`;
  await client.query(`INSERT INTO watchlist_artists (id,user_id,name,normalized_name,matched_provider,matched_provider_id,matched_links,locked_identity)
    VALUES ('mb','amber','Fixture MB','fixture mb','musicbrainz',$1,$2,true),
    ('mb-conflict','amber','Wrong MB','wrong mb','musicbrainz',$3,$2,true),
    ('mb-namesake','blue','Fixture MB','fixture mb','musicbrainz',$3,$4,true)`,
  [mbid,{ musicbrainz: `https://www.musicbrainz.org/artist/${mbid.toUpperCase()}/?private=1` },otherMbid,
    { musicbrainz: `https://musicbrainz.org/artist/${otherMbid}` }]);
  await social('/shares', a, { artistId: 'mb-conflict' }, 409);
  const mb = await social('/shares', a, { artistId: 'mb' });
  const mbOptions = { headers: { 'x-br-share': mb.code } };
  assert.deepEqual((await social('/preview', null, undefined, 200, mbOptions)).artist.identity, { provider: 'musicbrainz',id: mbid,url: mbUrl });
  await social('/follow', b, {}, 409, mbOptions);
  assert.equal((await client.query("SELECT matched_provider_id FROM watchlist_artists WHERE id='mb-namesake'")).rows[0].matched_provider_id,otherMbid);
  assert.equal((await social('/follow', x, {}, 200, mbOptions)).status,'added');
  const mbSaved = await client.query("SELECT matched_provider_id,matched_links FROM watchlist_artists WHERE user_id='third' AND matched_provider='musicbrainz'");
  assert.deepEqual(mbSaved.rows,[{ matched_provider_id: mbid,matched_links: { musicbrainz: mbUrl } }]);
  await client.query("UPDATE watchlist_artists SET name='Renamed MB' WHERE user_id='third' AND matched_provider='musicbrainz'");
  assert.equal((await social('/follow', x, {}, 200, mbOptions)).status,'duplicate');
  await client.query("UPDATE watchlist_artists SET matched_provider_id=$1 WHERE user_id='third' AND matched_provider='musicbrainz'",[otherMbid]);
  await social('/follow', x, {}, 409, mbOptions);
  await client.query("UPDATE watchlist_artists SET matched_links=$1,matched_provider_id=NULL WHERE id='mb-conflict'",
    [{ musicbrainz: `https://musicbrainz.org/label/${mbid}` }]);
  await social('/shares', a, { artistId: 'mb-conflict' }, 409);
  await client.query(`INSERT INTO watchlist_artists (id,user_id,name,normalized_name,matched_provider,matched_provider_id,matched_links,locked_identity)
    VALUES ('bc','amber','Fixture Orbit','fixture orbit','bandcamp','8143',$1,true),('am','amber','Fixture Aurora','fixture aurora','apple_music','9314',$2,true)`,
  [{ bandcamp: 'https://fixtureorbit.bandcamp.com/music?private=1' }, { apple_music: 'https://music.apple.com/de/artist/fixture-aurora/9314?private=1' }]);
  for (const [artistId, provider, providerId, url] of [
    ['bc','bandcamp','8143','https://fixtureorbit.bandcamp.com/'], ['am','apple_music','9314','https://music.apple.com/artist/9314'],
  ]) {
    const link = await social('/shares', a, { artistId });
    const headers = { 'x-br-share': link.code };
    assert.deepEqual((await social('/preview', null, undefined, 200, { headers })).artist.identity, { provider,id: providerId,url });
    await social('/follow', x, {}, 200, { headers });
    assert.equal((await client.query('SELECT matched_provider_id FROM watchlist_artists WHERE user_id=$1 AND matched_provider=$2',['third',provider])).rows[0].matched_provider_id,providerId);
    await client.query("UPDATE social_shares SET expires_at=now()-INTERVAL '1 second' WHERE id=$1",[link.id]);
    await social('/preview', null, undefined, 404, { headers });
  }
  await social(`/friends/${id}/remove`, b, {});
  await social(activity, b, undefined, 404);
  await social(`/shares/${direct}/follow`, b, {}, 404);
  assert.deepEqual((await social('/friends', b)).inbox, []);
  const wipeInvite = await social('/invites', x, {});
  const { id: wipedEdge } = await social('/requests', a, { code: wipeInvite.code });
  await social(`/friends/${wipedEdge}/accept`, x, {});
  const activeInvite = await social('/invites', x, {});
  const incomingWipe = await social('/shares', a, { artistId: 'artist',friendship: wipedEdge });
  const publicWipe = await social('/shares', x, { artistId: 'namesake' });
  assert.equal((await request('/me/data',x,undefined,{ method: 'DELETE' })).status,200);
  assert.ok((await (await request('/me',x)).json()).user);
  const wiped = await social('/friends', x);
  assert.deepEqual([wiped.alias,wiped.settings,wiped.connections,wiped.inbox,wiped.links], [null,{ following:false,listening:false },[],[],[]]);
  assert.deepEqual((await social('/friends', a)).connections, []);
  await social('/requests', b, { code: activeInvite.code }, 404);
  await social(`/shares/${incomingWipe.id}/follow`, x, {}, 404);
  await social('/preview', null, undefined, 404, { headers: { 'x-br-share': publicWipe.code } });
  if (process.env.BANDRAVEN_TEST_MERGED_E2E === '1') {
    await t.test('existing browser specs against the same disposable app', () => {
      const output = execFileSync(process.execPath, ['node_modules/@playwright/test/cli.js', 'test', '--config', 'tests/e2e/disposable.config.ts', '--reporter', 'line'], {
        cwd: new URL('../', import.meta.url),
        env: { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: dir, CI: '1',
          BANDRAVEN_TEST_DISPOSABLE_ORIGIN: base, BANDRAVEN_TEST_DISPOSABLE_OUTPUT: join(dir,'playwright') },
        encoding: 'utf8', timeout: 100_000,
      });
      t.diagnostic(output.trim());
    });
  }
});
