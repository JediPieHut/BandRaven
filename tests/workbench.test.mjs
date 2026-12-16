import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { chromium } from 'playwright';
import { expect } from '@playwright/test';

const root = new URL('../', import.meta.url);
const source = path => readFile(new URL(path, root));
const origin = 'http://bandraven.test';
const launchOptions = { executablePath: chromium.executablePath(), args: ['--autoplay-policy=no-user-gesture-required'] };
const skip = !existsSync(launchOptions.executablePath) && 'Chromium not installed (run npx playwright install chromium)';

async function run(t, check, { demo = true, width = 1280 } = {}) {
  const browser = await chromium.launch(launchOptions);
  t.after(() => browser.close());
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width, height: 800 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/app.html') {
      let html = (await source('BandRaven.html')).toString();
      assert.match(html, /id="br-workbench-open"/);
      assert.match(html, /src="br\/workbench\.js"/);
      html = html.replace('href="br/phase2.css"', 'href="br/phase2.css?v=fixture"');
      return route.fulfill({ contentType: 'text/html', body: html });
    }
    if (/^\/br\/[\w-]+\.(?:css|js)$/.test(url.pathname)) {
      const type = url.pathname.endsWith('.css') ? 'text/css' : 'application/javascript';
      try { return await route.fulfill({ contentType: type, body: await source(url.pathname.slice(1)) }); }
      catch { return route.fulfill({ status: 404, body: '' }); }
    }
    if (url.pathname === '/br/demo-audio/1.mp3') return route.fulfill({ contentType: 'audio/mpeg', body: await source('br/demo-audio/1.mp3') });
    if (url.pathname === '/me' && !demo) return route.fulfill({ json: { user: { id: 'test-a', username: 'test-a', emailVerified: true, canImportBandcampEmail: false, canAccessAdmin: false } } });
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto(`${origin}/app.html${demo ? '?demo=1' : ''}`);
  await page.locator('#appStage:not(.hidden)').waitFor();
  await page.locator('#br-workbench-open').click({ timeout: 3500 });
  const dialog = page.getByRole('dialog', { name: 'Customise your workspace' });
  await dialog.waitFor({ timeout: 2500 });
  await check(page, dialog);
  assert.deepEqual(errors, []);
}

const order = (page, selector) => page.locator(`${selector} > [data-route]`).evaluateAll(nodes => nodes.map(n => n.dataset.route));
const finish = page => page.locator('html').getAttribute('data-finish');
const density = page => page.locator('html').getAttribute('data-density');
const token = (page, name) => page.evaluate(property => getComputedStyle(document.body).getPropertyValue(property), name);

async function preview(dialog, phrase) {
  await dialog.getByLabel('Workspace request').fill(phrase);
  await dialog.getByRole('button', { name: 'Preview request', exact: true }).click();
}

const apply = dialog => dialog.getByRole('button', { name: 'Apply changes', exact: true });

test('requires preview and Apply, rejects partial or unsupported commands, and supports undo/reset', { skip }, async t => {
  await run(t, async (page, dialog) => {
    assert.equal(await finish(page), 'crate');
    assert.equal((await token(page, '--bg')).trim(), '#050505');
    assert.equal((await token(page, '--accent')).trim(), '#5b6df5');
    await preview(dialog, 'Set finish to tape');
    const crate = await token(page, '--surface');
    assert.equal(await finish(page), 'crate');
    assert.equal(await apply(dialog).isEnabled(), true);
    await dialog.getByLabel('Workspace request').fill('Set finish to desk and delete my library');
    assert.equal(await apply(dialog).isEnabled(), false);
    await dialog.getByRole('button', { name: 'Preview request', exact: true }).click();
    assert.equal(await apply(dialog).isEnabled(), false);
    assert.equal(await finish(page), 'crate');
    await preview(dialog, '<img src=x onerror=alert(1)>');
    assert.equal(await dialog.locator('img').count(), 0);
    assert.equal(await apply(dialog).isEnabled(), false);
    await preview(dialog, 'Move Signals above Releases');
    assert.equal(await apply(dialog).isEnabled(), false);
    await preview(dialog, 'Make the layout compact');
    const comfy = await density(page);
    const roomy = await token(page, '--s5');
    assert.notEqual(comfy, 'compact');
    await apply(dialog).click();
    assert.equal(await density(page), 'compact');
    assert.notEqual(await token(page, '--s5'), roomy);
    await dialog.getByRole('button', { name: 'Tape Cassette deck', exact: true }).click();
    assert.equal(await finish(page), 'crate');
    await apply(dialog).click();
    assert.equal(await finish(page), 'tape');
    assert.notEqual(await token(page, '--surface'), crate);
    await preview(dialog, 'Undo');
    await apply(dialog).click();
    assert.equal(await finish(page), 'crate');
    assert.equal(await token(page, '--surface'), crate);
    assert.equal(await density(page), 'compact');
    await preview(dialog, 'Reset layout');
    await apply(dialog).click();
    assert.equal(await density(page), 'comfortable');
  });
});

