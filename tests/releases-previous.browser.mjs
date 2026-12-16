// Real Releases UI and player; account and provider responses stay in browser fixtures.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';

const base = 'http://bandraven.test';
const apple = 'https://embed.music.apple.com/de/album/123456789';
const ranges = [
  {since:'2026-06-16',until:'2026-09-15'},
  {since:'2026-03-16',until:'2026-06-15'},
  {since:'2025-12-16',until:'2026-03-15'},
];
const row = (id, title, releaseDate, deepLinks = {}, releaseType = 'EP') =>
  ({id,title,releaseDate,deepLinks,releaseType,artistId:'fixture',artistName:'Fixture Artist'});
const recent = [row('current','Current playable','2026-12-11',{apple_music:'https://music.apple.com/de/album/123456789'}),
  row('link','Link only','2026-12-09',{bandcamp:'https://fixture.bandcamp.com/album/link-only'}),
  ...Array.from({length:34}, (_, i) => row(`recent-${i}`, `Recent ${i}`, '2026-11-15'))];
const firstOlder = row('older','Earlier EP','2026-07-12');
const secondOlder = row('earliest','Earliest album','2026-01-03',{},'Album');

async function open(t, width, answer, demo = false) {
  const browser = await chromium.launch({executablePath:process.env.BR_CHROMIUM || undefined});
  t.after(() => browser.close());
  const phone = width <= 390;
  const context = await browser.newContext({viewport:{width,height:850}, hasTouch:phone,isMobile:phone,serviceWorkers:'block'});
  const requests = [], errors = [];
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname;
    if (url.href === apple) return route.fulfill({ contentType:'text/html', body:`<button onclick="this.textContent='Playing fixture'">Play fixture</button>` });
    if (url.origin !== base) return route.abort();
    if (path === '/app.html') return route.fulfill({path:new URL('../BandRaven.html',import.meta.url).pathname,contentType:'text/html'});
    if (/^\/br\/(?:[a-z0-9-]+\.(?:js|css)|demo-audio\/[1-4]\.mp3)$/.test(path)) {
      const contentType = path.endsWith('.css') ? 'text/css' : path.endsWith('.js') ? 'application/javascript' : 'audio/mpeg';
      return route.fulfill({path:new URL('..'+path,import.meta.url).pathname,contentType});
    }
    requests.push({method:request.method(),path,body:request.postData(),query:url.searchParams});
    const reply = await answer?.(requests.at(-1), route);
    if (reply === null) return;
    if (reply) return route.fulfill({json:reply});
    const defaults = {'/me':{user:{id:'fixture',displayName:'Fixture',emailVerified:true,canAccessAdmin:false,canImportBandcampEmail:false}},
      '/me/preferences':{preferences:{autoSync:false}},'/me/billing':{plan:'free'},'/library/artists':{artists:[]},
      '/library/labels':{labels:[]},'/library/releases':{releases:recent}};
    return route.fulfill({json:defaults[path] || {}});
  });
  const page = await context.newPage();
  page.setDefaultTimeout(4500);
  page.on('pageerror', e => errors.push(e.message));
  await page.clock.setFixedTime(new Date('2026-12-16T12:00:00Z'));
  await page.goto(base+'/app.html'+(demo?'?demo=1':'')+'#releases');
  const card = name => page.locator('#relGrid .rel-card').filter({has:page.getByText(name,{exact:true})});
  return {page,card,requests,errors,act: loc => phone ? loc.tap() : loc.click()};
}

