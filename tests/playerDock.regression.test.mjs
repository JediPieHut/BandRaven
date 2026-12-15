import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const read = file => readFile(new URL(`../${file}`, import.meta.url), 'utf8');
async function player(demo) {
  const window = { BRDemo: demo ? {} : null, location: { origin: 'https://local.invalid' } };
  vm.runInNewContext(await read('br/player-dock.js'), { window, URL });
  return window.BRPlayerDock;
}

const apple = 'https://music.apple.com/de/album/fictional-lp/123456789?i=123456790';
const bandcamp = 'https://fictional-label.bandcamp.com/album/fictional-lp';

test('canonical providers have their own embed and original; a Bandcamp link alone only links out', async () => {
  const dock = await player();
  const options = dock.sources({ deepLinks: { apple_music: apple, bandcamp, bc_album_id: '4123456789' } });
  assert.equal(options.find(x => x.key === 'apple').href, apple);
  assert.equal(options.find(x => x.key === 'apple').src, apple.replace('//music.', '//embed.music.'));
  assert.match(options.find(x => x.key === 'bandcamp').src, /^https:\/\/bandcamp\.com\/EmbeddedPlayer\/album=4123456789\//);
  const [linkOnly] = dock.sources({ deepLinks: { bandcamp } });
  assert.equal(linkOnly.href, bandcamp);
  assert.equal(linkOnly.src, null);
});

test('provider lookalikes, arbitrary iframe HTML and malformed identifiers are rejected', async () => {
  const dock = await player();
  for (const rel of [
    { amEmbedUrl: 'https://embed.music.apple.com.evil.invalid/de/album/1234' },
    { amEmbedUrl: 'https://embed.music.apple.com:999/de/album/1234' },
    { amEmbedUrl: 'https://embed.music.apple.com/de/playlist/1234' },
    { amEmbedUrl: '<iframe src="https://embed.music.apple.com/de/album/1234">' },
    { amEmbedUrl: 'https://embed.music.apple.com/de/album/1234?i=nope' },
    { deepLinks: { bandcamp: 'https://fictional-label.bandcamp.com.evil.invalid/album/test' } },
    { deepLinks: { bc_album_id: '42/size=large' } },
    { deepLinks: { bc_album_id: '0042' } },
  ]) assert.equal(dock.sources(rel).length, 0, JSON.stringify(rel));
});

test('only the four owned demo clips are playable, only in demo mode', async () => {
  const demo = await player(true);
  assert.ok(demo.demoClip('/br/demo-audio/1.mp3'));
  for (const url of ['/br/demo-audio/5.mp3', '/br/demo-audio/1.mp3?other', 'https://outside.invalid/br/demo-audio/1.mp3', '/br/demo-audio/../demo-audio/1.mp3']) {
    assert.equal(demo.demoClip(url), null);
  }
  assert.equal((await player()).demoClip('/br/demo-audio/1.mp3'), null);
  assert.equal(demo.sources({ deepLinks: { apple_music: apple, bandcamp, bc_album_id: '4123456789' } }).length, 0);
});

test('the service worker sends audio straight to the network with no cache or offline fallback', async () => {
  const handlers = {}, calls = [];
  const response = { status: 206 };
  vm.runInNewContext(await read('br/sw.js'), {
    self: { location: { origin: 'https://local.invalid' }, addEventListener: (name, fn) => { handlers[name] = fn; } },
    URL,
    get caches() { assert.fail('Audio must not touch Cache Storage'); },
    fetch(request, init) { calls.push([request.url, init.cache]); return Promise.resolve(response); },
  });
  for (const [pathname, destination] of [['/br/demo-audio/1.mp3', ''], ['/other/audio.wav', 'audio']]) {
    const url = 'https://local.invalid' + pathname;
    let result;
    handlers.fetch({ request: { url, destination, method: 'GET' }, respondWith(value) { result = value; } });
    assert.equal(await result, response);
    assert.deepEqual(calls.at(-1), [url, 'no-store']);
  }
});
