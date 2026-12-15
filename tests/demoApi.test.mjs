import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const path = new URL('../br/demo.js', import.meta.url);
const dbKey = 'bandraven:demo:v1';
const json = (value) => JSON.parse(JSON.stringify(value));

function open({ search = '?demo=1', disk = new Map(), storage, monthsBack = 3 } = {}) {
  const forbidden = () => { throw new Error('Demo tried to use a live capability'); };
  const live = new Proxy({}, { get: forbidden });
  const window = {
    location: { search }, API: live, BR: { state: { _settings: { monthsBack } } },
    get localStorage() {
      if (storage) return storage();
      return {
        getItem(key) { assert.equal(key, dbKey); return disk.get(key) ?? null; },
        setItem(key, value) { assert.equal(key, dbKey); disk.set(key, value); },
        removeItem(key) { assert.equal(key, dbKey); disk.delete(key); },
      };
    },
    fetch: forbidden,
  };
  runInNewContext(readFileSync(path, 'utf8'), { window, URLSearchParams, fetch: forbidden, XMLHttpRequest: forbidden });
  assert.equal(window.API, live, 'demo.js must not own the swap');
  return window.BRDemo;
}

test('only demo=1 opts in and unsupported calls cannot fall through to the real client', async () => {
  for (const search of ['', '?demo', '?demo=0', '?demo=true', '?DEMO=1', '?x=demo=1']) {
    assert.equal(open({ search, storage: () => assert.fail('inactive demo touched storage') }), undefined);
  }
  const { api } = open({ search: '?x=2&demo=1' });
  const session = await api.me();
  assert.equal(session.ok, true);
  assert.equal(session.status, 200);
  assert.equal(session.data.user.canAccessAdmin, false);
  assert.equal(session.data.user.canImportBandcampEmail, false);
  for (const method of ['login', 'getBilling', 'getProfile', 'deleteAccount', 'connectApple', 'adminOverview', 'aFutureMethod']) {
    await assert.rejects(api[method](), { code: 'demo_unsupported' });
  }
  assert.equal(await Promise.resolve(api), api);
});