for (const width of [1440,390]) test(`playable cards open the persistent player directly at ${width}px`, async t => {
  const {page,card,requests,errors,act} = await open(t,width);
  const play = card('Current playable').getByRole('button',{name:'Open player',exact:true});
  await expect(play).toBeVisible({timeout:3000});
  if (width <= 390) {
    const box = await play.boundingBox();
    assert.ok(box.height >= 44 && box.x >= 0 && box.x+box.width <= width);
  }
  await expect(card('Link only').getByRole('button',{name:'Open player'})).toHaveCount(0);
  await act(play);
  await expect(page.locator('#pdockTitle')).toHaveText('Current playable');
  await expect(page.locator('#sheet')).toHaveAttribute('aria-hidden','true');
  await expect(page.locator('#pdockEmbed iframe')).toHaveCount(0);
  assert.equal(requests.filter(r => r.path === '/library/releases/current').length,0);
  await act(page.getByRole('button',{name:'Load Apple Music'}));
  const frame = page.frameLocator('#pdockEmbed iframe');
  await act(frame.getByRole('button',{name:'Play fixture'}));
  await act(page.locator('#pdockToggle'));
  await act(page.locator(width <= 390 ? '#mobileNavPrimary' : '#railNav').locator('[data-route=library]'));
  await expect(page.locator('#libSearch')).toBeVisible();
  await act(page.locator('#pdockToggle'));
  await expect(frame.getByRole('button',{name:'Playing fixture'})).toBeVisible();
  assert.deepEqual(errors,[]);
});

for (const width of [1440,390]) test(`previous windows append to Releases and keep its place at ${width}px`, async t => {
  let saved = 0, posts = 0;
  let releasePost, releaseRetry;
  const firstPost = new Promise(resolve => { releasePost = resolve; });
  const secondPost = new Promise(resolve => { releaseRetry = resolve; });
  const {page,card,requests,errors,act} = await open(t,width,async (req, route) => {
    if (req.path === '/library/releases/previous') {
      if (req.method === 'GET') return ranges[Math.min(saved,2)];
      posts++;
      if (posts === 1) {
        await firstPost;
        await route.fulfill({status:503,json:{error:'unavailable'}});
        return null;
      }
      if (posts === 2) await secondPost;
      const n = saved++;
      return {...ranges[n],added:n===1?0:1,partial:n===2,next:ranges[n===2?n:saved],
        ...(n===2 ? {skippedSources:2,unlinked:1} : {})};
    }
    if (req.path === '/library/releases') {
      const cursor = req.query.get('cursor');
      if (cursor === '2026-11-15:recent-33') return {releases:saved >= 3 ? [firstOlder,secondOlder] : [firstOlder],nextCursor:null};
      return {releases:recent,nextCursor:saved ? '2026-11-15:recent-33' : null};
    }
  });
  const load = page.getByRole('button',{name:'Load previous 3 months',exact:true});
  await expect(load).toBeEnabled({timeout:3000});
  await expect.poll(async () => {
    const box = await load.boundingBox();
    return box && box.height >= 43.9 && box.x >= 0 && box.x+box.width <= width;
  }).toBe(true);
  await expect(card('Current playable')).toBeVisible();
  await expect(card('Earlier EP')).toHaveCount(0);
  await expect(page.getByText('2026-06-16 to 2026-09-15',{exact:false})).toBeVisible();
  await act(load);
  await expect(page.getByRole('button',{name:'Loading previous releases'})).toBeDisabled();
  releasePost();
  await expect(page.getByText('Could not load previous releases.',{exact:false})).toBeVisible();
  const play = card('Current playable').getByRole('button',{name:'Open player',exact:true});
  await act(play);
  await act(page.getByRole('button',{name:'Load Apple Music'}));
  const frame = page.frameLocator('#pdockEmbed iframe');
  await act(frame.getByRole('button',{name:'Play fixture'}));
  await act(page.locator('#pdockToggle'));
  const ep = page.locator('.rel-type-pill[data-val=EP]');
  await act(ep);
  await page.getByLabel('Sort releases').selectOption('oldest');
  await page.locator('#relSearch').fill('Fixture Artist');
  await act(load);
  await expect(page.getByRole('button',{name:'Loading previous releases'})).toBeDisabled();
  const main = page.locator('#main');
  await main.evaluate(el => { el.scrollTop = 850; });
  const anchor = await page.locator('#relGrid').evaluate(el => {
    const header = document.querySelector('.rel-header').getBoundingClientRect().bottom;
    const card = [...el.querySelectorAll('.rel-card')].find(card => card.getBoundingClientRect().bottom > header);
    return { id: card.dataset.id, top: card.getBoundingClientRect().top };
  });
  releaseRetry();
  await expect(card('Earlier EP')).toBeVisible();
  await expect.poll(async () => Math.abs((await page.locator(`.rel-card[data-id="${anchor.id}"]`).boundingBox()).y-anchor.top)).toBeLessThan(3);
  await expect(card('Current playable')).toBeVisible();
  await expect(ep).toHaveClass(/active/);
  await expect(page.getByLabel('Sort releases')).toHaveValue('oldest');
  await expect(page.locator('#relSearch')).toHaveValue('Fixture Artist');
  await act(load);
  await expect(page.getByText('No releases added for',{exact:false})).toBeVisible();
  await act(load);
  await expect(page.getByText('The scan didn’t finish.',{exact:false})).toBeVisible();
  await expect(page.locator('#relPreviousStatus')).toContainText('2 sources were skipped');
  await expect(card('Earliest album')).toHaveCount(0);
  await expect(card('Earlier EP')).toHaveCount(1);
  await act(ep);
  await expect(card('Earliest album')).toBeVisible();
  await act(page.locator('#pdockToggle'));
  await expect(frame.getByRole('button',{name:'Playing fixture'})).toBeVisible();
  await act(page.locator('#pdockToggle'));
  await act(page.locator('#relPrevious').getByRole('link',{name:'Open Library'}));
  await expect(page.locator('#libSearch')).toBeVisible();
  await act(page.locator('#pdockToggle'));
  await expect(frame.getByRole('button',{name:'Playing fixture'})).toBeVisible();
  assert.equal(posts,4);
  assert.deepEqual(requests.filter(r => r.method === 'POST' && r.path === '/library/releases/previous').map(r => JSON.parse(r.body)),[ranges[0],ranges[0],ranges[1],ranges[2]]);
  assert.ok(requests.filter(r => ['/library/releases','/library/releases/previous'].includes(r.path)).every(r => r.query.get('months') === '3'));
  await page.goto(base+'/app.html?check=reload#releases');
  await expect(card('Earlier EP')).toBeVisible();
  await expect(card('Earliest album')).toBeVisible();
  await expect(page.getByText('2025-12-16 to 2026-03-15',{exact:false})).toBeVisible();
  assert.deepEqual(errors,[]);
});

