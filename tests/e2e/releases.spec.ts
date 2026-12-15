import { test, expect, Page } from "@playwright/test";

const USER = { id: "e2e-user", email: "e2e@example.com", username: "e2e", displayName: "E2E Tester", subscriptionStatus: "pro", emailVerified: true };

const RELEASES = [
  { id: "r1", artistName: "Four Tet", title: "Three", releaseType: "EP", releaseDate: "2026-06-01", deepLinks: { bandcamp: "https://b", apple_music: "https://a" }, isNew: true },
  { id: "r2", artistName: "Objekt", title: "Cocoon Crush", releaseType: "Album", releaseDate: "2026-05-20", deepLinks: { discogs: "https://d" } },
];

const json = (body: unknown) => ({ status: 200, contentType: "application/json", body: JSON.stringify(body) });

// Mock everything except the releases-data route, which each test registers last
// (Playwright gives later-registered routes priority).
async function baseMock(page: Page) {
  await page.route("**/library/**", (r) => r.fulfill(json({ releases: [], artists: [], labels: [], items: [] })));
  await page.route("**/me/**", (r) => r.fulfill(json({})));
  await page.route("**/status", (r) => r.fulfill(json({})));
  await page.route("**/me", (r) => r.fulfill(json({ user: USER })));
}

test("filter bar and type badges render; pills toggle", async ({ page }) => {
  // Keep the June fixture within the feed's three-month lookback.
  await page.clock.setFixedTime(new Date("2026-06-15T12:00:00Z"));
  await baseMock(page);
  await page.route("**/library/releases**", (r) => r.fulfill(json({ releases: RELEASES })));
  await page.goto("/app.html");
  await page.waitForFunction(() => (window as any).BR && (window as any).BR._liveReleases && (window as any).BR._liveReleases.length > 0);

  await expect(page.locator(".rel-filter-bar")).toBeVisible();
  await expect(page.locator(".rel-type-badge").first()).toBeVisible();

  const ep = page.locator('.rel-type-pill[data-val="EP"]');
  await ep.click();
  await expect(ep).toHaveClass(/active/);
  await expect(page.locator('.rel-card')).toHaveCount(1);
  await expect(page.locator('.rel-card')).toContainText('Three');
  await page.locator('.rel-type-pill[data-val="ALL"]').click();
  await expect(page.locator('.rel-card')).toHaveCount(2);
});

test("skeleton cards show during a slow releases load", async ({ page }) => {
  await baseMock(page);
  await page.route("**/library/releases**", async (r) => {
    await new Promise((res) => setTimeout(res, 1500));
    await r.fulfill(json({ releases: [] }));
  });
  await page.goto("/app.html");
  // Skeletons render immediately while the (delayed) request is in flight.
  await expect(page.locator(".skel").first()).toBeVisible();
});
