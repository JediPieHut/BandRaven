import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';

const origin = 'http://bandraven.test';
const johnsonApple = 'https://music.apple.com/de/album/1881843379';
const clergyApple = 'https://music.apple.com/de/album/6766476309';
const johnsonCover = 'https://is1-ssl.mzstatic.com/image/johnson/600x600bb.jpg';
const clergyCover = 'https://is1-ssl.mzstatic.com/image/clergy/600x600bb.jpg';
const movingCover = 'https://is1-ssl.mzstatic.com/image/moving-pressure/600x600bb.jpg';
const movingEarlierCover = 'https://is1-ssl.mzstatic.com/image/moving-pressure-earlier/600x600bb.jpg';
const blockedCover = 'https://i.discogs.com/blocked.jpg';
const musicbrainz = 'https://musicbrainz.org/release/12345678-1234-1234-1234-123456789abc';
const discogs = 'https://www.discogs.com/release/37092441';
// Test-only identifier: do not suggest an unverified Bandcamp edition for Johnson’s Theme.
const bandcampCode = 'https://bandcamp.com/EmbeddedPlayer/album=4123456789/size=large/';
const bandcampFrame = 'https://bandcamp.com/EmbeddedPlayer/album=4123456789/size=large/bgcol=333333/linkcol=0f91ff/tracklist=false/artwork=small/transparent=true/';
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600"><rect width="600" height="600" fill="#8ac"/></svg>';
const base = { artistName: 'Rene Wise', artistId: 'rene', label: 'Dekmantel', releaseDate: '2026-04-17', coverUrl: null };
const release = { ...base, id: 'johnson-a', title: "Johnson's Theme - EP", source: 'apple_music', releaseType: 'EP', deepLinks: { apple_music: johnsonApple } };
const clergy = { id: 'clergy-d', artistName: 'Obscure Shape', artistId: 'obscure', label: 'Clergy',
  title: 'Clergy Splits [02-A]', releaseDate: '2026-05-14', source: 'discogs', deepLinks: { discogs: 'https://www.discogs.com/release/38504433' } };
const extra = { ...clergy, id: 'clergy-other', title: 'Clergy Splits [02-B]', deepLinks: { discogs: 'https://www.discogs.com/release/80802' } };
const releases = [release, { ...base, id: 'johnson-m', title: 'Johnson’s Theme', source: 'musicbrainz', deepLinks: { musicbrainz } },
  { ...base, id: 'johnson-d', title: "Johnson's Theme", source: 'discogs', releaseType: 'Album', deepLinks: { discogs } }, clergy, extra];

