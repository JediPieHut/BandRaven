// Real SPA and player, with catalogue/provider traffic replaced at the HTTP boundary.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { chromium, expect } from '@playwright/test';

const app = new URL('../', import.meta.url);
const remix = 'Double Split (Terence Fixmer Remixes)';
const apple = 'https://music.apple.com/de/album/6783424393';
const embed = 'https://embed.music.apple.com/de/album/6783424393';

for (const [kind, width] of [['artist', 1440], ['label', 390]]) test(`${kind} history cards and persistent player`, async t => {
  const requests = [], writes = [], errors = [];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname;
    if (/^\/br\/demo-audio\/[1-4]\.mp3$/.test(path)) {
      try { res.writeHead(200,{'content-type':'audio/mpeg'}).end(await readFile(new URL(path.slice(1), app))); }
      catch { res.destroy(); }
      return;
    }
    if (path === '/app.html' || /^\/br\/[a-z-]+\.(?:js|css)$/.test(path)) {
      const ext = path.split('.').at(-1);
      try {
        const bytes = await readFile(new URL(ext === 'html' ? 'BandRaven.html' : path.slice(1), app));
        res.writeHead(200, {'content-type': {html:'text/html',js:'application/javascript',css:'text/css'}[ext]}).end(bytes);
      } catch { res.writeHead(404).end(); }
      return;
    }
    function json(body,status=200) { res.writeHead(status,{'content-type':'application/json'}).end(JSON.stringify(body)); }
    if (req.method !== 'GET') writes.push(path);
    if (path === '/me') return json({user:{id:'fixture',displayName:'Fixture',emailVerified:true}});
    if (path === '/me/preferences') return json({preferences:{autoSync:false}});
    if (path === '/me/billing') return json({plan:'free'});
    if (path === '/library/artists') return json({artists:[]});
    if (path === '/library/labels') return json({labels:[]});
    if (path === '/library/releases') return json({releases:[]});
    if (path === '/library/history') {
      requests.push([url.searchParams.get('kind'),url.searchParams.get('range'),url.searchParams.get('page')]);
      const second = url.searchParams.get('page') === '2';
      return json({status:'ok',nextPage:second ? null : 2,since:'2025-12-15',until:'2026-12-15',releases:second ? [
        {title:'Archive press',artist:'Fixture',date:'2001',url:'https://www.discogs.com/release/98'},
      ] : [{title:remix,artist:'Chris Liebing & Luke Slater',date:'2026-07-31',url:'https://www.discogs.com/release/97',
        coverUrl:'https://i.discogs.com/fixture.jpg',discogs:{type:'release',id:'97'}},
      {title:'Double Split',artist:'Chris Liebing & Luke Slater',date:'2026-03-01',url:'https://www.discogs.com/release/96',discogs:{type:'release',id:'96'}}]});
    }
    if (path === '/library/history/playback') return json(url.searchParams.get('id') === '97' ?
      {status:'matched',title:remix+' - Single',artist:'Chris Liebing & Luke Slater',appleMusicUrl:apple} : {status:'not_found'});
    return json({});
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({executablePath:process.env.BR_CHROMIUM || undefined});
  t.after(() => browser.close());
  const context = await browser.newContext({viewport:{width,height:900},serviceWorkers:'block'});
  let embeds = 0;
  await context.route('**/*', route => {
    const url = route.request().url();
    if (url.startsWith(base+'/')) return route.continue();
    if (url === 'https://i.discogs.com/fixture.jpg') return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="5" height="5"><rect width="5" height="5" fill="blue"/></svg>'});
    if (url === embed) { embeds++; return route.fulfill({contentType:'text/html',body:'<button onclick="this.textContent=\'Playing fixture\'">Play fixture</button>'}); }
    return route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(4500);
  page.on('pageerror', e => errors.push(e.message));
  await page.clock.setFixedTime(new Date('2026-12-15T12:00:00Z'));
  await page.goto(base+'/app.html#history?'+new URLSearchParams({kind,name:kind === 'artist' ? 'Luke Slater' : 'CLR',discogs:`https://www.discogs.com/${kind}/75`}));
  const card = page.getByRole('article').filter({has:page.getByRole('heading',{name:remix,exact:true})});
  await expect(card).toBeVisible();
  await expect.poll(() => card.locator('img').evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
  await expect(card.getByRole('link',{name:'Open on Discogs'})).toHaveAttribute('href','https://www.discogs.com/release/97');
  assert.equal(embeds, 0);
  const original = page.getByRole('article').filter({has:page.getByRole('heading',{name:'Double Split',exact:true})});
  await original.getByRole('button',{name:'Find playback'}).click();
  await expect(original.getByText('No matching Apple Music edition found.')).toBeVisible();
  await expect(original.getByRole('button',{name:'Open player'})).toHaveCount(0);
  await card.getByRole('button',{name:'Find playback'}).click();
  await card.getByRole('button',{name:'Open player'}).click();
  await expect(page.locator('#playerDock')).toContainText(remix+' - Single');
  assert.equal(embeds, 0);
  await page.getByRole('button',{name:'Load Apple Music'}).click();
  const iframe = page.frameLocator('#pdockEmbed iframe');
  await iframe.getByRole('button',{name:'Play fixture'}).click();
  await expect(iframe.getByRole('button',{name:'Playing fixture'})).toBeVisible();
  await expect(page.locator('#pdockToggle')).toHaveAccessibleName('Collapse player');
  await page.locator('#pdockToggle').click();
  await page.getByRole('button',{name:'Load more Discogs releases'}).click();
  await expect(page.getByRole('button',{name:'Load more Discogs releases'})).toHaveCount(0);
  await expect(page.getByRole('heading',{name:'Archive press'})).toHaveCount(0);
  await page.getByLabel('Release dates').selectOption('all');
  await expect(page.getByRole('heading',{name:'Archive press'})).toBeVisible();
  assert.deepEqual(requests,[[kind,'all','1'],[kind,'all','2']]);
  await page.getByRole('link',{name:'Library',exact:true}).filter({visible:true}).last().click();
  await expect(page.locator('#libSearch')).toBeVisible();
  await expect(page.locator('#pdockToggle')).toHaveAccessibleName('Expand player');
  await page.locator('#pdockToggle').click();
  await expect(iframe.getByRole('button',{name:'Playing fixture'})).toBeVisible();
  assert.equal(embeds, 1);
  if (kind === 'artist') {
    await page.goto(base+'/app.html?demo=1#history?kind=artist&name=Mira+Static&id=demo-artist-mira');
    const demoCard = page.getByRole('article').filter({has:page.getByRole('heading',{name:'Pressure Lines',exact:true})});
    await demoCard.getByRole('button',{name:'Play preview'}).click();
    await expect.poll(() => page.evaluate(() => BR.player.audio?.currentTime || 0)).toBeGreaterThan(0.1);
    const audio = await page.evaluateHandle(() => BR.player.audio);
    await page.evaluate(() => BR.goTo('library'));
    await expect.poll(() => page.evaluate(audio => audio === BR.player.audio && !audio.paused && audio.currentTime > 0.3, audio)).toBe(true);
  }
  assert.deepEqual(writes,[]);
  assert.deepEqual(errors,[]);
});
