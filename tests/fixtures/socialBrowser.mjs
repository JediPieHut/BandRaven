/* global document, innerWidth, window, navigator, fetch */
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { URL } from 'node:url';
import { chromium, expect } from '@playwright/test';
import { PNG } from 'pngjs'; // Already shipped as qrcode's server-side PNG transport.

// Decode a clean byte-mode, ECC-M QR from the real rendered PNG. Independent
// of the server encoder; this fixture does not attempt camera/image correction.
export function decodeFixtureQr(png) {
  const { width,height,data } = PNG.sync.read(png);
  assert.equal(width,height);
  const black = (x,y) => data[(y * width + x) * 4] < 128;
  let first = 0;
  while (first < width && !black(first,first)) first++;
  let run = 0;
  while (first + run < width && black(first + run,first)) run++;
  const moduleWidth = run / 7;
  const size = Math.round((width - 2 * first) / moduleWidth);
  const step = (width - 2 * first) / size;
  const cell = (r,c) => Number(black(Math.floor(first + (c + 0.5) * step),Math.floor(first + (r + 0.5) * step)));
  const version = (size - 17) / 4;
  // The local loopback URL is within v4; v5 also supports a fixture hostname.
  const blockBytes = { 4: 32, 5: 43 }[version];
  assert.ok(blockBytes, `Unexpected QR version ${version}`);
  let format = 0;
  for (let i = 0; i < 15; i++) format |= cell(i < 6 ? i : i < 8 ? i + 1 : size - 15 + i,8) << i;
  assert.equal((format ^ 0x5412) >> 13,0,'ECC-M format bits');
  const mask = ((format ^ 0x5412) >> 10) & 7;
  const masks = [(r,c) => (r+c)%2, r => r%2, (_r,c) => c%3, (r,c) => (r+c)%3,
    (r,c) => (Math.floor(r/2)+Math.floor(c/3))%2, (r,c) => (r*c)%2+(r*c)%3,
    (r,c) => ((r*c)%2+(r*c)%3)%2, (r,c) => ((r*c)%3+(r+c)%2)%2];
  const reserved = (r,c) => (r <= 8 && (c <= 8 || c >= size - 8)) || (r >= size - 8 && c <= 8)
    || r === 6 || c === 6 || (Math.abs(r-(size-7)) <= 2 && Math.abs(c-(size-7)) <= 2);
  const bits = [];
  let up = true;
  for (let c = size-1; c > 0; c -= 2) {
    if (c === 6) c--;
    for (let i = 0; i < size; i++) {
      const r = up ? size-1-i : i;
      for (const x of [c,c-1]) if (!reserved(r,x)) bits.push(cell(r,x) ^ Number(masks[mask](r,x) === 0));
    }
    up = !up;
  }
  const raw = [];
  for (let i = 0; i < 2 * blockBytes; i++) raw.push(bits.slice(i*8,(i+1)*8));
  const stream = [...raw.filter((_,i) => i % 2 === 0), ...raw.filter((_,i) => i % 2 === 1)].flat();
  const read = n => Number.parseInt(stream.splice(0,n).join(''),2);
  assert.equal(read(4),4,'byte mode');
  return Buffer.from(Array.from({ length: read(8) }, () => read(8))).toString('utf8');
}