test('a cold Playlists queue reads older cards without overwriting the full feed', async t => {
  const {page,card,requests,act} = await open(t,1440,req => {
    if (req.path === '/status') return {appleMusicConnected:true};
    if (req.path === '/library/releases') return req.query.has('cursor') ? {releases:[firstOlder],nextCursor:null} :
      {releases:recent,nextCursor:'2026-11-15:recent-33'};
  });
  await act(card('Earlier EP').getByRole('button',{name:'Add release to playlist queue'}));
  const since = requests.length;
  await page.goto(base+'/app.html?check=cold#apple-sync');
  await expect(page.locator('#queuePreview')).toContainText('Earlier EP');
  assert.ok(requests.slice(since).some(r => r.path === '/library/releases' && r.query.has('cursor')));
  assert.equal(await page.evaluate(() => BR._liveReleases.some(row => row.id === 'older')),true);
});

test('artwork polling updates recent covers without paging or dropping older cards', async t => {
  let artworkStarted = false, artReads = 0;
  const {page,card,requests,act} = await open(t,1440,req => {
    if (req.path === '/library/releases' && req.query.has('cursor')) return {releases:[firstOlder],nextCursor:null};
    if (req.path === '/library/releases') {
      if (artworkStarted) artReads++;
      return {releases:artworkStarted ? [{...recent[0],coverUrl:'data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22/%3E'},...recent.slice(1)] : recent,
        nextCursor:'2026-11-15:recent-33'};
    }
    if (req.path === '/library/releases/sync') return {ok:true,total:1};
    if (req.path === '/library/releases/sync/progress') return {phase:'done',total:1,done:1};
    if (req.path === '/library/releases/artwork') { artworkStarted = true; return {ok:true}; }
  });
  await expect(card('Earlier EP')).toBeVisible();
  await act(page.getByRole('button',{name:'Check for new music'}));
  await expect.poll(() => artworkStarted).toBe(true);
  const since = requests.length;
  await expect.poll(() => artReads,{timeout:12_000}).toBeGreaterThanOrEqual(2);
  await expect(card('Current playable').locator('.rel-art img')).toHaveCount(1);
  await expect(card('Earlier EP')).toBeVisible();
  assert.ok(requests.slice(since).every(r => r.path !== '/library/releases' || !r.query.has('cursor')));
});

