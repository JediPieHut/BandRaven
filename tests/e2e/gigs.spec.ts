import { test, expect } from '@playwright/test';

test('a saved copy keeps its controls and remains available while discovery fails', async ({browser, baseURL}) => {
  test.skip(process.env.BANDRAVEN_TEST_GIG_ACCOUNTS !== '1', 'Run with the disposable Gigs HTTP fixture.');
  const context = await browser.newContext({ baseURL, serviceWorkers:'block', viewport:{width:390,height:844} });
  let releaseDiscovery!: () => void;
  const blocked = new Promise<void>(resolve => { releaseDiscovery = resolve; });
  let id: string | undefined;
  try {
    await context.route('**/*', route => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
    await context.addCookies([{ name:'bg_session',value:'fixture-a',url:baseURL! }]);
    const date = new Date(Date.now() + 14*864e5).toISOString().slice(0,10);
    const saved = await context.request.post('/gigs/events', {data:{title:'Provider lineup fixture',artist:'Confirmed Act',
      city:'Berlin',venue:'Lineup room',start:`${date}T20:00`,zone:'Europe/Berlin',url:'https://festivalbeats.de/festival/provider-lineup-fixture?ref=fixture'}});
    expect(saved.ok()).toBe(true);
    id = (await saved.json()).id;
    const page = await context.newPage();
    await page.goto('/app.html#gigs');
    const fromLibrary = page.getByRole('region',{name:'From your library'});
    const inSaved = page.getByRole('region',{name:'Saved gigs'}).getByRole('article').filter({hasText:'Provider lineup fixture'});
    await expect(fromLibrary.getByText('These matches are already in your saved gigs.')).toBeVisible();
    await expect(fromLibrary.getByRole('article')).toHaveCount(0);
    await expect(inSaved.getByRole('button',{name:'Edit',exact:true})).toBeVisible();
    await context.route('**/gigs/discovery', async route => {
      await blocked;
      await route.fulfill({ status:503, json:{error:'Fixture outage'} });
    });
    await page.reload();
    await expect(fromLibrary.getByText('Checking Festivalbeats…')).toBeVisible();
    await page.getByRole('button',{name:'Berlin',exact:true}).click();
    await expect(fromLibrary.getByText('Checking Festivalbeats…')).toBeVisible();
    await inSaved.getByRole('button',{name:'Edit',exact:true}).click();
    const title = page.getByLabel('Event title');
    await title.fill('Unsaved draft');
    releaseDiscovery();
    await expect(fromLibrary.getByText('Festivalbeats could not be checked.',{exact:false})).toBeVisible();
    await expect(title).toHaveValue('Unsaved draft');
    await expect(inSaved).toBeVisible();
  } finally {
    releaseDiscovery();
    if (id) await context.request.delete(`/gigs/events/${id}`);
    await context.close();
  }
});

for (const width of [320, 390, 1440]) {
  test(`city filters discovery, manual gigs and calendars without changing alerts at ${width}px`, async ({browser, baseURL}, info) => {
    test.skip(process.env.BANDRAVEN_TEST_GIG_ACCOUNTS !== '1', 'Run with the disposable Gigs HTTP fixture.');
    const mobile = width < 880;
    const context = await browser.newContext({ baseURL, serviceWorkers:'block', viewport:{width,height:844},
      hasTouch:mobile, isMobile:mobile, reducedMotion:'reduce' });
    const page = await context.newPage();
    const errors:string[] = [], gigRequests:string[] = [];
    const cleanup:string[] = [];
    page.on('pageerror', err => errors.push(err.message));
    page.on('request', req => {
      if (new URL(req.url()).pathname.startsWith('/gigs')) gigRequests.push(`${req.method()} ${req.url()}`);
    });
    try {
      await context.addInitScript(() => {
        for (const method of ['getCurrentPosition','watchPosition'] as const) {
          navigator.geolocation[method] = () => { throw new Error('Unexpected geolocation request'); };
        }
      });
      await context.route('**/*', route => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
      await context.addCookies([{ name:'bg_session',value:'fixture-a',url:baseURL! }]);
      const date = new Date(Date.now() + 40*864e5).toISOString().slice(0,10);
      const manualTitle = `Manual Leipzig ${width}`;
      const calendarTitle = `Calendar Berlin ${width}`;
      const manual = await context.request.post('/gigs/events', {data:{title:manualTitle,artist:'Confirmed Act',
        city:'Leipzig',venue:'Fixture Hall',start:`${date}T20:00`,zone:'Europe/Berlin'}});
      expect(manual.ok()).toBe(true);
      cleanup.push(`/gigs/events/${(await manual.json()).id}`);
      const imported = await context.request.post('/gigs/import', {data:{kind:'venue',name:calendarTitle,city:'Berlin',zone:'Europe/Berlin',
        calendar:['BEGIN:VCALENDAR','VERSION:2.0','BEGIN:VEVENT',`UID:city-filter-${width}`,`SUMMARY:${calendarTitle}`,
          'X-ARTIST:Confirmed Act',`DTSTART;TZID=Europe/Berlin:${date.replaceAll('-','')}T210000`,'LOCATION:Calendar Hall','END:VEVENT','END:VCALENDAR',''].join('\r\n')}});
      expect(imported.ok()).toBe(true);
      const before = await (await context.request.get('/gigs')).json();
      cleanup.push(`/gigs/sources/${before.sources.find((source: {details: {name: string}}) => source.details.name === calendarTitle).id}`);
      await page.goto('/app.html#gigs');
      const city = page.getByLabel('Filter gigs by city', {exact:true});
      const berlin = page.getByRole('button', {name:'Berlin',exact:true});
      const clear = page.getByRole('button', {name:'Clear city',exact:true});
      const discovered = page.getByRole('region', {name:'From your library'});
      const saved = page.getByRole('region', {name:'Saved gigs'});
      const listing = discovered.getByRole('heading', {name:'Provider lineup fixture',exact:true});
      const manualCard = saved.getByRole('article').filter({hasText:manualTitle});
      const calendarCard = saved.getByRole('article').filter({hasText:calendarTitle});
      await expect(listing).toBeVisible();
      await expect(manualCard).toBeVisible();
      await expect(calendarCard).toBeVisible();
      await expect(city).toHaveValue('');
      for (const control of [city, berlin, clear]) {
        expect(await control.evaluate(el => {
          const box = el.getBoundingClientRect();
          return box.height >= 44 && box.width >= 44 && box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom < innerHeight;
        })).toBe(true);
      }
      expect(await city.evaluate(el => el.getBoundingClientRect().bottom < document.querySelector('#gig-discovery-heading')!.getBoundingClientRect().top)).toBe(true);
      const chooseBerlin = mobile ? () => berlin.tap() : () => berlin.press('Enter');
      await chooseBerlin();
      await expect(city).toHaveValue('Berlin');
      await expect(listing).toBeVisible();
      await expect(calendarCard).toBeVisible();
      await expect(manualCard).toHaveCount(0);
      await page.screenshot({path:info.outputPath(`gigs-city-${width}.png`)});
      await saved.getByLabel('Show').selectOption('followed');
      await expect(calendarCard).toHaveCount(0);
      await saved.getByLabel('Show').selectOption('all');
      await expect(calendarCard).toBeVisible();
      await city.fill('  lEiPzIg  ');
      await expect(city).toBeFocused();
      await expect(manualCard).toBeVisible();
      await expect(calendarCard).toHaveCount(0);
      await expect(discovered.getByText('No discovered gigs match this city.')).toBeVisible();
      await manualCard.getByRole('button',{name:'Edit',exact:true}).click();
      await page.getByLabel('Event title').fill('Unsaved city-filter draft');
      await city.fill('Oslo');
      await expect(saved.getByText('No saved gigs match this city.')).toBeVisible();
      await expect(page.getByLabel('Event title')).toHaveValue('Unsaved city-filter draft');
      if (mobile) await clear.tap(); else await clear.click();
      await expect(city).toHaveValue('');
      await expect(manualCard).toBeVisible();
      await expect(listing).toBeVisible();
      await expect(calendarCard).toBeVisible();
      await chooseBerlin();
      expect(gigRequests.filter(req => !req.endsWith('/gigs/badge')).sort()).toEqual([
        `GET ${baseURL}/gigs`, `GET ${baseURL}/gigs/discovery`,
      ]);

      gigRequests.length = 0;
      await page.goto('/app.html?demo=1#gigs');
      await expect(city).toHaveValue('');
      await city.fill('Hamburg');
      await expect(page.getByRole('heading',{name:'Soft Map at North Steps'})).toBeVisible();
      await expect(page.getByRole('heading',{name:'Night Relay at Switchyard'})).toHaveCount(0);
      await page.reload();
      await expect(city).toHaveValue('Hamburg');
      page.once('dialog', d=>d.accept());
      await page.locator('#demoReset').click();
      await page.locator(`${mobile ? '#tabbar' : '#railNav'} [data-route=gigs]`).click();
      await expect(city).toHaveValue('');
      await expect(page.getByRole('heading',{name:'Night Relay at Switchyard'})).toBeVisible();
      expect(gigRequests).toEqual([]);
      await page.locator('#demoBar').getByRole('link',{name:'Exit'}).click();
      await page.locator(`${mobile ? '#tabbar' : '#railNav'} [data-route=gigs]`).click();
      await expect(city).toHaveValue('Berlin');
      await expect(calendarCard).toBeVisible();
      expect(await (await context.request.get('/gigs')).json()).toEqual(before);
      await context.addCookies([{ name:'bg_session',value:'fixture-b',url:baseURL! }]);
      await page.reload();
      await expect(city).toHaveValue('');
      await expect(calendarCard).toHaveCount(0);
      expect(await page.locator('#main').evaluate(el => el.scrollWidth-el.clientWidth)).toBeLessThan(3);
      expect(errors).toEqual([]);
    } finally {
      await context.addCookies([{ name:'bg_session',value:'fixture-a',url:baseURL! }]);
      for (const path of cleanup) await context.request.delete(path);
      await context.close();
    }
  });
}

for (const width of [390, 1440]) {
  test(`Gigs demo saves area preferences and clears unseen alerts at ${width}px`, async ({browser, baseURL}, info) => {
    const context = await browser.newContext({ baseURL, serviceWorkers:'block', viewport:{width,height:844}, reducedMotion:'reduce' });
    const page = await context.newPage();
    try {
      const privateCalls:string[] = [], errors:string[] = [];
      await context.route('**/*', route => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
      page.on('request', req => { if (/^\/(gigs|me|library|auth|admin|status)(\/|$)/.test(new URL(req.url()).pathname)) privateCalls.push(req.url()); });
      page.on('pageerror', err => errors.push(err.message));
      await page.goto('/app.html?demo=1#releases');
      await page.evaluate(() => localStorage.setItem('br_state_v1','account sentinel'));
      const nav = page.locator(`${width < 880 ? '#tabbar' : '#railNav'} [data-route=gigs]`);
      await nav.click();
      await expect(page.getByRole('heading', {name:'Upcoming gigs'})).toBeVisible();
      await expect(page.getByText('Night Relay at Switchyard')).toBeVisible();
      await expect(page.getByRole('heading', {name:'Area alerts'})).toBeVisible();
      await page.getByLabel('Alert me about gigs').check();
      await page.getByLabel('City', {exact:true}).fill('Berlin');
      await page.getByLabel('Areas (optional)').fill('Kreuzberg');
      await page.getByRole('button', {name:'Save area'}).click();
      await expect(page.locator('#gigs .gig-alert')).toHaveCount(1);
      await expect(nav).toHaveAccessibleName('Gigs, 1 unseen alert');
      await expect(nav.locator('.gig-nav-count')).toHaveCSS('opacity', '1');
      expect(await nav.locator('.gig-nav-count').evaluate(el => {
        const pill = el.getBoundingClientRect(), button = el.parentElement!.getBoundingClientRect();
        return pill.left >= button.left && pill.right <= button.right;
      })).toBe(true);
      await page.locator('#main').evaluate(el => { el.scrollTop = 0; });
      await page.screenshot({path:info.outputPath(`gigs-demo-${width}.png`)});
      await page.getByRole('button', {name:'Go to area alerts'}).click();
      await expect(page.getByLabel('Alert me about gigs')).toBeFocused();
      await page.screenshot({path:info.outputPath(`gigs-alerts-${width}.png`)});
      await page.reload();
      await expect(page.getByLabel('Areas (optional)')).toHaveValue('Kreuzberg');
      await page.getByRole('button', {name:'Mark shown as read'}).click();
      await expect(nav).toHaveAccessibleName('Gigs');
      await page.reload();
      await expect(page.locator('.gig-alert').first()).not.toHaveClass(/is-new/);
      expect(await page.locator('#main').evaluate(el => el.scrollWidth-el.clientWidth)).toBeLessThan(3);
      page.once('dialog', d=>d.accept());
      await page.locator('#demoReset').click();
      await nav.click();
      await expect(page.getByLabel('Areas (optional)')).toHaveValue('');
      await expect(page.locator('#gigs .gig-alert')).toHaveCount(0);
      expect(await page.evaluate(() => localStorage.getItem('br_state_v1'))).toBe('account sentinel');
      expect(privateCalls).toEqual([]);
      expect(errors).toEqual([]);
    } finally { await context.close(); }
  });

  test(`signed-in Gigs imports an .ics file and preserves account state across demo reset at ${width}px`, async ({browser, baseURL}, info) => {
    test.skip(process.env.BANDRAVEN_TEST_GIG_ACCOUNTS !== '1', 'Run with the disposable Gigs HTTP fixture.');
    const context = await browser.newContext({ baseURL, serviceWorkers:'block', viewport:{width,height:844}, reducedMotion:'reduce' });
    const page = await context.newPage();
    try {
      await context.route('**/*', route => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
      await context.addCookies([{ name:'bg_session',value:'fixture-a',url:baseURL! }]);
      const nav = page.locator(`${width < 880 ? '#tabbar' : '#railNav'} [data-route=gigs]`);
      await page.goto('/app.html');
      const discovery = page.waitForResponse(r => new URL(r.url()).pathname === '/gigs/discovery');
      await nav.click();
      expect((await discovery).ok()).toBe(true);
      const found = page.getByRole('region', {name:'From your library'});
      const listing = found.getByRole('article').filter({hasText:'Provider lineup fixture'});
      await expect(listing).toHaveCount(1);
      await expect(listing.getByText('Possible artist match')).toBeVisible();
      await expect(listing.getByRole('link', {name:'Event site ↗'})).toHaveAttribute('href','https://festivalbeats.de/festival/provider-lineup-fixture');
      await expect(page.locator('#gig-manual-panel')).not.toHaveAttribute('open');
      await page.getByText('Import an iCalendar file', {exact:true}).click();
      const title = `Browser fixture ${width}`;
      await page.getByLabel('Calendar name').fill(title);
      await page.getByLabel('Default city').fill('Berlin');
      await page.getByLabel('Default area').fill('Mitte');
      await page.getByLabel('Default time zone').fill('Europe/Berlin');
      const day = new Date(Date.now() + 30*864e5).toISOString().slice(0,10).replaceAll('-','');
      await page.getByLabel('Calendar file').setInputFiles({ name:'fixture.ics', mimeType:'text/calendar',
        buffer:Buffer.from(['BEGIN:VCALENDAR','VERSION:2.0','BEGIN:VEVENT',`UID:browser-${width}`,`SUMMARY:${title}`,
          'X-ARTIST:Confirmed Act',`DTSTART;TZID=Europe/Berlin:${day}T210000`,'LOCATION:Library Room','END:VEVENT','END:VCALENDAR',''].join('\r\n')) });
      await page.getByRole('button', {name:'Import calendar', exact:true}).click();
      const card = page.locator('article').filter({ has: page.getByRole('heading', {name:title, exact:true}) });
      await expect(card.getByText('Possible artist match', {exact:true})).toBeVisible();
      await expect(card.getByText('Followed artist', {exact:true})).toHaveCount(0);
      await expect(page.locator('.gig-alert').filter({hasText:title})).toHaveCount(0);
      const before = await (await context.request.get('/gigs')).json();
      expect(before.events.some((event: { title: string }) => event.title === title)).toBe(true);
      const accountStorage = await page.evaluate(() => localStorage.getItem('br_state_v1'));
      await page.locator('#main').evaluate(el => { el.scrollTop = 0; });
      await page.screenshot({path:info.outputPath(`gigs-account-${width}.png`)});
      await page.goto('/app.html?demo=1#gigs');
      await expect(page.getByText('Night Relay at Switchyard')).toBeVisible();
      await expect(page.getByRole('heading',{name:title,exact:true})).toHaveCount(0);
      await page.getByLabel('Alert me about gigs').check();
      await page.getByLabel('City', {exact:true}).fill('Hamburg');
      await page.getByRole('button',{name:'Save area'}).click();
      await expect(page.locator('.gig-alert')).toHaveCount(1);
      page.once('dialog', d=>d.accept());
      await page.locator('#demoReset').click();
      await expect(page.locator('#demoReset')).toBeVisible();
      expect(await page.evaluate(() => localStorage.getItem('br_state_v1'))).toBe(accountStorage);
      expect(await (await context.request.get('/gigs')).json()).toEqual(before);
      await page.locator('#demoBar').getByRole('link',{name:'Exit'}).click();
      await nav.click();
      await expect(page.getByRole('heading', {name:title, exact:true})).toBeVisible();
      expect(await page.locator('#main').evaluate(el => el.scrollWidth-el.clientWidth)).toBeLessThan(3);
    } finally { await context.close(); }
  });

  test(`Gigs, Signals and existing navigation coexist at ${width}px`, async ({browser, baseURL}, info) => {
    test.skip(process.env.BANDRAVEN_TEST_GIG_ACCOUNTS !== '1', 'Run with the disposable Gigs HTTP fixture.');
    const context = await browser.newContext({ baseURL, serviceWorkers:'block', viewport:{width,height:844}, reducedMotion:'reduce' });
    try {
      await context.route('**/*', route => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
      await context.addCookies([{ name:'bg_session',value:'fixture-a',url:baseURL! }]);
      const page = await context.newPage();
      const errors:string[] = [], jobs:string[] = [];
      page.on('pageerror', err => errors.push(err.message));
      page.on('request', req => { if (new URL(req.url()).pathname.startsWith('/jobs/')) jobs.push(req.url()); });
      await page.goto('/app.html');
      const nav = page.locator(width < 880 ? '#tabbar' : '#railNav');
      const routes = ['releases','gigs','signals','library','bandcamp-email','purchase','apple-sync','friends','settings'];
      // Badge readback can replace the whole nav. Measure one set of connected nodes together.
      await expect.poll(() => nav.locator('[data-route]').evaluateAll(tabs => tabs.filter(tab => {
        const box = tab.getBoundingClientRect();
        return box.width > 0 && box.height > 0 && box.left >= 0 && box.right <= innerWidth + 0.5;
      }).map(tab => (tab as HTMLElement).dataset.route))).toEqual(width <= 880 ? routes.slice(0, 4) : routes);
      if (width <= 880) await expect(nav.getByRole('button', { name: 'More', exact: true })).toBeVisible();
      else await expect(nav.locator('[data-route=bandcamp-email]')).toBeVisible();
      for (const [route, heading] of [['gigs','Upcoming gigs'],['signals','Release inbox'],['gigs','Upcoming gigs']]) {
        const tab = nav.locator(`[data-route=${route}]`);
        await tab.click();
        await expect(tab).toHaveClass(/active/);
        await expect(page.getByRole('heading', {name:heading, exact:true})).toBeVisible();
        if (route === 'signals') {
          const filter = page.locator('.sig-filter');
          await expect(filter).toBeVisible();
          expect(await filter.evaluate(label => {
            const text = document.createRange();
            text.selectNodeContents(label.firstChild!);
            return text.getClientRects().length;
          })).toBe(1);
        }
        expect(await page.locator('#main').evaluate(el => el.scrollWidth-el.clientWidth)).toBeLessThan(3);
        await page.screenshot({path:info.outputPath(`navigation-${route}-${width}.png`)});
      }
      expect(errors).toEqual([]);
      expect(jobs).toEqual([]);
    } finally { await context.close(); }
  });
}

for (const width of [320, 390]) {
  test(`touch navigation reaches every permitted destination at ${width}px`, async ({browser, baseURL}, info) => {
    test.skip(process.env.BANDRAVEN_TEST_GIG_ACCOUNTS !== '1', 'Run with the disposable Gigs HTTP fixture.');
    const context = await browser.newContext({ baseURL, serviceWorkers:'block', viewport:{width,height:844}, hasTouch:true, isMobile:true, reducedMotion:'reduce' });
    try {
      await context.route('**/*', route => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
      await context.addCookies([{ name:'bg_session',value:'fixture-a',url:baseURL! }]);
      const page = await context.newPage();
      const errors:string[] = [];
      page.on('pageerror', err => errors.push(err.message));
      const nav = page.locator('#tabbar');
      const more = nav.getByRole('button', {name:'More',exact:true});
      const panel = nav.locator('#mobileNavOverflow');
      const links = (routes: string[]) => routes.map(route => nav.locator(`[data-route="${route}"]`));
      const checkTargets = async (targets: ReturnType<typeof links>) => {
        for (const target of targets) {
          expect(await target.evaluate(el => {
            const box = el.getBoundingClientRect();
            const range = document.createRange();
            range.selectNodeContents(el.querySelector('.mobile-nav-label')!);
            const rects = Array.from(range.getClientRects());
            return box.width >= 44 && box.height >= 44 && box.left >= 0 && box.right <= innerWidth &&
              rects.length === 1 && rects[0].left >= box.left && rects[0].right <= box.right &&
              rects[0].top >= box.top && rects[0].bottom <= box.bottom &&
              el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
          }), `visible label and 44px target for ${target}`).toBe(true);
        }
      };
      const primary = [['gigs', 'Upcoming gigs'], ['signals', 'Release inbox'], ['library', 'The library'], ['releases', /^New releases/]] as const;
      const overflow = [['bandcamp-email', 'Email import'], ['purchase', 'Purchase list'], ['apple-sync', 'Playlist sync'], ['friends', 'Friends'], ['settings', 'Settings']] as const;

      await page.goto('/app.html');
      await expect(more).toHaveAttribute('aria-expanded', 'false');
      await expect(panel).toBeHidden();
      await checkTargets([...links(primary.map(([route]) => route)), more]);
      for (const [route, heading] of primary) {
        const [link] = links([route]);
        await link.tap();
        await expect(page).toHaveURL(new RegExp(`#${route}$`));
        await expect(page.getByRole('heading', {name:heading, exact:true})).toBeVisible();
        await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
        await expect(link).toHaveAttribute('aria-current', 'page');
        await expect(more).not.toHaveClass(/active/);
        if (route === 'gigs') await page.screenshot({path:info.outputPath(`mobile-nav-${width}.png`)});
      }

      await more.focus();
      await page.keyboard.press('Space');
      await expect(more).toHaveAttribute('aria-expanded', 'true');
      await page.keyboard.press('Tab');
      const firstLink = panel.getByRole('link').first();
      await expect(firstLink).toBeFocused();
      await expect(firstLink).toHaveCSS('outline-style', 'solid');
      await page.keyboard.press('Escape');
      await expect(more).toBeFocused();
      await expect(panel).toBeHidden();
      await more.tap();
      await page.touchscreen.tap(width / 2, 100);
      await expect(panel).toBeHidden();
      await more.focus();
      await page.keyboard.press('Enter');
      await page.keyboard.press('Tab');
      await page.keyboard.press('Enter');
      await expect(page.getByRole('heading', {name:'Email import',exact:true})).toBeVisible();
      await expect(panel).toBeHidden();
      await expect(more).toBeFocused();
      await links(['releases'])[0].tap();
      await expect(page).toHaveURL(/#releases$/);

      for (const [route, heading] of overflow) {
        await more.tap();
        await checkTargets(links(overflow.map(([id]) => id)));
        const [link] = links([route]);
        await link.tap();
        await expect(page).toHaveURL(new RegExp(`#${route}$`));
        await expect(page.getByRole('heading', {name:heading, exact:true})).toBeVisible();
        await expect(more).toHaveClass(/active/);
        await expect(more).toHaveAttribute('aria-expanded', 'false');
        await expect(panel).toBeHidden();
        await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
        await expect(link).toHaveAttribute('aria-current', 'page');
      }
      await expect(more).toHaveAccessibleDescription('Current page: Settings');
      await more.tap();
      await page.screenshot({path:info.outputPath(`mobile-nav-more-${width}.png`)});
      await page.goBack();
      await expect(page.getByRole('heading', {name:'Friends',exact:true})).toBeVisible();
      await expect(panel).toBeHidden();
      await expect(links(['friends'])[0]).toHaveAttribute('aria-current', 'page');

      await context.addCookies([{ name:'bg_session',value:'fixture-member',url:baseURL! }]);
      await page.goto('/app.html');
      await more.tap();
      await expect(panel.getByRole('link')).toHaveText(['Purchase','Playlists','Friends','Settings']);
      await page.goto('/app.html?demo=1');
      await more.tap();
      await expect(panel.getByRole('link')).toHaveText(['Purchase','Playlists']);
      await expect(nav.locator('[data-route=signals]')).toHaveCount(0);
      expect(errors).toEqual([]);
    } finally { await context.close(); }
  });
}
