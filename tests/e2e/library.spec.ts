import { test, expect, Page } from "@playwright/test";

// These fixtures intercept authenticated endpoints. Never let a worker bypass the mocks.
test.use({ serviceWorkers: 'block' });

const USER = { id: "e2e-user", email: "e2e@example.com", username: "e2e", displayName: "E2E Tester", subscriptionStatus: "pro", emailVerified: true };
const json = (body: unknown) => ({ status: 200, contentType: "application/json", body: JSON.stringify(body) });

async function baseMock(page: Page) {
  await page.route("**/library/**", (r) => r.fulfill(json({ releases: [], artists: [], labels: [], items: [] })));
  await page.route("**/me/**", (r) => r.fulfill(json({})));
  await page.route("**/status", (r) => r.fulfill(json({})));
  await page.route("**/me", (r) => r.fulfill(json({ user: USER })));
}

test("authenticated boot reaches the app stage", async ({ page }) => {
  await baseMock(page);
  await page.goto("/app.html");
  await page.waitForFunction(() => (window as any).BR && (window as any).BR.state && (window as any).BR.state.user);
  await expect(page.locator("#appStage")).toBeVisible();
  await expect(page.locator("#authScreen")).toBeHidden();
});

test("keyboard help modal opens with ? and closes with Escape", async ({ page }) => {
  await baseMock(page);
  await page.goto("/app.html");
  await page.locator("#appStage").waitFor({ state: "visible" });
  await page.locator("body").click({ position: { x: 4, y: 4 } });
  await page.keyboard.press("Shift+Slash"); // "?"
  await expect(page.locator("#kbShortcutsModal")).toBeVisible();
  await expect(page.locator("#kbShortcutsModal .kb-key").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#kbShortcutsModal")).toBeHidden();
});
test('expanded artist links open the saved provider in a new tab without losing edits', async ({ page, context }) => {
  await baseMock(page);
  const matchedLinks = {
    discogs: 'https://www.discogs.com/artist/123-Unit',
    bandcamp: 'https://unit-zero.bandcamp.com/',
    apple_music: 'https://music.apple.com/de/artist/unit-zero/123'
  };
  await page.route('**/library/artists', r => r.fulfill(json({ artists: [
    { id: 'fixture', name: 'Unit Zero', matchStatus: 'matched', matchedLinks }
  ] })));
  for (const url of Object.values(matchedLinks)) {
    await context.route(url, r => r.fulfill({ contentType: 'text/plain', body: 'Test destination' }));
  }
  await page.goto('/app.html');
  await page.click('#railNav [data-route=library]');
  await page.locator('.lib-row .lib-name').filter({ hasText: 'Unit Zero' }).click();
  const name = page.locator('.lib-detail:visible [data-key=name]');
  await name.fill('Unsaved edit');
  for (const url of Object.values(matchedLinks)) {
    const link = page.getByRole('link', { name: url, exact: true });
    const [tab] = await Promise.all([page.waitForEvent('popup', { timeout: 3000 }), link.click()]);
    await expect(tab).toHaveURL(url);
    await tab.close();
    await expect(name).toHaveValue('Unsaved edit');
    await expect(page.locator('.detail-save')).toBeVisible();
  }
});
for (const width of [390, 1440]) test(`label card expands, checks and saves URLs at ${width}px`, async ({page,context}) => {
  await page.setViewportSize({width,height:900});
  await baseMock(page);
  const label = {id:'label1',name:'Test Press',matchStatus:'unmatched',matchedLinks:{}};
  const links = {discogs:'https://www.discogs.com/label/123-Test',bandcamp:'https://test-press.bandcamp.com',musicbrainz:'https://musicbrainz.org/label/22222222-2222-4222-8222-222222222222'};
  await page.route('**/library/labels', r => r.fulfill({ json: { labels: [{...label}] } }));
  let attempts = 0;
  await page.route('**/library/labels/label1', r => {
    expect(r.request().method()).toBe('PATCH');
    expect(r.request().postDataJSON()).toEqual({matchedLinks:links});
    if (++attempts === 1) return r.fulfill({status:503,json:{error:'unavailable'}});
    Object.assign(label,{matchedLinks:links,matchStatus:'matched'});
    return r.fulfill(json({ok:true}));
  });
  await page.goto('/app.html');
  await page.click(`${width<500?'#tabbar':'#railNav'} [data-route=library]`);
  const row=page.locator('.lib-list[data-kind=label] .lib-row');
  const card=page.locator('.lib-label-detail');
  await row.waitFor();
  await page.click('#libUnmatchedToggle');
  await row.locator('.lib-check').click();
  await expect(card).toBeHidden();
  await row.locator('.lib-name').click();
  await expect(card).toBeVisible();
  await expect(card.locator('a')).toHaveCount(3);
  await expect(card.getByText('Search Discogs')).toHaveAttribute('href', 'https://www.discogs.com/search/?type=label&q=Test%20Press');
  await expect(card.getByText('Search Bandcamp')).toHaveAttribute('href', 'https://bandcamp.com/search?q=Test%20Press&item_type=b');
  await expect(card.getByText('Search MusicBrainz')).toHaveAttribute('href', 'https://musicbrainz.org/search?type=label&query=Test%20Press');
  await expect(page.locator('#libLabelSummary')).toHaveText('1 label');
  await expect(card.locator('[data-key=apple_music]')).toHaveCount(0);
  for (const [key,url] of Object.entries(links)) await card.locator(`[data-key=${key}]`).fill(url);
  await card.locator('.detail-save').click();
  await expect(card.locator('[role=alert]')).not.toBeEmpty();
  await expect(card.locator('[data-key=discogs]')).toHaveValue(links.discogs);
  await card.locator('.detail-save').click();
  await expect(row).toHaveAttribute('data-status','matched');
  await expect(row).toBeHidden();
  await page.click('#libUnmatchedToggle');
  await row.locator('.lib-edit-btn').click();
  for (const url of Object.values(links)) {
    await context.route(new URL(url).href,r=>r.fulfill({body:'Fixture'}));
    const [tab]=await Promise.all([page.waitForEvent('popup'),card.locator(`a[href="${url}"]`).click()]);
    await expect(tab).toHaveURL(new URL(url).href);
    await tab.close();
  }
  expect(await card.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThan(2);
  await row.locator('.lib-name').click();
  await expect(card).toBeHidden();
  await page.route('**/library/history?*', r => r.fulfill(json({ status: 'ok', releases: [], nextPage: null, incomplete: false })));
  await page.route('**/intelligence/history?*', r => r.fulfill(json({ kind:'label', name:label.name, releases: [], aliases: [], relationships: [], labels: [], partial: false })));
  await row.locator('.lib-disc-btn').click();
  await expect(page).toHaveURL(/#history\?/);
  await expect(page.getByRole('heading', { name: 'Test Press', exact: true })).toBeVisible();
  await expect(page.locator('[data-history-range]')).toHaveValue('year');
  for (const provider of ['Discogs', 'MusicBrainz']) {
    await expect(page.getByLabel(`${provider} releases`).getByText('No releases found for these dates.')).toBeVisible();
  }
});
