// Run with node --test tests/follow-history.browser.mjs. No database or external requests.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { chromium, expect } from '@playwright/test';

const APP = new URL('../', import.meta.url);
const NAME = '夜, Radio';
const MBID = '12345678-1234-1234-1234-123456789abc';
const a = name => ({ name, kind:'artist', disambiguation:'Electronic', links:{apple_music:'https://music.apple.com/de/artist/1234'} });
const l = name => ({ name, kind:'label', links:{discogs:'https://www.discogs.com/label/75'} });
const LUKE = 'Luke Slater';
const lukeLinks = { discogs:'https://www.discogs.com/artist/1579', apple_music:'https://music.apple.com/de/artist/32314650',
  bandcamp:'https://lukeslater.bandcamp.com/', musicbrainz:'https://musicbrainz.org/artist/2dea2870-5f17-42f7-ac32-d76ccde70dbd' };

for (const width of [390, 1440]) test(`search, confirmation and scoped history at ${width}px`, async t => {
  const writes = [], requests = [], artists = [], labels = [], errors = [];
  const firstEnrichment = Promise.withResolvers();
  let enrichments = 0;
  const server = createServer(async (req,res) => {
    const path = new URL(req.url,'http://127.0.0.1');
    const p = path.pathname;
    if (p === '/app.html' || /^\/br\/[a-z-]+\.(?:js|css)$/.test(p)) {
      try {
        const body = await readFile(new URL(p === '/app.html' ? 'BandRaven.html' : p.slice(1), APP));
        res.setHeader('content-type', p.endsWith('.html') ? 'text/html' : p.endsWith('.js') ? 'application/javascript' : 'text/css');
        res.end(body);
      } catch { res.writeHead(404).end(); }
      return;
    }
    function json(body,status=200) { res.writeHead(status,{'content-type':'application/json'}).end(JSON.stringify(body)); }
    requests.push([p, Object.fromEntries(path.searchParams)]);
    if (p === '/me') return json({user:{id:'fixture',displayName:'Fixture',emailVerified:true,canAccessAdmin:false,canImportBandcampEmail:false}});
    if (p === '/me/preferences') return json({preferences:{autoSync:false}});
    if (p === '/me/billing') return json({plan:'free'});
    if (p === '/library/artists') return json({artists});
    if (p === '/library/labels') return json({labels});
    if (p === '/library/releases') return json({releases:[]});
    if (p === '/intelligence/search') return path.searchParams.get('q') === 'Outage' ? json({},503) : json({results:path.searchParams.get('q') === NAME ? [{name:NAME,kind:'artist',mbid:MBID,disambiguation:'Techno from Berlin',links:{}}] : []});
    if (p === '/library/follow/search') {
      const q = path.searchParams.get('q');
      if (q === 'Outage') return json({},503);
      if (q === LUKE) return json({results:[{name:LUKE,kind:'artist',links:{discogs:lukeLinks.discogs,apple_music:lukeLinks.apple_music}}, a(LUKE), l(LUKE)],sources:{discogsArtist:'ok'}});
      return json({results:q === 'Unknown' ? [] : [a(q),l(q)],sources:{discogsArtist:'ok',discogsLabel:'ok',appleMusic:'ok'}});
    }
    if (p === '/library/follow/enrich' && path.searchParams.get('id') === '1579') {
      assert.equal(path.searchParams.get('kind'), 'artist');
      if (++enrichments === 1) await firstEnrichment.promise;
      if (enrichments === 2) return json({},503);
      return json({links:{...lukeLinks,apple_music:'https://music.apple.com/de/artist/999'},partial:true});
    }
    if (p === '/library/resolve-link') return json({candidates:[{url:'https://www.discogs.com/label/75',kind:'label',name:NAME}]});
    if (p === '/library/follow' && req.method === 'POST') {
      const raw = []; for await (const chunk of req) raw.push(chunk);
      const body = JSON.parse(Buffer.concat(raw));
      writes.push(body);
      if (body.name === 'Try Again') return json({error:'Couldn’t save this follow. Try again.'},503);
      const list = body.kind === 'artist' ? artists : labels;
      const old = list.find(x => x.name === body.name);
      if (old) return json({id:old.id,kind:body.kind,name:old.name,status:'duplicate'});
      const id = 'saved-' + body.kind;
      list.push({id,name:body.name,matchedLinks:body.links,matchStatus:'matched'});
      return json({id,kind:body.kind,name:body.name,status:'added'});
    }
    if (p === '/library/history') {
      const label = path.searchParams.get('kind') === 'label';
      const page = path.searchParams.get('page');
      return json({status:'ok',releases:[{title:page === '2' ? 'Second press' : label ? 'First press' : 'Night signal',artist:'Fixture Artist',date:'2026-03-09',url:`https://www.discogs.com/release/${page === '2' ? 99 : 98}`}],nextPage:label && page === '1' ? 2 : null,incomplete:false,since:'2025-12-15',until:'2026-12-15'});
    }
    if (p === '/intelligence/history') return json({releases:[{title:'MusicBrainz release',artist:NAME,date:'2026-04-10',url:'https://musicbrainz.org/release/'+MBID}]});
    if (req.method !== 'GET') writes.push({unexpected:p});
    json({});
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({executablePath:process.env.BR_CHROMIUM || undefined});
  t.after(() => browser.close());
  const context = await browser.newContext({viewport:{width,height:900},serviceWorkers:'block'});
  await context.route('**/*', route => route.request().url().startsWith(base + '/') ? route.continue() : route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  await page.clock.setFixedTime(new Date('2026-12-15T12:00:00Z'));
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(base+'/app.html#library');
  const library = page.locator('#libSearch');
  await expect(library).toBeVisible({timeout:3000});
  await library.fill(NAME);
  await library.press('Enter');
  const panel = page.getByRole('region',{name:'Find artists and labels'});
  await expect(panel.getByRole('heading',{name:'Artists',exact:true})).toBeVisible();
  await expect(panel.getByRole('heading',{name:'Labels',exact:true})).toBeVisible();
  await expect(panel.getByText('Techno from Berlin',{exact:false})).toBeVisible();
  assert.deepEqual(writes,[]);
  await panel.getByRole('link',{name:`${NAME} release history`}).last().click();
  await expect(page.getByRole('heading',{name:NAME})).toBeVisible();
  await expect(page.getByText('First press',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Load more Discogs releases'}).click();
  await expect(page.getByText('Second press',{exact:true})).toBeVisible();
  assert.deepEqual(requests.filter(([p]) => p === '/library/history').map(([,q]) => [q.kind,q.source,q.link,q.page]), [
    ['label','discogs','https://www.discogs.com/label/75','1'],['label','discogs','https://www.discogs.com/label/75','2'],
  ]);
  await page.getByLabel('Filter releases').fill('second');
  await expect(page.getByText('First press',{exact:true})).toBeHidden();
  await page.reload();
  await expect(page.getByText('First press',{exact:true})).toBeVisible();
  await page.goBack();
  await expect(library).toBeVisible();
  await library.fill(NAME);
  await page.locator('#libAddArtistFromSearch').click();
  await panel.getByRole('button',{name:/select 夜, Radio.*MusicBrainz/i}).click();
  await expect(panel.getByLabel('Name',{exact:true})).toHaveValue(NAME);
  await expect(panel.getByLabel('MusicBrainz URL')).toHaveValue(`https://musicbrainz.org/artist/${MBID}`);
  await panel.getByLabel('Apple Music URL').fill('https://music.apple.com/de/artist/1234');
  assert.deepEqual(writes,[]);
  await panel.getByRole('button',{name:'Confirm follow'}).click();
  await expect(panel.getByText('Artist followed.')).toBeVisible();
  assert.deepEqual(writes,[{kind:'artist',name:NAME,links:{apple_music:'https://music.apple.com/de/artist/1234',musicbrainz:`https://musicbrainz.org/artist/${MBID}`}}]);
  await panel.getByRole('link',{name:'View release history'}).click();
  await expect(page.getByText('MusicBrainz release',{exact:true})).toBeVisible();
  await expect(page.getByText('Night signal',{exact:true})).toBeVisible();
  await page.getByLabel('Source',{exact:true}).selectOption('musicbrainz');
  await expect(page.getByText('Night signal',{exact:true})).toBeHidden();
  assert.ok(requests.some(([p,q]) => p === '/intelligence/history' && q.kind === 'artist' && q.mbid === MBID));
  await page.locator('[data-route="releases"]:visible').click();
  const search = page.locator('#relSearch');
  await search.fill('Unknown');
  await page.locator('#relAddFromSearch').click();
  await expect(panel.getByText('No matches found.')).toBeVisible();
  await search.fill('Outage');
  await search.press('Enter');
  await expect(panel.getByText('Search unavailable. Try again.')).toBeVisible();
  await search.fill('https://www.discogs.com/label/75');
  await search.press('Enter');
  await panel.getByRole('button',{name:/select 夜, Radio.*Discogs/i}).click();
  await expect(panel.getByLabel('Discogs URL')).toHaveValue('https://www.discogs.com/label/75');
  assert.equal(writes.length, 1);
  await panel.getByRole('button',{name:'Confirm follow'}).click();
  await expect(panel.getByText('Label followed.')).toBeVisible();
  await search.fill(NAME);
  await search.press('Enter');
  await panel.getByRole('button',{name:/select 夜, Radio.*Discogs/i}).click();
  await panel.getByRole('button',{name:'Confirm follow'}).click();
  await expect(panel.getByText('Already in your library.')).toBeVisible();
  await search.fill('Try Again');
  await search.press('Enter');
  await panel.getByRole('button',{name:/select Try Again.*Apple Music/i}).click();
  await panel.getByRole('button',{name:'Confirm follow'}).click();
  await expect(panel.getByRole('alert')).toHaveText('Couldn’t save this follow. Try again.');
  await expect(panel.getByLabel('Name',{exact:true})).toHaveValue('Try Again');
  assert.equal(artists.some(a => a.name === 'Try Again'), false);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
  for (const [route, field] of [['releases', '#relSearch'], ['library', '#libSearch']]) {
    await page.locator(`[data-route="${route}"]:visible`).click();
    const writesBefore = writes.length;
    const query = page.locator(field);
    await query.fill(LUKE);
    await query.press('Enter');
    const selectLuke = panel.getByRole('button',{name:/Select Luke Slater, .*Discogs · 1579/});
    if (route === 'releases') {
      await selectLuke.click();
      await expect(panel.getByRole('status')).toHaveText('Checking profile links…');
      await expect(panel.getByRole('button',{name:'Confirm follow'})).toHaveCount(0);
      await panel.getByRole('button',{name:'Back to results'}).click();
      const late = page.waitForResponse(r => r.url().includes('/library/follow/enrich?kind=artist&id=1579'));
      firstEnrichment.resolve();
      await (await late).finished();
      await expect(selectLuke).toBeVisible();
      assert.equal(writes.length,writesBefore);
    }
    await selectLuke.click();
    await expect(panel.getByRole('heading',{name:'Review follow'})).toHaveCount(1);
    await expect(panel.getByRole('status')).toContainText('Couldn’t check all profile links');
    for (const [label, provider] of [['Apple Music','apple_music'],['MusicBrainz','musicbrainz'],['Discogs','discogs'],['Bandcamp','bandcamp']]) {
      const input = panel.getByLabel(`${label} URL`);
      await expect(input).toHaveValue(route === 'releases' && ['musicbrainz','bandcamp'].includes(provider) ? '' : lukeLinks[provider]);
      await expect(input).toBeEditable();
    }
    assert.equal(writes.length,writesBefore);
    if (route === 'releases') await panel.getByRole('button',{name:'Back to results'}).click();
    else {
      await panel.getByLabel('Apple Music URL').fill('https://music.apple.com/gb/artist/32314650');
      await panel.getByRole('button',{name:'Confirm follow'}).click();
      await expect(panel.getByText('Artist followed.')).toBeVisible();
      assert.deepEqual(writes.at(-1),{kind:'artist',name:LUKE,links:{...lukeLinks,apple_music:'https://music.apple.com/gb/artist/32314650'}});
      assert.equal(writes.length,writesBefore + 1);
    }
  }
  assert.deepEqual(errors,[]);
});
