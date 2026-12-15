import assert from 'node:assert/strict';
import test from 'node:test';
import { dedupeReleaseSignals, matchReleaseSignals, scoreReleaseSignal } from '../dist/services/releaseMatching.js';
import { mergeReleaseObservations, toReleaseSignal } from '../dist/services/releaseSearch.js';

const artist = { kind: 'artist', name: '潮目', aliases: ['Tide Mark'], ids: { musicbrainz: 'artist-1', discogs: '21' } };
const label = { kind: 'label', name: 'Glass Records', ids: { musicbrainz: 'label-1' } };
const base = { source: 'musicbrainz', id: 'release-1', title: 'Undertow', date: '2026-12-01', artists: [{ name: '潮目', ids: { musicbrainz: 'artist-1' } }], labels: [{ name: 'Glass Records', ids: { musicbrainz: 'label-1' } }] };

test('credit IDs beat aliases; conflicting structured IDs and title/label coincidence do not match an artist', () => {
  const alias = { ...base, artists: [{ name: 'Tide Mark' }] };
  const wrong = { ...base, title: artist.name, artists: [{ name: '潮目', ids: { musicbrainz: 'wrong' } }] };
  const noise = { ...base, title: artist.name, artists: [], releaseGroupId: 'group-1' };
  assert.ok(scoreReleaseSignal(artist, base).score > scoreReleaseSignal(artist, alias).score);
  assert.deepEqual(matchReleaseSignals(artist, [wrong, alias, noise]).map(x => x.signal), [alias]);
});

test('track credits count but incidental label names in titles do not', () => {
  const trackCredit = { ...base, artists: [{ name: 'Various Artists' }], trackArtists: [{ name: 'Tide Mark' }] };
  assert.equal(scoreReleaseSignal(artist, trackCredit).reason, 'track-alias');
  assert.equal(scoreReleaseSignal(label, base).reason, 'label-id');
  assert.equal(scoreReleaseSignal(label, { ...base, title: label.name, labels: [{ name: 'Glass Records International' }] }).score, 0);
});

test('dedup merges linked observations but keeps conflicting IDs, unrelated credits, release editions and ambiguous observations', () => {
  const apple = { ...base, source: 'apple_music', id: 'apple-1', ids: { musicbrainz: 'release-1' } };
  const deluxe = { ...base, id: 'release-2', edition: 'Deluxe' };
  const secondPress = { ...base, id: 'release-3' };
  const differentArtist = { ...base, id: 'release-4', artists: [{ name: 'Astro' }] };
  const ambiguous = { ...base, source: 'discogs', id: '61' };
  assert.deepEqual(dedupeReleaseSignals([base, deluxe, secondPress, apple, ambiguous, differentArtist]).map(g => g.map(x => x.id)), [
    ['release-1', 'apple-1'], ['release-2'], ['release-3'], ['61'], ['release-4'],
  ]);
  assert.deepEqual(dedupeReleaseSignals([base, { ...ambiguous, barcode: '123' }, { ...base, barcode: '123' }]).map(g => g.map(x => x.id)), [['release-1', 'release-1', '61']]);
  assert.equal(dedupeReleaseSignals([base, { ...ambiguous }]).length, 2);
});

test('strong identity bridges unite non-conflicting observations independent of arrival order', () => {
  const apple = { ...base, source: 'apple_music', id: '32' };
  const bridge = { ...base, source: 'discogs', id: '33', ids: { musicbrainz: base.id, apple_music: apple.id } };
  assert.equal(dedupeReleaseSignals([base, apple, bridge]).length, 1);
  assert.equal(dedupeReleaseSignals([bridge, apple, base]).length, 1);
  const conflict = { ...base, source: 'discogs', id: '34', ids: bridge.ids };
  assert.equal(dedupeReleaseSignals([base, apple, bridge, conflict]).length, 4);
});

test('confirmed editions carry Apple artwork and playback without borrowing from an unmatched pressing', () => {
  const mb = { source:'musicbrainz', title:'Undertow', artistName:'Tide Mark', releaseDate:'2026-12-01', label:'Glass Records',
    coverUrl:null, amEmbedUrl:null, tracks:[], deepLinks:{ musicbrainz:'https://musicbrainz.org/release/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', _barcode:'0123456789012' } };
  const apple = { ...mb, source:'apple_music', coverUrl:'https://is1-ssl.mzstatic.com/fixture.jpg', amEmbedUrl:'https://embed.music.apple.com/de/album/22',
    deepLinks:{ apple_music:'https://music.apple.com/de/album/22', _barcode:'0123456789012' } };
  const other = { ...apple, coverUrl:'https://is1-ssl.mzstatic.com/other.jpg', amEmbedUrl:'https://embed.music.apple.com/de/album/23',
    deepLinks:{ apple_music:'https://music.apple.com/de/album/23', _barcode:'9999999999999' } };
  const observations = [mb, apple, other].map(row => ({ ...toReleaseSignal(row), row }));
  const cards = dedupeReleaseSignals(observations).map(([first, ...rest]) => mergeReleaseObservations(first.row, rest.map(signal => signal.row)));
  assert.equal(cards.length, 2);
  const confirmed = cards.find(card => card.deepLinks.musicbrainz);
  assert.equal(confirmed.coverUrl, apple.coverUrl);
  assert.equal(confirmed.amEmbedUrl, apple.amEmbedUrl);
  assert.equal(confirmed.deepLinks.apple_music, apple.deepLinks.apple_music);
});
