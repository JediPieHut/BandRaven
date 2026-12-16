/* Deep-linked catalogue history, independent of the releases feed. */
(function () {
  const BR = window.BR, esc = BR.esc;
  const demo = window.BRDemo;
  const { providers, cleanLinks, safeLink, mbidOf } = BR.follow;
  const anchor = '#history?';
  const validKind = kind => kind === 'artist' || kind === 'label';
  function href(item) {
    const params = new URLSearchParams({ kind: item.kind, name: item.name });
    if (item.id) params.set('id', item.id);
    // Saved entries are read back on the detail page, not copied into a link.
    else for (const [source, link] of Object.entries(cleanLinks(item.kind, item.links))) params.set(source, link);
    return anchor + params;
  }
  function target() {
    if (!location.hash.startsWith(anchor)) return null;
    const params = new URLSearchParams(location.hash.slice(anchor.length));
    const kind = params.get('kind'), name = params.get('name')?.trim();
    if (!validKind(kind) || !name || name.length > 256) return null;
    return { kind, name, id: (params.get('id') || '').slice(0, 100), links: cleanLinks(kind, Object.fromEntries(params)) };
  }
  function nameLink(item, extra = '') {
    if (!item.name) return '';
    return `<a class="follow-name" href="${esc(href(item))}" ${extra}>${esc(item.name)}</a>`;
  }
  function sources(item) { return item.kind === 'artist' ? ['apple_music', 'discogs', 'musicbrainz'] : ['discogs', 'musicbrainz']; }
  function yearWindow() {
    const now = new Date(), until = now.toISOString().slice(0, 10), year = now.getUTCFullYear() - 1;
    const last = new Date(Date.UTC(year, now.getUTCMonth() + 1, 0)).getUTCDate();
    return { since: `${year}${until.slice(4, 8)}${String(Math.min(last, now.getUTCDate())).padStart(2, '0')}`, until };
  }
  function discoveryRows(raw) {
    const { since, until } = yearWindow();
    let incomplete = false;
    const releases = raw.filter(row => {
      const date = row?.date;
      if (typeof date !== 'string' || !/^\d{4}(?:-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?)?$/.test(date)) { incomplete = true; return false; }
      if (date.length === 10 && (!Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date)) { incomplete = true; return false; }
      const start = date.length === 4 ? date + '-01-01' : date.length === 7 ? date + '-01' : date;
      const end = date.length === 4 ? date + '-12-31' : date.length === 7 ? date + '-31' : date;
      if (end < since || (start > until && !row.upcoming)) return false;
      if (date.length < 10) incomplete = true;
      return true;
    });
    return { releases, incomplete };
  }
  async function getSaved(item) {
    const data = await (item.kind === 'artist' ? window.API.getArtists() : window.API.getLabels());
    const rows = data?.[item.kind + 's'];
    if (!Array.isArray(rows)) throw Error('Could not read the library.');
    return rows.find(row => row.id === item.id);
  }
  function playerRelease(row, source, match) {
    return { id: `history:${source}:${row.url || row.id}`, title: match?.title || row.title,
      artistName: match?.artist || row.artist, coverUrl: safeLink(row.coverUrl) || safeLink(match?.coverUrl) || (demo ? row.coverUrl : ''),
      appleMusicUrl: match?.appleMusicUrl || row.appleMusicUrl };
  }
  function releaseList(rows, source, matches) {
    return `<div class="history-cards">${rows.map((row, i) => {
      const url = demo ? '' : safeLink(row.url), match = matches.get(row.url);
      const rel = playerRelease(row, source, match);
      const apple = BR.player.sources(rel).find(option => option.key === 'apple' && option.src);
      const preview = BR.player.demoClip(row.previewUrl);
      const canSearch = source === 'discogs' && row.discogs;
      const message = match?.status === 'loading' ? 'Checking Apple Music…' : match?.status === 'not_found' ?
        'No matching Apple Music edition found.' : match?.status === 'unavailable' ? 'Couldn’t check Apple Music. Try again.' : '';
      const credits = [row.artist, row.label, row.type, row.credit === 'track' ? 'Track credit only' : ''].filter(Boolean).join(' · ');
      const date = row.date ? row.date + (row.date.length < 10 ? ' (approx.)' : '') : 'Date unknown';
      const fallback = BR.DATA.cover(row.title + ':' + (row.artist || '')).motif;
      const heading = row.upcoming && !demo ? 'h4' : 'h3';
      return `<article class="history-card">
        <div class="history-art" aria-hidden="true">${fallback}${rel.coverUrl ? `<img src="${esc(rel.coverUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}</div>
        <div class="history-card-body"><${heading}>${esc(row.title)}</${heading}><p>${esc(credits)}</p><p class="mono">${esc(date)}</p>
          ${apple && match?.title ? `<p>Apple Music edition: ${esc([match.title, match.artist].filter(Boolean).join(' · '))}</p>` : ''}
          <div class="history-card-actions">
            ${apple || preview ? `<button type="button" class="btn btn-sm" data-card-play="${i}">${preview ? 'Play preview' : 'Open player'}</button>` : ''}
            ${!apple && canSearch && match?.status !== 'not_found' ? `<button type="button" class="btn btn-sm" data-card-find="${i}" ${match?.status === 'loading' ? 'disabled' : ''}>${match?.status === 'unavailable' ? 'Retry playback search' : 'Find playback'}</button>` : ''}
            ${url ? `<a class="btn btn-sm" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Open on ${providers[source]}</a>` : ''}
            ${apple && source !== 'apple_music' ? `<a class="btn btn-sm" href="${esc(apple.href)}" target="_blank" rel="noopener noreferrer">Open on Apple Music</a>` : ''}
          </div>
          ${source === 'discogs' && url ? `<p><a class="follow-name" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Data provided by Discogs</a>.</p>` : ''}
          ${message ? `<p role="status">${message}</p>` : ''}
          ${!apple && !preview && !canSearch && url ? '<p>No in-app playback source.</p>' : ''}
        </div></article>`;
    }).join('')}</div>`;
  }
  function bindCards(el, rows, source, matches, lookup) {
    el.querySelectorAll('.history-art img').forEach(img => {
      const hide = () => { img.hidden = true; };
      if (img.complete && !img.naturalWidth) hide();
      else img.addEventListener('error', hide, { once: true });
    });
    el.querySelectorAll('[data-card-play]').forEach(button => button.onclick = () => {
      const row = rows[Number(button.dataset.cardPlay)], rel = playerRelease(row, source, matches.get(row.url));
      if (BR.player.demoClip(row.previewUrl)) BR.player.playPreview(rel, row.previewTitle || row.title, row.previewUrl, button);
      else BR.player.open(rel, button);
    });
    el.querySelectorAll('[data-card-find]').forEach(button => button.onclick = () => lookup(rows[Number(button.dataset.cardFind)]));
  }
  function render() {
    const item = target(), dates = yearWindow();
    if (!item) return '<div class="wrap"><h1>Release history</h1><p>This history link is missing a name or type.</p><a class="follow-name" href="#library">Go to Library</a></div>';
    return `<div class="wrap entity-history">
      <header class="page-head"><div><p class="eyebrow">${item.kind === 'artist' ? 'Artist' : 'Label'} release history</p><h1>${esc(item.name)}</h1>
        <p data-history-dates>${dates.since} to ${dates.until}</p></div>
        <div class="follow-actions"><a class="btn btn-sm" href="#library">Library</a>${demo ? '' : `<button type="button" class="btn btn-sm" data-history-follow>Follow ${item.kind}</button>`}</div></header>
      <p data-history-status role="status">Loading profile…</p>
      <section class="follow-panel" aria-label="Find artists and labels" data-history-follow-panel hidden></section>
      <section class="follow-panel" aria-label="History profiles" data-history-profiles hidden></section>
      <div class="history-filters"><label>Filter loaded releases<input class="input" type="search" data-history-filter aria-label="Filter releases" placeholder="Title, artist or label"></label>
        <label>Release dates<select class="input" data-history-range><option value="year">Past 12 months</option><option value="all">All years</option></select></label>
        ${demo ? '' : `<label><span id="history-source-label">Source</span><select class="input" aria-labelledby="history-source-label" data-history-source><option value="">All sources</option>${sources(item).map(s => `<option value="${s}">${providers[s]}</option>`).join('')}</select></label>`}</div>
      <div class="history-catalogues" data-history-catalogues></div>
      ${demo ? '' : '<p class="history-foot">Catalogue coverage varies by source. Bandcamp is not checked here.</p>'}
      </div>`;
  }
  async function init(node) {
    let item = target();
    if (!item) return;
    const account = BR.state.user?.id, live = () => node.isConnected && BR.state.user?.id === account;
    const find = sel => node.querySelector(sel);
    const state = find('[data-history-status]'), follow = find('[data-history-follow]');
    const profiles = find('[data-history-profiles]'), catalogues = find('[data-history-catalogues]');
    const filter = find('[data-history-filter]'), sourceFilter = find('[data-history-source]'), range = find('[data-history-range]');
    const matches = new Map();
    const dateLabel = find('[data-history-dates]');
    const dateText = dateLabel.textContent;
    const showDates = () => { dateLabel.textContent = range.value === 'all' ? 'All years' : dateText; };
    if (demo) {
      const fixture = await window.API.getDemoHistory(item.kind, item.id, item.name);
      if (!live()) return;
      state.textContent = fixture ? 'Demo catalogue' : 'This profile is not in the demo catalogue.';
      if (!fixture) return;
      find('h1').textContent = fixture.name;
      const draw = () => {
        showDates();
        const q = filter.value.trim().toLowerCase();
        const releases = range.value === 'all' ? fixture.releases : discoveryRows(fixture.releases).releases;
        const shown = releases.filter(row => [row.title, row.artist, row.label, row.type].some(v => v?.toLowerCase().includes(q)));
        catalogues.innerHTML = shown.length ? releaseList(shown, 'demo', matches) : '<p>No demo releases match this view.</p>';
        bindCards(catalogues, shown, 'demo', matches);
      };
      filter.oninput = range.onchange = draw;
      draw();
      return;
    }
    const newCatalogue = () => ({ rows: [], status: 'idle', next: 1, incomplete: false, partial: false });
    const model = Object.fromEntries(sources(item).map(source => [source, newCatalogue()]));
    const editor = BR.follow.mount(find('[data-history-follow-panel]'), async result => {
      const saved = await getSaved(result);
      if (saved && live()) {
        location.hash = href({ kind: result.kind, name: saved.name, id: saved.id });
        return true;
      }
      return false;
    });
    follow.onclick = () => editor.review(item);
    if (item.id) {
      follow.disabled = true;
      try {
        const saved = await getSaved(item);
        if (!live()) return;
        if (saved) {
          const links = cleanLinks(item.kind, saved.matchedLinks);
          if (!links.discogs && !Object.hasOwn(saved.matchedLinks || {}, 'discogs')) {
            const id = saved.matchedProvider === 'discogs' ? saved.matchedProviderId : saved.discogsId;
            if (/^[1-9][0-9]{0,14}$/.test(id || '')) links.discogs = `https://www.discogs.com/${item.kind}/${id}`;
          }
          if (!links.apple_music && !Object.hasOwn(saved.matchedLinks || {}, 'apple_music') && saved.matchedProvider === 'apple_music' && /^[1-9][0-9]{0,14}$/.test(saved.matchedProviderId || '')) {
            links.apple_music = `https://music.apple.com/de/artist/${saved.matchedProviderId}`;
          }
          if (!links.musicbrainz && saved.matchedProvider === 'musicbrainz' && !Object.hasOwn(saved.matchedLinks || {}, 'musicbrainz')) {
            const profile = `https://musicbrainz.org/${item.kind}/${saved.matchedProviderId}`;
            if (mbidOf(item.kind, profile)) links.musicbrainz = profile;
          }
          item = { ...item, name: saved.name, links };
          find('h1').textContent = saved.name;
          state.textContent = 'In your library';
          follow.textContent = 'Edit links in Library';
          follow.disabled = false;
          follow.onclick = () => { BR.state._matchFocus = { kind: item.kind, id: saved.id, edit: true }; BR.goTo('library'); };
        } else {
          item = { ...item, id: '' };
          state.textContent = 'This entry is no longer in your library.';
          follow.disabled = false;
        }
      } catch {
        if (!live()) return;
        state.textContent = 'Could not load this library entry. Reload to try again.';
      }
    } else state.textContent = 'You can browse without following.';
    if (!live()) return;

    function bindSource(source, el) {
      const data = model[source];
      const q = filter.value.trim().toLowerCase();
      const dated = range.value === 'all' ? data.rows : discoveryRows(data.rows).releases;
      const shown = dated.filter(row => [row.title, row.artist, row.label, row.type].some(v => typeof v === 'string' && v.toLowerCase().includes(q)))
        .sort((a,b) => b.date.localeCompare(a.date));
      const past = shown.filter(row => !row.upcoming), upcoming = shown.filter(row => row.upcoming).reverse();
      const unlinked = data.status === 'unlinked';
      const retry = data.status === 'unavailable';
      const busy = data.status === 'loading';
      const profile = safeLink(item.links[source]);
      const messages = [
        unlinked ? 'No profile selected for this source.' : '',
        busy ? 'Loading releases…' : '',
        retry ? 'This source did not respond.' + (data.rows.length ? ' Previously loaded releases are still shown.' : '') : '',
        !shown.length && !busy && data.status === 'ok' ? (q ? 'No loaded releases match your filter.' : data.next ? 'No loaded releases match this view. More pages are available.' : 'No releases found for these dates.') : '',
        data.partial ? 'This source returned an incomplete catalogue. Some releases may be missing.' : '',
        data.incomplete ? 'Some dates are approximate or missing.' : '',
      ].filter(Boolean);
      el.innerHTML = `<div class="follow-head"><h2>${providers[source]}</h2>
        ${profile ? `<a class="follow-name" href="${esc(profile)}" target="_blank" rel="noopener noreferrer">Open profile ↗</a>` : ''}</div>
        <div aria-live="polite">${messages.map(m => `<p class="history-note">${m}</p>`).join('')}</div>
        ${past.length ? `<div data-past-cards>${releaseList(past, source, matches)}</div>` : ''}
        ${upcoming.length ? `<h3>Upcoming</h3><div data-upcoming-cards>${releaseList(upcoming, source, matches)}</div>` : ''}
        ${!unlinked && data.next ? `<button type="button" class="btn btn-sm" data-load ${busy ? 'disabled' : ''}>${retry ? `Retry ${providers[source]}` : `Load more ${providers[source]} releases`}</button>` : ''}
        ${source === 'discogs' && profile ? '<p class="history-note">This application uses Discogs’ API but is not affiliated with, sponsored or endorsed by Discogs. ‘Discogs’ is a trademark of Zink Media, LLC.</p>' : ''}`;
      const button = el.querySelector('[data-load]');
      if (button) button.onclick = () => load(source);
      const lookup = row => findPlayback(source, row);
      if (past.length) bindCards(el.querySelector('[data-past-cards]'), past, source, matches, lookup);
      if (upcoming.length) bindCards(el.querySelector('[data-upcoming-cards]'), upcoming, source, matches, lookup);
    }
    async function findPlayback(source, row) {
      if (!row.discogs || matches.get(row.url)?.status === 'loading') return;
      // Only a second, explicit action can open the shared player.
      matches.set(row.url, { status: 'loading' });
      update(source);
      let match;
      try { match = await window.API.getHistoryPlayback(row.discogs.type, row.discogs.id); }
      catch { match = { status: 'unavailable' }; }
      if (!live()) return;
      if (match?.status === 'matched' && !BR.player.sources(playerRelease(row, source, match)).some(option => option.key === 'apple' && option.src)) {
        match = { status: 'unavailable' };
      }
      matches.set(row.url, match || { status: 'unavailable' });
      update(source);
    }
    function update(source) {
      const el = catalogues.querySelector(`[data-source="${source}"]`);
      if (el) bindSource(source, el);
    }
    async function load(source) {
      const data = model[source];
      if (data.status === 'loading' || !data.next) return;
      if (!item.links[source]) { data.status = 'unlinked'; update(source); return; }
      data.status = 'loading';
      update(source);
      try {
        let result;
        if (source === 'musicbrainz') {
          const mbid = mbidOf(item.kind, item.links.musicbrainz);
          if (!mbid) throw Error();
          const response = await window.API.getDiscoveryHistory(item.kind, mbid, range.value, data.next);
          if (!Array.isArray(response?.releases)) throw Error();
          result = { releases: response.releases.map(row => ({ ...row, type: row.releaseType })), nextPage: response.nextPage ?? null, status: 'ok' };
          result.incomplete = response.incomplete === true || result.releases.some(row => row.date?.length !== 10);
          result.partial = response.partial === true;
        } else result = await window.API.getEntityHistory(item.kind, item.name, source, item.links[source], data.next);
        if (!live() || model[source] !== data) return;
        if (result.status !== 'ok') {
          data.status = result.status === 'unlinked' ? 'unlinked' : 'unavailable';
        } else {
          const keys = new Set(data.rows.map(row => row.url || `${row.title}|${row.artist}|${row.date}`));
          for (const row of result.releases) {
            if (!row || typeof row.title !== 'string' || typeof row.date !== 'string') continue;
            const key = row.url || `${row.title}|${row.artist}|${row.date}`;
            if (!keys.has(key)) { keys.add(key); data.rows.push(row); }
          }
          data.status = 'ok';
          data.next = result.nextPage;
          data.partial ||= result.partial === true || (source !== 'musicbrainz' && result.incomplete === true && !Object.hasOwn(result, 'partial'));
          data.incomplete ||= source === 'musicbrainz' ? result.incomplete === true : result.approximate === true;
        }
      } catch { data.status = 'unavailable'; }
      if (live() && model[source] === data) update(source);
    }
    function redraw() {
      for (const source of Object.keys(model)) {
        const el = catalogues.querySelector(`[data-source="${source}"]`);
        el.hidden = !!sourceFilter.value && sourceFilter.value !== source;
        update(source);
      }
    }
    filter.oninput = sourceFilter.onchange = redraw;
    range.onchange = () => {
      showDates();
      model.musicbrainz = newCatalogue();
      redraw();
      load('musicbrainz');
    };
    catalogues.innerHTML = Object.keys(model).map(source => `<section class="history-source" data-source="${source}" aria-label="${providers[source]} releases"></section>`).join('');
    Object.keys(model).forEach(load);

    if (Object.keys(model).some(source => !item.links[source])) {
      profiles.hidden = false;
      profiles.innerHTML = '<div class="follow-head"><h2>Catalogue profiles</h2><button class="btn btn-sm" type="button">Find profiles</button></div><div data-profile-results></div>';
      const button = profiles.querySelector('button'), results = profiles.querySelector('[data-profile-results]');
      button.onclick = async () => {
        button.disabled = true;
        results.textContent = 'Searching profiles…';
        try {
          const data = await BR.follow.search(item.name);
          if (!live()) return;
          const picks = data.results.filter(candidate => candidate.kind === item.kind && Object.keys(candidate.links).some(source => model[source] && !item.links[source]));
          if (!picks.length) { results.textContent = data.available ? 'No additional matching profiles found.' : 'Profile search unavailable. Try again.'; return; }
          // Browsing another provider profile is read-only. Copy its ID into
          // the URL so reload and the browser’s history retain the choice.
          results.innerHTML = '<p>Choose a profile to browse its catalogue. This does not change your library.</p><ul class="follow-results">' + picks.map(c => {
            const links = Object.fromEntries(Object.entries(c.links).filter(([source]) => !item.links[source]));
            const description = Object.entries(links).map(([source, url]) => `${providers[source]} · ${new URL(url).pathname.split('/').filter(Boolean).at(-1)}`).join(' · ');
            return `<li><div><strong>${esc(c.name)}</strong><small>${esc([c.disambiguation, description].filter(Boolean).join(' · '))}</small></div>
              <a class="btn btn-sm" href="${esc(href({ kind: item.kind, name: c.name, links: {...item.links, ...links} }))}">Browse profile</a></li>`;
          }).join('') + '</ul>';
        } catch { if (live()) results.textContent = 'Profile search unavailable. Try again.'; }
        finally { if (live()) button.disabled = false; }
      };
      if (Object.keys(model).every(source => !item.links[source])) button.click();
    }
  }
  BR.entityHistory = { href, nameLink, target };
  BR.pages.history = { render, init };
})();
