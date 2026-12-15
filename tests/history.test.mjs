import test from 'node:test';
import assert from 'node:assert/strict';
import { historyPage, searchFollowCandidates, followIdentity } from '../dist/services/entityHistory.js';

const now = new Date('2026-03-15T12:00:00Z');

test('Discogs label history uses the selected label and page, retaining honest date precision', async t => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async input => {
    const url = new URL(input);
    requests.push(url);
    return Response.json({ pagination: { pages: 4 }, releases: [
      { id: 401, title: 'Recent', artist: 'Lark', released: '2026-01-03' },
      { id: 402, title: 'Approximate', artist: 'Lark', year: 2025 },
      { id: 403, title: 'Old', year: 2024 },
      { id: 404, title: 'Future', released: '2026-10-01' },
      { id: 405, title: 'No date' },
    ] });
  });
  const result = await historyPage({kind:'label', name:'Night Thread', links:{discogs:'https://www.discogs.com/label/75'}, source:'discogs', page:2}, now);
  assert.deepEqual(requests.map(url => [url.origin, url.pathname, url.searchParams.get('page')]), [['https://api.discogs.com', '/labels/75/releases', '2']]);
  assert.equal(result.nextPage, 3);
  assert.deepEqual(result.releases.map(r => [r.title,r.date,r.artist]), [['Future','2026-10-01',''],['Recent','2026-01-03','Lark'],['Approximate','2025','Lark']]);
  assert.equal(result.releases[0].upcoming, true);
  assert.equal(result.approximate, true);
  assert.equal(result.partial, false);
  assert.equal(result.incomplete, true);
});

test('no confirmed provider identity does not guess the first namesake', async t => {
  const transport = t.mock.method(globalThis, 'fetch', async () => { throw Error('unexpected network'); });
  const result = await historyPage({kind:'artist', name:'Same Name', links:{}, source:'discogs', page:1}, now);
  assert.equal(result.status, 'unlinked');
  assert.equal(transport.mock.callCount(), 0);
});

test('a rejected catalogue page is not an empty result', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, {status:429}));
  const result = await historyPage({kind:'artist', name:'Same Name', links:{discogs:'https://www.discogs.com/artist/1'}, source:'discogs', page:2}, now);
  assert.equal(result.status, 'unavailable');
  assert.equal(result.nextPage, null);
});

test('search separates same-name artist and label and reports partial provider failure', async t => {
  t.mock.method(globalThis, 'fetch', async input => {
    const url = new URL(input);
    assert.equal(url.origin, 'https://api.discogs.com');
    assert.equal(url.searchParams.get('q'), '夜, Radio');
    if (url.searchParams.get('type') === 'label') return Response.json({results:[{id:7,title:'夜, Radio'}]});
    return new Response(null,{status:503});
  });
  const result = await searchFollowCandidates('夜, Radio', async () => []);
  assert.deepEqual(result.results.map(r => [r.kind,r.name,r.links.discogs]), [['label','夜, Radio','https://www.discogs.com/label/7']]);
  assert.equal(result.sources.discogsArtist, 'unavailable');
  assert.equal(result.sources.discogsLabel, 'ok');
});

test('confirmed MBID is a typed profile URL and cannot identify the other kind', () => {
  const url = 'https://musicbrainz.org/label/12345678-1234-1234-1234-123456789abc';
  assert.equal(followIdentity('label','musicbrainz',url)?.url, url);
  assert.equal(followIdentity('artist','musicbrainz',url), null);
});

test('public Apple artist lookup includes the requested Keepsakes releases and excludes older or wrong IDs', async t => {
  const album = (collectionName, releaseDate, artistId = 425752690) => ({
    wrapperType:'collection', artistId, artistName:'Keepsakes', collectionName, releaseDate,
  });
  const routes = [];
  t.mock.method(globalThis, 'fetch', async input => {
    const url = new URL(input);
    routes.push([url.hostname,url.pathname,url.searchParams.get('id'),url.searchParams.get('country'),url.searchParams.get('entity')]);
    return Response.json({results:[
      {wrapperType:'artist',artistId:425752690},
      album('Dystopian Euphoria - EP','2026-04-10T07:00:00Z'),
      album('Vocoding Your Nan out of Existence - Single','2026-03-09T07:00:00Z'),
      album('Rant 4 Cash - EP','2024-05-03T07:00:00Z'),
      album('Wrong namesake','2026-04-12T07:00:00Z',1111),
    ]});
  });
  const result = await historyPage({kind:'artist',name:'Keepsakes',links:{apple_music:'https://music.apple.com/de/artist/425752690'},source:'apple_music',page:1},new Date('2026-12-15T12:00:00Z'));
  assert.deepEqual(routes,[['itunes.apple.com','/lookup','425752690','DE','album']]);
  assert.deepEqual(result.releases.map(r => [r.title,r.date]), [
    ['Dystopian Euphoria - EP','2026-04-10'],['Vocoding Your Nan out of Existence - Single','2026-03-09'],
  ]);
});

test('public Apple search keeps exact-name IDs separately selectable', async t => {
  t.mock.method(globalThis,'fetch',async input => {
    const url = new URL(input);
    if (url.hostname === 'api.discogs.com') return Response.json({results:[]});
    assert.equal(url.origin,'https://itunes.apple.com');
    assert.equal(url.searchParams.get('term'),'Amotik');
    return Response.json({results:[
      {artistId:1090474025,artistName:'Amotik',primaryGenreName:'Techno'},
      {artistId:6803041439,artistName:'Amotik'},
    ]});
  });
  const result = await searchFollowCandidates('Amotik');
  assert.deepEqual(result.results.map(r => r.links.apple_music), [
    'https://music.apple.com/de/artist/1090474025','https://music.apple.com/de/artist/6803041439',
  ]);
});
