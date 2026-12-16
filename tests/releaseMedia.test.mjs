import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { discogsHistoryPlayback } from '../dist/services/entityHistory.js';

test('Apple artwork templates are sized and foreign or malformed URLs are rejected', async () => {
  const { normalizeAppleArtwork } = await import('../dist/services/releaseMedia.js');
  assert.equal(normalizeAppleArtwork('https://is1-ssl.mzstatic.com/image/thumb/Music211/a/%7Bw%7Dx%7Bh%7Dbb.jpg'),
    'https://is1-ssl.mzstatic.com/image/thumb/Music211/a/600x600bb.jpg');
  assert.equal(normalizeAppleArtwork('https://mzstatic.com.example.org/image/{w}x{h}bb.jpg'), null);
  assert.equal(normalizeAppleArtwork('https://is1-ssl.mzstatic.com/image/{unknown}.jpg'), null);
});

test('official manual Bandcamp embed input extracts just a validated album or track identity', async () => {
  const { officialBandcampEmbed } = await import('../dist/services/releaseMedia.js');
  assert.deepEqual(officialBandcampEmbed('<iframe src="https://bandcamp.com/EmbeddedPlayer/track=42/size=large/"><a href="https://artist.bandcamp.com/track/fluid">Album</a></iframe>'),
    { type: 'track', id: '42', url: 'https://artist.bandcamp.com/track/fluid' });
  assert.equal(officialBandcampEmbed('https://bandcamp.com/EmbeddedPlayer/album=42/track=50/size=large/'), null);
  assert.equal(officialBandcampEmbed('https://bandcamp.com.example.org/EmbeddedPlayer/album=42/'), null);
  assert.equal(officialBandcampEmbed('https://artist.bandcamp.com/album/does-not-prove-an-id'), null);
});

const discogs = { id: 70001, title: 'Clergy Splits [02-A]', year: 2026, released: '2026-05-14',
  artists: [{ name: 'Obscure Shape' }], tracklist: ['Desire (Original Mix)', 'You and Me', 'Things We Never Shared'].map(title => ({ type_: 'track', title })) };
const apple = { wrapperType: 'collection', collectionType: 'Album', collectionId: 6766476309,
  artistName: 'Obscure Shape', collectionName: 'Clergy Splits [02 - A] - Single', trackCount: 3, releaseDate: '2026-05-14T07:00:00Z' };

test('regular Discogs sync accepts signed CDN URLs and historical artwork requires opt-in', async () => {
  const { discogsEdition, fetchDiscogsReleaseArtwork } = await import('../dist/services/releaseSearch.js');
  const { readPreviousPage, PreviousBudget } = await import('../dist/services/previousReleases.js');
  const old = process.env.BANDRAVEN_HISTORY_DISCOGS_ARTWORK;
  const original = global.fetch;
  const thumb = 'https://i.discogs.com/fixture.jpg';
  const cover = 'https://img.discogs.com/signature=/fit-in/600x600/discogs-images/example.jpeg.jpg';
  const entry = { id: 70021, type: 'release', role: 'Main', title: 'Backfill sleeve', released: '2025-08-03', thumb, cover_image: cover };
  global.fetch = async value => {
    const url = new URL(value);
    assert.equal(url.host, 'api.discogs.com');
    if (url.pathname === '/artists/70020/releases') return Response.json({ pagination: { pages: 1 }, releases: [entry] });
    assert.equal(url.pathname, '/releases/70021');
    return Response.json({ id: 70021, images: [{ type: 'primary', uri: thumb }] });
  };
  try {
    delete process.env.BANDRAVEN_HISTORY_DISCOGS_ARTWORK;
    assert.equal(discogsEdition(entry, 'Test Artist')[0].coverUrl, cover);
    assert.equal(discogsEdition({ ...entry, cover_image: 'https://i.discogs.com.example.test/bogus.jpg' }, 'Test Artist')[0].coverUrl, thumb);
    assert.equal(await fetchDiscogsReleaseArtwork('https://www.discogs.com/release/70021'), thumb);
    const readHistory = () => readPreviousPage({ kind: 'artist', id: '70020', name: 'Test Artist', provider: 'discogs' },
      { since: '2025-07-01', until: '2025-09-01' }, { page: 1, entry: 0 }, new PreviousBudget());
    assert.equal((await readHistory()).rows[0].coverUrl, null);
    process.env.BANDRAVEN_HISTORY_DISCOGS_ARTWORK = '1';
    assert.equal((await readHistory()).rows[0].coverUrl, cover);
  } finally {
    global.fetch = original;
    if (old === undefined) delete process.env.BANDRAVEN_HISTORY_DISCOGS_ARTWORK; else process.env.BANDRAVEN_HISTORY_DISCOGS_ARTWORK = old;
  }
});

test('Discogs playback matches a spacing variant of the exact split, not the combined release', async () => {
  const original = global.fetch;
  global.fetch = async value => {
    const url = new URL(value);
    if (url.hostname === 'api.discogs.com') return Response.json(discogs);
    assert.equal(url.hostname, 'itunes.apple.com');
    if (url.pathname === '/search') return Response.json({ results: [apple, {
      ...apple, collectionId: 7777, artistName: 'Obscure Shape & Maharti', collectionName: 'Clergy Splits [02]', trackCount: 6 }] });
    assert.equal(url.searchParams.get('id'), '6766476309');
    return Response.json({ results: discogs.tracklist.map(({ title }) => ({ wrapperType: 'track', kind: 'song', collectionId: 6766476309,
      trackName: title.replace(' (Original Mix)', '') })) });
  };
  try {
    assert.deepEqual(await discogsHistoryPlayback('release', '70001'), { status: 'matched', title: apple.collectionName,
      artist: apple.artistName, appleMusicUrl: 'https://music.apple.com/de/album/6766476309' });
  } finally { global.fetch = original; }
});

