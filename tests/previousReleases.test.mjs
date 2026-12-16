import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import test from 'node:test';
import { followingOlderWindow, previousWindow, PreviousBudget, readPreviousPage } from '../dist/services/previousReleases.js';

const window = { since:'2024-02-29', until:'2024-05-30' };
const start = { page:1, entry:0 };

test('previous release windows use UTC calendar arithmetic, clamp leap months, and share no dates', () => {
  assert.deepEqual(previousWindow('2024-05-31'), window);
  assert.deepEqual(followingOlderWindow(window), { since:'2023-11-29', until:'2024-02-28' });
  assert.deepEqual(previousWindow('2023-05-31'), { since:'2023-02-28', until:'2023-05-30' });
});

test('Apple backfill only persists exact artist ID credits and constructs official album/player URLs', async t => {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve:'prime256v1' });
  const env = { APPLE_KEY_ID:'fixture-key', APPLE_TEAM_ID:'fixture-team', APPLE_PRIVATE_KEY_PATH:undefined,
    APPLE_PRIVATE_KEY:privateKey.export({ type:'pkcs8', format:'pem' }) };
  for (const [k,v] of Object.entries(env)) {
    const prior = process.env[k];
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
    t.after(() => { if (prior === undefined) delete process.env[k]; else process.env[k] = prior; });
  }
  const album = (id, credit, releaseDate = window.since) => ({ id,
    attributes:{ name:`Album ${id}`, artistName:'Exact Name', releaseDate, url:'https://example.invalid/' },
    relationships:{ artists:{ data:credit ? [{ id:credit, type:'artists' }] : [] } } });
  t.mock.method(globalThis,'fetch',async (input, options) => {
    const url = new URL(input);
    assert.equal(url.origin,'https://api.music.apple.com');
    assert.equal(url.pathname,'/v1/catalog/gb/artists/123/albums');
    assert.equal(url.searchParams.get('offset'),'0');
    assert.match(options.headers.Authorization,/^Bearer /);
    assert.equal(options.redirect,'error');
    return Response.json({ data:[album('1234','123'),album('1235','456'),album('1236'),album('bad','123'),album('1237','123','2024-02')] });
  });
  const r = await readPreviousPage({ key:'test', kind:'artist', id:'123', name:'Exact Name', provider:'apple_music', storefront:'gb' },window,start,new PreviousBudget());
  assert.equal(fetch.mock.callCount(),1);
  assert.equal(r.cursor,null);
  assert.deepEqual(r.rows.map(x => [x.title,x.deepLinks.apple_music,x.amEmbedUrl]),[
    ['Album 1234','https://music.apple.com/gb/album/1234','https://embed.music.apple.com/gb/album/1234']]);
});

test('MusicBrainz backfill combines an inclusive indexed range with structured label ID attribution', async t => {
  const id = '11111111-1111-4111-8111-111111111111';
  const other = '22222222-2222-4222-8222-222222222222';
  const release = (id, label, date = window.until) => ({ id, date, title:'Scoped release',
    'artist-credit':[{ name:'Fixture Artist', artist:{ id:other, name:'Fixture Artist' } }],
    'label-info':[{ label:{ id:label, name:'Same label name' } }] });
  t.mock.method(globalThis,'fetch',async input => {
    const url = new URL(input);
    assert.equal(url.origin,'https://musicbrainz.org');
    assert.equal(url.pathname,'/ws/2/release');
    assert.equal(url.searchParams.get('query'),`laid:${id} AND date:[${window.since} TO ${window.until}]`);
    assert.equal(url.searchParams.get('offset'),'0');
    return Response.json({ count:3, releases:[release(id,id),release(other,other),release(other,id,'2024-05')] });
  });
  const r = await readPreviousPage({ key:'test', kind:'label', id, name:'Same label name', provider:'musicbrainz' },window,start,new PreviousBudget());
  assert.equal(r.cursor,null);
  assert.deepEqual(r.rows.map(x => [x.deepLinks.musicbrainz,x.deepLinks._label_mbids,x.amEmbedUrl]),[
    [`https://musicbrainz.org/release/${id}`,id,null]]);
});

test('MusicBrainz backfill carries the canonical group ID across different pressings', async t => {
  const artist = '11111111-1111-4111-8111-111111111119';
  const group = '22222222-2222-4222-8222-222222222229';
  t.mock.method(globalThis,'fetch',async () => Response.json({count:2,releases:[
    '33333333-3333-4333-8333-333333333339','44444444-4444-4444-8444-444444444449',
  ].map(id => ({id, title:'Pressing', date:window.since,'release-group':{id:group},
    'artist-credit':[{artist:{id:artist,name:'Test artist'}}]}))}));
  const r = await readPreviousPage({key:'test',kind:'artist',provider:'musicbrainz',id:artist,name:'Test artist'},window,start,new PreviousBudget());
  assert.deepEqual(r.rows.map(row => row.deepLinks._mb_release_group), [group,group]);
});

test('an unordered Discogs label page can contain a newer result at the scan ceiling', async t => {
  t.mock.method(globalThis,'fetch',async input => {
    const url = new URL(input);
    assert.equal(url.pathname, '/labels/788889/releases');
    return Response.json({pagination:{page:12,pages:900},releases:[
      {id:1001,title:'Out of range',artist:'Test artist',released:'1970-01-03'},
      {id:1002,title:'In range',artist:'Test artist',released:window.since},
    ]});
  });
  const r = await readPreviousPage({key:'test',kind:'label',provider:'discogs',id:'788889',name:'Test press'},window,{page:12,entry:0},new PreviousBudget());
  assert.deepEqual(r.rows.map(row => row.title),['In range']);
  assert.equal(r.cursor,null);
  assert.equal(r.skipped,true);
});