test('date and paged feed retries do not post another previous window', async t => {
  let dateReads = 0, posts = 0, pageReads = 0;
  const {page,card,act,errors} = await open(t,1440,async (req, route) => {
    if (req.path === '/library/releases/previous') {
      if (req.method === 'POST') {
        posts++;
        return {...ranges[0],added:1,partial:false,next:ranges[1]};
      }
      if (++dateReads === 1) {
        await route.fulfill({status:503,json:{error:'unavailable'}});
        return null;
      }
      return ranges[0];
    }
    if (req.path === '/library/releases' && posts) {
      if (!req.query.has('cursor')) return {releases:recent,nextCursor:'2026-11-15:recent-33'};
      if (++pageReads === 1) {
        await route.fulfill({status:503,json:{error:'unavailable'}});
        return null;
      }
      return {releases:[firstOlder],nextCursor:null};
    }
  });
  await expect(page.getByText('Could not load previous release dates.',{exact:false})).toBeVisible();
  assert.equal(posts,0);
  await act(page.getByRole('button',{name:'Retry loading dates'}));
  await act(page.getByRole('button',{name:'Load previous 3 months',exact:true}));
  await expect(page.getByText('Could not update the release grid.',{exact:false})).toBeVisible();
  await expect(card('Current playable')).toBeVisible();
  await expect(card('Earlier EP')).toHaveCount(0);
  await act(page.getByRole('button',{name:'Retry updating releases'}));
  await expect(card('Earlier EP')).toBeVisible();
  assert.equal(posts,1);
  assert.deepEqual(errors,[]);
});

test('stale dates require a new click while a lost response retries the original dates', async t => {
  const posts = [];
  const {page,act} = await open(t,1440,async (req, route) => {
    if (req.path !== '/library/releases/previous') return;
    if (req.method === 'GET') return ranges[0];
    posts.push(JSON.parse(req.body || 'null'));
    if (posts.length === 1) await route.abort();
    else if (posts.length === 2) await route.fulfill({status:409,json:{error:'Stale window',next:ranges[1]}});
    else return {...ranges[1],added:0,partial:false,next:ranges[2]};
    return null;
  });
  const load = page.getByRole('button',{name:'Load previous 3 months',exact:true});
  await act(load);
  await expect(page.getByText('Could not load previous releases.',{exact:false})).toBeVisible();
  await act(load);
  await expect(page.getByText('The next dates changed.',{exact:false})).toBeVisible();
  await expect(page.locator('#relPreviousDates')).toHaveText('Next: 2026-03-16 to 2026-06-15');
  assert.deepEqual(posts,[ranges[0],ranges[0]]);
  await act(load);
  await expect(page.getByText('No releases added for 2026-03-16 to 2026-06-15.')).toBeVisible();
  assert.deepEqual(posts,[ranges[0],ranges[0],ranges[1]]);
});

