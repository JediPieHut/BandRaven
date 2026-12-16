/* BandRaven — opt-in calendars and area alerts. */
(function () {
  'use strict';
  const { esc } = BR;
  const demo = new URLSearchParams(location.search).get('demo') === '1';
  const demoKey = 'bandraven:demo:gigs';
  const demoCityKey = `${demoKey}:city`;
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const norm = s => String(s || '').normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
  const calendarIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18m-13 5h2m4 0h2"/></svg>';
  const blankPrefs = () => ({ city: '', areas: [], enabled: false });
  let demoMemory, badge = 0, badgeUser, browserUser, polling = false, badgeVersion = 0;

  function demoData() {
    if (!demoMemory) {
      try { demoMemory = JSON.parse(localStorage.getItem(demoKey)); } catch { /* Storage is optional. */ }
      if (!demoMemory?.preferences || !Array.isArray(demoMemory.read)) demoMemory = { preferences: blankPrefs(), read: [] };
    }
    const events = [
      ['relay', 'Night Relay at Switchyard', 'Night Relay', 'Switchyard', 'Berlin', 'Kreuzberg', 5],
      ['glass', 'Glass Census live', 'Glass Census', 'Room Four', 'Berlin', 'Wedding', 12],
      ['map', 'Soft Map at North Steps', 'Soft Map', 'North Steps', 'Hamburg', 'Altona', 18],
    ].map(([id,title,artist,venue,city,area,days]) => {
      const date = new Date();
      date.setUTCDate(date.getUTCDate() + days); date.setUTCHours(19,30,0,0);
      return {id,title,artists:[artist],venue,city,area,start:date.toISOString(),zone:'Europe/Berlin', mode:'feed',followed:true,
        inArea: norm(city) === norm(demoMemory.preferences.city) && (!demoMemory.preferences.areas.length || demoMemory.preferences.areas.some(a => norm(a) === norm(area)))};
    });
    const alerts = demoMemory.preferences.enabled ? events.filter(g => g.inArea).map(gig => ({
      id:gig.id, kind:'new', revision:1, gig, seen:demoMemory.read.includes(gig.id),
    })) : [];
    return { events, alerts, unseen: alerts.filter(a => !a.seen).length, preferences: demoMemory.preferences, sources: [], approved: [] };
  }
  function syncDemo() { try { localStorage.setItem(demoKey, JSON.stringify(demoMemory)); } catch { /* Still usable until reload. */ } }
  function resetDemo() {
    if (!demo) return;
    demoMemory = null;
    try { localStorage.removeItem(demoKey); } catch { /* Storage is optional. */ }
    try { sessionStorage.removeItem(demoCityKey); } catch { /* Storage is optional. */ }
  }

  async function api(path = '', method = 'GET', body) {
    if (demo) {
      const current = demoData();
      if (path === '/badge') return { unseen: current.unseen };
      if (path === '/preferences') demoMemory.preferences = body;
      else if (path === '/seen') demoMemory.read = [...new Set([...demoMemory.read, ...body.alerts.map(a => a.id)])];
      else if (path) throw new Error('This action is not available in the demo.');
      if (method !== 'GET') syncDemo();
      return demoData();
    }
    const response = await fetch('/gigs' + path, { method, credentials: 'same-origin', cache: 'no-store',
      headers: body === undefined ? undefined : {'Content-Type':'application/json'},
      body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Gigs could not load. Try again.');
    return data;
  }
  const account = () => demo ? 'demo' : BR.state.user?.id;
  function count() { return account() === badgeUser ? badge : 0; }
  function label() { const n = count(); return n ? `Gigs, ${n} unseen ${n === 1 ? 'alert' : 'alerts'}` : 'Gigs'; }
  function updateBadge(next, user) {
    if (user !== account()) return;
    const previous = count();
    const wasKnown = badgeUser === user;
    badgeUser = user;
    badge = Math.max(0, Number(next) || 0);
    if (!demo && wasKnown && badge > previous && browserUser === user && window.Notification?.permission === 'granted') {
      try { new Notification('New BandRaven gig alerts', { body: 'Open Gigs to see what changed.', tag:'bandraven-gigs' }); }
      catch { /* Browser does not support desktop notifications here. */ }
    }
    // Update only the badge. Rebuilding navigation would move keyboard focus.
    document.querySelectorAll('#railNav [data-route=gigs], #tabbar [data-route=gigs]').forEach(item => {
      item.setAttribute('aria-label', label());
      let pill = item.querySelector('.gig-nav-count');
      if (!badge) { pill?.remove(); return; }
      if (!pill) { pill = document.createElement('span'); pill.className = 'gig-nav-count rail-count'; item.append(pill); }
      pill.setAttribute('aria-hidden', 'true');
      pill.textContent = badge > 99 ? '99+' : String(badge);
    });
  }
  async function syncBadge() {
    const user = account();
    if (!user || document.getElementById('appStage')?.classList.contains('hidden')) return;
    const version = ++badgeVersion;
    try { const result = await api('/badge'); if (version === badgeVersion) updateBadge(result.unseen, user); }
    catch { /* The section handles load errors. */ }
  }
  function start() {
    syncBadge();
    if (polling || demo) return;
    polling = true;
    setInterval(() => { if (!document.hidden) syncBadge(); }, 60000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) syncBadge(); });
  }

  function displayDate(gig, opts) {
    try {
      if (gig.allDay) return new Intl.DateTimeFormat(undefined, {...opts, timeZone:'UTC'}).format(new Date(gig.date + 'T12:00:00Z'));
      return new Intl.DateTimeFormat(undefined, { ...opts, timeZone:gig.zone }).format(new Date(gig.start));
    } catch { return ''; }
  }
  function gigTime(gig) {
    return gig.allDay ? 'Time not listed' : displayDate(gig, {hour:'numeric',minute:'2-digit',timeZoneName:'short'});
  }
  function localInput(gig) {
    try {
      const parts = new Intl.DateTimeFormat('en-GB', {timeZone:gig.zone,year:'numeric',month:'2-digit',day:'2-digit',
        hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(gig.start));
      const p = Object.fromEntries(parts.map(({type,value}) => [type,value]));
      return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
    } catch { return ''; }
  }
  function safeLink(link) {
    try { const u = new URL(link); return u.protocol === 'https:' && !u.username && !u.password ? esc(u.href) : ''; }
    catch { return ''; }
  }
  const detail = gig => [gig.venue, gig.city, gig.area].filter(Boolean).map(esc).join(' · ');
  function eventCard(gig, source) {
    const link = safeLink(gig.url);
    return `<article class="card gig-event"><div class="gig-date" aria-hidden="true">
      <span>${esc(displayDate(gig,{month:'short'}))}</span><b>${esc(displayDate(gig,{day:'numeric'}))}</b></div>
      <div class="gig-info"><h3>${esc(gig.title)}</h3>
      ${gig.artists?.length ? `<p>${gig.artists.map(esc).join(', ')}</p>` : ''}
      <p class="muted">${detail(gig)}</p>
      <p class="gig-time"><time datetime="${esc(gig.allDay ? gig.date : gig.start)}">${esc(displayDate(gig,{month:'short',day:'numeric',year:'numeric'}))} · ${esc(gigTime(gig))}</time></p>
      <div class="gig-tags">${gig.followed ? '<span class="chip">Followed artist</span>' : gig.artistMatch === 'possible' ? '<span class="chip">Possible artist match</span>' : gig.artistMatch === 'ambiguous' ? '<span class="chip">Ambiguous artist match</span>' : ''}${gig.inArea ? '<span class="chip ok">In your area</span>' : ''}
      <span class="chip">${esc(demo ? 'Sample calendar' : gig.mode === 'discovery' ? 'Festivalbeats' : source?.details?.name || 'Manual entry')}</span></div>
      ${link || gig.mode === 'manual' ? `<div class="gig-actions">${link ? `<a class="btn btn-ghost btn-sm" href="${link}" target="_blank" rel="noopener noreferrer">Event site ↗</a>` : ''}
        ${gig.mode === 'manual' ? `<button type="button" class="btn btn-ghost btn-sm" data-edit="${esc(gig.id)}">Edit</button>
          <button type="button" class="btn btn-ghost btn-sm" data-cancel="${esc(gig.id)}">Cancel gig</button>` : ''}</div>` : ''}</div></article>`;
  }
  function alertCard(alert) {
    const gig = alert.gig;
    const type = {new:'New gig',updated:'Gig changed',cancelled:'Gig cancelled'}[alert.kind] || 'Gig alert';
    return `<li class="gig-alert ${alert.seen ? '' : 'is-new'}"><div class="gig-alert-type">${type}${alert.seen ? '' : ' · Unread'}</div>
      <strong>${esc(gig.title)}</strong><p>${esc(displayDate(gig,{month:'short', day:'numeric'}))} · ${esc(gigTime(gig))}</p><p>${detail(gig)}</p></li>`;
  }
  function prefsForm(prefs) {
    return `<form id="gig-preferences" class="gig-form">
      <label class="gig-check"><input name="enabled" type="checkbox" ${prefs.enabled ? 'checked' : ''}> Alert me about gigs</label>
      <label>City<input class="input" name="city" maxlength="100" placeholder="Berlin" value="${esc(prefs.city)}"></label>
      <label>Areas (optional)<input class="input" name="areas" maxlength="807" placeholder="Kreuzberg, Wedding" value="${esc(prefs.areas.join(', '))}"></label>
      <p class="gig-help">Use commas between areas. Leave blank for the whole city. Alerts require a profile that matches one confirmed artist in your Library. Name-only matches don’t trigger alerts.</p>
      <div><button class="btn btn-primary btn-sm" type="submit">Save area</button></div>
    </form>`;
  }
  function manualForm(gig) {
    return `<form id="gig-manual" class="gig-form" ${gig ? `data-id="${esc(gig.id)}"` : ''}>
      <label>Artist<input class="input" name="artist" maxlength="180" required value="${esc(gig?.artists?.[0] || '')}"></label>
      <label>Artist profile link (optional)<input class="input" name="artistProfile" type="url" maxlength="2048" placeholder="Discogs, Apple Music or MusicBrainz" value="${esc(gig?.artistProfile || '')}"></label>
      <label>Event title<input class="input" name="title" maxlength="180" required value="${esc(gig?.title || '')}"></label>
      <label>Venue<input class="input" name="venue" maxlength="180" required value="${esc(gig?.venue || '')}"></label>
      <label>City<input class="input" name="city" maxlength="100" required value="${esc(gig?.city || '')}"></label>
      <label>Area (optional)<input class="input" name="area" maxlength="100" value="${esc(gig?.area || '')}"></label>
      <label>Local date and time<input class="input" name="start" type="datetime-local" required value="${esc(gig ? localInput(gig) : '')}"></label>
      <label>Time zone<input class="input" name="zone" maxlength="80" required value="${esc(gig?.zone || zone)}" spellcheck="false"></label>
      <label>Event link (optional)<input class="input" name="url" type="url" maxlength="2048" value="${esc(gig?.url || '')}"></label>
      <div class="gig-actions"><button class="btn btn-primary btn-sm" type="submit">${gig ? 'Save changes' : 'Save gig'}</button>
      ${gig ? '<button class="btn btn-ghost btn-sm" type="button" data-stop-edit>Stop editing</button>' : ''}</div>
    </form>`;
  }
  const kindLabel = { artist:'Artist', label:'Label', venue:'Venue' };
  function calendarImport() {
    return `<form id="gig-import" class="gig-form">
      <p class="gig-help">Upload an iCalendar file (.ics). To update it, use the same calendar name and type. Recurring entries are skipped.</p>
      <p class="gig-help">For an alert, a single-artist event needs an X-ARTIST-URL field with the artist’s catalogue profile.</p>
      <label>Calendar type<select class="input" name="kind"><option value="venue">Venue</option><option value="artist">Artist</option><option value="label">Label</option></select></label>
      <label>Calendar name<input class="input" name="name" maxlength="100" required></label>
      <label>Artist credit (artist calendars only)<input class="input" name="artist" maxlength="180" placeholder="Defaults to calendar name"></label>
      <label>Default city (optional)<input class="input" name="city" maxlength="100" placeholder="Use only for a single-city calendar"></label>
      <label>Default area (optional)<input class="input" name="area" maxlength="100"></label>
      <label>Default time zone<input class="input" name="zone" maxlength="80" value="${esc(zone)}" required spellcheck="false"></label>
      <label>Calendar file<input class="input" name="calendar" type="file" accept=".ics,text/calendar" required></label>
      <div><button class="btn btn-primary btn-sm" type="submit">Import calendar</button></div>
    </form>`;
  }
  function sourceList(data) {
    const sources = data.sources.map(source => `<li class="gig-source"><div><strong>${esc(source.details.name)}</strong>
      <p>${esc(kindLabel[source.details.kind] || 'Calendar')} · ${source.mode === 'file' ? 'File' : 'Public feed'}</p>
      ${source.refreshedAt ? `<p>Last imported ${esc(new Date(source.refreshedAt).toLocaleString())}</p>` : ''}
      ${source.lastError ? `<p class="gig-warning">${esc(source.lastError)}</p>` : ''}
      ${source.skipped ? `<p>${esc(source.skipped)} unsupported or incomplete entries skipped</p>` : ''}</div>
      <div class="gig-actions">${source.mode === 'feed' ? `<button class="btn btn-ghost btn-sm" type="button" data-refresh="${esc(source.id)}">Refresh</button>` : ''}
      <button class="btn btn-ghost btn-sm" type="button" data-remove="${esc(source.id)}">Remove</button></div></li>`).join('');
    const available = data.approved.filter(item => !data.sources.some(s => s.sourceKey === 'feed:' + item.key));
    return `<section class="card gig-panel" aria-labelledby="gig-sources-heading"><h2 id="gig-sources-heading">Calendars</h2>
      <p class="gig-help">Subscribe to a public calendar or import a file. Calendars only affect your account.</p>
      ${sources ? `<ul class="gig-source-list">${sources}</ul>` : '<p class="gig-help">You haven’t added a calendar.</p>'}
      ${available.length ? `<form id="gig-feed" class="gig-form"><label>Approved public calendar<select class="input" name="key">${available.map(s =>
        `<option value="${esc(s.key)}">${esc(s.name)} (${esc(kindLabel[s.kind])})</option>`).join('')}</select></label>
        <div><button type="submit" class="btn btn-primary btn-sm">Subscribe</button></div></form>` : '<p class="gig-help">No other approved feeds are available. You can still import an .ics file.</p>'}
      <details id="gig-import-panel"><summary>Import an iCalendar file</summary>${calendarImport()}</details></section>`;
  }
  function render() {
    return `<div class="wrap" id="gigs"><header class="page-head"><div><div class="eyebrow">Live music</div><h1>Upcoming <i>gigs</i></h1>
      <p>${demo ? 'Keep track of shows and get area alerts for gigs with a matching artist profile.' : 'Find festival listings for artists you follow. Keep your own gigs and calendars here too.'}</p>
      <div class="gig-city-filter">
        <label for="gig-city">Filter gigs by city</label>
        <div class="gig-city-controls">
          <input class="input" id="gig-city" placeholder="All cities" maxlength="100" autocomplete="off" spellcheck="false" aria-describedby="gig-city-help">
          <button type="button" class="btn gig-city-shortcut" data-gig-city="Berlin">Berlin</button>
          <button type="button" class="btn btn-ghost" data-gig-city="">Clear city</button>
        </div>
        <p id="gig-city-help" class="gig-help">${demo ? 'Filters upcoming shows.' : 'Filters discovered, saved and calendar gigs.'} This doesn’t change your area alerts.</p>
      </div>
      <div class="gig-actions"><button type="button" class="btn btn-ghost btn-sm" data-jump="alerts">Go to area alerts</button>
      ${demo ? '' : '<button type="button" class="btn btn-ghost btn-sm" data-jump="manual">Add a gig</button><button type="button" class="btn btn-ghost btn-sm" data-jump="calendars">Manage calendars</button>'}</div></div></header>
      <p class="gig-status" role="status" aria-live="polite"></p><div id="gig-body"><p class="muted">Loading gigs…</p></div></div>`;
  }
  function sameDiscoveredGig(discovered, saved) {
    try {
      const link = new URL(saved.url);
      if (link.origin === 'https://festivalbeats.de' && !link.username && !link.password &&
          link.origin + link.pathname.replace(/\/$/, '') === discovered.url) return true;
    } catch { /* A saved gig does not have to have a link. */ }
    const credit = name => String(name || '').normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase();
    return !!(discovered.venue && discovered.city && discovered.date === saved.date &&
      ['title','venue','city'].every(key => norm(discovered[key]) === norm(saved[key])) &&
      discovered.artists.some(name => saved.artists.some(other => credit(name) === credit(other))));
  }
  function init(node) {
    const body = node.querySelector('#gig-body'), status = node.querySelector('.gig-status');
    const cityInput = node.querySelector('#gig-city'), user = account();
    // View-only state, scoped to this tab and identity, never an alert preference.
    const cityKey = demo ? demoCityKey : user ? `bandraven:account:gigs:city:${user}` : null;
    if (cityKey) {
      try { cityInput.value = (sessionStorage.getItem(cityKey) || '').slice(0, cityInput.maxLength); } catch { /* Storage is optional. */ }
    }
    let city = norm(cityInput.value);
    let data, discovery, discoveryVersion = 0, filter = 'all', saving = false, edit = null;
    const message = (text, error = false) => { status.textContent = text; status.classList.toggle('gig-warning', error); };
    const inCity = gig => !city || norm(gig.city) === city;
    function drawEvents() {
      const items = data.events.filter(g => inCity(g) && (filter === 'all' || (filter === 'followed' ? g.followed : g.inArea)));
      const saved = demo ? 'upcoming' : 'saved';
      const empty = city ? `No ${saved} gigs match this city${filter === 'all' ? '' : ' and filter'}.` :
        filter !== 'all' ? 'No saved gigs match this filter.' : `No ${saved} gigs yet.`;
      body.querySelector('#gig-events').innerHTML = items.length ? items.map(g => eventCard(g, data.sources.find(s => s.id === g.sourceId))).join('') :
        `<p class="card gig-empty">${empty}</p>`;
    }
    function drawDiscovery() {
      const list = body.querySelector('#gig-discovered-events'), note = body.querySelector('#gig-discovery-note');
      if (!list || !note) return;
      const state = discovery?.status;
      const events = discovery?.events ?? [];
      const cityEvents = events.filter(inCity);
      const savedInCity = city ? data.events.filter(inCity) : data.events;
      const visible = cityEvents.filter(gig => !savedInCity.some(saved => sameDiscoveredGig(gig, saved)));
      const messages = {
        'no-follows':'Follow artists in Library to see possible matches here.',
        unavailable:discovery?.stale && events.length ? 'Festivalbeats is unavailable. Showing matches from the last check.' : 'Festivalbeats could not be checked. Your saved gigs are still available below.',
        partial:'Festivalbeats returned only part of its listings. Some matches may be missing.',
        ready:!city && !events.length ? 'No matches in the Festivalbeats listings checked.' : '',
      };
      const text = messages[state] ?? 'Checking Festivalbeats…';
      if (note.textContent !== text) note.textContent = text;
      note.classList.toggle('gig-warning', state === 'unavailable' || state === 'partial');
      list.innerHTML = visible.map(gig => eventCard(gig)).join('') ||
        (cityEvents.length ? '<p class="gig-help">These matches are already in your saved gigs.</p>' :
          city && (events.length || state === 'ready') ? '<p class="gig-help">No discovered gigs match this city.</p>' : '');
    }
    function draw() {
      if (!node.isConnected || user !== account()) return;
      const notifications = !demo && window.Notification && 'requestPermission' in Notification;
      body.innerHTML = `<div class="gig-layout"><div class="gig-column">
        ${demo ? '' : `<section class="gig-column" aria-labelledby="gig-discovery-heading">
          <h2 id="gig-discovery-heading">From your library</h2>
          <p class="gig-help">Festival listings from <a href="https://festivalbeats.de/en" target="_blank" rel="noopener noreferrer">Festivalbeats</a>. Coverage is limited. Matches are based on lineup names and don’t trigger alerts.</p>
          <p id="gig-discovery-note" class="gig-help" role="status" aria-live="polite"></p>
          <div class="gig-list" id="gig-discovered-events"></div></section>`}
        <section aria-labelledby="gig-events-heading" class="gig-column">
        <div class="gig-section-head"><h2 id="gig-events-heading">${demo ? 'Upcoming shows' : 'Saved gigs'}</h2><label>Show <select class="input" id="gig-filter">
        <option value="all">All gigs</option><option value="followed">Followed artists</option><option value="area">In your area</option></select></label></div>
        <div class="gig-list" id="gig-events"></div>${data.moreEvents ? '<p class="gig-help">Only the first 250 upcoming saved gigs are loaded.</p>' : ''}
        ${demo ? '' : `<details class="card gig-panel" id="gig-manual-panel" ${edit ? 'open' : ''}><summary>${edit ? 'Edit gig' : 'Add a gig'}</summary>${manualForm(edit)}</details>`}</section></div>
        <aside class="gig-column" aria-label="Gig settings">
          <section class="card gig-panel" aria-labelledby="gig-alerts-heading"><h2 id="gig-alerts-heading">Area alerts ${data.unseen ? `<span class="chip ok">${esc(data.unseen)} unread</span>` : ''}</h2>
          ${prefsForm(data.preferences)}
          ${data.alerts.length ? `<ul class="gig-alert-list">${data.alerts.map(alertCard).join('')}</ul>` : '<p class="gig-help">No alerts yet.</p>'}
          ${data.unseen ? '<button class="btn btn-ghost btn-sm" type="button" data-seen>Mark shown as read</button>' : ''}
          ${notifications ? `<div><button class="btn btn-ghost btn-sm" type="button" data-notify>${browserUser === user ? 'Turn off browser notices' : 'Enable browser notices'}</button>
            <p class="gig-help">Browser notices work while BandRaven is open in this tab.</p></div>` : ''}</section>
          ${demo ? '<section class="card gig-panel"><h2>Calendars</h2><p class="gig-help">In an account you can subscribe to an approved public feed, import an .ics file or add gigs by hand.</p></section>' : sourceList(data)}
        </aside></div>`;
      body.querySelector('#gig-filter').value = filter;
      drawEvents();
      drawDiscovery();
    }
    async function reload() {
      const version = ++badgeVersion;
      const result = await api();
      if (!node.isConnected || user !== account()) return;
      data = result;
      // Do not race a newer badge read.
      if (version === badgeVersion) updateBadge(data.unseen, user);
      draw();
    }
    async function action(run, success) {
      if (saving) return;
      saving = true;
      body.setAttribute('aria-busy','true');
      message('Saving…');
      try {
        const result = await run();
        await reload();
        message(typeof success === 'function' ? success(result) : success);
      } catch (error) { message(error.message || 'Could not save your change.', true); }
      finally { saving = false; body.removeAttribute('aria-busy'); }
    }
    function setCity() {
      if (user !== account()) return;
      const next = norm(cityInput.value);
      if (cityKey) {
        try {
          if (next) sessionStorage.setItem(cityKey, cityInput.value.trim());
          else sessionStorage.removeItem(cityKey);
        } catch { /* Keep filtering if storage is blocked. */ }
      }
      if (next === city) return;
      city = next;
      // Keep input focus and drafts in the alerts, manual entry and calendar forms.
      if (body.querySelector('#gig-events')) drawEvents();
      drawDiscovery();
    }
    cityInput.addEventListener('input', setCity);
    node.addEventListener('change', event => { if (event.target.id === 'gig-filter') { filter = event.target.value; drawEvents(); } });
    node.addEventListener('submit', event => {
      event.preventDefault();
      const values = Object.fromEntries(new FormData(event.target));
      if (event.target.id === 'gig-preferences') {
        const prefs = { enabled: values.enabled === 'on', city: values.city.trim(), areas: values.areas.split(',').map(a => a.trim()).filter(Boolean) };
        if ((!prefs.city && (prefs.enabled || prefs.areas.length)) || prefs.areas.length > 8 || prefs.areas.some(a => a.length > 100)) {
          return message('Enter a city and up to eight areas.',true);
        }
        action(() => api('/preferences','POST',prefs), 'Area saved.');
      } else if (event.target.id === 'gig-import') {
        const file = values.calendar;
        if (!file?.size || file.size > 512 * 1024) return message('Choose a calendar file up to 512 KB.',true);
        action(async () => api('/import','POST',{ ...values, calendar:await file.text() }),
          result => `${result.entries} calendar ${result.entries === 1 ? 'entry' : 'entries'} read. ${result.skipped ? `${result.skipped} skipped.` : 'Gigs updated.'}`);
      } else if (event.target.id === 'gig-feed') {
        action(async () => {
          try { return await api('/feeds','POST',values); }
          catch (error) { await reload().catch(() => {}); throw error; }
        },'Calendar added.');
      } else if (event.target.id === 'gig-manual') {
        const id = event.target.dataset.id;
        action(async () => { await api(id ? '/events/' + id : '/events',id ? 'PATCH' : 'POST',values); edit = null; },'Gig saved.');
      }
    });
    node.addEventListener('click', event => {
      const button = event.target.closest('button');
      if (!button) return;
      const d = button.dataset;
      if ('gigCity' in d) { cityInput.value = d.gigCity; setCity(); return; }
      if (saving) return;
      if ('seen' in d) action(() => api('/seen','POST',{ alerts:data.alerts.filter(a => !a.seen).map(({id,revision}) => ({id,revision})) }), 'Alerts marked as read.');
      else if (d.edit) { edit = data.events.find(g => g.id === d.edit); draw(); body.querySelector('#gig-manual input')?.focus(); }
      else if ('stopEdit' in d) { edit = null; draw(); body.querySelector('#gig-manual-panel summary')?.focus(); }
      else if (d.cancel && confirm('Cancel this gig?')) action(() => api('/events/' + d.cancel,'DELETE'), 'Gig cancelled.');
      else if (d.remove && confirm('Remove this calendar and its gigs and alerts?')) action(() => api('/sources/' + d.remove,'DELETE'), 'Calendar removed.');
      else if (d.refresh) action(() => api('/sources/' + d.refresh + '/refresh','POST',{}), 'Calendar checked.');
      else if (d.jump) {
        const element = body.querySelector({ alerts:'#gig-preferences input', manual:'#gig-manual-panel', calendars:'#gig-import-panel summary' }[d.jump]);
        if (d.jump === 'manual' && element) { element.open = true; element.querySelector('input').focus(); }
        else element?.focus();
      }
      else if ('notify' in d && !demo) {
        if (browserUser === user) { browserUser = null; draw(); message('Browser notices turned off in this tab.'); }
        else Notification.requestPermission().then(permission => {
          if (permission !== 'granted') return message('Browser notices are off. You’ll still get in-app alerts.');
          if (user !== account() || !node.isConnected) return;
          try {
            new Notification('BandRaven browser notices enabled', { tag:'bandraven-gigs-setup' });
            browserUser = user; draw(); message('Browser notices enabled in this tab.');
          } catch { message('This browser only supports in-app alerts.'); }
        }).catch(() => message('This browser only supports in-app alerts.'));
      } else if ('retryGigs' in d) load();
    });
    function load() {
      message('');
      if (!demo) {
        const request = ++discoveryVersion;
        api('/discovery').catch(() => ({ status:'unavailable', events:[] })).then(result => {
          if (request !== discoveryVersion || !node.isConnected || user !== account()) return;
          discovery = result;
          drawDiscovery();
        });
      }
      reload().catch(error => {
        message(error.message || 'Gigs could not load.',true);
        body.innerHTML = '<button type="button" class="btn btn-ghost" data-retry-gigs>Try again</button>';
      });
    }
    load();
  }

  BR.gigs = { calendarIcon, count, label, start, resetDemo };
  BR.pages.gigs = { render, init };
})();
