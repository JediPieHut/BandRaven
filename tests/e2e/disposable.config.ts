import { defineConfig } from '@playwright/test';

// Run through the social HTTP fixture, never via the dev server on port 3000.
const baseURL = process.env.BANDRAVEN_TEST_DISPOSABLE_ORIGIN;
const outputDir = process.env.BANDRAVEN_TEST_DISPOSABLE_OUTPUT;
if (!baseURL || !/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(baseURL) || !outputDir) {
  throw new Error('Start this suite from the disposable Postgres fixture.');
}

export default defineConfig({
  testDir: '.',
  testMatch: '**/*.spec.ts',
  outputDir,
  timeout: 25000,
  workers: 2,
  use: {
    baseURL,
    launchOptions: { args: [
      '--proxy-server=http://blocked-by-fixture.invalid:9',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      '--disable-background-networking',
    ] },
  },
});
