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
