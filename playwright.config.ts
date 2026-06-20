import { defineConfig } from "@playwright/test";

// E2E config. The app has no mock-boot mode (it needs Postgres to start), so
// the dev server boots normally; specs mock API *responses* via page.route so
// they don't depend on seeded data. Locally we reuse an already-running server.
export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 30000,
  fullyParallel: true,
  use: {
    baseURL: "http://localhost:3000",
    headless: true,
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  webServer: {
    command: "npm run dev",
    url: "http://localhost:3000/app.html",
    reuseExistingServer: !process.env.CI,
    timeout: 60000,
  },
});
