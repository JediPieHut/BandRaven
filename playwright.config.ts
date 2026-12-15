import { defineConfig } from "@playwright/test";

const isolatedUrl = process.env.BANDRAVEN_E2E_URL;
if (isolatedUrl && !/^http:\/\/127\.0\.0\.1:\d+$/.test(isolatedUrl)) throw new Error('BANDRAVEN_E2E_URL must be an isolated loopback app');

// E2E config. The app has no mock-boot mode (it needs Postgres to start), so
// the dev server boots normally; specs mock API *responses* via page.route so
// they don't depend on seeded data. Locally we reuse an already-running server.
export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 30000,
  fullyParallel: true,
  use: {
    baseURL: isolatedUrl || "http://localhost:3000",
    headless: true,
    screenshot: "only-on-failure",
    video: "retain-on-failure",
    launchOptions: isolatedUrl ? { args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] } : undefined,
  },
  webServer: isolatedUrl ? undefined : {
    command: "npm run dev",
    url: "http://localhost:3000/app.html",
    reuseExistingServer: !process.env.CI,
    timeout: 60000,
  },
});