export async function browserFlow({ base, a, b, x, client, artist, social, password }) {
  const browser = await chromium.launch({ args: [
    '--proxy-server=http://blocked-by-fixture.invalid:9',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--disable-background-networking',
  ] });
  const errors = [];
  let socialInDemo = 0;
  try {
    async function context(cookie, width = 390) {
      const ctx = await browser.newContext({ viewport: { width,height: 844 }, serviceWorkers: 'block' });
      // Trap any off-origin requests before Chromium can resolve the hostname.
      await ctx.route('**/*', route => route.request().url().startsWith(`${base}/`) ? route.continue() : route.abort());
      if (cookie) {
        await ctx.addCookies([{ name: 'bg_session',value: cookie.split('=')[1],url: base,httpOnly: true,sameSite: 'Lax' }]);
      }
      const page = await ctx.newPage();
      page.setDefaultTimeout(5000);
      page.on('pageerror', error => errors.push(error.message));
      return { ctx,page };
    }
    const { ctx: senderContext,page: sender } = await context(a, 1440);
    const { page: recipient } = await context(b);
    const { page: unrelated } = await context(null);
    const { page: phone } = await context(null);
    await senderContext.grantPermissions(['clipboard-read','clipboard-write'], { origin: base });
    await senderContext.addInitScript(() => {
      navigator.share = async data => { window.socialNativeShare = data; };
    });
    const openFriends = page => page.goto(`${base}/app.html#friends`);
    await openFriends(sender);
    await expect(sender.getByRole('heading', { name: 'Friends',exact: true })).toBeVisible();
    await expect(sender.getByLabel('Share who I follow')).not.toBeChecked();
    await expect(sender.getByText(/including any nicknames you entered/)).toBeVisible();
    await expect(sender.getByLabel('Allow manual listening shares')).not.toBeChecked();
    await openFriends(recipient);
    await expect(recipient.getByRole('heading',{ name: 'Friends',exact: true })).toBeVisible();
    assert.equal(await recipient.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

    // Opening the invite does not send anything. Only an explicit request does.
    await sender.getByRole('button',{ name: 'Create invite' }).click();
    const invite = sender.getByRole('textbox',{ name: 'Invite link' });
    await expect(invite).not.toHaveValue('');
    await unrelated.goto(await invite.inputValue());
    assert.match(unrelated.url(),/#friend=/);
    await unrelated.locator('#afEmail').fill('third@example.test');
    await unrelated.locator('#afPass').fill(password);
    await unrelated.locator('.auth-submit').click();
    await expect(unrelated.getByText(/see your generated Friends name/)).toBeVisible();
    await expect(unrelated.getByRole('textbox',{ name: 'Invite code or link' })).not.toHaveValue('');
    assert.deepEqual((await social('/friends',x)).connections, []);
    await unrelated.getByRole('button',{ name: 'Send request' }).click();
    await expect(unrelated.getByText('Request sent.',{ exact: true })).toBeVisible();
    assert.match(unrelated.url(),/#friends$/);
    await sender.reload();
    await sender.getByRole('button',{ name: 'Decline' }).click();
    await expect(sender.getByText('Request declined.',{ exact: true })).toBeVisible();
    await sender.getByRole('button',{ name: 'Create invite' }).click();
    await unrelated.goto(await invite.inputValue());
    await unrelated.getByRole('button',{ name: 'Send request' }).click();
    await expect(unrelated.getByText('Request sent.',{ exact: true })).toBeVisible();
    await sender.reload();
    const requestRow = sender.locator('.social-line').filter({ hasText: 'Incoming request' });
    const newFriend = await requestRow.locator('strong').innerText();
    await expect(requestRow.getByText(/compare this name/i)).toBeVisible();
    const rejectAccept = new Promise(resolve => sender.once('dialog', popup => { resolve(popup.message()); void popup.dismiss(); }));
    await requestRow.getByRole('button',{ name: 'Accept' }).click();
    assert.ok((await rejectAccept).includes(newFriend));
    await expect(requestRow).toBeVisible();
    sender.once('dialog', popup => popup.accept());
    await requestRow.getByRole('button',{ name: 'Accept' }).click();
    await expect(sender.getByText('Friend added.',{ exact: true })).toBeVisible();
    sender.once('dialog', popup => popup.accept());
    await sender.locator('.social-line').filter({ hasText: newFriend }).getByRole('button',{ name: 'Remove friend' }).click();
    await expect(sender.getByText('Friend removed.',{ exact: true })).toBeVisible();
    assert.deepEqual((await social('/friends',x)).connections, []);

    const listeningRequests = [], previewRequests = [];
    sender.on('request', req => {
      if (req.url().includes('/api/social/listening')) listeningRequests.push(req.method());
      if (req.url().includes('/arbitrary.mp3')) previewRequests.push(req.url());
    });
    const embed = 'https://embed.music.apple.com/de/album/fixture-ep/123456789';
    await senderContext.route(embed, route => route.fulfill({ contentType: 'text/html', body: '<button>Fixture player control</button>' }));
    const releasesNav = sender.locator('#railNav').getByRole('button',{ name: 'Releases',exact: true });
    const friendsNav = sender.locator('#railNav').getByRole('button',{ name: 'Friends',exact: true });
    const shareListening = sender.locator('#sheet').getByRole('button', { name: 'Share what I’m listening to',exact: true });
    const openRelease = async () => {
      await releasesNav.click();
      await sender.getByText('Fixture EP',{ exact: true }).first().click();
    };
    const openEmbed = async () => {
      await sender.locator('#sheet').getByRole('button',{ name: 'Listen',exact: true }).click();
      await sender.locator('#playerDock').getByRole('button',{ name: 'Load Apple Music',exact: true }).click();
      await sender.frameLocator('#playerDock iframe').getByRole('button',{ name: 'Fixture player control' }).click();
      await sender.locator('#playerDock').getByRole('button',{ name: 'Close player and stop playback',exact: true }).click();
    };
    await openRelease();
    await expect(shareListening).toBeDisabled();
    await expect(sender.locator('#sheet .track-playable')).toHaveCount(0);
    await openEmbed();
    assert.deepEqual(listeningRequests, []);
    assert.deepEqual(previewRequests, []);
    assert.equal((await client.query('SELECT 1 FROM social_listening_shares')).rowCount,0);
    await sender.keyboard.press('Escape');
    // Close the sheet explicitly if Escape first collapses the external player.
    const closeSheet = sender.locator('#sheet.show #sheetClose');
    if (await closeSheet.isVisible()) await closeSheet.click();
    await friendsNav.click();
    await sender.getByLabel('Allow manual listening shares').check();
    await expect(sender.getByText('Sharing updated.',{ exact: true })).toBeVisible();
    assert.equal((await social('/friends',a)).settings.listening,true);
    await sender.reload();
    await openRelease();
    await expect(shareListening).toBeEnabled();
    await openEmbed();
    assert.deepEqual(listeningRequests, []);
    assert.equal((await client.query('SELECT 1 FROM social_listening_shares')).rowCount,0);
    await shareListening.click();
    await expect(sender.getByText('Shared with accepted friends.',{ exact: true })).toBeVisible();
    assert.deepEqual(listeningRequests, ['POST']);
    assert.deepEqual(previewRequests, []);
    assert.deepEqual((await client.query('SELECT user_id,release_id FROM social_listening_shares')).rows, [{ user_id: 'amber',release_id: 'release' }]);
    await recipient.getByRole('button',{ name: 'View activity' }).click();
    await expect(recipient.getByText(/User-shared · Fixture EP · Night Sea/)).toBeVisible();
    const otherTab = await senderContext.newPage();
    otherTab.setDefaultTimeout(5000);
    otherTab.on('pageerror', error => errors.push(error.message));
    otherTab.on('request', req => { if (req.url().includes('/api/social/listening')) listeningRequests.push(req.method()); });
    await otherTab.goto(`${base}/app.html`);
    await otherTab.getByText('Fixture EP',{ exact: true }).first().click();
    const otherShare = otherTab.locator('#sheet').getByRole('button',{ name: 'Share what I’m listening to',exact: true });
    await expect(otherShare).toBeEnabled();
    await sender.keyboard.press('Escape');
    await friendsNav.click();
    await sender.getByLabel('Allow manual listening shares').uncheck();
    await expect(sender.getByText('Sharing updated.',{ exact: true })).toBeVisible();
    await expect(otherShare).toBeDisabled();
    await otherTab.close();
    await expect(recipient.getByText('Listening is private.',{ exact: true })).toBeVisible({ timeout: 9000 });
    await expect(recipient.getByText(/User-shared · Fixture EP/)).toHaveCount(0);
    await openRelease();
    await expect(shareListening).toBeDisabled();
    assert.deepEqual(listeningRequests, ['POST']);
    await sender.keyboard.press('Escape');

    await sender.locator('#railNav').getByRole('button',{ name: 'Library',exact: true }).click();
    await sender.locator('.lib-row[data-id="artist"] .lib-name').click();
    await sender.getByRole('button',{ name: 'Share artist' }).click();
    const dialog = sender.getByRole('dialog',{ name: 'Share artist' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('combobox').selectOption({ index: 1 });
    await dialog.getByRole('button',{ name: 'Send artist' }).click();
    await expect(dialog.getByText('Artist sent.',{ exact: true })).toBeVisible();
    await dialog.getByRole('button',{ name: 'Create share link' }).click();
    const copy = dialog.getByRole('button',{ name: 'Copy link' });
    await copy.click();
    const url = await dialog.getByRole('textbox',{ name: 'Artist share link' }).inputValue();
    assert.equal(await sender.evaluate(() => navigator.clipboard.readText()),url);
    await dialog.getByRole('button',{ name: 'Share…',exact: true }).click();
    assert.deepEqual(await sender.evaluate(() => window.socialNativeShare),{ title: artist.name,url });
    await dialog.getByRole('button',{ name: 'Show QR code' }).click();
    const image = dialog.getByRole('img',{ name: 'QR code for the artist share link' });
    await expect(image).toBeVisible();
    const png = Buffer.from(await image.evaluate(async el => [...new Uint8Array(await (await fetch(el.src)).arrayBuffer())]));
    const scanned = decodeFixtureQr(png);
    assert.equal(scanned,url);
    await phone.goto(scanned);
    await expect(phone.getByRole('heading',{ name: artist.name })).toBeVisible();
    await expect(phone.getByText('Private Library Nickname')).toHaveCount(0);
    await expect(phone.getByRole('link',{ name: 'Discogs' })).toHaveAttribute('href',artist.identity.url);
    await expect(phone.getByRole('link',{ name: 'Sign in to follow' })).toBeVisible();
    await expect(phone.getByRole('link',{ name: /sign up|register/i })).toHaveCount(0);
    assert.equal((await client.query("SELECT id FROM watchlist_artists WHERE user_id='blue'")).rowCount,0);
    await client.query("INSERT INTO watchlist_artists (id,user_id,name,normalized_name) VALUES ('blue-unlinked','blue','Night Sea','night sea')");
    await phone.getByRole('link',{ name: 'Sign in to follow' }).click();
    await phone.locator('#afEmail').fill('blue@example.test');
    await phone.locator('#afPass').fill(password);
    await phone.locator('.auth-submit').click();
    const shared = phone.locator('[data-social-link-preview]');
    await expect(shared.getByRole('heading',{ name: artist.name })).toBeVisible();
    assert.match(phone.url(),/#artist-share=/);
    await shared.getByRole('button',{ name: 'Follow',exact: true }).click();
    await expect(shared.getByRole('button',{ name: 'Link existing artist',exact: true })).toBeVisible();
    const blueProfile = () => client.query("SELECT matched_provider_id FROM watchlist_artists WHERE id='blue-unlinked'");
    assert.equal((await blueProfile()).rows[0].matched_provider_id,null);
    await shared.getByRole('button',{ name: 'Cancel',exact: true }).click();
    assert.equal((await blueProfile()).rows[0].matched_provider_id,null);
    assert.match(phone.url(),/#artist-share=/);
    await shared.getByRole('button',{ name: 'Follow',exact: true }).click();
    await shared.getByRole('button',{ name: 'Link existing artist',exact: true }).click();
    await expect(shared.getByText('Linked the profile to your existing artist.',{ exact: true })).toBeVisible();
    assert.match(phone.url(),/#friends$/);
    assert.equal((await blueProfile()).rows[0].matched_provider_id,'7351');
    await phone.reload();
    await expect(phone.getByRole('heading',{ name: 'Friends',exact: true })).toBeVisible();
    await expect(phone.locator('[data-social-link-preview]')).toHaveCount(0);
    await phone.goBack();
    assert.equal(new URL(phone.url()).hash,'');
    await recipient.goto(scanned);
    await recipient.getByRole('button',{ name: 'Follow',exact: true }).click();
    await expect(recipient.getByText('Already in your library.',{ exact: true })).toBeVisible();
    assert.equal(new URL(recipient.url()).hash,'');
    await openFriends(recipient);
    const inbox = recipient.getByRole('region',{ name: 'Shared with you' });
    await expect(inbox.getByText(artist.name,{ exact: true }).first()).toBeVisible();
    await inbox.getByRole('button',{ name: 'Follow',exact: true }).first().click();
    await expect(inbox.getByText('Already in your library.',{ exact: true })).toBeVisible();
    await recipient.goto(`${base}/app.html`);
    await recipient.locator('#tabbar').getByRole('link',{ name: 'Library',exact: true }).click();
    await expect(recipient.locator('.lib-name').filter({ hasText: artist.name })).toBeVisible();

    await dialog.getByRole('button',{ name: 'Close',exact: true }).click();
    await sender.locator('#railNav').getByRole('button',{ name: 'Friends',exact: true }).click();
    await sender.getByRole('region',{ name: 'Your share links' }).getByRole('button',{ name: 'Revoke link' }).first().click();
    await expect(sender.getByText('Link revoked.',{ exact: true })).toBeVisible();
    await phone.goto(scanned);
    await expect(phone.getByText('This artist link is not available.',{ exact: true })).toBeVisible();

    sender.on('request', req => { if (req.url().includes('/api/social/')) socialInDemo++; });
    await sender.goto(`${base}/app.html?demo=1#friends`);
    await expect(sender.locator('#demoBar')).toBeVisible();
    await expect(sender.locator('#railNav').getByRole('button',{ name: 'Friends',exact: true })).toHaveCount(0);
    assert.equal(socialInDemo,0);
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
}