for (const mode of ['complete','zero-progress-count','cap','stalled','error','navigate','different','skipped']) test(`one click continues only the requested window: ${mode}`, async t => {
  const posts = [];
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const {page,act} = await open(t,1440,async (req, route) => {
    if (req.path !== '/library/releases/previous') return;
    if (req.method === 'GET') return ranges[0];
    posts.push(JSON.parse(req.body || 'null'));
    if (mode === 'navigate') await pending;
    if (mode === 'error' && posts.length === 2) {
      await route.fulfill({status:503,json:{error:'unavailable'}});
      return null;
    }
    const partial = !['complete','zero-progress-count'].includes(mode) || posts.length < 3;
    const added = mode === 'stalled' || (mode === 'zero-progress-count' && posts.length < 3) ? 0 : 2;
    return {...ranges[0],added,partial,continueWindow:!['stalled','skipped'].includes(mode),
      skippedSources:mode === 'skipped' ? 1 : 0,
      next:partial && !['different','skipped'].includes(mode) ? ranges[0] : ranges[1]};
  });
  await act(page.getByRole('button',{name:'Load previous 3 months',exact:true}));
  if (mode === 'navigate') {
    await expect.poll(() => posts.length).toBe(1);
    await act(page.locator('#railNav [data-route=library]'));
    await expect(page.locator('#libSearch')).toBeVisible();
    const finished = page.waitForResponse(r => r.url().includes('/library/releases/previous') && r.request().method() === 'POST');
    release();
    await finished;
    await act(page.locator('#railNav [data-route=releases]'));
    await expect(page.getByRole('button',{name:'Load previous 3 months',exact:true})).toBeEnabled();
    assert.deepEqual(posts,[ranges[0]]);
    return;
  }
  const count = {complete:3,'zero-progress-count':3,cap:6,stalled:1,error:2,different:1,skipped:1}[mode];
  const total = {complete:6,'zero-progress-count':2,cap:12,stalled:'No',error:2,different:2,skipped:2}[mode];
  await expect(page.locator('#relPreviousStatus')).toContainText(total + ' releases added for');
  if (mode === 'skipped') {
    await expect(page.locator('#relPreviousStatus')).toContainText('1 source was skipped.');
    await expect(page.locator('#relPreviousStatus')).not.toContainText('The scan didn’t finish.');
  }
  assert.deepEqual(posts,Array.from({length:count}, () => ranges[0]));
});

test('demo can load fictional older releases and play a clip without account API traffic', async t => {
  const {page,card,requests,errors,act} = await open(t,390,null,true);
  const play = card('Pressure Lines').getByRole('button',{name:'Play preview',exact:true});
  await expect(play).toBeVisible({timeout:3000});
  await act(play);
  const audio = await page.evaluateHandle(() => BR.player.audio);
  await expect.poll(() => page.evaluate(a => a && !a.paused && a.currentTime > 0.1,audio)).toBe(true);
  const previous = page.getByRole('button',{name:'Load previous 3 months',exact:true});
  await expect(card('Trace Memory')).toHaveCount(0);
  await act(previous);
  await expect(card('Trace Memory')).toBeVisible();
  await expect(card('Blackwater Index')).toHaveCount(0);
  await act(previous);
  await expect(card('Blackwater Index')).toBeVisible();
  await expect.poll(() => page.evaluate(a => a === BR.player.audio && !a.paused && a.currentTime > 0.3,audio)).toBe(true);
  await page.reload();
  await expect(card('Blackwater Index')).toBeVisible();
  const accountSentinel = '{"sample":"account settings"}';
  await page.evaluate(value => localStorage.setItem('br_state_v1',value),accountSentinel);
  page.once('dialog', dialog => dialog.accept());
  await act(page.locator('#demoReset'));
  await page.waitForURL(/\?demo=1(?:#releases)?$/);
  await expect(card('Pressure Lines')).toBeVisible();
  await expect(card('Blackwater Index')).toHaveCount(0);
  assert.equal(await page.evaluate(() => localStorage.getItem('br_state_v1')),accountSentinel);
  assert.deepEqual(requests.filter(r => r.path === '/me' || r.path.startsWith('/library/')),[]);
  assert.deepEqual(errors,[]);
});
