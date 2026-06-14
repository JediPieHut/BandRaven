import { test, expect } from "@playwright/test";

test.describe("Landing + PWA", () => {
  test("landing page shows BandRaven and an auth entry point", async ({ page }) => {
    await page.goto("/app.html");
    await expect(page).toHaveTitle(/bandraven/i);
    // Hero headline is present.
    await expect(page.locator("h1").first()).toBeVisible();
    // An auth affordance exists (sign in / create account).
    await expect(
      page.locator('button:has-text("Sign in"), button:has-text("Create account"), [data-m="register"]').first()
    ).toBeVisible();
  });

  test("PWA manifest and service worker are served with correct types", async ({ request }) => {
    const manifest = await request.get("/manifest.webmanifest");
    expect(manifest.status()).toBe(200);
    expect(manifest.headers()["content-type"]).toContain("application/manifest+json");
    const mf = await manifest.json();
    expect(mf.start_url).toBe("/app.html");
    expect(mf.scope).toBe("/");

    const sw = await request.get("/sw.js");
    expect(sw.status()).toBe(200);
    // Root scope is what lets the SW control the /app.html shell.
    expect(sw.headers()["service-worker-allowed"]).toBe("/");

    const icon = await request.get("/br/icons/icon-192.png");
    expect(icon.status()).toBe(200);
    expect(icon.headers()["content-type"]).toContain("image/png");
  });
});