test('reorders real navigation at phone width across rerenders without replacing the player or routes', { skip }, async t => {
  await run(t, async (page, dialog) => {
    const original = await order(page, '#railNav');
    const overflow = await order(page, '#mobileNavOverflow');
    await page.evaluate(() => {
      window.originalDock = document.querySelector('#playerDock');
      window.BR.player.playPreview({ id: 'fixture', title: 'Preview fixture' }, 'Fixture clip', '/br/demo-audio/1.mp3');
      window.originalAudio = window.BR.player.audio;
    });
    await page.waitForFunction(() => window.originalAudio?.currentTime > 0);
    await preview(dialog, 'Put gigs above new releases on my phone');
    assert.equal((await order(page, '#mobileNavPrimary'))[0], 'releases');
    await apply(dialog).click();
    assert.equal((await order(page, '#mobileNavPrimary'))[0], 'gigs');
    assert.equal((await order(page, '#railNav'))[0], 'gigs');
    assert.deepEqual(await order(page, '#mobileNavOverflow'), overflow);
    assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth), true);
    await dialog.getByLabel('Destination to move').selectOption('library');
    await dialog.getByRole('button', { name: 'Preview move', exact: true }).click();
    assert.equal((await order(page, '#mobileNavPrimary'))[0], 'gigs');
    await apply(dialog).click();
    assert.equal((await order(page, '#mobileNavPrimary'))[0], 'library');
    await dialog.getByRole('button', { name: 'Undo', exact: true }).click();
    await apply(dialog).click();
    assert.equal((await order(page, '#mobileNavPrimary'))[0], 'gigs');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await page.locator('#mobileNavPrimary [data-route="gigs"]').click();
    assert.equal(new URL(page.url()).hash, '#gigs');
    assert.equal((await order(page, '#railNav'))[0], 'gigs');
    assert.equal(await page.evaluate(() => window.originalDock === document.querySelector('#playerDock') &&
      window.originalAudio === window.BR.player.audio && !window.originalAudio.paused), true);
    await page.reload();
    await page.locator('#appStage:not(.hidden)').waitFor();
    assert.deepEqual(await order(page, '#railNav'), original);
  }, { width: 360 });
});

test('clears applied changes, pending previews and typed text on account change and logout', { skip }, async t => {
  await run(t, async (page, dialog) => {
    await preview(dialog, 'Use desk');
    await apply(dialog).click();
    await preview(dialog, 'Prioritise gigs');
    await page.evaluate(() => {
      window.BR.state.user = { ...window.BR.state.user, id: 'test-b' };
      window.BR.renderRail();
    });
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await finish(page), 'crate');
    await page.locator('#br-workbench-open').first().click();
    assert.equal(await dialog.getByLabel('Workspace request').inputValue(), '');
    assert.equal(await apply(dialog).isEnabled(), false);
    await preview(dialog, 'Use tape');
    await apply(dialog).click();
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await page.evaluate(() => {
      const signOut = document.createElement('button');
      signOut.id = 'signOutBtn';
      document.body.append(signOut);
      signOut.click();
    });
    assert.equal(await finish(page), 'crate');
  }, { demo: false });
});

test('opens from a launcher added later and clears its state on demo exit', { skip }, async t => {
  await run(t, async (page, dialog) => {
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await page.evaluate(() => {
      document.querySelector('#br-workbench-open').remove();
      const late = document.createElement('button');
      late.id = 'br-workbench-open';
      const child = document.createElement('span');
      child.textContent = 'Late launcher';
      late.append(child);
      document.body.prepend(late);
    });
    await page.getByText('Late launcher', { exact: true }).click();
    await dialog.waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.id), 'br-wb-title');
    await preview(dialog, 'Use Tape');
    await apply(dialog).click();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => document.activeElement.id), 'br-workbench-open');
    await page.locator('#demoBar a').click();
    await page.waitForURL(`${origin}/app.html`);
    assert.equal(await finish(page), 'crate');
    await dialog.waitFor({ state: 'hidden' });
  });
});

test('Settings offers named keyboard help without the desktop rail question mark', { skip }, async t => {
  await run(t, async (page, workbench) => {
    await page.keyboard.press('Escape');
    await workbench.waitFor({ state: 'hidden' });
    await expect(page.locator('#rail').getByRole('button', { name: 'Keyboard shortcuts' })).toHaveCount(0);
    await page.keyboard.press('g');
    await page.keyboard.press('s');
    await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
    const help = page.getByRole('button', { name: 'Keyboard shortcuts', exact: true });
    await help.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
    await expect(dialog.getByText('Show keyboard shortcuts', { exact: true })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(help).toBeFocused();
    await page.keyboard.press('?');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(help).toBeFocused();
  }, { demo: false });
});
