import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import * as history from '../dist/services/entityHistory.js';
import { createFollowEnrichment } from '../dist/services/followEnrichment.js';
import { createMusicBrainzIntelligence } from '../dist/services/musicbrainz.js';

const clock = new Date('2026-12-15T12:00:00Z');
const appleArtist = 'https://music.apple.com/de/artist/32314650';
const remix = 'Double Split (Terence Fixmer Remixes)';
const tracks = ['Double Split (Terence Fixmer Remix)', 'Double Split (Terence Fixmer Melting Mind Remix)', 'Double Split'];
const album = (changes = {}) => ({
  wrapperType: 'collection', collectionType: 'Album', collectionId: 6783424393, artistId: 4382245,
  artistName: 'Chris Liebing & Luke Slater', collectionName: remix + ' - Single',
  releaseDate: '2026-07-31T07:00:00Z', trackCount: 3,
  collectionViewUrl: 'https://music.apple.com/de/album/double-split-terence-fixmer-remixes-single/6783424393?uo=4',
  artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/Music/100x100bb.jpg', ...changes,
});

test('MusicBrainz archive pages by confirmed label ID without the one-year cutoff', async () => {
  const mbid = '12345678-1234-1234-1234-123456789abc';
  const calls = [];
  const service = createMusicBrainzIntelligence({get: async (path, params) => {
    calls.push([path,params]);
    if (path === `label/${mbid}`) return {data:{id:mbid,name:'CLR'}};
    return {data:{count:250,releases:[{id:'00000000-1234-1234-1234-123456789abc',title:'Archive',date:'1999',
      'label-info':[{label:{id:mbid,name:'CLR'}}]}]}};
  }}, () => clock);
  const result = await service.history('label',mbid,{all:true,page:2});
  assert.deepEqual(result.releases.map(row => row.title),['Archive']);
  assert.equal(result.nextPage,3);
  assert.equal(calls[1][1].query,`laid:${mbid}`);
  assert.ok(Number(calls[1][1].offset) > 0);
});

for (const kind of ['artist', 'label']) test(`all years retains older ${kind} cards, artwork and next page`, async t => {
  const previous = process.env.BANDRAVEN_HISTORY_DISCOGS_ARTWORK;
  process.env.BANDRAVEN_HISTORY_DISCOGS_ARTWORK = '1';
  t.after(() => {
    if (previous === undefined) delete process.env.BANDRAVEN_HISTORY_DISCOGS_ARTWORK;
    else process.env.BANDRAVEN_HISTORY_DISCOGS_ARTWORK = previous;
  });
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(new URL(url).pathname, `/${kind}s/75/releases`);
    assert.equal(new URL(url).searchParams.get('page'), '2');
    return Response.json({ pagination: { pages: 3 }, releases: [{
      id: 401, title: 'Archive', artist: 'Night Signal', role: 'Main', year: 2001,
      thumb: 'https://i.discogs.com/fixture.jpg',
    }, { id: 402, title: 'Undated', role: 'Main' }] });
  });
  const result = await history.historyPage({kind, name:'Night Thread', links:{discogs:`https://www.discogs.com/${kind}/75`}, source:'discogs', page:2, range:'all'}, clock);
  assert.deepEqual(result.releases.map(r => [r.title,r.date,r.coverUrl]), [
    ['Archive','2001','https://i.discogs.com/fixture.jpg'],['Undated','',undefined],
  ]);
  assert.equal(result.nextPage, 3);
});

test('scoped public Apple lookup retains a shared credit despite the lead artist ID', async t => {
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(new URL(url).searchParams.get('id'), '32314650');
    return Response.json({results:[{wrapperType:'artist',artistId:32314650,artistName:'Luke Slater'},
      album(), album({artistName:'Another Artist',collectionName:'Luke Slater',collectionId:99}),
      album({artistName:'Luke Slater Jr. & Other',collectionId:200}),
    ]});
  });
  const result = await history.historyPage({kind:'artist',name:'Luke Slater',links:{apple_music:appleArtist},source:'apple_music',page:1,range:'all'}, clock);
  assert.deepEqual(result.releases.map(r => [r.title,r.artist,r.appleMusicUrl,r.coverUrl]), [[
    remix+' - Single','Chris Liebing & Luke Slater','https://music.apple.com/de/album/6783424393',undefined,
  ]]);
});

