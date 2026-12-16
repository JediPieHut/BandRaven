/// <reference types="node" />
import { test, expect } from '@playwright/test';
import { join } from 'node:path';

const title = 'The Longest Night at the End of the Platform: Collected Recordings, Alternate Takes and Rehearsals';
const artistName = 'The Municipal Archive for Unfinished Transmissions and Accidental Recordings';
const apple = 'https://music.apple.com/de/album/the-longest-night/123456789';
const bandcamp = 'https://fixture-label.bandcamp.com/album/the-longest-night';
const appleFrame = apple.replace('//music.', '//embed.music.');
const bandcampFrame = 'https://bandcamp.com/EmbeddedPlayer/album=4123456789/size=large/bgcol=333333/linkcol=0f91ff/tracklist=false/artwork=small/transparent=true/';
const release = { id: 'release-fixture', title, artistName, releaseDate: '2026-12-15', releaseType: 'Album', source: 'APPLE',
  deepLinks: { apple_music: apple, bandcamp, bc_album_id: '4123456789' },
  tracks: [{ name: 'Never use this URL', previewUrl: 'https://invalid.invalid/preview.mp3' }] };
const linkOnly = { id: 'link-fixture', title: 'Link only', artistName, releaseDate: '2026-12-14', source: 'BANDCAMP', deepLinks: { bandcamp } };