for (const width of [390, 1440]) test(`existing release covers, exact edition playback and label sleeves at ${width}px`, async t => {
  const browser = await chromium.launch({ executablePath: process.env.BR_CHROMIUM || undefined });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width < 600, serviceWorkers: 'block', reducedMotion: 'reduce' });
  const frames = [], writes = [], errors = [];
  let johnsonMediaReads = 0;
  const makeFrame = (href) => href.replace('//music.', '//embed.music.');
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname;
    if ([johnsonCover, clergyCover, movingCover, movingEarlierCover].includes(url.href)) return route.fulfill({ contentType: 'image/svg+xml', body: svg });
    if (url.href === blockedCover) return route.fulfill({ status: 403, body: '' });
    if ([makeFrame(johnsonApple), makeFrame(clergyApple), bandcampFrame].includes(url.href)) {
      frames.push(url.href);
      return route.fulfill({ contentType: 'text/html', body: '<button onclick="this.textContent=\'Fixture playing\'">Play</button>' });
    }
    if (url.origin !== origin) return route.abort();
    if (path === '/app.html') return route.fulfill({ path: new URL('../BandRaven.html', import.meta.url).pathname, contentType: 'text/html' });
    if (/^\/br\/[a-z0-9-]+\.(?:js|css)$/.test(path)) return route.fulfill({ path: new URL('..' + path, import.meta.url).pathname,
      contentType: path.endsWith('.js') ? 'application/javascript' : 'text/css' });
    if (path === '/library/releases/johnson-a/media' && ++johnsonMediaReads === 1 && width < 600) {
      return route.fulfill({ json: { coverUrl: null, incomplete: true } });
    }
    if (request.method() !== 'GET') {
      writes.push([request.method(), path, request.postDataJSON()]);
      if (path === '/library/releases/johnson-a/bandcamp-player') {
        release.deepLinks = { ...release.deepLinks, _bc_manual_embed: 'album:4123456789' };
        return route.fulfill({ json: { deepLinks: release.deepLinks } });
      }
      return route.fulfill({ status: 405, json: {} });
    }
    const data = {
      '/me': { user: { id: 'fixture', displayName: 'Fixture listener', emailVerified: true } },
      '/me/preferences': { preferences: { autoSync: false } }, '/me/billing': { plan: 'free' },
      '/library/artists': { artists: [] }, '/library/labels': { labels: [{ id: 'clergy', name: 'Clergy' }, { id: 'moving', name: 'Moving Pressure' }] },
      '/library/releases': { releases, nextCursor: null }, '/library/labels/clergy/release-covers': { covers: [clergyCover] },
      '/library/labels/moving/release-covers': { covers: [blockedCover, movingCover, movingEarlierCover] },
      '/library/labels/clergy/releases': { releases: [clergy, extra] },
      '/library/releases/johnson-a/media': { coverUrl: johnsonCover, appleMusicUrl: null },
      '/library/releases/clergy-d/media': { coverUrl: clergyCover, appleMusicUrl: clergyApple },
      '/library/releases/clergy-other/media': { coverUrl: null, appleMusicUrl: null },
      '/library/releases/johnson-a': { release }, '/library/releases/clergy-d': { release: clergy },
    };
    return route.fulfill({ json: data[path] || {} });
  });
  t.after(() => { release.deepLinks = { apple_music: johnsonApple }; });
  const page = await context.newPage();
  page.on('pageerror', err => errors.push(err.message));
  await page.clock.install({ time: new Date('2026-12-16T12:00:00Z') });
  await page.goto(origin + '/app.html#releases');
  const card = page.locator('#relGrid .rel-card').filter({ hasText: /Johnson.s Theme/u });
  await expect(card).toHaveCount(1);
  await card.scrollIntoViewIfNeeded();
  if (width < 600) {
    await expect.poll(() => johnsonMediaReads).toBe(1);
    await expect(card.locator('.rel-art img')).toHaveCount(0);
  }
  await expect.poll(() => card.locator('.rel-art img').evaluate(img => img.naturalWidth), { timeout: 15000 }).toBe(600);
  assert.equal(johnsonMediaReads, width < 600 ? 2 : 1);
  await expect(card.locator('.rel-srcs')).toHaveText('AMDCMB');
  await card.locator('.rel-art').click();
  await expect(page.locator('#sheet').getByRole('link', { name: 'MusicBrainz' })).toHaveAttribute('href', musicbrainz);
  await expect(page.locator('#sheet').getByRole('link', { name: 'Discogs' })).toHaveAttribute('href', discogs);
  assert.deepEqual(frames, []);
  assert.deepEqual(writes, []);
  await page.getByText('Add Bandcamp player', { exact: true }).click();
  await page.getByLabel('Embed code or player URL').fill(bandcampCode);
  await page.getByLabel('This player is for this release.').check();
  await page.getByRole('button', { name: 'Save Bandcamp player' }).click();
  await expect(page.getByText('Add Bandcamp player', { exact: true })).toHaveCount(0);
  assert.deepEqual(writes, [['PUT', '/library/releases/johnson-a/bandcamp-player', { embed: bandcampCode, confirmed: true }]]);
  await page.locator('#sheetPlayCta').click();
  await page.getByRole('button', { name: 'Load Bandcamp' }).click();
  const fixture = page.frameLocator('#pdockEmbed iframe');
  await fixture.getByRole('button', { name: 'Play' }).click();
  await expect(fixture.getByRole('button', { name: 'Fixture playing' })).toBeVisible();
  await page.locator('#sheetClose').click();
  await page.locator('#pdockToggle').click();
  await expect(page.locator('#pdockEmbed iframe')).toHaveCount(1);
  await page.locator('[data-rel-tab="labels"]').click();
  const moving = page.locator('#labelsGrid [data-label-id="moving"] .lbl-art img');
  await expect(moving).toHaveCount(2);
  await expect(moving.first()).toHaveAttribute('src', movingCover);
  const label = page.locator('#labelsGrid [data-label-id="clergy"]');
  await expect.poll(() => label.locator('.lbl-art img').evaluate(img => img.naturalWidth)).toBe(600);
  await label.locator('.lbl-art').click();
  const clergyCard = page.locator('#labelsGrid .rel-card[data-id="clergy-d"]');
  await expect(clergyCard.locator('.rel-srcs')).toHaveText('AMDC');
  await expect(page.locator('#labelsGrid [data-id="clergy-other"] .rel-card-player')).toHaveCount(0);
  await clergyCard.getByRole('button', { name: 'Open player' }).click();
  await page.getByRole('button', { name: 'Load Apple Music' }).click();
  await expect(page.locator('#pdockEmbed iframe')).toHaveAttribute('src', makeFrame(clergyApple));
  assert.deepEqual(frames, [bandcampFrame, makeFrame(clergyApple)]);
  assert.deepEqual(errors, []);
});
