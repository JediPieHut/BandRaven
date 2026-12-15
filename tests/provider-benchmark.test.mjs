import test from 'node:test';
import assert from 'node:assert/strict';
import { publicTransport } from '../scripts/benchmark-providers.mjs';

test('only documented public GET endpoints are sent without credentials or redirects', async () => {
  const calls = [];
  const t = publicTransport({ send: async (url, init) => {
    calls.push([String(url), init]);
    return Response.json({ results: [] });
  } });
  const safe = 'https://itunes.apple.com/search?term=fl%C3%B6r';
  for (const [url, options] of [
    ['https://bandraven.com/ready', {}], ['https://name.bandcamp.com/music', {}],
    ['https://api.music.apple.com/v1/catalog/de/search', {}], ['https://api.discogs.com/database/search', {}],
    ['https://user@itunes.apple.com/search', {}], [`${safe}&token=fictional`, {}],
    [safe, { headers: { Authorization: 'fictional' } }], [safe, { method: 'POST' }],
  ]) await assert.rejects(t.fetch(url, options), /Blocked/);
  assert.equal((await t.fetch(safe)).status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][1].method, 'GET');
  assert.equal(calls[0][1].redirect, 'error');
  assert.equal(new Headers(calls[0][1].headers).has('Authorization'), false);
});

test('rate limit stops the provider lane without affecting other catalogues', async () => {
  let calls = 0;
  const t = publicTransport({ send: async () => {
    calls++;
    return new Response(null, { status: 429, headers: { 'Retry-After': '60' } });
  } });
  const safe = 'https://itunes.apple.com/search?term=fl%C3%B6r';
  assert.equal((await t.fetch(safe)).status, 429);
  await assert.rejects(t.fetch(safe), /halted/);
  assert.equal((await t.fetch('https://musicbrainz.org/ws/2/artist?fmt=json')).status, 429);
  assert.equal(calls, 2);
});
