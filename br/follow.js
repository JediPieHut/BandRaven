/* Search, review and confirm an artist or label follow. */
(function () {
  const BR = window.BR, esc = BR.esc;
  const providers = { apple_music: 'Apple Music', discogs: 'Discogs', musicbrainz: 'MusicBrainz', bandcamp: 'Bandcamp' };
  const kinds = ['artist', 'label'];
  const mbidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  const urlLike = value => /^(?:[a-z][a-z\d+.-]*:\/\/|www\.|(?:discogs\.com|(?:[^/]+\.)?bandcamp\.com)\/)/i.test(value);
  function safeLink(raw) {
    if (typeof raw !== 'string' || raw.length > 2048) return '';
    try {
      const u = new URL(raw);
      return /^https?:$/.test(u.protocol) && !u.username && !u.password ? u.href : '';
    } catch { return ''; }
  }
  function cleanLinks(kind, raw) {
    return Object.fromEntries(Object.keys(providers).flatMap(key => {
      if (key === 'apple_music' && kind === 'label') return [];
      const url = safeLink(raw?.[key]);
      return url ? [[key, url]] : [];
    }));
  }
  function mbidOf(kind, link) {
    const m = /^https:\/\/(?:www\.)?musicbrainz\.org\/(artist|label)\/([^/?#]+)\/?$/i.exec(link || '');
    return m && m[1] === kind && mbidPattern.test(m[2]) ? m[2].toLowerCase() : '';
  }
  function typedProfile(raw) {
    if (/[\s\p{Cc}\\]/u.test(raw) || !/^https?:\/\/[a-z\d.-]+(?:[/?#]|$)/i.test(raw)) return null;
    const url = safeLink(raw);
    if (!url) return null;
    const u = new URL(url);
    for (const kind of kinds) {
      const mbid = mbidOf(kind, raw);
      if (mbid) return { kind, name: '', links: { musicbrainz: `https://musicbrainz.org/${kind}/${mbid}` } };
    }
    const apple = /^\/(?:[a-z]{2}\/)?artist\/(?:[^/]+\/)?(?:id)?[1-9][0-9]{0,14}\/?$/i;
    if (['music.apple.com', 'itunes.apple.com'].includes(u.hostname) && apple.test(raw.match(/^https?:\/\/[^/]+(\/[^?#]*)/i)?.[1] || '') && !u.port) {
      return { kind: 'artist', name: '', links: { apple_music: u.origin + u.pathname } };
    }
    return null;
  }
  function manualProfile(raw) {
    // On provider failure, accept a typed profile but never infer a release's
    // artist from its title or assume the storefront belongs to the performer.
    if (typeof raw !== 'string' || /[\s\p{Cc}\\]/u.test(raw) || !/^https?:\/\/[a-z\d.-]+(?:[/?#]|$)/i.test(raw)) return null;
    const url = safeLink(raw);
    if (!url) return null;
    const u = new URL(url);
    if (u.port) return null;
    if (['www.discogs.com', 'discogs.com'].includes(u.hostname)) {
      const path = raw.match(/^https?:\/\/[^/]+(\/[^?#]*)/i)?.[1] || '';
      const m = /^\/(?:[a-z]{2}(?:[-_][a-z]{2})?\/)?(artist|label)\/([1-9][0-9]{0,14})(?:-[^/]+)?\/?$/i.exec(path);
      if (m) return { kind: m[1].toLowerCase(), name: '', links: { discogs: `https://www.discogs.com/${m[1].toLowerCase()}/${m[2]}` } };
    }
    if (/^https?:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.bandcamp\.com(?:\/(?:music\/?)?)?(?:[?#].*)?$/i.test(raw) &&
        !/^(?:api|blog|daily|discover|get|help|m|mail|merch|status|support|www)\./.test(u.hostname)) {
      return { kind: '', name: '', links: { bandcamp: `https://${u.hostname}/` } };
    }
    return null;
  }
  function profileId(kind, provider, url) {
    if (provider === 'musicbrainz') return mbidOf(kind, url);
    const profile = provider === 'apple_music' ? typedProfile(url) : manualProfile(url);
    if (!profile?.links[provider] || (profile.kind && profile.kind !== kind)) return '';
    const canonical = new URL(profile.links[provider]);
    return provider === 'bandcamp' ? canonical.hostname : canonical.pathname.replace(/\/$/, '').split('/').at(-1).replace(/^id/i, '');
  }
  function candidates(raw, q) {
    const seen = new Set();
    const rows = (raw || []).flatMap(row => {
      if (!kinds.includes(row?.kind) || typeof row.name !== 'string' || !row.name.trim() || row.name.length > 256) return [];
      const links = cleanLinks(row.kind, row.links);
      if (typeof row.mbid === 'string' && mbidPattern.test(row.mbid)) links.musicbrainz = `https://musicbrainz.org/${row.kind}/${row.mbid.toLowerCase()}`;
      const ids = {};
      for (const [provider, url] of Object.entries(links)) {
        const id = profileId(row.kind, provider, url);
        if (!id) { delete links[provider]; continue; }
        ids[provider] = id;
        if (provider === 'discogs') links[provider] = `https://www.discogs.com/${row.kind}/${id}`;
      }
      if (!Object.keys(ids).length) return [];
      const key = JSON.stringify([row.kind, row.name, Object.entries(ids).sort()]);
      if (seen.has(key)) return [];
      seen.add(key);
      return [{ ids, kind: row.kind, name: row.name, links, disambiguation: typeof row.disambiguation === 'string' ? row.disambiguation.slice(0, 180) : '' }];
    });
    const nameKey = s => s.trim().replace(/\s+/gu, ' ').normalize('NFC').toLowerCase();
    const claimed = new Set();
    const joined = (a, b) => a.kind === b.kind && ['musicbrainz', 'discogs', 'apple_music'].some(p => a.ids[p] && a.ids[p] === b.ids[p]);
    const publicRow = ({ ids, ...row }) => row;
    return rows.flatMap(start => {
      if (claimed.has(start)) return [];
      claimed.add(start);
      const group = [start];
      for (const row of group) for (const other of rows) {
        if (!claimed.has(other) && joined(row, other)) { claimed.add(other); group.push(other); }
      }
      // A shared bridge does not settle contradictory IDs in the component.
      if (Object.keys(providers).some(p => new Set(group.map(row => row.ids[p]).filter(Boolean)).size > 1)) return group.map(publicRow);
      const best = group.find(row => nameKey(row.name) === nameKey(q)) || start;
      const links = Object.fromEntries(Object.keys(providers).flatMap(p => {
        const row = group.find(row => row.links[p] && Object.keys(row.ids).length === 1) || group.find(row => row.links[p]);
        return row ? [[p, row.links[p]]] : [];
      }));
      return [{ ...publicRow(best), links,
        disambiguation: group.find(row => row.ids.musicbrainz && row.disambiguation)?.disambiguation || best.disambiguation }];
    });
  }
  async function search(q, kind) {
    if (kind) {
      const data = await window.API.searchFollowCandidates(q, kind);
      const statuses = Object.values(data.sources || {});
      return { results: candidates(data.results, q), available: statuses.includes('ok'),
        partial: statuses.includes('unavailable'), truncated: Boolean(data.truncated) };
    }
    const [main, discovery] = await Promise.allSettled([window.API.searchFollowCandidates(q), window.API.searchDiscoveryCandidates(q)]);
    const sources = main.status === 'fulfilled' ? Object.values(main.value.sources || {}) : [];
    const results = candidates([...(main.value?.results || []), ...(discovery.value?.results || [])], q);
    const available = main.status === 'fulfilled' && (!sources.length || sources.includes('ok')) || Boolean(discovery.value);
    return { results, available, partial: main.status === 'rejected' || sources.includes('unavailable') || !discovery.value || !!discovery.value.partial,
      truncated: Boolean(discovery.value?.truncated || main.value?.truncated) };
  }
  function candidateCaption(item) {
    return [item.disambiguation, ...Object.entries(item.links).map(([key, url]) => {
      const path = new URL(url).pathname.replace(/\/$/, '');
      const id = key === 'musicbrainz' ? path.slice(-8) : key === 'bandcamp' ? new URL(url).hostname : path.split('/').at(-1);
      return [providers[key], id].filter(Boolean).join(' · ');
    })].filter(Boolean).join(' · ');
  }
  function mount(panel, onSaved) {
    let revision = 0;
    let saving = false;
    function reset() {
      revision++;
      panel.hidden = true;
      panel.replaceChildren();
    }
    function show(html) {
      panel.hidden = false;
      panel.innerHTML = html;
    }
    function review(item, returnTo) {
      const kind = item.kind || '';
      const options = item.manualBandcamp ? ['bandcamp'] : Object.keys(providers).filter(p => kind !== 'label' || p !== 'apple_music');
      show(`<div class="follow-head"><h2>Review follow</h2><button type="button" class="btn btn-sm" data-return>Back to results</button></div>
        <form class="follow-form">
          <label>Name<input class="input" name="name" required maxlength="256" value="${esc(item.name)}"></label>
          ${kind ? `<p>${kind === 'artist' ? 'Artist' : 'Label'}</p>` : `<label>Type<select class="input" name="kind" required><option value="">Choose a type</option><option value="artist">Artist</option><option value="label">Label</option></select></label>`}
          ${options.filter(provider => !item.fixedProfile || item.links[provider]).map(provider => `<label>${providers[provider]} URL<input class="input" type="url" name="${provider}" maxlength="2048" value="${esc(item.links?.[provider] || '')}" autocomplete="off" spellcheck="false"${item.fixedProfile ? ' readonly' : ''}></label>`).join('')}
          ${item.partial ? '<p role="status">Couldn’t check all profile links. You can add any that are missing.</p>' : ''}
          <p role="alert"></p><button class="btn btn-sm btn-primary" type="submit">Confirm follow</button>
        </form>`);
      panel.querySelector('[data-return]').onclick = returnTo;
      const form = panel.querySelector('form');
      form.addEventListener('keydown', ev => { if (ev.key === 'Enter' && ev.target.tagName === 'INPUT') ev.preventDefault(); });
      const submit = form.querySelector('button');
      const alert = form.querySelector('[role=alert]');
      form.elements.name.focus();
      form.elements.kind?.addEventListener('change', () => {
        if (!form.elements.apple_music) return;
        form.elements.apple_music.disabled = form.elements.kind.value === 'label';
        form.elements.apple_music.closest('label').hidden = form.elements.apple_music.disabled;
      });
      form.onsubmit = async ev => {
        ev.preventDefault();
        if (saving) return;
        const name = form.elements.name.value.trim();
        const selectedKind = kind || form.elements.kind.value;
        if (!name || urlLike(name) || !kinds.includes(selectedKind)) { alert.textContent = 'Enter a name and choose artist or label.'; return; }
        const links = item.fixedProfile ? item.links : Object.fromEntries(options.flatMap(p => {
          const input = form.elements[p];
          return !input.disabled && input.value.trim() ? [[p, input.value.trim()]] : [];
        }));
        const current = revision, account = BR.state.user?.id;
        const active = () => current === revision && form.isConnected && BR.state.user?.id === account;
        const controls = panel.querySelectorAll('button, input, select');
        controls.forEach(el => { if (!el.disabled) { el.dataset.followEnabled = 'true'; el.disabled = true; } });
        saving = true;
        alert.textContent = '';
        try {
          if (item.manualBandcamp && !manualProfile(links.bandcamp)?.links.bandcamp) {
            alert.textContent = 'Enter a Bandcamp artist or label profile, not an album or track.';
            return;
          }
          const result = item.manualBandcamp ? await window.API.importLibraryLink(links.bandcamp, name, selectedKind)
            : await window.API.followEntity({ kind: selectedKind, name, links });
          if (!['added', 'linked', 'duplicate'].includes(result.status) || result.kind !== selectedKind || typeof result.id !== 'string' || !result.id || typeof result.name !== 'string') throw Error();
          let verified = false;
          if (BR.state.user?.id === account) {
            try { verified = await onSaved?.(result); } catch { /* Saved, but readback failed. */ }
          }
          if (!active()) return;
          const message = result.status === 'duplicate' ? 'Already in your library.' : result.status === 'linked' ? 'Profile links saved.' : selectedKind === 'artist' ? 'Artist followed.' : 'Label followed.';
          show(`<p role="status">${verified ? message : 'Couldn’t verify the entry in Library. Reload before trying again.'}</p>
            <a class="follow-name" href="${esc(BR.entityHistory.href({ kind: selectedKind, name: result.name, id: result.id }))}">View release history</a>`);
        } catch (error) {
          if (active()) alert.textContent = error.message === selectedKind + '_limit_reached'
            ? `You’ve reached your ${selectedKind} limit.` : error.message || 'Couldn’t save this follow. Try again.';
        } finally {
          saving = false;
          controls.forEach(el => { if (el.dataset.followEnabled) { el.disabled = false; delete el.dataset.followEnabled; } });
          if (form.isConnected && !panel.contains(document.activeElement)) submit.focus();
        }
      };
    }
    async function select(item, returnTo) {
      const { kind } = item;
      const id = kinds.includes(kind) && profileId(kind, 'discogs', item.links?.discogs);
      if (!id) { review(item, returnTo); return; }
      const current = ++revision, account = BR.state.user?.id;
      const active = () => current === revision && panel.isConnected && BR.state.user?.id === account;
      const back = () => { revision++; returnTo(); };
      const discogs = `https://www.discogs.com/${kind}/${id}`;
      const links = { ...cleanLinks(kind, item.links), discogs };
      let partial = false;
      show('<div class="follow-head"><p role="status">Checking profile links…</p><button type="button" class="btn btn-sm" data-return>Back to results</button></div>');
      const button = panel.querySelector('[data-return]');
      button.onclick = back;
      button.focus();
      try {
        const found = await window.API.enrichDiscogsFollow(kind, id);
        if (profileId(kind, 'discogs', found?.links?.discogs) !== id) throw Error('Profile lookup did not match');
        for (const [provider, url] of Object.entries(cleanLinks(kind, found.links))) {
          if (!links[provider] && profileId(kind, provider, url)) links[provider] = url;
        }
        partial = Boolean(found.partial);
      } catch { partial = true; }
      if (active()) review({ ...item, links, partial }, back);
    }
    async function open(query, preferredKind) {
      const q = query.trim();
      if (saving || !q) return;
      const current = ++revision;
      const account = BR.state.user?.id;
      const active = () => current === revision && panel.isConnected && BR.state.user?.id === account;
      show('<p role="status">Searching artists and labels…</p>');
      const paste = urlLike(q);
      let data;
      if (paste) {
        const url = /^https?:\/\//i.test(q) ? q : 'https://' + q;
        const manual = manualProfile(url);
        const host = safeLink(url) ? new URL(url).hostname : '';
        if (host === 'bandcamp.com' || host.endsWith('.bandcamp.com')) {
          if (manual?.links.bandcamp) {
            review({ ...manual, manualBandcamp: true }, reset);
          } else {
            show('<div class="follow-head"><h2>Bandcamp link</h2><button type="button" class="btn btn-sm" data-close>Close</button></div><p role="status">Copy the artist or label profile URL, not an album or track link.</p>');
            panel.querySelector('[data-close]').onclick = reset;
          }
          return;
        }
        try {
          const profile = typedProfile(url);
          const result = profile ? null : await window.API.resolveLibraryLink(url);
          const seen = new Set();
          data = { available: true, results: profile ? [profile] : (result.candidates || []).filter(r => safeLink(r.url) && kinds.includes(r.kind)).map(r => ({
            name: r.name || '', kind: r.ambiguous ? '' : r.kind,
            links: { [new URL(r.url).hostname.endsWith('.bandcamp.com') ? 'bandcamp' : 'discogs']: r.url },
          })).filter(r => {
            const key = [r.kind, r.name, ...Object.values(r.links)].join('|');
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          }) };
        } catch (error) {
          data = { available: false, results: manual ? [manual] : [], linkError: error.message || 'Couldn’t look up this link.' };
        }
      } else {
        data = await search(q);
      }
      if (!active()) return;
      function results() {
        const groups = (preferredKind === 'label' ? ['label', 'artist', ''] : ['artist', 'label', '']);
        show(`<div class="follow-head"><h2>${paste ? 'Link lookup' : 'Find artists and labels'}</h2><button type="button" class="btn btn-sm" data-close>Close</button></div>
          <p class="follow-query">${esc(q)}</p>
          ${!data.available ? `<p role="status">${esc(data.linkError || 'Search unavailable. Try again.')}</p>` : !data.results.length && !data.partial && !data.truncated ? '<p role="status">No matches found.</p>' : ''}
          ${data.partial && data.available ? '<p role="status">Some catalogues did not respond.</p>' : ''}
          ${data.truncated ? '<p role="status">Showing the first matches. Try a more specific name.</p>' : ''}
          ${groups.map(kind => {
            const group = data.results.map((item, i) => ({ item, i })).filter(x => x.item.kind === kind);
            return !group.length ? '' : `<section><h3>${kind === 'artist' ? 'Artists' : kind === 'label' ? 'Labels' : 'Choose a type'}</h3>
              <ul class="follow-results">${group.map(({item, i}) => {
                const credit = candidateCaption(item);
                const title = item.name || 'Profile link';
                return `<li><div><strong>${esc(title)}</strong><small>${esc(credit)}</small></div>
                  <div class="follow-actions"><button class="btn btn-sm" type="button" data-candidate="${i}" aria-label="${esc(`Select ${title}, ${credit}`)}">Select</button>
                  ${kind && item.name ? `<a class="follow-name" href="${esc(BR.entityHistory.href(item))}" aria-label="${esc(item.name + ' release history')}">Release history</a>` : ''}</div></li>`;
              }).join('')}</ul></section>`;
          }).join('')}
          ${!paste ? '<div class="follow-actions"><button type="button" class="btn btn-sm" data-manual="artist">Follow artist by name</button><button type="button" class="btn btn-sm" data-manual="label">Follow label by name</button></div>' : ''}`);
        panel.querySelector('[data-close]').onclick = reset;
        panel.querySelectorAll('[data-candidate]').forEach(btn => { btn.onclick = () => select(data.results[Number(btn.dataset.candidate)], results); });
        panel.querySelectorAll('[data-manual]').forEach(btn => { btn.onclick = () => review({ name: q, kind: btn.dataset.manual, links: {} }, results); });
      }
      results();
    }
    return { open, reset, review: (item, close = reset) => { revision++; review(item, close); } };
  }
  BR.follow = { mount, search, candidateCaption, providers, safeLink, cleanLinks, mbidOf, profileId, urlLike };
})();
