import { test, expect, Page } from "@playwright/test";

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
