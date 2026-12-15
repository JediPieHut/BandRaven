import { test, expect } from '@playwright/test';

for (const width of [390, 1440]) {
  test(`visitor library, playlist and reset at ${width}px`, async ({page}) => {
    await page.setViewportSize({width, height: 844});
    const calls: string[] = [];
    page.on('request', req => {
      if (/^\/(me|library|auth|admin|status)(\/|$)/.test(new URL(req.url()).pathname)) calls.push(req.url());
    });
    const nav = async (id: string) => {
      if (width <= 880 && ['purchase', 'apple-sync'].includes(id)) {
        await page.locator('#tabbar').getByRole('button', {name:'More',exact:true}).click();
      }
      await page.locator(`${width <= 880 ? '#tabbar' : '#railNav'} [data-route="${id}"]`).click();
    };
    await page.goto('/app.html?demo=1');
    await expect(page.locator('#demoBar')).toBeVisible();
    await nav('library');
    await page.locator('#libSearch').fill('Night Relay');
    await page.getByRole('button', {name:'Add Night Relay (artist)'}).click();
    await page.locator('[data-demo-action="open"][data-id="demo-artist-relay"]').click();
    await page.reload();
    await expect(page.locator('#artistGrid')).toContainText('Service Entrance');
    await page.goBack();
    await expect(page.locator('#libSearch')).toBeVisible();
    await nav('apple-sync');
    await page.locator('#demoPlaylistMatch').click();
    await expect(page.locator('.demo-playlist-match')).toHaveCount(3);
    await page.locator('.demo-playlist-match').first().check();
    await page.locator('#demoPlaylistAdd').click();
    await expect(page.locator('#demoPlaylistStatus')).toContainText('Added 1 release');
    await nav('purchase');
    await expect(page.locator('.pl-item')).toHaveCount(2);
    expect(await page.locator('#main').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThan(3);
    page.once('dialog',d=>d.accept());
    await page.locator('#demoReset').click();
    await expect(page.locator('#relSearch')).toBeVisible();
    await nav('purchase');
    await expect(page.locator('.pl-item')).toHaveCount(1);
    expect(calls).toEqual([]);
  });
}

test('a failed sample clip can be retried on the very next click', async ({ browser, baseURL }) => {
  const page = await browser.newPage({ baseURL, serviceWorkers: 'block' });
  try {
    await page.route('**/*.mp3', route => route.abort(), { times: 1 });
    await page.goto('/app.html?demo=1');
    await page.click('#relPreviewOnly');
    await expect(page.locator('.rel-card:visible')).toHaveCount(4);
    await page.click('.rel-card:visible .rel-art');
    const play = page.locator('.demo-preview-play').first();
    await play.click();
    await expect(page.getByText('Preview unavailable', {exact:true}).first()).toBeVisible();
    await expect(page.locator('.track-playable.playing')).toHaveCount(0);
    await play.click();
    const playing = (time:number) => page.waitForFunction(t => {
      const clip = (window as any).BR.player.audio;
      return clip.currentTime > t && !clip.paused;
    }, time, { timeout: 3500 });
    await playing(.25);
    await play.click();
    await page.waitForFunction(() => (window as any).BR.player.audio.paused);
    await play.click();
    await playing(.65);
  } finally { await page.context().close(); }
});
