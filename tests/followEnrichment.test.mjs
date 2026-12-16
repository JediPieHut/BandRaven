import test from 'node:test';
import assert from 'node:assert/strict';
import { createFollowEnrichment } from '../dist/services/followEnrichment.js';
import { createMusicBrainzClient, createMusicBrainzIntelligence } from '../dist/services/musicbrainz.js';

const MBID = 'cccccccc-1111-4111-8111-111111111111';
const OTHER = 'dddddddd-1111-4111-8111-111111111111';
const byname = 'Ephemeral Signal';
const dates = ['2002-06-08','2005-07-14'];
const titles = ['Between Signals','Rising Clouds'];
const orig = (kind = 'artist') => `https://www.discogs.com/${kind}/77`;

function fixture({ kind = 'artist', competing = false, missing = false, disputed = false, wrongStore = false } = {}) {
  const calls = [];
  let time = 0;
  const relation = (type, resource) => ({ type, url:{resource} });
  const fetcher = async (input, init) => {
    const u = new URL(input);
    calls.push(u);
    assert.equal(init.redirect, 'error');
    const { pathname: path, searchParams: query } = u;
    if (u.origin === 'https://api.discogs.com') {
      assert.equal(path, `/${kind}s/77`);
      return Response.json({ id:77, name:byname, urls: wrongStore ? ['https://unrelated-label.bandcamp.com/'] : [] });
    }
    if (u.origin === 'https://musicbrainz.org') {
      const target = { id:MBID, name:byname };
      if (path === '/ws/2/url') {
        assert.equal(query.get('resource'), orig(kind));
        assert.equal(query.get('inc'), `${kind}-rels`);
        return Response.json({ resource:orig(kind), relations:[
          { type:'discogs','target-type':kind,[kind]:target },
          { type:'discogs','target-type':kind === 'artist' ? 'label' : 'artist',[kind === 'artist' ? 'label' : 'artist']:{id:OTHER,name:byname} },
        ] });
      }
      if (path === `/ws/2/${kind}/${MBID}`) return Response.json({ ...target, relations:[
        relation('discogs', orig(kind)), ...(disputed ? [relation('discogs', `https://www.discogs.com/${kind}/78`)] : []),
        ...(kind === 'label' ? [relation('bandcamp','https://verified-press.bandcamp.com/')]
          : [relation('bandcamp','https://another-label.bandcamp.com/album/some-record')]),
      ] });
      assert.equal(path, '/ws/2/release-group');
      assert.equal(query.get('artist'), MBID);
      return Response.json({ 'release-groups': titles.map((title,i) => ({ title,'first-release-date':dates[i],'artist-credit':[{artist:target}] })) });
    }
    assert.equal(u.origin, 'https://itunes.apple.com');
    assert.equal(kind, 'artist');
    if (path === '/search') return Response.json({ results:[111,222].map(artistId => ({ wrapperType:'artist', artistName:byname, artistId })) });
    assert.equal(path, '/lookup');
    const id = Number(query.get('id'));
    if (missing && id === 222) return new Response(null, {status:503,headers:{'Retry-After':'60'}});
    const credited = id === 111 || competing ? id : 111;
    return Response.json({ results:titles.map((title,i) => ({ artistId:credited, wrapperType:'collection', collectionType:'Album', collectionName:title, releaseDate:dates[i] })) });
  };
  const timing = { now:() => time, sleep:async ms => { time += ms; } };
  const mb = createMusicBrainzIntelligence(createMusicBrainzClient({ fetcher, ...timing }));
  return { calls, lookup: () => createFollowEnrichment({ fetcher, mb, ...timing })(kind,'77') };
}

test('artist selection ignores releases credited to a different Apple artist ID and a label storefront', async () => {
  const { lookup, calls } = fixture({wrongStore:true});
  const { links, partial } = await lookup();
  assert.deepEqual(links, {discogs:orig(),musicbrainz:`https://musicbrainz.org/artist/${MBID}`,apple_music:'https://music.apple.com/de/artist/111'});
  assert.equal(partial, false);
  assert.deepEqual(calls.filter(u => u.pathname === '/lookup').map(u => u.searchParams.get('id')), ['111','222']);
});

test('a second corroborated Apple identity or a failed competing catalogue lookup leaves Apple blank', async () => {
  for (const options of [{competing:true}, {missing:true}]) {
    const { links, partial } = await fixture(options).lookup();
    assert.deepEqual(links, {discogs:orig(),musicbrainz:`https://musicbrainz.org/artist/${MBID}`});
    assert.equal(partial, Boolean(options.missing));
  }
});

test('a disputed MusicBrainz bridge does not carry its links to Discogs', async () => {
  const { lookup, calls } = fixture({disputed:true});
  assert.deepEqual((await lookup()).links, {discogs:orig()});
  assert.equal(calls.some(u => u.origin === 'https://itunes.apple.com'), false);
});

test('label enrichment requires label relationships and never searches Apple', async () => {
  const { links, partial } = await fixture({kind:'label'}).lookup();
  assert.deepEqual(links, {discogs:orig('label'),musicbrainz:`https://musicbrainz.org/label/${MBID}`,bandcamp:'https://verified-press.bandcamp.com/'});
  assert.equal(partial, false);
});
