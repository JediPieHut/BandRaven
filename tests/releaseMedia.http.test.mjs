import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';

const bin = process.env.BANDRAVEN_TEST_PG_BIN;

test('media and label sleeves are account-scoped and read-only; confirmed Bandcamp attachment persists', { skip: !bin, timeout: 35_000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'brmedia.'));
  const data = join(dir, 'data');
  const run = (cmd, args) => execFileSync(join(bin, cmd), args, { timeout: 15_000, stdio: ['ignore', 'pipe', 'pipe'] });
  const previous = new Map();
  function env(key, value) { previous.set(key, process.env[key]); process.env[key] = value; }
  let cluster, pool;
  t.after(async () => {
    try {
      await pool?.end();
      if (cluster) run('pg_ctl', ['-D', data, '-m', 'immediate', '-w', 'stop']);
    } finally {
      for (const [k,v] of previous) if (v === undefined) delete process.env[k]; else process.env[k] = v;
      await rm(dir, { recursive: true, force: true });
    }
  });
  run('initdb', ['-D', data, '-U', 'fixture', '-A', 'trust', '--no-locale', '--no-sync']);
  run('pg_ctl', ['-D', data, '-l', join(dir, 'pg.log'), '-o', `-h '' -k '${dir}' -p 5432`, '-w', 'start']);
  cluster = true;
  env('DATABASE_URL', `postgresql://fixture@localhost/postgres?host=${encodeURIComponent(dir)}&port=5432`);
  env('BANDRAVEN_HISTORY_DISCOGS_ARTWORK', '');
  env('APPLE_KEY_ID', 'fixture'); env('APPLE_TEAM_ID', 'fixture'); env('APPLE_PRIVATE_KEY_PATH', '');
  env('APPLE_PRIVATE_KEY', generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ format: 'pem', type: 'pkcs8' }));
  const paths = [];
  const title = 'Clergy Splits [02-A]', artist = 'Obscure Shape', date = '2026-05-14';
  const trackTitles = ['Desire', 'You and Me', 'Things We Never Shared'];
  const cover = 'https://is1-ssl.mzstatic.com/image/test/600x600bb.jpg';
  const appleId = '6766476309';
  t.mock.method(globalThis, 'fetch', async (input, config) => {
    const url = new URL(input);
    paths.push(url.hostname + url.pathname);
    assert.equal(config.redirect, 'error');
    if (url.hostname === 'api.discogs.com') return Response.json({ id: 38504433, title, year: 0,
      artists: [{ name: artist }], tracklist: trackTitles.map(title => ({ type_: 'track', title })) });
    if (url.hostname === 'itunes.apple.com' && url.pathname === '/search') return Response.json({ results: [{ wrapperType: 'collection',
      collectionType: 'Album', collectionName: 'Clergy Splits [02 - A] - Single', artistName: artist, releaseDate: date, trackCount: 3, collectionId: Number(appleId) }] });
    if (url.hostname === 'itunes.apple.com' && url.pathname === '/lookup') return Response.json({ results: trackTitles.map(trackName => ({
      wrapperType: 'track', kind: 'song', collectionId: Number(appleId), trackName,
    })) });
    assert.equal(url.href, `https://api.music.apple.com/v1/catalog/de/albums/${appleId}`);
    assert.match(config.headers.Authorization, /^Bearer /);
    return Response.json({ data: [{ id: appleId, type: 'albums', attributes: { artwork: { url: 'https://is1-ssl.mzstatic.com/image/test/{w}x{h}bb.jpg' } } }] });
  });
  ({ pool } = await import('../dist/db/index.js'));
  await (await import('../dist/db/migrate.js')).migrate();
  const { libraryRoutes } = await import('../dist/routes/library.js');
  const app = new Hono();
  app.use('*', async (c, next) => {
    const id = c.req.header('fixture-account');
    if (!id) return c.json({ error: 'Unauthenticated' }, 401);
    c.set('userId', id); c.set('user', { id, subscriptionStatus: 'pro' });
    await next();
  });
  app.route('/', libraryRoutes);
  await pool.query(`INSERT INTO users (id,email,username,display_name,password_hash)
    SELECT id,id || '@example.test',id,id,'unused' FROM unnest(ARRAY['listener','outsider']) AS id`);
  await pool.query(`INSERT INTO library_labels (id,user_id,name,normalized_name,matched_links)
    VALUES ('clergy','listener','Clergy','clergy','{"discogs":"https://www.discogs.com/label/515"}'),
      ('legacy-name','listener','Name Only Records','name only records',null)`);
  const deepLinks = { discogs: 'https://www.discogs.com/release/38504433', _label_discogs_ids: '515' };
  await pool.query(`INSERT INTO releases (id,user_id,artist_name,title,release_date,source,label,deep_links)
    VALUES ('split','listener',$1,$2,$3,'discogs','Clergy',$4),
      ('foreign','outsider',$1,$2,$3,'discogs','Clergy',$4)`, [artist, title, date, deepLinks]);
  const savedSleeve = 'https://i.discogs.com/fixture.jpg';
  const namesakeSleeve = 'https://is1-ssl.mzstatic.com/image/namesake/600x600bb.jpg';
  await pool.query(`INSERT INTO releases (id,user_id,artist_name,title,release_date,source,label,cover_url,backfill_only)
    VALUES ('stored-regular','listener',$1,'Saved regular sleeve',$2,'discogs',null,$3,false),
      ('stored-historical','listener',$1,'Saved historical sleeve',$2,'discogs',null,$3,true),
      ('same-name-label','listener','Unrelated','Not on this label',$2,'apple_music','Clergy',$4,false),
      ('same-name-legacy','listener','Unrelated','Not confirmed either',$2,'apple_music','Name Only Records',$4,false)`,
    [artist, date, savedSleeve, namesakeSleeve]);
  const media = '/library/releases/split/media', player = '/library/releases/split/bandcamp-player', sleeves = '/library/labels/clergy/release-covers';
  const req = (path, account, method = 'GET', body) => app.request(path, { method, headers: {
    ...(account ? { 'fixture-account': account } : {}), 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const input = { embed: 'https://bandcamp.com/EmbeddedPlayer/track=12345678/size=large/', confirmed: true };
  assert.equal((await req(media, null)).status, 401);
  assert.equal((await req(media, 'outsider')).status, 404);
  assert.equal((await req(sleeves, 'outsider')).status, 404);
  assert.equal((await req(player, 'outsider', 'PUT', input)).status, 404);
  assert.deepEqual(paths, []);
  const before = (await pool.query('SELECT * FROM releases ORDER BY id')).rows;
  const response = await req(media, 'listener');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { coverUrl: cover, appleMusicUrl: `https://music.apple.com/de/album/${appleId}`, incomplete: false });
  const releaseList = await (await req('/library/labels/clergy/releases', 'listener')).json();
  assert.deepEqual(releaseList.releases.map(row => row.id), ['split'], 'same-name Apple credit is not positive label identity');
  assert.deepEqual(await (await req(sleeves, 'listener')).json(), { covers: [cover], incomplete: false });
  assert.deepEqual((await (await req('/library/labels/legacy-name/releases', 'listener')).json()).releases, []);
  assert.deepEqual((await (await req('/library/labels/legacy-name/release-covers', 'listener')).json()).covers, []);
  const artwork = async (id, suffix) => (await (await req(`/library/releases/${id}${suffix}`, 'listener')).json());
  assert.equal((await artwork('stored-regular', '/media')).coverUrl, savedSleeve);
  assert.equal((await artwork('stored-regular', '')).release.coverUrl, savedSleeve);
  assert.equal((await artwork('stored-historical', '/media')).coverUrl, null);
  assert.equal((await artwork('stored-historical', '')).release.coverUrl, null);
  process.env.BANDRAVEN_HISTORY_DISCOGS_ARTWORK = '1';
  try { assert.equal((await artwork('stored-historical', '/media')).coverUrl, savedSleeve); }
  finally { process.env.BANDRAVEN_HISTORY_DISCOGS_ARTWORK = ''; }
  assert.deepEqual((await pool.query('SELECT * FROM releases ORDER BY id')).rows, before);
  assert.equal((await req(player, 'listener', 'PUT', { ...input, confirmed: false })).status, 400);
  assert.equal((await req(player, 'listener', 'PUT', { ...input, embed: 'https://clergyrecords.bandcamp.com/album/clergy-splits-02-2' })).status, 400);
  const saved = await req(player, 'listener', 'PUT', input);
  assert.equal(saved.status, 200);
  const { release } = await (await req('/library/releases/split', 'listener')).json();
  assert.deepEqual(release.deepLinks, { ...deepLinks, _bc_manual_embed: 'track:12345678', _bc_manual_url: '' });
  assert.deepEqual(paths, ['/releases/38504433', '/search', '/lookup', `/v1/catalog/de/albums/${appleId}`].map((p,i) =>
    ['api.discogs.com', 'itunes.apple.com', 'itunes.apple.com', 'api.music.apple.com'][i] + p));
});