test('card grouping keeps all Johnson’s Theme sources and does not combine conflicting editions', () => {
  const window = { BR: { pages: {}, state: { queue: new Set(), purchase: [], dismissed: new Set() } } };
  vm.runInNewContext(readFileSync('br/releases.js', 'utf8'), { window, localStorage: {}, URL });
  const row = { artistName: 'Rene Wise', artistId: 'follow', releaseDate: '2026-04-17', label: 'Dekmantel' };
  const apple = { ...row, id: 'a', title: "Johnson's Theme - EP", source: 'apple_music', deepLinks: { apple_music: 'https://music.apple.com/de/album/1881843379' }, coverUrl: 'https://is1-ssl.mzstatic.com/sleeve.jpg' };
  const mb = { ...row, id: 'm', title: 'Johnson’s Theme', source: 'musicbrainz', deepLinks: { musicbrainz: 'https://musicbrainz.org/release/123' } };
  const dc = { ...row, id: 'd', title: "Johnson's Theme", source: 'discogs', deepLinks: { discogs: 'https://www.discogs.com/release/37092441' } };
  const group = window.BR.releaseCards?.group([apple, mb, dc]);
  assert.equal(group?.length, 1);
  assert.deepEqual({ ...group[0].deepLinks }, { ...apple.deepLinks, ...mb.deepLinks, ...dc.deepLinks });
  assert.equal(group[0].coverUrl, apple.coverUrl);
  assert.equal(mb.coverUrl, undefined);
  assert.equal(window.BR.releaseCards.group([apple, mb, dc, { ...dc, id: 'other', deepLinks: { discogs: 'https://www.discogs.com/release/37508778' } }]).length, 4);
  assert.equal(window.BR.releaseCards.group([apple, { ...mb, title: "Johnson's Theme (Remixes)" }]).length, 2);
  assert.equal(window.BR.releaseCards.group([apple, mb].map(r => ({ ...r, artistId: null }))).length, 2);
});

test('label discography counts and displays grouped releases, not raw observations', async () => {
  const elements = { '#artistRelCt': {}, '#artistGrid': {} };
  const base = { artistName: 'Rene Wise', artistId: 'follow', label: 'Dekmantel', releaseDate: '2026-04-17' };
  const rows = [
    { ...base, id: 'm', source: 'musicbrainz', title: 'Johnson’s Theme' },
    { ...base, id: 'a', source: 'apple_music', title: "Johnson's Theme - EP", deepLinks: { apple_music: 'https://music.apple.com/de/album/1881843379' } },
  ];
  const window = { API: { getLabelReleases: async () => ({ releases: rows }) }, BR: {
    state: { queue: new Set(), purchase: [], dismissed: new Set(), _artist: { id: 'dekmantel', libraryKind: 'label' } },
    pages: {}, IC: {}, esc: String, $: selector => elements[selector], $$: () => [],
  } };
  const ctx = vm.createContext({ window, localStorage: {}, URL });
  for (const script of ['releases', 'artist']) vm.runInContext(readFileSync(`br/${script}.js`, 'utf8'), ctx);
  window.BR.pages.artist.init({});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(elements['#artistRelCt'].textContent, '1 release');
  assert.equal([...elements['#artistGrid'].innerHTML.matchAll(/class="rel-card"/gu)].length, 1);
  assert.match(elements['#artistGrid'].innerHTML, /data-id="a"/u);
});

test('media preserves usable stored art under load and limits shared Discogs jobs; busy can retry', async t => {
  const { resolveReleaseMedia } = await import('../dist/services/releaseMedia.js');
  const hold = Promise.withResolvers();
  const entered = Promise.withResolvers();
  const art = 'https://i.discogs.com/fixture.jpg';
  const calls = [];
  t.mock.method(globalThis, 'fetch', async input => {
    const url = new URL(input);
    assert.equal(url.host, 'api.discogs.com');
    const id = Number(url.pathname.split('/').at(-1));
    calls.push(id);
    entered.resolve();
    await hold.promise;
    return Response.json({ id, images: [{ type: 'primary', uri: art }] });
  });
  // An existing track link needs no album lookup. Only the missing Discogs art is requested.
  const row = id => ({ title: 'Test', artistName: 'Test Artist', releaseDate: '2026-04-17', coverUrl: null, amEmbedUrl: null,
    deepLinks: { discogs: `https://www.discogs.com/release/${id}`, apple_music: 'https://music.apple.com/de/song/123456' } });
  const first = resolveReleaseMedia(row(70041));
  const second = resolveReleaseMedia(row(70042));
  try {
    await entered.promise;
    assert.deepEqual(await resolveReleaseMedia(row(70043)), { coverUrl: null, appleMusicUrl: null, incomplete: true });
    assert.equal((await resolveReleaseMedia({ ...row(70044), coverUrl: art })).coverUrl, art);
  } finally { hold.resolve(); await Promise.all([first, second]); }
  assert.equal((await resolveReleaseMedia(row(70043))).coverUrl, art);
  assert.deepEqual(calls, [70041, 70042, 70043]);
});
