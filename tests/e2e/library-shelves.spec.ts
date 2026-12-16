import { test, expect, type BrowserContext } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

// The real shell, scripts and player run in Chromium. Only HTTP boundaries are fixtures.
const origin = 'https://bandraven-library.test';
const artist = { id: 'one', name: 'Parallel Lines', matchStatus: 'matched', matchedLinks: { discogs: 'https://www.discogs.com/artist/123' } };
const label = { id: 'one', name: 'Parallel Lines', matchStatus: 'matched', matchedLinks: { discogs: 'https://www.discogs.com/label/420' } };
const legacy = { id: 'legacy', name: 'Name Only Press', matchStatus: 'unmatched' };
const artwork = ['#9f506c', '#597583', '#9d7042', '#606386', '#4b827b'];
const release = (id: string, title: string, date: string, extra = {}) => ({
  id, title, artistName: 'Parallel Lines', releaseDate: date, coverUrl: `${origin}/cover/${id}`, ...extra,
});
async function fixture(context: BrowserContext, empty = false) {
  const requests: string[] = [];
  let labelReads = 0;
  const artistRows = [release('a2', 'Second Transmission', '2022-10-19', { artistId: 'one', source: 'musicbrainz', label: 'Fixture Credit', coverUrl: null }),
    release('a2-dc', 'Second Transmission', '2022-10-19', { artistId: 'one', source: 'discogs', label: 'Fixture Credit', coverUrl: null, deepLinks: { discogs: 'https://www.discogs.com/release/123' } }),
    release('wrong', 'Unrelated Namesake', '2023-02-01', { artistId: 'another' }),
    release('a1', 'First Transmission', '1999-02-01', { artistId: 'one', deepLinks: { bandcamp: 'https://parallel.bandcamp.com/album/first-transmission' } })];
  const labelRows = ['Exit at Dawn', 'Half Speed', 'After Hours', 'Night Signal', 'Side Road'].map((title, i) =>
    release(`l${i}`, title, `200${9-i}-05-12`, { artistId: 'another', source: 'discogs', deepLinks: {
      _label_discogs_ids: '420', discogs: `https://www.discogs.com/release/${8200 + i}`,
    } }));
  const embed = 'https://embed.music.apple.com/de/album/123';
  let releaseHydration: () => void = () => {};
  const mediaReady = new Promise<void>(resolve => { releaseHydration = resolve; });
  await context.route('**/*', async route => {
    const url = new URL(route.request().url()), path = url.pathname;
    if (url.href === embed) return route.fulfill({ contentType: 'text/html', body: '<button onclick="this.textContent=\'Fixture playing\'">Play fixture</button>' });
    if (url.origin !== origin) return route.abort();
    const method = route.request().method();
    requests.push(`${method} ${path}`);
    if (path === '/app.html' || /^\/br\/[\w./-]+$/.test(path)) {
      const file = path === '/app.html' ? 'BandRaven.html' : path.slice(1);
      try { return await route.fulfill({ path: resolve(file), body: await readFile(resolve(file)) }); } catch { return route.fulfill({ status: 404 }); }
    }
    if (path.startsWith('/cover/')) {
      const id = path.split('/').at(-1)!;
      const idx = Number(id.slice(1)) % artwork.length;
      return route.fulfill({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300" viewBox="0 0 300 300"><rect width="300" height="300" fill="${artwork[idx]}"/><circle cx="${100+idx*24}" cy="147" r="92" fill="none" stroke="#efe6db" stroke-width="2"/><path d="M0 ${210-idx*20}L300 ${fitted(idx)} M0 ${230-idx*20}L300 ${fitted(idx)+20}" stroke="#efe6db" fill="none"/><text x="19" y="278" fill="#efe6db" font-family="monospace" font-size="15">PARALLEL / ${id.toUpperCase()}</text></svg>` });
    }
    if (method !== 'GET') return route.fulfill({ status: 405, json: {} });
    if (path === '/me') return route.fulfill({ json: { user: { id: 'fixture', email: 'fixture@example.com', username: 'fixture', displayName: 'Fixture', subscriptionStatus: 'pro', emailVerified: true } } });
    if (path === '/library/artists') return route.fulfill({ json: { artists: empty ? [] : [artist] } });
    if (path === '/library/labels') return route.fulfill({ json: { labels: empty ? [] : [label, legacy] } });
    if (path === '/library/artists/one/releases') return route.fulfill({ json: { releases: artistRows } });
    if (path === '/library/releases/a2-dc/media') {
      await mediaReady;
      return route.fulfill({ json: { coverUrl: `${origin}/cover/a2`, appleMusicUrl: 'https://music.apple.com/de/album/123' } });
    }
    if (/^\/library\/releases\/l[0-4]\/media$/.test(path)) return route.fulfill({ json: { coverUrl: `${origin}/cover/${path.split('/')[3]}` } });
    if (path === '/library/labels/one/release-covers') return route.fulfill({ json: { covers: labelRows.slice(0, 4).map(row => row.coverUrl) } });
    if (path === '/library/labels/one/releases') {
      if (++labelReads === 1) return route.fulfill({ status: 503, json: { error: 'unavailable' } });
      return route.fulfill({ json: { label, releases: labelRows.map((row, i) => i < 2 ? { ...row, coverUrl: null } : row) } });
    }
    if (path === '/library/labels/legacy/releases') return route.fulfill({ json: { label: legacy, releases: [release('x1', 'Unverified Pressing', '2005-05-01')] } });
    return route.fulfill({ json: { releases: [], items: [] } });
  });
  return { requests, releaseHydration };
}
function fitted(i: number) { return 73 + i * 18; }

test.use({ serviceWorkers: 'block' });
for (const width of [1440, 390, 320]) test(`Library shelves show historical releases by follow ID at ${width}px`, async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width < 500, serviceWorkers: 'block', reducedMotion: 'reduce' });
  try {
    const { requests, releaseHydration } = await fixture(context);
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${origin}/app.html#library`);
    const artists = page.locator('.lib-list[data-kind=artist]');
    const labels = page.locator('.lib-list[data-kind=label]');
    await expect(artists.getByRole('heading', { name: 'First Transmission' })).toBeVisible({ timeout: 3500 });
    await expect(artists.getByRole('heading', { name: 'Second Transmission' })).toHaveCount(1);
    expect((await artists.locator('.rel-art').first().boundingBox())!.y).toBeLessThan(800);
    const viewport = (await page.locator('#main').boundingBox())!;
    const controls = await artists.locator('.lib-row button, .lib-row a, .lib-check, .rel-card-action').evaluateAll(elements => elements.map(el => {
      const { left, right, height } = el.getBoundingClientRect();
      return { left, right, height };
    }));
    for (const control of controls) {
      expect(control.left).toBeGreaterThanOrEqual(viewport.x);
      expect(control.right).toBeLessThanOrEqual(viewport.x + viewport.width);
      expect(control.height).toBeGreaterThanOrEqual(44);
    }
    await expect(page.getByText('Unrelated Namesake')).toHaveCount(0);
    await expect(artists.getByRole('link', { name: 'Open on Bandcamp' })).toHaveAttribute('href', 'https://parallel.bandcamp.com/album/first-transmission');
    const player = artists.getByRole('button', { name: 'Open player' });
    await expect(player).toHaveCount(0);
    await expect.poll(() => requests.includes('GET /library/releases/a2-dc/media')).toBe(true);
    releaseHydration();
    await expect(player).toBeVisible();
    const cover = artists.locator('.rel-card[data-id=a2] .rel-art img');
    await expect(cover).toHaveAttribute('src', `${origin}/cover/a2`);
    await expect.poll(() => cover.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    const jump = page.getByRole('button', { name: 'Jump to labels' });
    if (width < 500) await jump.tap(); else await jump.click();
    await labels.getByRole('button', { name: 'Retry releases' }).click();
    await expect(labels.getByRole('heading', { name: 'Exit at Dawn' })).toBeVisible();
    await expect(labels.getByText('Save a Discogs or MusicBrainz label profile to see its releases.')).toBeVisible();
    await expect(labels.getByText('Unverified Pressing')).toHaveCount(0);
    await expect(labels.locator('.lib-profile-art img')).toHaveCount(4);
    expect(requests).toContain('GET /library/labels/one/release-covers');
    await expect.poll(() => labels.locator('.lib-profile-art img').evaluateAll(imgs => imgs.every(img => (img as HTMLImageElement).naturalWidth > 0))).toBe(true);
    await expect(labels.locator('.rel-card[data-id=l0] .rel-art img')).toHaveAttribute('src', `${origin}/cover/l0`);
    const first = await labels.locator('.rel-card').first().elementHandle();
    await labels.getByRole('button', { name: 'Show more releases' }).click();
    await expect(labels.getByRole('heading', { name: 'Side Road' })).toBeVisible();
    expect(await first?.evaluate(el => el.isConnected)).toBe(true);
    const screenshotDir = process.env.BANDRAVEN_TEST_LIBRARY_SCREENSHOTS;
    if (screenshotDir) {
      await page.locator('#main').evaluate(el => { el.scrollTop = 0; });
      await page.mouse.move(0, 0);
      await page.screenshot({path: resolve(screenshotDir, `library-${width}.png`)});
      await page.getByRole('button', { name: 'Jump to artists' }).click();
      await page.mouse.move(0, 0);
      await page.screenshot({path: resolve(screenshotDir, `library-artists-${width}.png`)});
      await jump.click();
      await page.mouse.move(0, 0);
      await page.screenshot({path: resolve(screenshotDir, `library-labels-${width}.png`)});
    }
    if (width < 500) await player.tap(); else await player.click();
    await page.getByRole('button', { name: 'Load Apple Music' }).click();
    const frame = page.frameLocator('#playerDock iframe').getByRole('button', { name: 'Play fixture' });
    await frame.click();
    await expect(page.frameLocator('#playerDock iframe').getByText('Fixture playing')).toBeVisible();
    const nav = page.locator(`${width < 500 ? '#tabbar' : '#railNav'} [data-route=releases]`);
    await nav.click();
    await expect(page).toHaveURL(/#releases$/);
    await expect(page.frameLocator('#playerDock iframe').getByText('Fixture playing')).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThan(2);
    expect(requests.filter(r => r.includes('legacy/releases'))).toEqual([]);
    expect(requests.filter(r => !r.startsWith('GET '))).toEqual([]);
    expect(errors).toEqual([]);
  } finally { await context.close(); }
});

test('A Library-only edition opens the shared Bandcamp attachment sheet without losing a profile draft', async ({ context, page }) => {
  const { requests, releaseHydration } = await fixture(context);
  releaseHydration();
  await page.goto(`${origin}/app.html#library`);
  const artists = page.locator('.lib-list[data-kind=artist]');
  await artists.getByRole('button', { name: 'Edit profile' }).click();
  const draft = artists.locator('input[data-key=name]');
  await draft.fill('Unsaved account edit');
  await artists.locator('.rel-card[data-id=a1]').getByRole('button', { name: 'Release details' }).click();
  await expect(page.getByText('Add Bandcamp player', {exact: true})).toBeVisible();
  await page.getByText('Add Bandcamp player', {exact: true}).click();
  await expect(page.locator('#sheetBandcampPlayer')).toBeVisible();
  await page.locator('#sheetClose').click();
  await expect(draft).toHaveValue('Unsaved account edit');
  expect(requests.filter(r => !r.startsWith('GET '))).toEqual([]);
});

test('Empty library invites follows without requesting a catalogue', async ({ context, page }) => {
  const { requests } = await fixture(context, true);
  await page.goto(`${origin}/app.html#library`);
  await expect(page.getByText('No artists yet')).toBeVisible();
  await expect(page.getByText('No labels yet')).toBeVisible();
  expect(requests.some(r => /\/(artists|labels)\/.*\/releases$/.test(r))).toBe(false);
});

test('Demo Library plays through the same dock without account reads or writes', async ({ context, page }) => {
  const { requests } = await fixture(context);
  await page.goto(`${origin}/app.html?demo=1#library`);
  const button = page.locator('.lib-shelf').getByRole('button', { name: 'Play preview' }).first();
  await button.click();
  await expect.poll(() => page.evaluate(() => (window as any).BR.player.audio.currentTime)).toBeGreaterThan(0.1);
  expect(requests.filter(r => /\s\/(?:me|library)(?:\/|$)/.test(r))).toEqual([]);
});
