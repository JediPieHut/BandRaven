import { test, expect, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';

// Serve the real shell and bundled assets through Playwright. No app server,
// database, provider traffic or account cookies are needed for this spec.
test.use({ serviceWorkers: 'block' });
const origin = 'https://bandraven-e2e.invalid';
const root = new URL('../../', import.meta.url);
const user = { id: 'link-test', email: 'link@example.test', username: 'link', displayName: 'Link Test', subscriptionStatus: 'pro', emailVerified: true };
type Fixture = { id: string; name: string; matchStatus: string; matchedLinks: Record<string, string> };
type MockRequest = { path: string; method: string; body: unknown };
type Reply = { status?: number; json: unknown };

async function mockLibrary(page: Page, respond: (req: MockRequest) => Reply | undefined | Promise<Reply | undefined>) {
  const requests: MockRequest[] = [];
  const artists: Fixture[] = [], labels: Fixture[] = [];
  await page.context().route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    const path = url.pathname, method = request.method();
    if (method === 'GET' && (path === '/app.html' || /^\/br\/[\w.-]+\.(?:js|css)$/.test(path))) {
      return route.fulfill({ path: fileURLToPath(new URL(path === '/app.html' ? 'BandRaven.html' : path.slice(1), root)) });
    }
    const req = { path, method, body: request.postDataJSON() };
    requests.push(req);
    const reply = await respond(req);
    if (reply) return route.fulfill(reply);
    if (path === '/me' && method === 'GET') return route.fulfill({ json: { user } });
    if (path === '/library/artists' && method === 'GET') return route.fulfill({ json: { artists } });
    if (path === '/library/labels' && method === 'GET') return route.fulfill({ json: { labels } });
    const read = method === 'GET';
    if ((read && (path.startsWith('/me/') || path === '/status' || path.startsWith('/library/'))) ||
        ['/library/artists/sync', '/library/releases/sync', '/library/releases/artwork'].includes(path) ||
        /^\/library\/(?:artists|labels)\/[^/]+\/sync$/.test(path)) {
      return route.fulfill({ json: { ok: true, releases: [], items: [], total: 0 } });
    }
    return route.fulfill({ status: 404, json: { error: 'Unexpected fixture request' } });
  });
  return { requests, artists, labels };
}

async function openLibrary(page: Page, demo = false) {
  await page.goto(`${origin}/app.html${demo ? '?demo=1' : ''}#library`);
  if (!demo) await page.locator('#railNav [data-route=library], #tabbar [data-route=library]').filter({ visible: true }).click();
  const search = page.locator('#libSearch');
  await expect(search).toBeVisible();
  return search;
}

for (const path of ['album', 'track']) test(`rejects a Bandcamp ${path} without resolving or following the host`, async ({ page }) => {
  const fixture = await mockLibrary(page, () => undefined);
  const search = await openLibrary(page);
  await search.fill(`https://night-press.bandcamp.com/${path}/after-hours`);
  await search.press('Enter');
  const result = page.getByRole('region', { name: 'Find artists and labels' });
  await expect(result.getByText('Copy the artist or label profile URL, not an album or track link.')).toBeVisible();
  await expect(result.getByRole('button', { name: 'Confirm follow' })).toHaveCount(0);
  expect(fixture.requests.filter(r => /resolve-link|import-link|follow$|ingest/.test(r.path))).toEqual([]);
});

