import assert from 'node:assert/strict';
import test from 'node:test';
import { canonicalProfile, resolveProfileLink } from '../dist/utils/profileLinks.js';
import * as releases from '../dist/services/releaseSearch.js';
import { openPage, saveChoice } from '../extension/workflow.js';

const storefront = 'https://fictional-label.bandcamp.com/';

test('Bandcamp profile links require typed confirmation; no profile or release resolver sends a provider request', async t => {
  const fetcher = t.mock.method(globalThis, 'fetch', async () => { throw new Error('network not allowed'); });
  assert.equal(canonicalProfile(`${storefront}music?from=fixture`, 'label'), storefront);
  for (const url of [storefront, `${storefront}album/fixture`, `${storefront}track/fixture`]) {
    await assert.rejects(resolveProfileLink(url), { status: 422 });
  }
  assert.equal(fetcher.mock.callCount(), 0);
});

test('retired Bandcamp catalogue paths abstain even with a manually linked storefront', async t => {
  const fetcher = t.mock.method(globalThis, 'fetch', async () => { throw new Error('network not allowed'); });
  assert.deepEqual(await releases.searchBandcampBands('Fictional'), []);
  assert.deepEqual(await releases.searchBandcampLabelReleases('Fictional', 12, { bandcampHost: 'fictional-label.bandcamp.com' }), []);
  assert.equal(await releases.findBandcampRelease('Fictional', 'Undertow'), null);
  assert.equal(await releases.resolveBandcampUrlFromAlbumId('1', 'Fictional', 'Undertow'), null);
  assert.deepEqual(await releases.resolveBandcampEmbed(`${storefront}album/fixture`), { albumId: null, coverArt: null, artistName: null });
  assert.equal(fetcher.mock.callCount(), 0);
});

test('extension never reads Bandcamp pages or calls resolve; only a typed name and kind can save a profile', async () => {
  const calls = [];
  const send = async (path, body) => { calls.push([path, body]); return { status: 'linked', kind: body.kind, name: body.name }; };
  const readPage = () => { throw new Error('do not read Bandcamp DOM'); };
  assert.deepEqual(await openPage(`${storefront}album/fixture`, send, readPage), { state: 'bandcampRelease' });
  assert.deepEqual(await openPage(`${storefront}music?from=fixture`, send, readPage), { state: 'manual', url: storefront });
  assert.equal(calls.length, 0);
  assert.equal((await saveChoice({ url: storefront, name: '', kind: 'label' }, send)).state, 'error');
  assert.equal((await saveChoice({ url: storefront, name: 'Fictional Label', kind: 'label' }, send)).state, 'saved');
  assert.deepEqual(calls, [['import-link', { url: storefront, name: 'Fictional Label', kind: 'label' }]]);
});