test('search and follow resolve catalogue identities without inventing unknown entries', async () => {
  const { api, catalogue } = open();
  const seed = await api.getArtists();
  assert.ok(seed.artists.length >= 3);
  assert.ok((await api.getLabels()).labels.length >= 2);
  assert.ok(!seed.artists.some(({ name }) => name === 'Night Relay'));
  assert.ok(!(await api.getLabels()).labels.some(({ name }) => name === 'Signal Yard'));
  assert.equal(catalogue.artists.find(({ name }) => name === 'Night Relay').name, 'Night Relay');
  const { results } = await api.searchArtists(' night   rel ');
  assert.equal(results[0].name, 'Night Relay');
  assert.match(results[0].artworkUrl, /^data:image\/svg\+xml,/);
  assert.doesNotMatch(results[0].artworkUrl, /[()'"\s]/, 'search thumbnails use unquoted CSS url()');
  assert.deepEqual(json(await api.searchArtists('missing dance act')), { results: [] });
  assert.deepEqual(json(await api.ingestArtists(['night relay', ' NIGHT  RELAY ', 'Nobody Here'])),
    { ok: true, added: 1, unmatched: ['Nobody Here'] });
  assert.deepEqual(json(await api.ingestArtists('NIGHT RELAY')), { ok: true, added: 0 });
  assert.deepEqual(json(await api.ingestLabels(['No such label'])),
    { ok: false, added: 0, error: 'no_match', unmatched: ['No such label'] });
  assert.equal((await api.searchLabels('signal')).results[0].name, 'Signal Yard');
  assert.equal((await api.ingestLabels('signal yard, SIGNAL YARD')).added, 1);
  const night = (await api.getArtists()).artists.find(({ name }) => name === 'Night Relay');
  const signal = (await api.getLabels()).labels.find(({ name }) => name === 'Signal Yard');
  assert.equal(night.matchStatus, 'matched');
  assert.equal(signal.matchStatus, 'matched');
  assert.ok((await api.getReleases()).releases.some(({ artistId }) => artistId === night.id));
  assert.ok((await api.getLabelReleases(signal.id)).releases.every(({ label }) => label === signal.name));
});

test('fixture history is available independently of follows and never invents results', async () => {
  const { api, catalogue } = open();
  const artist = catalogue.artists.find(row => row.name === 'Night Relay');
  assert.ok(!(await api.getArtists()).artists.some(row => row.id === artist.id));
  const history = await api.getDemoHistory('artist', artist.id, artist.name);
  assert.deepEqual(json(history.releases.map(row => row.title)), json(catalogue.releases.filter(row => row.artistId === artist.id).map(row => row.title)));
  assert.equal(await api.getDemoHistory('label', artist.id, artist.name), null);
});

test('release feeds use the app sync window; label pages and details carry their own UI fields', async () => {
  const demo = open({ monthsBack: 1 });
  const { api } = demo;
  const { releases } = await api.getReleases();
  const wide = (await api.getArtistReleases()).releases;
  assert.ok(wide.length > releases.length);
  assert.ok(releases.length >= 4);
  assert.ok(wide.every((r, i) => !i || wide[i - 1].releaseDate >= r.releaseDate));
  assert.deepEqual([...new Set(wide.map(({ releaseType }) => releaseType))].sort(),
    ['Album', 'Compilation', 'EP', 'Remix', 'Single']);
  const label = (await api.getLabels()).labels[0];
  const labelPage = await api.getLabelReleases(label.id);
  assert.equal(labelPage.label.id, label.id);
  assert.ok(labelPage.releases.length);
  assert.ok(labelPage.releases.every((r) => r.label === label.name));
  const { release } = await api.getRelease(releases[0].id);
  assert.ok(release.tracks.length > 1);
  assert.ok(release.tracks[0].name && release.tracks[0].dur && release.tracks[0].n === 1);
  const artwork = demo.catalogue.releases.map((r) => r.coverUrl);
  assert.equal(new Set(artwork).size, artwork.length);
  assert.ok(artwork.every((url) => decodeURIComponent(url).startsWith('data:image/svg+xml,<svg ')));
  assert.deepEqual([...new Set(demo.catalogue.releases.flatMap((r) => Array.from(r.tracks, (t) => t.previewUrl)).filter(Boolean))].sort(),
    ['/br/demo-audio/1.mp3', '/br/demo-audio/2.mp3', '/br/demo-audio/3.mp3', '/br/demo-audio/4.mp3']);
  assert.ok(demo.catalogue.releases.every((r) => !Object.keys(r.deepLinks).length));
  assert.deepEqual(json(await api.getRelease('foreign-release')), { error: 'Not found' });
  assert.deepEqual(json(await api.getLabelReleases('foreign-label')), { error: 'Not found' });
  await api.dismissRelease(release.id);
  assert.ok(!(await api.getReleases()).releases.some(({ id }) => id === release.id));
});

test('purchase payloads match UI aliases; duplicate saves use one row and unknown releases fail closed', async () => {
  const disk = new Map();
  const { api } = open({ disk });
  const { release } = await api.getRelease((await api.getReleases()).releases[0].id);
  const saved = await api.addPurchaseItem({ releaseId: release.id, artistName: release.artistName, title: release.title,
    coverUrl: 'https://other.invalid/tracking.svg', bandcampUrl: 'https://other.invalid/release' });
  assert.equal(saved.ok, true);
  assert.equal(saved.statusCode, 200);
  assert.equal(saved.item.artist, saved.item.artistName);
  assert.equal(saved.item.art, saved.item.coverUrl);
  assert.equal(saved.item.coverUrl, release.coverUrl);
  assert.equal(saved.item.bandcampUrl, null);
  assert.equal(saved.item.lane, 'buy');
  const duplicate = await api.addPurchaseItem({ artist: release.artistName.toUpperCase(), title: release.title.toUpperCase() });
  assert.equal(duplicate.item.id, saved.item.id);
  assert.equal((await api.addPurchaseItem({ releaseId: 'live', title: 'Unknown' })).error, 'no_match');
  const reloaded = open({ disk }).api;
  assert.equal((await reloaded.getPurchaseItems()).items.filter((it) => it.releaseId === release.id).length, 1);
  assert.equal((await reloaded.deletePurchaseItem(saved.item.id)).statusCode, 200);
  assert.ok(!(await open({ disk }).api.getPurchaseItems()).items.some(({ id }) => id === saved.item.id));
});

test('sample playlist import returns matched releases without buying them', async () => {
  const { api, catalogue } = open();
  const before = json(await api.getPurchaseItems());
  const result = await api.importFromApplePlaylist(catalogue.samplePlaylist.id);
  assert.equal(result.ok, true);
  assert.equal(result.status, 200);
  assert.equal(result.total, catalogue.samplePlaylist.trackCount);
  assert.ok(result.matches.length >= 3 && result.matches.length <= result.total);
  assert.equal(new Set(result.matches.map(({ id }) => id)).size, result.matches.length);
  assert.deepEqual(json(await api.getPurchaseItems()), before);
  assert.equal((await api.importFromApplePlaylist('real-library-id')).ok, false);
});

test('removing all rows persists empty; reset restores only demo defaults', async () => {
  const disk = new Map([['br_settings', 'keep'], ['bandraven:demo:other', 'keep']]);
  const demo = open({ disk });
  const { api } = demo;
  await api.deleteArtists((await api.getArtists()).artists.map(({ id }) => id));
  await api.deleteLabels((await api.getLabels()).labels.map(({ id }) => id));
  for (const { id } of (await api.getPurchaseItems()).items) await api.deletePurchaseItem(id);
  const reopened = open({ disk });
  assert.deepEqual(json(await reopened.api.getArtists()), { artists: [] });
  assert.deepEqual(json(await reopened.api.getLabels()), { labels: [] });
  assert.deepEqual(json(await reopened.api.getReleases()), { releases: [] });
  assert.deepEqual(json((await reopened.api.getPurchaseItems()).items), []);
  assert.equal(reopened.reset().ok, true);
  assert.ok((await reopened.api.getArtists()).artists.length);
  assert.deepEqual([...disk], [['br_settings', 'keep'], ['bandraven:demo:other', 'keep']]);
});

test('blocked storage keeps edits in memory; malformed state can be replaced safely', async () => {
  const blocked = open({ storage: () => { throw new Error('SecurityError'); } });
  assert.equal(blocked.storageAvailable, false);
  assert.equal((await blocked.api.ingestArtists(['Night Relay'])).added, 1);
  assert.ok((await blocked.api.getArtists()).artists.some(({ name }) => name === 'Night Relay'));
  assert.equal(blocked.reset().persisted, false);
  assert.ok(!(await blocked.api.getArtists()).artists.some(({ name }) => name === 'Night Relay'));
  const writeBlocked = open({ storage: () => ({ getItem: () => null, setItem() { throw new Error('QuotaExceeded'); } }) });
  await writeBlocked.api.ingestLabels(['Signal Yard']);
  assert.equal(writeBlocked.storageAvailable, false);
  assert.ok((await writeBlocked.api.getLabels()).labels.some(({ name }) => name === 'Signal Yard'));
  const disk = new Map([[dbKey, '{bad json']]);
  const { api } = open({ disk });
  assert.ok((await api.getArtists()).artists.length);
  await api.ingestArtists(['Night Relay']);
  assert.ok((await open({ disk }).api.getArtists()).artists.some(({ name }) => name === 'Night Relay'));
});

test('sync affordances settle locally; artist cache clear and unfollow update the feed', async () => {
  const disk = new Map();
  const { api } = open({ disk });
  const artistId = (await api.getReleases()).releases[0].artistId;
  assert.deepEqual(json(await api.syncArtists()), { ok: true, total: 0, matched: 0, ambiguous: 0 });
  assert.equal((await api.getSyncProgress()).phase, 'idle');
  assert.ok((await api.startReleaseSync()).total > 0);
  assert.equal((await api.getSyncProgress()).phase, 'done');
  await api.deleteArtistReleases(artistId);
  assert.ok(!(await api.getReleases()).releases.some((r) => r.artistId === artistId));
  await api.syncArtist(artistId);
  assert.ok((await api.getReleases()).releases.some((r) => r.artistId === artistId));
  await api.deleteArtists([artistId]);
  assert.ok(!(await open({ disk }).api.getReleases()).releases.some((r) => r.artistId === artistId));
});
