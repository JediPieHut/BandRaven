import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import test from 'node:test';
import pg from 'pg';

const bin = process.env.BANDRAVEN_TEST_PG_BIN;

test('Signals on the mounted app and disposable PostgreSQL', { skip: !bin, timeout: 60_000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'brs.'));
  const data = join(dir, 'data');
  const username = 'fixture';
  const socket = join(dir, '.s.PGSQL.5432');
  const execPg = (tool, args) => execFileSync(join(bin, tool), args, {
    env: { PATH: process.env.PATH, LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH, LC_ALL: 'C', TZ: 'UTC' }, timeout: 15_000,
  });
  let clusterStarted = false, app, sql;
  t.after(async () => {
    try {
      if (app && app.exitCode === null && app.signalCode === null) { app.kill(); await once(app, 'exit'); }
      if (sql) await sql.end();
      if (clusterStarted) execPg('pg_ctl', ['-D', data, '-m', 'immediate', '-w', 'stop']);
    } finally { await rm(dir, { force: true, recursive: true }); }
  });
  execPg('initdb', ['-D', data, '-U', username, '-A', 'trust', '--no-locale', '--encoding=UTF8', '--no-sync']);
  execPg('pg_ctl', ['-D', data, '-l', join(dir, 'pg.log'), '-o', `-h '' -k '${dir}' -p 5432`, '-w', 'start']);
  clusterStarted = true;
  const guard = join(dir, 'guard.cjs');
  const portFile = join(dir, 'port');
  await writeFile(guard, `
    const net = require('node:net');
    const fs = require('node:fs');
    globalThis.fetch = () => Promise.reject(new Error('Fixture blocks outbound fetch'));
    const connect = net.Socket.prototype.connect;
    net.Socket.prototype.connect = function (...args) {
      const opts = Array.isArray(args[0]) ? args[0][0] : args[0];
      if (opts !== ${JSON.stringify(socket)} && opts?.path !== ${JSON.stringify(socket)}) throw Error('Fixture blocks non-database sockets');
      return connect.apply(this, args);
    };
    const listen = net.Server.prototype.listen;
    net.Server.prototype.listen = function (_port, _host, callback) {
      this.once('listening', () => fs.writeFileSync(${JSON.stringify(portFile)}, String(this.address().port)));
      return listen.call(this, 0, '127.0.0.1', callback);
    };
  `);
  const { readFile } = await import('node:fs/promises');
  app = spawn(process.execPath, ['--require', guard, 'dist/index.js'], {
    cwd: new URL('../', import.meta.url),
    env: { PATH: process.env.PATH, NODE_ENV: 'test', DOTENV_CONFIG_PATH: join(dir, 'unused.env'),
      DATABASE_URL: `postgresql://${username}@localhost/postgres?host=${encodeURIComponent(dir)}&port=5432`,
      BANDRAVEN_ADMIN_EMAIL: 'owner@example.test', BANDRAVEN_FEATURE_TESTER_EMAILS: 'alice@example.test',
    }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  for (const stream of [app.stdout, app.stderr]) stream.on('data', chunk => { logs = (logs + chunk).slice(-6000); });
  let base;
  for (let i = 0; i < 80 && app.exitCode === null; i++) {
    const port = await readFile(portFile, 'utf8').catch(() => null);
    if (port) { base = `http://127.0.0.1:${port}`; break; }
    await sleep(100);
  }
  assert.ok(base, logs);
  await t.test('Privacy notice renders Signals, Friends, provider search and playback disclosures', { skip: !process.env.BANDRAVEN_TEST_BROWSER }, async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
    try {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
      await context.route('**/*', route => route.request().url().startsWith(base + '/') ? route.continue() : route.abort());
      const page = await context.newPage();
      assert.equal((await page.goto(base + '/privacy')).status(), 200);
      const visible = await page.locator('body').innerText();
      for (const disclosure of [/read-only IMAP/i, /Allow scheduled scans/, /deduplication fingerprint/i,
        /disconnecting.*does not delete/i, /alias/i, /anyone with the link/i, /accepted friends/i, /manually share/i,
        /does not track what you play/i, /Apple Music and iTunes/, /Discogs/, /MusicBrainz/, /search terms/i,
        /choose to load/i, /IP address/i, /does not scrape Bandcamp/i]) assert.match(visible, disclosure);
      assert.doesNotMatch(visible, /everything above goes with it/i);
      const contact = text => page.getByRole('paragraph').filter({ hasText: text }).getByRole('link', { name: 'info@brookewhatnall.com' }).getAttribute('href');
      assert.equal(await contact('To request a copy'), 'mailto:info@brookewhatnall.com');
      assert.equal(await contact('To withdraw your consent'), 'mailto:info@brookewhatnall.com?subject=BandRaven%20waiting%20list');
      assert.equal(await page.locator('iframe').count(), 0);
    } finally { await browser.close(); }
  });
  const request = (path, user, method = 'GET', body) => fetch(base + path, { method, redirect: 'manual', signal: AbortSignal.timeout(6000),
    headers: { ...(user ? { Cookie: `bg_session=fixture-${user}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const api = async (path, user = 'alice', method = 'GET', body, status = 200) => {
    const response = await request(`/signals${path}`, user, method, body);
    const result = await response.text();
    assert.equal(response.status, status, `${method} ${path}: ${result}\n${logs}`);
    assert.match(response.headers.get('cache-control') || '', /no-store/);
    return JSON.parse(result);
  };
  assert.equal((await request('/ready')).status, 200);
  const disabled = await fetch(base + '/jobs/events-refresh', { method: 'POST' });
  assert.equal(disabled.status, 404);
  assert.match(disabled.headers.get('cache-control') || '', /no-store/);
  sql = new pg.Client({ host: dir, port: 5432, user: username, database: 'postgres' });
  await sql.connect();
  for (const user of ['alice', 'bob', 'owner']) {
    await sql.query('INSERT INTO users (id,email,username,display_name,password_hash,email_verified) VALUES ($1::text,$2,$1::text,$1::text,$1::text,true)', [user, `${user}@example.test`]);
    await sql.query("INSERT INTO sessions (id,user_id,expires_at) VALUES ($1,$2,now() + interval '1 day')", [`fixture-${user}`, user]);
  }
  await sql.query("INSERT INTO watchlist_artists (id,user_id,name,normalized_name) VALUES ('follow-alice','alice','Kei Project','kei project'),('follow-bob','bob','Bob Artist','bob artist')");
  await sql.query("INSERT INTO library_labels (id,user_id,name,normalized_name) VALUES ('label-alice','alice','Fixture Label','fixture label')");
  const future = new Date(Date.now() + 30 * 86400_000).toISOString().slice(0,10);
  let id;
  await t.test('Inbox merges independent evidence, keeps separate accounts and protects edits', async () => {
    assert.equal((await request('/signals/inbox')).status, 401);
    assert.equal((await fetch(base + '/signals/paste', { method: 'POST', headers: {
      'Content-Type': 'application/json', Cookie: 'bg_session=fixture-alice', Origin: 'https://other.invalid',
    }, body: JSON.stringify({ text: 'Not accepted' }) })).status, 403);
    const first = { text: 'Kei announced Blue', url: 'https://label.bandcamp.com/album/blue?from=feed' };
    const pair = await Promise.all([api('/paste', 'alice', 'POST', first), api('/paste', 'alice', 'POST', first)]);
    assert.deepEqual(pair.map(r => r.added).sort(), [0, 1]);
    id = (await api('/inbox')).items[0].id;
    const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Preorder Blue by Kei</title><link href="https://label.bandcamp.com/album/blue"/><published>2024-06-22T12:00:00Z</published><summary>Release date: ${future}</summary></entry></feed>`;
    assert.equal((await api('/feeds/import', 'alice', 'POST', { xml: atom, label: 'Fixture Label' })).added, 1);
    assert.equal((await api('/feeds/import', 'alice', 'POST', { xml: atom, label: 'Fixture Label' })).added, 0);
    await api('/feeds/import', 'alice', 'POST', { url: 'https://not-called.invalid/feed' }, 400);
    const detail = await api(`/items/${id}`);
    assert.equal(detail.item.phase, 'preorder');
    assert.equal(detail.item.releaseDate, future);
    assert.deepEqual(new Set(detail.evidence.map(e => e.source)), new Set(['paste','feed']));
    assert.ok(detail.evidence.every(e => !('sourceSalt' in e)));
    assert.equal((await api('/inbox','bob')).items.length, 0);
    await api(`/items/${id}`, 'bob', 'PATCH', { status: 'dismissed' }, 404);
    await api(`/items/${id}`, 'bob', 'GET', undefined, 404);
    assert.equal((await api('/upcoming')).items.length, 0);
    await api(`/items/${id}`, 'alice', 'PATCH', { status: 'confirmed', title: 'Blue (LP)', artist: 'Kei', label: null, releaseDate: future });
    assert.equal((await api('/upcoming')).items[0].title, 'Blue (LP)');
  });
  await t.test('Radar matches exact credit/alias and hides opted-out categories', async () => {
    assert.equal((await api('/radar')).items.length, 0);
    await api('/preferences/artist/follow-bob', 'alice', 'PUT', { aliases: ['Kei'] }, 404);
    await api('/preferences/artist/follow-alice', 'alice', 'PUT', { aliases: ['Kei'], remixes: false, compilations: false });
    await api('/paste','alice','POST',{ text: 'Kei released Blue Remix', title: 'Blue Remix', artist: 'Kei' });
    await api('/paste','alice','POST',{ text: 'Unrelated released Kei', title: 'Kei', artist: 'Unrelated' });
    const radar = (await api('/radar')).items;
    assert.deepEqual(radar.map(r => r.id), [id]);
    assert.equal(radar[0].matches[0].alias, 'Kei');
    assert.equal(radar[0].matches[0].certainty, 'possible', 'confirming a release is not confirming a namesake artist');
    await sql.query(`INSERT INTO watchlist_artists (id,user_id,name,normalized_name,matched_name,locked_identity,match_status,discogs_id)
      VALUES ('namesake','alice','Different Kei','different kei','Kei',true,'matched',901)`);
    await api('/preferences/artist/namesake', 'alice', 'PUT', { enabled: false });
    const ambiguous = (await api('/radar')).items.find(r => r.id === id);
    assert.deepEqual(ambiguous.matches, [], 'an opt-out does not make the other namesake unique');
    assert.deepEqual(ambiguous.ambiguousCredits, ['artist']);
    await sql.query(`UPDATE watchlist_artists SET locked_identity=true,match_status='matched',discogs_id=900 WHERE id='follow-alice'`);
    await api('/paste','alice','POST',{ title: 'Identified release', artist: 'Kei', artistProfile:'https://www.discogs.com/artist/900-kei' });
    const identified = (await api('/radar')).items.find(r => r.title === 'Identified release');
    assert.deepEqual(identified.matches.map(m => [m.id, m.certainty]), [['follow-alice', 'confirmed']]);
    await api('/paste','alice','POST',{ title: 'Generic link', artist: 'Kei', url:'https://www.discogs.com/artist/900-kei' });
    const generic = (await api('/radar')).items.find(r => r.title === 'Generic link');
    assert.deepEqual(generic.matches, [], 'an untyped evidence link is not a credited artist profile');
    await api(`/items/${generic.id}`, 'alice', 'DELETE');
    await api(`/items/${identified.id}`, 'alice', 'DELETE');
    await sql.query(`DELETE FROM watchlist_artists WHERE id='namesake'`);
    await api(`/items/${id}`, 'alice', 'PATCH', { status: 'dismissed' });
    assert.equal((await api('/upcoming')).items.length, 0);
    assert.equal((await api('/radar')).items.length, 0);
    await api(`/items/${id}`, 'alice', 'PATCH', { status: 'confirmed' });
    await api('/paste','alice','POST',{ text: 'Kei released Blue', url: 'https://label.bandcamp.com/album/blue', phase: 'release' });
    assert.equal((await api('/upcoming')).items.length, 0);
    assert.equal((await api(`/items/${id}`)).item.title, 'Blue (LP)');
  });
  await t.test('Each submission is private except to the designated reviewer; no self approval', async () => {
    const claim = { kind: 'label', type: 'claim', name: 'Fixture Label', url: 'https://label.invalid/', note: 'See the credits' };
    const sent = await api('/submissions', 'alice', 'POST', claim, 201);
    await api('/submissions', 'alice', 'POST', claim, 409);
    assert.equal((await api('/submissions','bob')).items.length, 0);
    await api('/review','alice','GET',undefined,404);
    const queued = (await api('/review','owner')).items[0];
    assert.equal(queued.id, sent.item.id);
    assert.equal(queued.submittedBy, 'alice');
    assert.doesNotMatch(JSON.stringify(queued), /@example\.test/);
    await api(`/review/${sent.item.id}`,'alice','PATCH',{ status: 'accepted' },404);
    await api(`/review/${sent.item.id}`,'owner','PATCH',{ status: 'accepted', reviewNote: 'Evidence reviewed' });
    assert.equal((await api('/submissions','alice')).items[0].status, 'accepted');
    assert.equal((await sql.query("SELECT count(*)::int AS total FROM library_labels WHERE user_id='bob'")).rows[0].total, 0);
  });
  await t.test('Scheduled notices require separate consent and never import a receipt', async () => {
    await sql.query(`INSERT INTO imap_connections (id,user_id,host,username,password_encrypted,auto_sync,signal_mode)
      VALUES ('imap-a','alice','imap.gmail.com','alice@example.test','unused',true,'off'),
      ('imap-b','bob','imap.gmail.com','bob@example.test','unused',true,'scheduled')`);
    const run = script => JSON.parse(execFileSync(process.execPath, ['--require', guard, '--input-type=module', '-e', script], {
      cwd: new URL('../', import.meta.url), env: {
        PATH: process.env.PATH, DATABASE_URL: `postgresql://${username}@localhost/postgres?host=${encodeURIComponent(dir)}&port=5432`,
        BANDRAVEN_FEATURE_TESTER_EMAILS: 'alice@example.test',
      }, timeout: 5000,
    }).toString());
    const script = `
      import { syncScheduledReleaseSignals } from './dist/services/signalMail.js';
      import { classifyBandcampMessage } from './dist/services/bandcampEmailImport.js';
      import { pool } from './dist/db/index.js';
      const read = async () => {
        const messages = ['Fixture Act released Violet', 'Your purchase of Violet by Fixture Act'];
        const notices = [];
        for (const [i, subject] of messages.entries()) {
          const source = Buffer.from('From: noreply@bandcamp.com\\r\\nSubject: ' + subject + '\\r\\n\\r\\nhttps://label.bandcamp.com/album/violet\\r\\n');
          const message = await classifyBandcampMessage({ uid: i+1, source }, true);
          if (message.purchase) throw new Error('Receipt imported in notice-only scan');
          if (message.notice) notices.push(message.notice);
        }
        return { scanned: 2, notices };
      };
      console.log(JSON.stringify(await syncScheduledReleaseSignals({ read })));
      await pool.end();`;
    assert.equal((await api('/email')).mode, 'off');
    assert.equal(run(script).attempted, 0);
    await api('/email','bob','PATCH',{ mode: 'scheduled' },404);
    await api('/email','alice','PATCH',{ mode: 'scheduled' });
    assert.equal(run(script).added, 1);
    assert.equal(run(script).attempted, 0);
    assert.equal((await api('/inbox')).items.find(r => r.title === 'Violet').artist, 'Fixture Act');
    assert.ok((await api('/email')).syncedAt);
    assert.equal((await sql.query('SELECT count(*)::int AS total FROM bandcamp_email_imports')).rows[0].total, 0);
    assert.equal((await api('/inbox','bob')).items.length, 0);
  });
  await t.test('Chromium uses the real private Signals shell and keeps an active login out of the demo', { skip: !process.env.BANDRAVEN_TEST_BROWSER }, async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
    try {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
      await context.route('**/*', route => route.request().url().startsWith(base + '/') ? route.continue() : route.abort());
      await context.addCookies([{ name: 'bg_session', value: 'fixture-alice', url: base }]);
      const page = await context.newPage();
      const errors = [], signalRequests = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('request', request => { if (request.url().startsWith(base + '/signals/')) signalRequests.push(request.url()); });
      await page.goto(base + '/app.html');
      await page.locator('#tabbar [data-route="signals"]').click({ timeout: 5000 });
      await page.getByRole('heading', { name: 'Release inbox' }).waitFor();
      await page.getByRole('button', { name: 'Add evidence', exact: true }).click();
      await page.getByLabel('Newsletter text or share link').fill('Browser Act announced Browser Release');
      await page.getByText('Release details (optional)', { exact: true }).click();
      await page.getByLabel('Release date', { exact: true }).fill(future);
      await page.getByRole('button', { name: 'Save to inbox' }).click();
      await page.getByRole('status').filter({ hasText: '1 new source' }).waitFor();
      await page.getByRole('button', { name: 'Inbox', exact: true }).click();
      await page.getByRole('button', { name: 'Review Browser Release' }).click();
      await page.getByRole('button', { name: 'Confirm release' }).click();
      await page.getByRole('status').filter({ hasText: 'Confirmed' }).waitFor();
      await page.getByRole('button', { name: 'Upcoming', exact: true }).click();
      await page.getByRole('heading', { name: 'Browser Release' }).waitFor();
      assert.equal((await api('/upcoming')).items[0].title, 'Browser Release');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth));
      await page.getByRole('button', { name: 'Add evidence', exact: true }).click();
      await page.getByLabel('RSS or Atom file').setInputFiles({ name: 'publisher.rss', mimeType: 'application/rss+xml', buffer: Buffer.from(
        '<rss><channel><item><title>Preorder Browser Prelude by Browser Act</title><link>https://publisher.invalid/prelude</link></item></channel></rss>',
      ) });
      await page.getByRole('button', { name: 'Import feed file' }).click();
      await page.getByRole('status').filter({ hasText: '1 new source' }).waitFor();
      await page.getByRole('button', { name: 'Preferences', exact: true }).click();
      const follow = page.locator('details').filter({ has: page.locator('summary').filter({ hasText: 'Kei Project' }) });
      await follow.locator('summary').click();
      await follow.getByLabel('Aliases, one per line').fill('Kei\nBrowser Act');
      await follow.getByRole('button', { name: 'Save follow preferences' }).click();
      await page.getByRole('status').filter({ hasText: 'Follow preferences saved' }).waitFor();
      await page.getByRole('button', { name: 'Radar', exact: true }).click();
      await page.getByRole('heading', { name: 'Browser Prelude' }).waitFor();
      assert.match(await page.locator('article').filter({ hasText: 'Browser Prelude' }).innerText(), /Possible match: Kei Project/);
      assert.deepEqual((await api('/preferences')).follows.find(r => r.id === 'follow-alice').aliases, ['Kei', 'Browser Act']);
      await page.getByRole('button', { name: 'Add evidence', exact: true }).click();
      await page.getByText('Release details (optional)', { exact: true }).click();
      await page.getByLabel('Release title', { exact: true }).fill('Browser Profile Credit');
      await page.getByLabel('Artist', { exact: true }).fill('Kei');
      await page.getByLabel('Credited artist profile (optional)', { exact: true }).fill('https://www.discogs.com/artist/900-kei');
      await page.getByRole('button', { name: 'Save to inbox' }).click();
      await page.getByRole('status').filter({ hasText: '1 new source' }).waitFor();
      await page.getByRole('button', { name: 'Radar', exact: true }).click();
      await page.getByText('Artist profile matched: Kei Project (alias: Kei)', { exact: true }).waitFor();
      await page.getByRole('button', { name: 'Submissions', exact: true }).click();
      await page.getByLabel('Publisher name').fill('Browser Act');
      await page.getByLabel('Public evidence link').fill('https://publisher.invalid/browser-act');
      await page.getByLabel('What should the reviewer check?').fill('Fictional artist page lists the catalogue.');
      await page.getByRole('button', { name: 'Send for review' }).click();
      await page.getByRole('status').filter({ hasText: 'Sent for review' }).waitFor();
      const ownerContext = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
      await ownerContext.route('**/*', route => route.request().url().startsWith(base + '/') ? route.continue() : route.abort());
      const ownerPage = await ownerContext.newPage();
      await ownerContext.addCookies([{ name: 'bg_session', value: 'fixture-owner', url: base }]);
      await ownerPage.goto(base + '/app.html');
      await ownerPage.locator('#tabbar [data-route="signals"]').click();
      await ownerPage.getByRole('button', { name: 'Review queue' }).click();
      await ownerPage.getByLabel('Review note (optional)').fill('Fixture declined');
      await ownerPage.getByRole('button', { name: 'Decline request' }).click();
      await ownerPage.getByRole('status').filter({ hasText: 'Review saved' }).waitFor();
      assert.equal((await api('/submissions')).items.find(r => r.name === 'Browser Act').status, 'declined');
      await ownerContext.close();
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.reload();
      await page.locator('#railNav [data-route="signals"]').click();
      await page.getByRole('button', { name: 'Upcoming', exact: true }).click();
      await page.getByRole('heading', { name: 'Browser Release' }).waitFor();
      const before = signalRequests.length;
      await page.goto(base + '/app.html?demo=1#signals');
      await page.locator('#railNav [data-route="releases"]').waitFor();
      assert.equal(await page.locator('[data-route="signals"]').count(), 0);
      assert.equal(signalRequests.length, before);
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  });
  await t.test('Deleting an account removes inbox evidence, follow preferences and claims', async () => {
    await api('/paste','bob','POST',{ text: 'Bob Artist released Private Cut' });
    await api('/preferences/artist/follow-bob','bob','PUT',{ aliases: ['Bob’s Alias'] });
    await api('/submissions','bob','POST',{ type: 'claim', kind: 'artist', name: 'Bob Artist', url: 'https://bob.invalid', note: 'Small fictional claim' },201);
    assert.equal((await request('/me','bob','DELETE')).status, 200);
    for (const table of ['signal_releases','signal_evidence','signal_follow_prefs','signal_submissions']) {
      const { rows } = await sql.query(`SELECT count(*)::int AS total FROM ${table} WHERE user_id = 'bob'`);
      assert.equal(rows[0].total, 0, table);
    }
    assert.ok((await api('/inbox')).items.length > 0);
  });
});
