import { test, expect, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { Buffer } from 'node:buffer';

test.use({ serviceWorkers: 'block' });
const origin = 'https://tracklist-e2e.invalid';
const shell = new URL('../../', import.meta.url);
const artist = 'Mëra, Æ & Co.';
const label = 'Écho, Ltd.';
const setNames = Array.from({ length: 24 }, (_, i) => `Modular Act ${i + 1}`);

async function mockApp(page: Page, onboarding = false) {
  const writes: [string, string][] = [];
  const errors: string[] = [];
  const offOrigin: string[] = [];
  const searches: string[] = [];
  let userId = 'tracklist-account';
  let failLabel = true;
  type Saved = { id: string; name: string; matchStatus: string; matchedLinks?: Record<string, string> };
  const rows: { artists: Saved[]; labels: Saved[] } = { artists: [{ id: 'existing', name: 'Already Here', matchStatus: 'unmatched' }], labels: [] };
  const payloads: { name: string; links: Record<string, string> }[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.context().route('**/*', async route => {
    const request = route.request();
    const { origin: source, pathname, searchParams } = new URL(request.url());
    if (source !== origin) { offOrigin.push(source); return route.abort(); }
    if (pathname === '/app.html' || /^\/br\/[\w.-]+\.(?:js|css)$/.test(pathname)) {
      return route.fulfill({ path: fileURLToPath(new URL(pathname === '/app.html' ? 'BandRaven.html' : pathname.slice(1), shell)) });
    }
    if (pathname === '/me') return route.fulfill({ json: { user: { id: userId, username: 'fixture', emailVerified: true, canAccessAdmin: false, canImportBandcampEmail: false } } });
    if (pathname === '/library/artists') return route.fulfill({ json: { artists: rows.artists } });
    if (pathname === '/intelligence/search' && onboarding) return route.fulfill({ json: { results: [5, 6].map(id => ({
      kind: 'artist', name: 'Namesake', mbid: `11111111-1111-4111-8111-${String(id).padStart(12, '0')}`,
      disambiguation: 'Fixture ' + id,
    })) } });
    if (pathname === '/intelligence/search') throw Error('Tracklists must not call the fuzzy search endpoint');
    if (pathname === '/library/follow/search') {
      if (onboarding) return route.fulfill({ json: { results: [] } });
      const name = searchParams.get('q') ?? '';
      const kind = name === label || name === 'Namesake Press' || name === 'Wrong Label' ? 'label' : 'artist';
      expect(searchParams.get('kind')).toBe(kind);
      const retrying = searches.includes(name);
      searches.push(name);
      const number = setNames.indexOf(name) + 1;
      const ids = name === artist ? [1] : name === 'Ný, Crew' ? [2] : name === 'Júno' ? [3]
        : name === label ? [4] : name === 'Namesake' ? [5,6] : name === 'Namesake Press' ? [7,8] : number ? [100 + number] : [];
      const results: { kind: string; name: string; links?: Record<string, string>; mbid?: string; disambiguation?: string }[] = ids.map(id => ({
        kind, name, mbid: `11111111-1111-4111-8111-${String(id).padStart(12, '0')}`,
        disambiguation: 'Fixture ' + id,
      }));
      if (number === 1) {
        results[0].links = { discogs: 'https://www.discogs.com/artist/999', apple_music: 'https://music.apple.com/gb/artist/modular-act/777' };
        results.unshift({ kind, name, links: { discogs: 'https://www.discogs.com/artist/999-Modular-Act' } },
          { kind, name, links: { apple_music: 'https://music.apple.com/de/artist/777' } });
      }
      return route.fulfill({ json: { results, sources: { discogs: 'ok', musicbrainz: number === 2 && !retrying ? 'unavailable' : 'ok' }, truncated: number === 3 } });
    }
    if (pathname === '/library/labels') return route.fulfill({ json: { labels: rows.labels } });
    if (pathname === '/library/releases') return route.fulfill({ json: { releases: [
      { id: 'dawn', artistName: artist, title: 'Dawn', label, releaseDate: '2026-01-01' },
    ] } });
    if (pathname === '/library/follow') {
      const { name, kind, links } = request.postDataJSON();
      expect(links.musicbrainz).toMatch(new RegExp(`^https://musicbrainz.org/${kind}/[0-9a-f-]{36}$`));
      payloads.push({ name, links });
      const target = kind === 'label' ? 'labels' : 'artists';
      writes.push([target, name]);
      if (kind === 'label' && failLabel) { failLabel = false; return route.fulfill({ status: 503, json: { error: 'unavailable' } }); }
      const id = String(writes.length);
      rows[target].push({ id, name, matchStatus: 'matched', matchedLinks: links });
      return route.fulfill({ json: { status: 'added', id, name, kind } });
    }
    if (request.method() !== 'GET' && !['/library/releases/sync', '/library/releases/artwork'].includes(pathname)) {
      errors.push(`Unexpected write: ${pathname}`);
      return route.fulfill({ status: 400, json: { error: 'unexpected request' } });
    }
    return route.fulfill({ json: { ok: true, releases: [], items: [], phase: 'done' } });
  });
  return { writes, errors, offOrigin, searches, payloads, switchAccount: () => { userId = 'another-account'; } };
}

async function open(page: Page) {
  const nav = page.locator('#railNav [data-route=library], #tabbar [data-route=library]').filter({ visible: true });
  await nav.click();
  await page.getByRole('button', { name: 'Import tracklist' }).click();
  const dialog = page.getByRole('dialog', { name: 'Import tracklist' });
  await expect(dialog).toBeVisible();
  return dialog;
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`reviews, confirms and retries only failed names at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const fixture = await mockApp(page);
    await page.goto(`${origin}/app.html`);
    const dialog = await open(page);
    await dialog.getByLabel('Import').selectOption('both');
    if (viewport.width < 500) {
      await dialog.getByLabel('Select TXT or CSV').setInputFiles({ name: 'fixture.csv', mimeType: 'text/csv', buffer: Buffer.from(`Artist,Title,Label,Remixer\n"${artist}",Dawn,"${label}",Rëmix\nAlready Here,Encore,,\nUnknown Credit,Loose,,\nUnknown Credit,Other,,`) });
    } else {
      await dialog.getByLabel('Paste tracklist').fill(`[01:02] ${artist} - Dawn [${label}]\n2. Already Here - Encore\n3. Unknown Credit - Loose\n4. Unknown Credit - Other`);
    }
    await dialog.getByRole('button', { name: 'Review credits' }).click();
    const unknown = dialog.getByRole('checkbox', { name: 'Follow Unknown Credit', exact: true });
    await expect(unknown).toHaveCount(1);
    await expect(unknown).not.toBeChecked();
    await expect(dialog.getByText('Already followed', { exact: true })).toBeVisible();
    await expect(dialog.getByRole('checkbox', { name: 'Follow ' + artist, exact: true })).toBeChecked();
    await expect(dialog.getByRole('checkbox', { name: 'Follow ' + label, exact: true })).toBeChecked();
    await expect(dialog.getByRole('checkbox', { name: 'Follow Rëmix', exact: true })).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Edit Unknown Credit', exact: true }).click();
    await dialog.getByLabel('Edit name').fill('Ný, Crew');
    await dialog.getByRole('button', { name: 'Save name' }).click();
    const edited = dialog.getByRole('checkbox', { name: 'Follow Ný, Crew', exact: true });
    await expect(edited).not.toBeChecked();
    await expect(edited).toBeEnabled();
    await edited.check();
    await dialog.getByRole('button', { name: 'Continue to confirm' }).click();
    await expect(dialog.getByText('3 names will be followed.')).toBeVisible();
    expect(fixture.writes).toEqual([]);
    await expect.poll(() => dialog.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth)).toBe(true);
    await dialog.getByRole('button', { name: 'Confirm follows' }).click();
    await expect(dialog.getByText('2 added, 1 already followed, 1 failed.')).toBeVisible();
    expect(fixture.writes).toEqual([['artists', artist], ['labels', label], ['artists', 'Ný, Crew']]);
    await dialog.getByRole('button', { name: 'Retry 1 failed' }).click();
    await expect(dialog.getByText('3 added, 1 already followed, 0 failed.')).toBeVisible();
    expect(fixture.writes).toEqual([['artists', artist], ['labels', label], ['artists', 'Ný, Crew'], ['labels', label]]);
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('#view').getByText(label, { exact: true })).toBeVisible();
    await page.reload();
    const reopened = await open(page);
    await expect(reopened.getByLabel('Import')).toHaveValue('both');
    await expect(reopened.getByLabel('Paste tracklist')).toHaveValue('');
    await reopened.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(page.getByText(artist, { exact: true })).toBeVisible();
    fixture.switchAccount();
    await page.reload();
    await expect((await open(page)).getByLabel('Import')).toHaveValue('artists');
    expect(fixture.errors).toEqual([]);
    expect(fixture.offOrigin.filter(url => !/^https:\/\/fonts\.(?:googleapis|gstatic)\.com$/.test(url))).toEqual([]);
  });
}

test('one click follows only recognised artists from a noisy pasted post', async ({ page }) => {
  const fixture = await mockApp(page);
  await page.goto(`${origin}/app.html`);
  const dialog = await open(page);
  await dialog.getByLabel('Import').selectOption('both');
  await dialog.getByLabel('Paste tracklist').fill([
    '🔁 REPOST - DJ set from last night', 'Huge thanks - still buzzing!', 'https://example.invalid/a - Tracklist',
    `01. [00:01] 🔥 ${artist} feat. Júno - Dawn`, 'w/ Fake Transition - Next',
    '2. 03:21 Namesake - A Track [Namesake Press]', '3. ID - Unknown', '4. 06:12 Unmatched Act - Late',
    `5. ${artist} - Encore`,
  ].join('\n'));
  expect(fixture.writes).toEqual([]);
  await dialog.getByRole('button', { name: 'Follow recognised' }).click();
  await expect(dialog.getByText('2 added, 0 already followed, 0 failed.')).toBeVisible();
  expect(fixture.writes).toEqual([['artists', artist], ['artists', 'Júno']]);
  expect([...fixture.searches].sort()).toEqual([artist, `${artist} feat. Júno`, 'Júno', 'Namesake', 'Namesake Press', 'Unmatched Act'].sort());
  await dialog.getByRole('button', { name: 'Review leftovers' }).click();
  await expect(dialog.getByText('Multiple exact matches', { exact: true })).toHaveCount(2);
  await expect(dialog.getByRole('checkbox', { name: 'Follow Namesake Press', exact: true })).toBeDisabled();
  await dialog.getByRole('combobox', { name: 'Profile for Namesake Press' }).selectOption({ label: 'Fixture 8 · MusicBrainz · 00000008' });
  await expect(dialog.getByRole('checkbox', { name: 'Follow Namesake Press', exact: true })).toBeChecked();
  expect(fixture.writes).toEqual([['artists', artist], ['artists', 'Júno']]);
  await expect(dialog.getByRole('checkbox', { name: 'Follow Unmatched Act' })).toBeDisabled();
  expect(fixture.errors).toEqual([]);
});

test('label-only import never infers a missing label and skips an unverified label', async ({ page }) => {
  const fixture = await mockApp(page);
  await page.goto(`${origin}/app.html`);
  const dialog = await open(page);
  await dialog.getByLabel('Import').selectOption('labels');
  await dialog.getByLabel('Paste tracklist').fill(`${artist} - Dawn\n${artist} - Dawn [Wrong Label]`);
  await dialog.getByRole('button', { name: 'Follow recognised' }).click();
  await expect(dialog.getByRole('checkbox', { name: 'Follow Wrong Label' })).toBeDisabled();
  await expect(dialog.getByRole('checkbox', { name: `Follow ${label}` })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Continue to confirm' })).toBeDisabled();
  expect(fixture.searches).toEqual(['Wrong Label']);
  expect(fixture.writes).toEqual([]);
});

test('24-credit set groups cross-links, separates outage and truncation, and can be imported again', async ({ page }) => {
  const fixture = await mockApp(page);
  await page.goto(`${origin}/app.html`);
  const dialog = await open(page);
  const text = setNames.map((name, i) => `${i + 1}. ${name} - Midnight Pressure ${i + 1}`).join('\n');
  await dialog.getByLabel('Paste tracklist').fill(text);
  await dialog.getByRole('button', { name: 'Follow recognised' }).click();
  await expect(dialog.getByText('22 added, 0 already followed, 0 failed. 2 left to review.')).toBeVisible();
  expect(fixture.searches).toEqual(setNames);
  expect(fixture.payloads[0]).toMatchObject({ name: setNames[0], links: {
    discogs: 'https://www.discogs.com/artist/999', apple_music: 'https://music.apple.com/de/artist/777',
  } });
  await dialog.getByRole('button', { name: 'Review leftovers' }).click();
  await expect(dialog.getByText('Search unavailable', { exact: true })).toBeVisible();
  await expect(dialog.getByText('More matches may exist', { exact: true })).toBeVisible();
  await expect(dialog.getByText('Multiple exact matches', { exact: true })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Retry unavailable searches' }).click();
  await expect(dialog.getByRole('checkbox', { name: `Follow ${setNames[1]}`, exact: true })).toBeChecked();
  expect(fixture.searches).toEqual([...setNames, setNames[1]]);
  await dialog.getByRole('button', { name: 'Continue to confirm' }).click();
  await dialog.getByRole('button', { name: 'Confirm follows' }).click();
  await expect(dialog.getByText('23 added, 0 already followed, 0 failed. 1 left to review.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await page.reload();
  const reopened = await open(page);
  await reopened.getByLabel('Paste tracklist').fill(text);
  await reopened.getByRole('button', { name: 'Follow recognised' }).click();
  await expect(reopened.getByText('Already followed', { exact: true })).toHaveCount(23);
  await expect(reopened.getByText('More matches may exist', { exact: true })).toBeVisible();
  expect(fixture.writes).toHaveLength(23);
  expect(fixture.errors).toEqual([]);
});

test('onboarding follows the confirmed namesake profile, not a bulk name guess', async ({ page }) => {
  const fixture = await mockApp(page, true);
  await page.goto(`${origin}/app.html`);
  await page.locator('#appStage').waitFor({ state: 'visible' });
  await page.evaluate(() => (window as any).BR.showOnboarding());
  await page.locator('#onbNext0').click();
  await page.locator('#onbSearch').fill('Namesake');
  await page.getByRole('button', { name: /Namesake.*Fixture 6/ }).click();
  expect(fixture.writes).toEqual([]);
  await page.getByRole('button', { name: 'Confirm follow', exact: true }).click();
  await expect(page.locator('#onbCount')).toHaveText('1');
  expect(fixture.payloads).toEqual([{ name: 'Namesake', links: { musicbrainz: 'https://musicbrainz.org/artist/11111111-1111-4111-8111-000000000006' } }]);
  expect(fixture.errors).toEqual([]);
});

test('demo follows only fixture credits, without changing the account preference or calling API routes', async ({ page }) => {
  const fixture = await mockApp(page);
  const accountRequests: string[] = [];
  page.on('request', req => { if (new URL(req.url()).pathname.startsWith('/library/')) accountRequests.push(req.url()); });
  await page.addInitScript(() => localStorage.setItem('bandraven:tracklist-mode:v1:tracklist-account', 'labels'));
  await page.goto(`${origin}/app.html?demo=1#library`);
  await page.getByRole('button', { name: 'Import tracklist' }).click();
  const dialog = page.getByRole('dialog', { name: 'Import tracklist' });
  await dialog.getByLabel('Import').selectOption('both');
  await dialog.getByLabel('Paste tracklist').fill('Night Relay - Test song [Signal Yard]\nUnlisted Alias - B-Side');
  await dialog.getByRole('button', { name: 'Review credits' }).click();
  await expect(dialog.getByRole('checkbox', { name: 'Follow Unlisted Alias' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Continue to confirm' }).click();
  await dialog.getByRole('button', { name: 'Confirm follows' }).click();
  await expect(dialog.getByText('2 added, 0 already followed, 0 failed.')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('bandraven:tracklist-mode:v1:tracklist-account'))).toBe('labels');
  expect(accountRequests).toEqual([]);
  expect(fixture.writes).toEqual([]);
  expect(fixture.errors).toEqual([]);
});