test('Bandcamp /music paste keeps the confirmed name and type after failure and requires a click', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const profile = 'https://night-press.bandcamp.com/';
  const name = 'Night Press';
  const fixture = await mockLibrary(page, req => {
    if (req.path === '/library/import-link') {
      expect(req.body).toEqual({ name, kind: 'label', url: profile });
      if (fixture.requests.filter(r => r.path === req.path).length === 1) {
        return { status: 503, json: { error: 'Library is unavailable. Try again.' } };
      }
      fixture.labels[0].matchedLinks.bandcamp = profile;
      return { json: { status: 'linked', id: 'night', name, kind: 'label' } };
    }
  });
  fixture.labels.push({ id: 'night', name, matchStatus: 'matched', matchedLinks: {} });
  const search = await openLibrary(page);
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
  await page.evaluate(value => navigator.clipboard.writeText(value), profile + 'music');
  await search.focus();
  await search.press('Control+V');
  const result = page.getByRole('region', { name: 'Find artists and labels' });
  const draft = result.getByRole('textbox', { name: 'Name' });
  const kind = result.getByRole('combobox', { name: 'Type' });
  await expect(draft).toHaveValue('');
  await draft.fill(name);
  await kind.selectOption('label');
  const url = result.getByRole('textbox', { name: 'Bandcamp URL' });
  await expect(url).toHaveValue(profile);
  await draft.press('Enter');
  expect(await result.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThan(2);
  expect(fixture.requests.filter(r => r.path === '/library/import-link')).toHaveLength(0);
  const add = result.getByRole('button', { name: 'Confirm follow' });
  await add.click();
  await expect(result.getByText('Library is unavailable. Try again.')).toBeVisible();
  await expect(draft).toHaveValue(name);
  await expect(kind).toHaveValue('label');
  await expect(url).toHaveValue(profile);
  expect(fixture.labels[0].matchedLinks).toEqual({});
  await add.click();
  await expect(page.getByText('Profile links saved.', { exact: true })).toBeVisible();
  expect(fixture.requests.filter(r => /resolve-link|follow$|night\/sync/.test(r.path))).toEqual([]);
  await page.locator('.lib-list[data-kind=label] .lib-name').getByText(name, { exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Bandcamp label URL' })).toHaveValue(profile);
});

test('a failed lookup offers manual entry only for a valid profile', async ({ page }) => {
  const release = 'https://www.discogs.com/release/123-After-Hours';
  const profile = 'https://offline-press.bandcamp.com';
  const fixture = await mockLibrary(page, req => {
    if (req.path === '/library/resolve-link') return { status: 503, json: { error: 'Lookup unavailable' } };
    if (req.path === '/library/import-link') {
      expect(req.body).toEqual({ name: 'Offline Press', kind: 'label', url: profile + '/' });
      fixture.labels.push({ id: 'offline', name: 'Offline Press', matchStatus: 'matched', matchedLinks: { bandcamp: profile } });
      return { json: { status: 'added', id: 'offline', name: 'Offline Press', kind: 'label' } };
    }
  });
  const search = await openLibrary(page);
  const result = page.getByRole('region', { name: 'Find artists and labels' });
  const name = result.getByRole('textbox', { name: 'Name' });
  await search.fill(release);
  await page.getByRole('button', { name: 'Look up link' }).click();
  await expect(result.getByText('Lookup unavailable')).toBeVisible();
  await expect(name).toHaveCount(0);
  await search.fill('https://bandcamp.com/search?q=Offline');
  await search.press('Enter');
  await expect(result.getByText('Copy the artist or label profile URL, not an album or track link.')).toBeVisible();
  await expect(name).toHaveCount(0);
  await search.fill(profile + '/album/..');
  await search.press('Enter');
  await expect(result.getByText('Copy the artist or label profile URL, not an album or track link.')).toBeVisible();
  await expect(name).toHaveCount(0);
  await search.fill(profile);
  await search.press('Enter');
  await expect(name).toBeVisible({ timeout: 3500 });
  await name.fill('Offline Press');
  await result.getByRole('combobox', { name: 'Type' }).selectOption('label');
  await result.getByRole('button', { name: 'Confirm follow' }).click();
  await expect(page.locator('.lib-list[data-kind=label] .lib-name')).toHaveText('Offline Press');
  expect(fixture.requests.filter(r => r.path === '/library/resolve-link').map(r => r.body)).toEqual([{ url: release }]);
  expect(fixture.requests.filter(r => r.path === '/library/import-link')).toHaveLength(1);
  expect(fixture.requests.some(r => r.path.endsWith('/ingest'))).toBe(false);
});

for (const source of ['pt_BR/master', 'release']) test(`a Discogs ${source.split('/').pop()} shows both credit types and handles an already-tracked profile`, async ({ page }) => {
  const url = `https://www.discogs.com/${source}/321-Deep-Listening`;
  const artist = { url: 'https://www.discogs.com/artist/123', name: 'Deep Listener', kind: 'artist' };
  const label = { url: 'https://www.discogs.com/label/456', name: 'Listening Press', kind: 'label' };
  const fixture = await mockLibrary(page, req => {
    if (req.path === '/library/resolve-link') {
      expect(req.body).toEqual({ url });
      return { json: { candidates: [artist, label] } };
    }
    if (req.path === '/library/follow') {
      expect(req.body).toEqual({ name: artist.name, kind: artist.kind, links: { discogs: artist.url } });
      return { json: { status: 'duplicate', id: 'existing', name: artist.name, kind: 'artist' } };
    }
  });
  fixture.artists.push({ id: 'existing', name: artist.name, matchStatus: 'matched', matchedLinks: { discogs: artist.url } });
  const search = await openLibrary(page);
  await search.fill(url);
  await search.press('Enter');
  const result = page.getByRole('region', { name: 'Find artists and labels' });
  await expect(result.getByText(artist.name)).toBeVisible();
  await expect(result.getByText(label.name)).toBeVisible();
  await result.getByRole('button', { name: /^Select Deep Listener/ }).click();
  await result.getByRole('button', { name: 'Confirm follow' }).click();
  await expect(result.getByText('Already in your library.', { exact: true })).toBeVisible();
  await expect(page.locator('.lib-list[data-kind=artist] .lib-name')).toHaveCount(1);
  expect(fixture.requests.some(r => r.path === '/library/artists/existing/sync')).toBe(false);
});

test('changing to a name while a link lookup is pending keeps the name-based add flow', async ({ page }) => {
  let releaseLookup!: () => void;
  const delayed = new Promise<void>(resolve => { releaseLookup = resolve; });
  const name = 'Name, With Comma';
  const fixture = await mockLibrary(page, async req => {
    if (req.path === '/library/resolve-link') {
      await delayed;
      return { json: { candidates: [{ url: 'https://old.bandcamp.com', name: 'Old result', kind: 'artist' }] } };
    }
    if (req.path === '/library/follow/search' || req.path === '/intelligence/search') return { json: { results: [] } };
    if (req.path === '/library/follow') {
      expect(req.body).toEqual({ name, kind: 'artist', links: {} });
      fixture.artists.push({ id: 'from-name', name, matchStatus: 'unmatched', matchedLinks: {} });
      return { json: { status: 'added', id: 'from-name', name, kind: 'artist' } };
    }
  });
  const search = await openLibrary(page);
  await search.fill('https://www.discogs.com/artist/999999');
  await search.press('Enter');
  await expect.poll(() => fixture.requests.some(r => r.path === '/library/resolve-link')).toBe(true);
  await search.fill(name);
  const response = page.waitForResponse(r => r.url().endsWith('/library/resolve-link'));
  releaseLookup();
  await response;
  await search.press('Enter');
  const result = page.getByRole('region', { name: 'Find artists and labels' });
  await expect(result.getByText('No matches found.')).toBeVisible();
  await expect(result.getByText('Old result')).toHaveCount(0);
  expect(fixture.requests.some(r => r.path === '/library/follow')).toBe(false);
  await result.getByRole('button', { name: 'Follow artist by name' }).click();
  await result.getByRole('button', { name: 'Confirm follow' }).click();
  await expect(page.locator('.lib-list[data-kind=artist] .lib-name')).toHaveText(name);
});

test('demo search does not show the account’s import controls or issue import requests', async ({ page }) => {
  const fixture = await mockLibrary(page, () => undefined);
  fixture.artists.push({ id: 'account', name: 'Signed-in fixture artist', matchStatus: 'matched', matchedLinks: {} });
  await openLibrary(page);
  const row = page.locator('.lib-list[data-kind=artist] .lib-name').getByText('Signed-in fixture artist');
  await expect(row).toBeVisible();
  const accountState = () => page.evaluate(() => localStorage.getItem('br_state_v1'));
  const stored = await accountState();
  const before = fixture.requests.slice();
  const search = await openLibrary(page, true);
  await expect(page.getByRole('heading', { name: 'Suggested follows' })).toBeVisible();
  await search.fill('https://demo-should-not-import.bandcamp.com');
  await search.press('Enter');
  await expect(page.getByText('No matches.', { exact: false })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Look up link' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Find artists and labels' })).toHaveCount(0);
  expect(await accountState()).toEqual(stored);
  expect(fixture.requests.slice(before.length).filter(r => r.path.startsWith('/library/'))).toEqual([]);
  await openLibrary(page);
  await expect(row).toBeVisible();
});
