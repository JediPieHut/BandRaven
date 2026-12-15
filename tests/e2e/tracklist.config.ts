import { defineConfig } from '@playwright/test';

// These specs route the actual static app and all responses in-browser.
// This config never starts or reuses the normal development web server.
export default defineConfig({
  testDir: '.',
  testMatch: ['**/tracklist-import.spec.ts', '**/link-import.spec.ts'],
  use: { serviceWorkers: 'block', screenshot: 'only-on-failure' },
});