test('licensed Apple failure falls back to one public batch on page 1 only', async t => {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve:'prime256v1' });
  for (const [key,value] of Object.entries({APPLE_TEAM_ID:'fixture',APPLE_KEY_ID:'fixture',
    APPLE_PRIVATE_KEY:privateKey.export({format:'pem',type:'pkcs8'}), APPLE_PRIVATE_KEY_PATH:''})) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => previous === undefined ? delete process.env[key] : process.env[key] = previous);
  }
  const calls = [];
  let outage = true;
  t.mock.method(globalThis,'fetch',async target => {
    const url = new URL(target);
    calls.push([url.host,url.searchParams.get('offset')]);
    if (url.host === 'api.music.apple.com') return outage ? new Response(null,{status:503}) : Response.json({data:[],next:'/albums?offset=25'});
    assert.equal(url.host,'itunes.apple.com');
    assert.equal(url.searchParams.get('id'),'32314650');
    return Response.json({results:[{wrapperType:'artist',artistId:32314650,artistName:'Luke Slater'},
      ...Array.from({length:26},(_,i) => album({collectionId:50000+i,collectionName:`Public album ${i}`}))]});
  });
  const input = {kind:'artist',name:'Luke Slater',links:{apple_music:appleArtist},source:'apple_music',range:'all'};
  const first = await history.historyPage({...input,page:1},clock);
  assert.equal(first.status,'ok');
  assert.equal(first.releases.length,26);
  assert.equal(first.nextPage,null);
  const second = await history.historyPage({...input,page:2},clock);
  assert.equal(second.status,'unavailable');
  assert.equal(second.nextPage,null);
  outage = false;
  assert.equal((await history.historyPage({...input,page:1},clock)).nextPage,2);
  assert.deepEqual(calls,[['api.music.apple.com','0'],['itunes.apple.com',null],['api.music.apple.com','25'],['api.music.apple.com','0']]);
});

for (const [index, [description, discogsTitle, candidates, matched, tracklist = [...tracks.slice(0, 2), 'Double Split (Original Mix)']]] of [
  ['matching shared-credit remix edition', remix, [album()], true],
  ['remix must not substitute for the original', 'Double Split', [album()], false],
  ['mismatched credits', remix, [album({artistName:'Luke Slater'})], false],
  ['mismatched track count', remix, [album({trackCount:2})], false],
  ['ambiguous editions', remix, [album(),album({collectionId:6783424394})], false],
  ['different mix on an otherwise identical edition', remix, [album()], false, [...tracks.slice(0, 2), 'Double Split (DJ Remix)']],
].entries()) test('Discogs playback: ' + description, async t => {
  const id = String(33333 + index);
  const routes = [];
  t.mock.method(globalThis,'fetch',async input => {
    const url = new URL(input); routes.push(url.host);
    if (url.host === 'api.discogs.com') {
      assert.equal(url.pathname, `/releases/${id}`);
      return Response.json({ id:Number(id), title:discogsTitle, year:2026, artists:[{ name:'Chris Liebing' },{ name:'Luke Slater' }],
        tracklist: tracklist.map(title => ({type_:'track',title})) });
    }
    assert.equal(url.host, 'itunes.apple.com');
    return Response.json({results:url.pathname === '/lookup' ? tracks.map(trackName => ({wrapperType:'track',kind:'song',collectionId:6783424393,trackName})) : candidates});
  });
  assert.equal(typeof history.discogsHistoryPlayback, 'function', 'a card can ask for its release-specific playable source');
  const result = await history.discogsHistoryPlayback('release',id);
  assert.deepEqual(routes.slice(0,2), ['api.discogs.com','itunes.apple.com']);
  assert.equal(result.status, matched ? 'matched' : 'not_found');
  assert.equal(result.appleMusicUrl, matched ? 'https://music.apple.com/de/album/6783424393' : undefined);
});

test('coalesces repeated Discogs playback edition reads', async t => {
  let requests = 0;
  t.mock.method(globalThis,'fetch',async target => {
    assert.equal(new URL(target).pathname,'/masters/43210');
    requests++;
    return Response.json({id:43210}); // No track list, so no iTunes call.
  });
  const results = await Promise.all([history.discogsHistoryPlayback('master','43210'),history.discogsHistoryPlayback('master','43210')]);
  assert.deepEqual(results,[{status:'not_found'},{status:'not_found'}]);
  assert.equal(requests,1);
});

test('playback respects a Discogs Retry-After seen by follow enrichment', async t => {
  const paths = [];
  t.mock.method(globalThis,'fetch',async target => {
    paths.push(new URL(target).pathname);
    return new Response(null,{status:429,headers:{'retry-after':'60'}});
  });
  const enrich = createFollowEnrichment({mb:{discogsProfileIds:async () => ({ids:[],stale:false})}});
  assert.equal((await enrich('label','44210')).partial,true);
  assert.deepEqual(await history.discogsHistoryPlayback('release','44211'),{status:'unavailable'});
  assert.deepEqual(paths,['/labels/44210']);
});