for (const width of [320, 390, 1440]) {
  test(`official provider requests are deliberate and share one dock at ${width}px`, async ({ browser, baseURL }, info) => {
    const mobile = width <= 880;
    const context = await browser.newContext({ baseURL, viewport: { width, height: 844 }, hasTouch: mobile, isMobile: mobile, reducedMotion: 'reduce', serviceWorkers: 'block' });
    const origin = new URL(baseURL!).origin;
    const frames: string[] = [], api: string[] = [], unexpected: string[] = [], errors: string[] = [];
    try {
      await context.route('**/*', route => {
        const address = route.request().url(), url = new URL(address);
        if ([appleFrame, bandcampFrame].includes(address)) {
          frames.push(address);
          const name = address === appleFrame ? 'Apple Music' : 'Bandcamp';
          return route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><meta name="viewport" content="width=device-width"><style>html{height:100%;font:16px sans-serif;background:#272932;color:#fff}body{box-sizing:border-box;min-height:100%;margin:0;padding:16px;display:grid;align-content:space-between}button{justify-self:start;padding:8px 14px}</style><strong>${name} · routed test fixture</strong><button onclick="this.textContent='Controls reachable'">Native control fixture</button>` });
        }
        if (address === bandcamp || address === apple) return route.fulfill({ body: 'Original release fixture' });
        if (url.origin !== origin) {
          if (!/fonts\.(googleapis|gstatic)\.com$/.test(url.hostname)) unexpected.push(address);
          return route.abort();
        }
        if (url.pathname === '/app.html' || url.pathname.startsWith('/br/') || url.pathname === '/manifest.webmanifest') return route.continue();
        api.push(url.pathname);
        const fixtures: Record<string, unknown> = {
          '/me': { user: { id: 'fixture-only', username: 'local-fixture', emailVerified: true, canAccessAdmin: false, canImportBandcampEmail: false } },
          '/me/billing': { plan: { autoSync: false } }, '/me/preferences': { autosync: false }, '/status': {},
          '/library/artists': { artists: [{ id: 'artist-fixture', name: artistName }] }, '/library/labels': { labels: [] },
          '/library/releases': { releases: [release, linkOnly] }, '/library/releases/release-fixture': { release },
          '/library/purchase': { items: [{ ...release, id: 'purchase-fixture', releaseId: release.id }] },
        };
        return route.fulfill({ json: fixtures[url.pathname] || {}, status: route.request().method() === 'GET' ? 200 : 405 });
      });
      const page = await context.newPage();
      page.on('pageerror', err => errors.push(err.message));
      const dock = page.getByRole('complementary', { name: 'Release player' });
      const expectBounds = async () => {
        const box = (await dock.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
        expect(box.y).toBeGreaterThan(0);
        expect(await dock.locator('#pdockBar').evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
        await expect(dock.locator('#pdockTitle')).toHaveText(title);
      };
      const shot = async (label: string) => {
        if (process.env.BR_DOCK_SCREENSHOTS) await page.screenshot({path: join(process.env.BR_DOCK_SCREENSHOTS, `${label}-${width}.png`)});
      };
      await page.goto('/app.html');
      await page.locator('.rel-card[data-id="release-fixture"] .rel-art').click();
      await expect(page.locator('#sheetPlayCta')).toBeVisible();
      await expect(page.locator('#sheet [data-preview]')).toHaveCount(0);
      expect(frames).toEqual([]);
      await page.locator('#sheetPlayCta').click();
      await expect(dock.getByRole('button', { name: 'Load Apple Music' })).toBeVisible();
      expect(frames).toEqual([]);
      await dock.getByRole('button', { name: 'Load Apple Music' }).click();
      const appleIframe = dock.locator('iframe');
      await expect(appleIframe).toHaveAttribute('src', appleFrame);
      await expect(appleIframe).toHaveAttribute('height', '450');
      await expect(dock.getByRole('link', { name: 'Open on Apple Music' })).toHaveAttribute('href', apple);
      const control = appleIframe.contentFrame().getByRole('button', { name: 'Native control fixture' });
      await control.click();
      await expect(appleIframe.contentFrame().getByRole('button', { name: 'Controls reachable' })).toBeVisible();
      expect(await page.evaluate(() => (window as any).BR.player.playing)).toBe(false);
      await expectBounds();
      await dock.locator('#pdockPanel').evaluate(el => { el.scrollTop = 0; });
      await shot('apple-fixture');
      await page.locator('#pdockToggle').press('Enter');
      await expect(page.locator('#pdockToggle')).toHaveAttribute('aria-expanded', 'false');
      await expect(appleIframe).toBeHidden();
      await expect(appleIframe).toHaveCount(1);
      await page.locator('#sheetClose').click();
      if (mobile) {
        const nav = page.locator('#tabbar'), panel = nav.locator('#mobileNavOverflow');
        const more = nav.getByRole('button', { name: 'More', exact: true });
        const expectSeparate = () => expect.poll(() => page.evaluate(() => {
          const bar = document.querySelector('#tabbar')!.getBoundingClientRect();
          const morePanel = document.querySelector('#mobileNavOverflow')!.getBoundingClientRect();
          const player = document.querySelector('#playerDock')!.getBoundingClientRect();
          return player.y >= 0 && player.bottom < morePanel.top && morePanel.bottom < bar.top;
        })).toBe(true);
        await more.tap();
        await expectSeparate();
        // The dock stays actionable while the disclosure is open and retains the same frame.
        await page.locator('#pdockToggle').tap();
        await expect(panel).toBeHidden();
        await expect(page.locator('#pdockToggle')).toHaveAttribute('aria-expanded', 'true');
        await more.tap();
        await expectSeparate();
        await expect(appleIframe.contentFrame().getByRole('button', { name: 'Controls reachable' })).toBeVisible();
        await page.screenshot({path: info.outputPath(`mobile-nav-player-${width}.png`)});
        await more.tap();
        await page.locator('#pdockToggle').tap();
        await more.tap();
        await panel.locator('[data-route="purchase"]').tap();
      } else {
        await page.locator('#railNav [data-route="purchase"]').click();
      }
      await expect(page.locator('#playerDock')).toBeVisible();
      await expectBounds();
      await shot('collapsed');
      await page.locator('.pl-item .pl-play').click();
      await page.locator('#plListen').click();
      await expect(appleIframe.contentFrame().getByRole('button', { name: 'Controls reachable' })).toBeVisible();
      expect(frames).toEqual([appleFrame]);
      await dock.getByRole('button', { name: 'Load Bandcamp' }).click();
      await expect(appleIframe).toHaveCount(1);
      await expect(appleIframe).toHaveAttribute('src', bandcampFrame);
      await expect(appleIframe).toHaveAttribute('height', '120');
      await appleIframe.contentFrame().getByRole('button', {name:'Native control fixture'}).click();
      await expect(appleIframe.contentFrame().getByRole('button', {name:'Controls reachable'})).toBeVisible();
      await expectBounds();
      await shot('bandcamp-fixture');
      const [popup] = await Promise.all([page.waitForEvent('popup'), dock.getByRole('link', {name:'Open on Bandcamp'}).click()]);
      await popup.waitForURL(bandcamp);
      await popup.close();
      await dock.getByRole('button', { name: 'Close player and stop playback' }).click();
      await expect(page.locator('#pdockEmbed iframe')).toHaveCount(0);
      await expect(page.locator('#plListen')).toBeFocused();
      await page.locator('#plPlayerClose').click();
      await page.locator(`${width < 880 ? '#tabbar' : '#railNav'} [data-route="releases"]`).click();
      await page.locator('.rel-card[data-id="link-fixture"] .rel-art').click();
      await expect(page.locator('#sheetPlayerWrap')).toContainText('Listen on the original site.');
      await expect(page.locator('#sheet .sheet-links').getByRole('link', {name:'Bandcamp'})).toHaveAttribute('href', bandcamp);
      expect(api).not.toContain('/library/releases/link-fixture');
      expect(frames).toEqual([appleFrame, bandcampFrame]);
      expect(unexpected).toEqual([]);
      expect(errors).toEqual([]);
    } finally { await context.close(); }
  });
}

test('demo audio fails once, retries, keeps progress across navigation and stops on close', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
  const unexpected: string[] = [];
  try {
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === new URL(baseURL!).origin && (url.pathname === '/app.html' || url.pathname.startsWith('/br/') || url.pathname === '/manifest.webmanifest')) return route.continue();
      if (!/fonts\.(googleapis|gstatic)\.com$/.test(url.hostname)) unexpected.push(url.href);
      return route.abort();
    });
    await context.route('**/br/demo-audio/*.mp3', route => route.abort(), { times: 1 });
    const page = await context.newPage();
    await page.goto('/app.html?demo=1');
    await page.locator('#relPreviewOnly').click();
    await page.locator('.rel-card:visible .rel-art').first().click();
    await page.locator('.demo-preview-play').first().click();
    await expect(page.locator('#pdockError')).toHaveText('Preview unavailable');
    await expect(page.locator('.track-playable.playing')).toHaveCount(0);
    await page.getByRole('button', { name: 'Retry preview', exact: true }).click();
    const advances = (threshold: number) => page.waitForFunction(t => {
      const clip = (window as any).BR.player.audio;
      return clip && !clip.paused && clip.currentTime > t;
    }, threshold);
    await advances(.3);
    await expect.poll(() => page.locator('#pdockProgress').evaluate(el => (el as HTMLProgressElement).value)).toBeGreaterThan(0);
    await page.getByRole('button', { name: 'Pause preview', exact: true }).click();
    const pausedAt = await page.evaluate(() => (window as any).BR.player.audio.currentTime);
    expect(await page.evaluate(() => (window as any).BR.player.audio.paused)).toBe(true);
    await page.locator('#pdockPlay').and(page.getByRole('button', { name: 'Play preview', exact: true })).click();
    await advances(pausedAt + .2);
    await page.locator('#sheetClose').click();
    await page.locator('#tabbar').getByRole('button', { name: 'More', exact: true }).click();
    await page.locator('#tabbar [data-route="purchase"]').click();
    await expect(page.locator('#playerDock')).toBeVisible();
    await advances(pausedAt + .4);
    await expect(page.locator('iframe')).toHaveCount(0);
    if (process.env.BR_DOCK_SCREENSHOTS) await page.screenshot({path: join(process.env.BR_DOCK_SCREENSHOTS, 'demo-preview-390.png')});
    await page.evaluate(() => { (window as any).oldClip = (window as any).BR.player.audio; });
    await page.getByRole('button', { name: 'Close player and stop playback' }).click();
    expect(await page.evaluate(() => {
      const w = window as any;
      return !w.BR.player.audio && w.oldClip.paused && !w.oldClip.getAttribute('src');
    })).toBe(true);
    expect(unexpected).toEqual([]);
  } finally { await context.close(); }
});

test('a controlled demo page plays without adding audio to Cache Storage', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, serviceWorkers: 'allow' });
  const origin = new URL(baseURL!).origin;
  try {
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const page = await context.newPage();
    await page.goto('/app.html?demo=1');
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await page.locator('#relPreviewOnly').click();
    await page.locator('.rel-card:visible .rel-art').first().click();
    const clip = page.waitForResponse(response => /\/br\/demo-audio\/\d\.mp3$/.test(response.url()));
    await page.locator('.demo-preview-play').first().click();
    expect((await clip).headers()['cache-control']).toContain('no-store');
    await page.waitForFunction(() => (window as any).BR.player.audio.currentTime > .25);
    const cachedMedia = await page.evaluate(async () => {
      const entries = await Promise.all((await caches.keys()).map(async key => (await (await caches.open(key)).keys()).map(req => req.url)));
      return entries.flat().filter(url => url.includes('/br/demo-audio/'));
    });
    expect(cachedMedia).toEqual([]);
  } finally { await context.close(); }
});
