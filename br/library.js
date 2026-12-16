/* BandRaven — Library with API integration */
(function () {
  var BR = window.BR, IC = BR.IC, state = BR.state, $ = BR.$, $$ = BR.$$, esc = BR.esc;

  // Keep the Library stylesheet separate from the shared shell and carry its asset version.
  if (document.currentScript?.src) {
    const url = new URL(document.currentScript.src);
    url.pathname = url.pathname.replace(/\.js$/, '.css');
    const stylesheet = document.createElement('link');
    stylesheet.rel = 'stylesheet';
    stylesheet.href = url.href;
    document.head.append(stylesheet);
  }

  var STATUS = { matched: ["ok", "Matched"], ambiguous: ["warn", "Resolve ›"], pending: ["warn", "Pending"], unmatched: ["err", "New"], matching: ["pending", "..."], not_found: ["err", "Not found"] };
  function prov(p) { return p === "apple_music" ? IC.apple : p === "spotify" ? IC.spotify : p === "discogs" ? IC.discogs : ""; }
  function normName(s) { return String(s || "").toLowerCase().normalize("NFC").replace(/[^\p{L}\p{M}\p{N}\s]/gu, "").replace(/\s+/g, " ").trim(); }
  function mapLabel(l) { return { id: l.id, name: l.name, status: l.matchStatus || 'unmatched', matchedProvider: l.matchedProvider,
    matchedProviderId: l.matchedProviderId, matchedName: l.matchedName, matchedLinks: l.matchedLinks, matchedArtwork: l.matchedArtwork, syncIssue: l.syncIssue }; }
  function mapArtist(a) { return { ...mapLabel(a), discogsId: a.discogsId, syncEnabled: a.syncEnabled, candidates: a.ambiguousCandidates }; }

  function labelDetail(item, links) {
    const query = encodeURIComponent(item.name);
    function field(key, provider, url, example, search) {
      const saved = url && /^https?:\/\//i.test(url);
      return `<div class="lib-label-field">
        <div><strong>${provider}</strong>
        <a href="${esc(saved ? url : search)}" target="_blank" rel="noopener noreferrer">${saved ? 'Open' : 'Search'} ${provider} ↗</a></div>
        <input type="url" class="input detail-inp" data-key="${key}" aria-label="${provider} label URL" value="${esc(url || '')}" placeholder="${example}" autocomplete="off" spellcheck="false" />
      </div>`;
    }
    return `<div class="lib-detail lib-label-detail" style="display:none">
      ${item.syncIssue ? `<p>${esc(item.syncIssue)}</p>` : ''}
      ${field('discogs','Discogs',links.discogs,'https://www.discogs.com/label/…','https://www.discogs.com/search/?type=label&q='+query)}
      ${field('bandcamp','Bandcamp',links.bandcamp || links.bandcampUrl,'https://label.bandcamp.com','https://bandcamp.com/search?q='+query+'&item_type=b')}
      ${field('musicbrainz','MusicBrainz',links.musicbrainz,'https://musicbrainz.org/label/…','https://musicbrainz.org/search?type=label&query='+query)}
      <div role="alert"></div><button type="button" class="btn btn-sm btn-primary detail-save">Save links</button>
    </div>`;
  }

  function rowHTML(item, key) {
    var s = item.status || item.matchStatus || "unmatched";
    var info = STATUS[s] || STATUS.unmatched;
    var cls = info[0], label = info[1];
    var pIcon = item.matchedProvider || item.matched_provider || "";
    var kind = key.startsWith('label:') ? 'label' : 'artist';
    var links = { ...(item.matchedLinks || item.matched_links || {}) };
    var discogsId = pIcon === 'discogs' ? item.matchedProviderId : item.discogsId;
    if (!Object.hasOwn(links, 'discogs') && /^[1-9]\d{0,14}$/.test(discogsId || '')) links.discogs = `https://www.discogs.com/${kind}/${discogsId}`;
    if (!Object.hasOwn(links, 'apple_music') && pIcon === 'apple_music' && /^[1-9]\d{0,14}$/.test(item.matchedProviderId || '')) links.apple_music = `https://music.apple.com/de/artist/${item.matchedProviderId}`;
    if (!Object.hasOwn(links, 'musicbrainz') && kind === 'label' && pIcon === 'musicbrainz') {
      const profile = `https://musicbrainz.org/label/${item.matchedProviderId}`;
      if (BR.follow.mbidOf('label', profile)) links.musicbrainz = profile;
    }
    const status = item.syncIssue
      ? '<button type="button" class="chip warn lib-sync-issue" title="' + esc(item.syncIssue) + '">Needs profile</button>'
      : '<span class="chip ' + cls + '"><span class="dot"></span>' + label + '</span>';
    return '<div class="lib-row-wrap">' +
      '<div class="lib-row" data-key="' + key + '" data-id="' + esc(item.id || "") + '" data-name="' + esc(item.name) + '" data-matched-name="' + esc(item.matchedName || '') + '" data-status="' + esc(s) + '">' +
        profileArt(item) +
        '<span class="lib-check">' + IC.check + '</span>' +
        '<h3 class="lib-profile-title" aria-label="' + esc(item.name) + '"><button type="button" class="lib-name" aria-expanded="false">' + esc(item.name) + '</button></h3>' +
        '<span class="lib-status">' + status +
        ((item.matchedName && item.matchedName !== item.name) || pIcon ? '<span class="lib-profile-match">' +
          (pIcon ? '<span class="prov" aria-hidden="true">' + prov(pIcon) + '</span>' : '') +
          (item.matchedName && item.matchedName !== item.name ? esc(item.matchedName) : '') + '</span>' : '') + '</span>' +
        '<div class="lib-profile-actions">' +
        '<a class="lib-disc-btn lib-history-link" aria-label="' + esc(item.name + ' release history') + '" href="' + esc(BR.entityHistory.href({ kind: key.startsWith('label:') ? 'label' : 'artist', id: item.id, name: item.name })) + '">History</a>' +
        '<button type="button" class="lib-edit-btn" title="Edit links" data-id="' + esc(item.id || "") + '">' + IC.pencil + '<span>Edit profile</span></button>' +
        '<button type="button" class="lib-del-btn" title="Remove ' + esc(item.name) + '" data-id="' + esc(item.id || "") + '">' + IC.x + '</button>' +
      '</div></div>' +
      (key.startsWith('label:') ? labelDetail(item, links) :
      '<div class="lib-detail lib-artist-detail" style="display:none">' +
        '<div style="display:flex;flex-direction:column;gap:8px;max-width:480px">' +
          (item.syncIssue ? '<p>' + esc(item.syncIssue) + '</p>' : '') +
          '<div style="display:flex;align-items:center;gap:8px"><span style="width:20px;text-align:center">' + (IC.user || '&nbsp;') + '</span><span style="font-size:11px;width:80px;color:var(--text-3)">Name</span>' +
            '<input class="input detail-inp" data-key="name" value="' + esc(item.name) + '" placeholder="Artist name" style="width:200px;height:30px;font-size:12px;display:none" /></div>' +
          '<div style="display:flex;align-items:center;gap:8px"><span style="width:20px;text-align:center">' + IC.apple + '</span><span style="font-size:11px;width:80px;color:var(--text-3)">Apple Music</span>' +
            (links.apple_music ? '<a href="' + esc(links.apple_music) + '" target="_blank" style="font-size:13px;color:var(--accent);text-decoration:underline;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(links.apple_music) + '</a>' : '<span style="font-size:13px;color:var(--text-4);flex:1">—</span>') +
            '<input class="input detail-inp" data-key="apple_music" value="' + esc(links.apple_music || "") + '" placeholder="https://music.apple.com/..." style="width:200px;height:30px;font-size:12px;display:none" /></div>' +
          '<div class="lib-am-search">' +
            '<button class="lib-am-toggle" data-id="' + esc(item.id || "") + '" data-name="' + esc(item.name) + '"><span class="lib-am-chev">' + IC.chevD + '</span> Find Apple Music matches</button>' +
            '<div class="lib-am-results"></div>' +
          '</div>' +
          '<div style="display:flex;align-items:center;gap:8px"><span style="width:20px;text-align:center">' + IC.discogs + '</span><span style="font-size:11px;width:80px;color:var(--text-3)">Discogs</span>' +
            (links.discogs ? '<a href="' + esc(links.discogs) + '" target="_blank" style="font-size:13px;color:var(--accent);text-decoration:underline;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(links.discogs) + '</a>' : '<span style="font-size:13px;color:var(--text-4);flex:1">—</span>') +
            '<input class="input detail-inp" data-key="discogs" value="' + esc(links.discogs || "") + '" placeholder="https://www.discogs.com/artist/..." style="width:200px;height:30px;font-size:12px;display:none" /></div>' +
          '<div style="display:flex;align-items:center;gap:8px"><span style="width:20px;text-align:center">' + IC.bandcamp + '</span><span style="font-size:11px;width:80px;color:var(--text-3)">Bandcamp</span>' +
            (links.bandcamp ? '<a href="' + esc(links.bandcamp) + '" target="_blank" style="font-size:13px;color:var(--accent);text-decoration:underline;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(links.bandcamp) + '</a>' : '<span style="font-size:13px;color:var(--text-4);flex:1">—</span>') +
            '<input class="input detail-inp" data-key="bandcamp" value="' + esc(links.bandcamp || "") + '" placeholder="https://...bandcamp.com" style="width:200px;height:30px;font-size:12px;display:none" /></div>' +
          (window.BRDemo ? '' : '<div class="lib-label-field"><div><strong>MusicBrainz</strong>' +
            '<a href="' + esc(BR.follow.mbidOf('artist', links.musicbrainz) ? links.musicbrainz : 'https://musicbrainz.org/search?type=artist&query=' + encodeURIComponent(item.name)) + '" target="_blank" rel="noopener noreferrer">' +
            (BR.follow.mbidOf('artist', links.musicbrainz) ? 'Open' : 'Search') + ' MusicBrainz ↗</a></div>' +
            '<input class="input detail-inp" type="url" data-key="musicbrainz" value="' + esc(links.musicbrainz || '') + '" aria-label="MusicBrainz artist URL" style="display:none" /></div>') +
          '<div role="alert"></div><button class="btn btn-sm btn-primary detail-save" data-id="' + esc(item.id) + '" style="align-self:flex-start;margin-top:4px;display:none">Save</button>' +
          (BR.social?.shareButton(item) || '') +
        '</div></div>') + shelfBody() + '</div>';
  }

  function coverURL(value) {
    if (window.BRDemo && typeof value === 'string' && value.startsWith('data:image/svg+xml,')) return value;
    const url = BR.follow.safeLink(value);
    return url && (url.startsWith('https://') || new URL(url).origin === window.location.origin) ? url : '';
  }

  function artImage(url) {
    return `<img src="${esc(url)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">`;
  }

  function profileArt(item) {
    const artwork = coverURL(item.matchedArtwork);
    return `<div class="lib-profile-art" aria-hidden="true">${IC.releases || ''}${artwork ? artImage(artwork) : ''}</div>`;
  }

  function shelfBody() {
    return '<div class="lib-shelf" aria-busy="true"><p class="lib-shelf-message">Loading releases…</p></div>';
  }

  function shelfNav() {
    return '<div class="lib-section-nav" role="group" aria-label="Library sections">' +
      '<button class="btn btn-sm" type="button" data-lib-jump="artist" aria-label="Jump to artists">Artists</button>' +
      '<button class="btn btn-sm" type="button" data-lib-jump="label" aria-label="Jump to labels">Labels</button></div>';
  }

  // These account-scoped reads already include saved historical membership. The
  // legacy label endpoint can also fall back to a name when no ID is saved; skip
  // that path so a release cannot appear on the strength of its label text alone.
  function labelIdentity(item) {
    const links = item.matchedLinks || {};
    const discogs = links.discogs ?? (item.matchedProvider === 'discogs' ? `https://www.discogs.com/label/${item.matchedProviderId}` : '');
    const musicbrainz = links.musicbrainz ?? (item.matchedProvider === 'musicbrainz' ? `https://musicbrainz.org/label/${item.matchedProviderId}` : '');
    // Match the label route's accepted Discogs profile syntax, not the more
    // permissive search parser (which also accepts HTTP and query strings).
    const id = Number(!/[\s\p{Cc}]/u.test(discogs) && /^https:\/\/(?:www\.)?discogs\.com\/(?:[a-z]{2}\/)?label\/(\d+)(?:-[^/?#\\]+)?\/?$/i.exec(discogs)?.[1]);
    return `${Number.isSafeInteger(id) && id > 0 ? id : ''}:${BR.follow.mbidOf('label', musicbrainz) || ''}`;
  }

  function addShelfActions(card, release, members) {
    if (window.BRDemo) return;
    const sources = BR.player.sources(release);
    const links = release.deepLinks || release.deep_links || {};
    const actions = card.querySelector('.rel-save-actions');
    const external = sources.find(source => source.href) || ['discogs', 'musicbrainz', 'beatport'].map(key => ({
      href: BR.follow.safeLink(links[key] || release[key + 'Url']), name: BR.follow.providers[key] || 'Beatport',
    })).find(source => source.href);
    if (external && !actions.querySelector('.rel-card-player')) actions.insertAdjacentHTML('beforeend',
      `<a class="rel-card-action lib-release-source" href="${esc(external.href)}" target="_blank" rel="noopener noreferrer">Open on ${esc(external.name)}</a>`);

    const bandcamp = sources.find(source => source.key === 'bandcamp' && source.href && !source.src);
    if (bandcamp) {
      // Attach to the saved Bandcamp observation, not a different member that
      // happened to supply the caption for this grouped edition.
      const saved = members.find(row => BR.player.sources(row).some(source => source.key === 'bandcamp' && source.href === bandcamp.href)) || release;
      const details = document.createElement('button');
      details.type = 'button'; details.className = 'rel-card-action lib-release-details'; details.textContent = 'Release details';
      details.onclick = () => BR.openReleaseDetail(saved.id, undefined, { ...release, id: saved.id });
      actions.append(details);
    }
  }

  function shelfMediaRow(release, members) {
    // On a direct Library visit the Releases feed cache can be empty. Point
    // the shared resolver at the saved observation that carries the provider ID.
    const apple = row => (row.deepLinks || row.deep_links)?.apple_music || row.amEmbedUrl || row.am_embed_url;
    const discogs = row => (row.deepLinks || row.deep_links)?.discogs;
    const lead = members.find(apple) || members.find(discogs);
    return lead && lead.id !== release.id ? { ...release, id: lead.id } : release;
  }

  function hideBrokenArtwork(element) {
    element.querySelectorAll('img').forEach(img => {
      const hide = () => img.remove();
      if (img.complete && !img.naturalWidth) hide();
      else img.addEventListener('error', hide, { once: true });
    });
  }

  function bindShelves(node) {
    node._libShelfLoader?.stop();
    const shelves = $$('.lib-shelf', node);
    if (!shelves.length) return;
    const account = state.user?.id, api = window.API, shared = BR.releaseCards, queue = [];
    let active = true, pending = 0;
    const live = el => active && el.isConnected && state.user?.id === account && window.API === api;
    const observer = new IntersectionObserver(entries => {
      for (const { isIntersecting, target } of entries) {
        if (!isIntersecting) continue;
        observer.unobserve(target);
        enqueue(target);
      }
    }, { root: node.closest('#main'), rootMargin: '360px 0px' });
    const hydrateRows = new WeakMap();
    const mediaObserver = new IntersectionObserver(entries => {
      for (const { isIntersecting, target } of entries) {
        if (!isIntersecting) continue;
        mediaObserver.unobserve(target);
        if (live(target)) {
          shared.hydrate(target, hydrateRows.get(target));
        }
      }
    }, { root: node.closest('#main'), rootMargin: '240px 0px' });
    const unmount = new MutationObserver(() => { if (!node.isConnected) node._libShelfLoader.stop(); });
    unmount.observe(node.parentNode, { childList: true });
    node._libShelfLoader = { stop() { active = false; observer.disconnect(); mediaObserver.disconnect(); unmount.disconnect(); queue.length = 0; } };
    $$('.lib-profile-art', node).forEach(hideBrokenArtwork);
    shelves.forEach(shelf => observer.observe(shelf));

    function enqueue(shelf) {
      queue.push(shelf);
      drain();
    }
    function drain() {
      // Large libraries shouldn't open one simultaneous request per follow.
      while (pending < 4 && queue.length) {
        const shelf = queue.shift();
        if (!live(shelf)) continue;
        pending++;
        load(shelf).finally(() => { pending--; drain(); });
      }
    }
    function message(shelf, text) {
      shelf.innerHTML = `<p class="lib-shelf-message">${text}</p>`;
      shelf.setAttribute('aria-busy', 'false');
    }
    async function load(shelf) {
      const wrap = shelf.closest('.lib-row-wrap');
      const kind = wrap.closest('.lib-list').dataset.kind;
      const id = wrap.querySelector('.lib-row').dataset.id;
      const item = listFor(kind).find(row => String(row.id) === id);
      if (!item) return message(shelf, 'No saved releases yet.');
      const identity = kind === 'label' && !window.BRDemo ? labelIdentity(item) : '';
      if (identity === ':') return message(shelf, 'Save a Discogs or MusicBrainz label profile to see its releases.');
      try {
        const data = await (kind === 'artist' ? api.getArtistReleases(id) : api.getLabelReleases(id));
        if (!live(shelf)) return;
        if (!Array.isArray(data?.releases) || (identity && data.releases.length &&
          (data.label?.id !== id || labelIdentity(data.label) !== identity))) throw Error('Invalid release response');
        const distinct = new Map();
        for (const row of data.releases) {
          if (!row?.id || !row.title || row.dismissed || (kind === 'artist' && row.artistId !== id) ||
            (kind === 'label' && row.labelId != null && row.labelId !== id)) continue;
          if (!distinct.has(row.id)) distinct.set(row.id, kind === 'label' ? { ...row, labelId: id } : row);
        }
        const releases = shared.group([...distinct.values()]).sort((a, b) => String(b.releaseDate || '').localeCompare(String(a.releaseDate || '')));
        if (!releases.length) return message(shelf, 'No saved releases yet.');
        const art = wrap.querySelector('.lib-profile-art');
        const covers = [...new Set(releases.map(row => coverURL(row.coverUrl || row.cover_url)).filter(Boolean))].slice(0, 4);
        const mosaic = document.createElement('div');
        mosaic.className = 'lib-cover-mosaic';
        art.append(mosaic);
        shared.paintLabelCovers(mosaic, covers);
        // Keep verified release art visible while the shared lookup fills gaps.
        if (kind === 'label' && covers.length < 4) shared.labelCovers(item).then(found => {
          if (!live(shelf)) return;
          const combined = [...new Set([...covers, ...found])].slice(0, 4);
          if (combined.length === covers.length) return;
          mosaic.replaceChildren();
          shared.paintLabelCovers(mosaic, combined);
        });
        paint(shelf, releases, distinct);
      } catch (_) {
        if (!live(shelf)) return;
        message(shelf, 'Couldn’t load releases.');
        const retry = document.createElement('button');
        retry.type = 'button'; retry.className = 'btn btn-sm'; retry.textContent = 'Retry releases';
        retry.onclick = () => { retry.disabled = true; shelf.setAttribute('aria-busy', 'true'); enqueue(shelf); };
        shelf.append(retry);
      }
    }
    function paint(shelf, releases, byId) {
      shelf.innerHTML = `<div class="lib-release-grid"></div>` +
        (releases.length > 4 ? '<button type="button" class="btn btn-sm lib-shelf-more">Show more releases</button>' : '');
      const grid = shelf.firstElementChild, more = shelf.querySelector('.lib-shelf-more');
      let rendered = 0;
      append(4);
      shelf.setAttribute('aria-busy', 'false');
      if (more) more.onclick = () => {
        const first = rendered;
        append(12);
        const heading = grid.children[first]?.querySelector('[role=heading]');
        heading?.focus({ preventScroll: true });
        if (rendered === releases.length) more.remove();
      };
      function append(count) {
        const end = Math.min(rendered + count, releases.length);
        while (rendered < end) {
          const release = releases[rendered];
          grid.insertAdjacentHTML('beforeend', shared.render(release, rendered++, { readOnly: true }));
          const card = grid.lastElementChild;
          // Read the release caption before its actions, both on screen and by keyboard.
          card.append(card.querySelector('.rel-srcs'), card.querySelector('.rel-save-actions'));
          const title = card.querySelector('.rel-cap .a > span:last-child');
          title?.setAttribute('role', 'heading');
          title?.setAttribute('aria-level', '4');
          if (title) title.tabIndex = -1;
          shared.bindPlayer(card, release);
          const members = (release._releaseIds || [release.id]).map(id => byId.get(id)).filter(Boolean);
          addShelfActions(card, release, members);
          if (!window.BRDemo) {
            hydrateRows.set(card, shelfMediaRow(release, members));
            mediaObserver.observe(card);
          }
        }
      }
    }
  }

  function bindShelfNav(node) {
    $$('[data-lib-jump]', node).forEach(button => button.onclick = () => {
      const heading = node.querySelector(`[data-lib-heading="${button.dataset.libJump}"]`);
      if (!heading) return;
      heading.focus({ preventScroll: true });
      heading.scrollIntoView({ block: 'start' });
    });
  }

  function colHTML(items, kind) {
    if (!items || !items.length) {
      return '<div class="lib-list" data-kind="' + kind + '">' +
        '<div class="lib-empty-state">' +
          '<p class="lib-empty-title">' + (kind === "artist" ? "No artists yet" : "No labels yet") + '</p>' +
          '<p class="lib-empty-sub">' + (kind === "artist" ? "Upload a playlist or type an artist above" : "Type a label above to track its catalog") + '</p>' +
        '</div>' +
      '</div>';
    }
    var dir = state._libSort || "az";
    var s = items.slice().sort(function(a, b) { var na = (a.name||"").toLowerCase(), nb = (b.name||"").toLowerCase(); return na < nb ? (dir==="za"?1:-1) : na > nb ? (dir==="za"?-1:1) : 0; });
    return '<div class="lib-list" data-kind="' + kind + '">' + s.map(function(it, i) { return rowHTML(it, kind + ":" + esc(it.id || i)); }).join("") +
      '<p class="lib-filter-empty lib-shelf-message" hidden>No ' + (kind === 'artist' ? 'artists' : 'labels') + ' match these filters.</p></div>';
  }

  function needsAttention(item) {
    var s = item && (item.status || item.matchStatus || "unmatched");
    return s !== "matched";
  }

  BR.pages.library = {
    render: function() {
      if (window.BRDemo) return renderDemoLibrary();
      var q = state._libQ || "";
      var artistTotal = state.libArtists.length;
      var labelTotal = state.libLabels.length;
      var matchedCount = state.libArtists.filter(function(a) { return (a.status || a.matchStatus) === "matched"; }).length;
      var needsCt = state.libArtists.concat(state.libLabels).filter(needsAttention).length;
      var needsActive = state._libNeedsAttention ? " is-active" : "";
      return '<div class="wrap lib-collection" id="library">' +
        '<div class="page-head">' +
          '<div><p class="eyebrow">Your radar</p><h1>The <i>library</i></h1><p><span class="count" id="libCount">' + artistTotal + '</span> <span id="libArtistTerm">' + (artistTotal === 1 ? 'artist' : 'artists') + ' followed</span> &middot; <span class="lib-stat-accent" id="libMatchedCount">' + matchedCount + ' matched</span> &middot; <span id="libLabelSummary">' + labelTotal + (labelTotal === 1 ? ' label' : ' labels') + '</span></p></div>' +
        '</div>' +
        '<div class="lib-toolbar">' +
          '<div class="lib-toolbar-left">' +
            '<div class="lib-add-search">' +
              '<div class="search lib-toolbar-search"><span>' + IC.search + '</span><input class="input" id="libSearch" aria-label="Search or add to library" placeholder="Search, add a name, or paste a link" value="' + esc(q) + '" autocomplete="off" /><kbd>/</kbd></div>' +
              '<div class="lib-inline-add" id="libInlineAdd"' + (q.trim() ? "" : " hidden") + '>' +
                '<button class="btn btn-sm btn-ghost lib-add-inline-btn" id="libAddArtistFromSearch" hidden>' + IC.search + '<span>Find artist</span></button>' +
                '<button class="btn btn-sm btn-ghost lib-add-inline-btn" id="libAddLabelFromSearch" hidden>' + IC.search + '<span>Find label</span></button>' +
              '</div>' +
              '<button type="button" class="btn btn-sm btn-ghost lib-add-inline-btn" id="libLookupLink" hidden>Look up link</button>' +
            '</div>' +
            '<button class="btn btn-sm btn-ghost lib-attention-toggle' + needsActive + '" id="libUnmatchedToggle">' + (state._libNeedsAttention ? IC.check : IC.info) + '<span class="lib-attention-label">Needs attention (<span id="libNeedsCt">' + needsCt + '</span>)</span></button>' +
          '</div>' +
          '<div class="lib-toolbar-right">' +
            '<div class="lib-progress" id="libImportProgress" style="display:none">' +
              '<span class="lib-progress-text" id="libImportText">Importing…</span>' +
              '<div class="lib-prog-track"><div id="libImportBar" class="lib-prog-fill"></div></div>' +
            '</div>' +
            '<div class="lib-progress" id="libMatchProgress" style="display:none">' +
              '<span class="lib-progress-text" id="libMatchText">Matching…</span>' +
              '<div class="lib-prog-track"><div id="libMatchBar" class="lib-prog-fill lib-prog-fill-accent"></div></div>' +
            '</div>' +
            '<button type="button" class="btn btn-sm" id="libTracklistImport">Import tracklist</button>' +
            '<button class="btn btn-sm btn-primary" id="libSyncIdentities">' + IC.sync + ' Match identities</button>' +
            '<div class="lib-upload-wrap">' +
              '<label class="btn btn-sm lib-upload-btn" title="Upload .txt, .m3u8, .m3u, or .xml playlist files">' + IC.plus + ' Upload playlist<input type="file" id="libUpload" accept=".txt,.m3u,.m3u8,.xml" style="display:none" /></label>' +
            '</div>' +
          '</div>' +
        '</div>' +
        '<section class="follow-panel" id="libLinkImport" aria-label="Find artists and labels" hidden></section>' +
        '<div class="bulkbar" id="bulkbar"><span class="ct"><span id="bulkCt">0</span> selected</span><span class="sep"></span>' +
          '<button class="btn btn-sm btn-danger" id="bulkDel">' + IC.trash + ' Delete</button>' +
          '<button class="btn btn-sm btn-ghost" id="bulkClear">Clear selection</button></div>' +
        shelfNav() +
        '<div class="lib-collection-sections">' +
          '<section><div class="lib-col-head"><div class="lib-col-title"><h2 data-lib-heading="artist" tabindex="-1">Artists</h2><span class="ct" id="libArtCt">' + artistTotal + '</span></div>' +
            '<button class="btn btn-sm btn-ghost lib-sort-btn" id="libSortArt">' + (state._libSort === "za" ? "Z\u2192A" : "A\u2192Z") + '</button></div>' +
            colHTML(state.libArtists, "artist") + '</section>' +
          '<section><div class="lib-col-head"><div class="lib-col-title"><h2 data-lib-heading="label" tabindex="-1">Labels</h2><span class="ct" id="libLblCt">' + labelTotal + '</span></div></div>' +
            colHTML(state.libLabels, "label") + '</section>' +
        '</div>' +
      '</div>';
    },
    init: function(node) {
      if (window.BRDemo) return initDemoLibrary(node);
      bindShelfNav(node);
      var tracklistImport = $("#libTracklistImport", node);
      if (tracklistImport) tracklistImport.onclick = function() { window.BRTracklist?.open(tracklistImport, function() { return loadFromAPI(node); }); };
      state.selected.clear();
      bindRows(node); updateBulk();
      BR.organise?.mount(node, function() { filterLists(node); });
      document.querySelector("#bulkClear").onclick = function() { state.selected.clear(); refreshSel(node); };
      document.querySelector("#bulkDel").onclick = function() { doDelete(node); };

      var s = $("#libSearch", node);
      if (s) {
        var finder = BR.follow.mount($("#libLinkImport", node), async function(result) {
          var data = await loadFromAPI(node);
          return !!data?.[result.kind === 'artist' ? 'artistsLoaded' : 'labelsLoaded'] && listFor(result.kind).some(item => item.id === result.id);
        });
        $("#libAddArtistFromSearch", node).onclick = () => finder.open(s.value, 'artist');
        $("#libAddLabelFromSearch", node).onclick = () => finder.open(s.value, 'label');
        $("#libLookupLink", node).onclick = () => finder.open(s.value);
        s.oninput = function(e) {
          state._libQ = s.value; filterLists(node); updateInlineAddButtons(node);
          finder.reset();
          if (e?.inputType === "insertFromPaste" && BR.follow.urlLike(s.value.trim())) finder.open(s.value);
        };
        s.onkeydown = function(e) {
          if (e.key !== "Enter" || e.isComposing) return;
          var value = s.value.trim();
          if (!value) return;
          e.preventDefault();
          finder.open(value);
        };
        updateInlineAddButtons(node);
      }
      var sb = $("#libSortArt", node); if (sb) sb.onclick = function() { state._libSort = (state._libSort === "za") ? "az" : "za"; reRender(node); };
      var unmatched = $("#libUnmatchedToggle", node);
      if (unmatched) unmatched.onclick = function() {
        state._libNeedsAttention = !state._libNeedsAttention;
        unmatched.classList.toggle("is-active", !!state._libNeedsAttention);
        unmatched.innerHTML = (state._libNeedsAttention ? IC.check : IC.info) + '<span class="lib-attention-label">Needs attention (<span id="libNeedsCt">' + state.libArtists.concat(state.libLabels).filter(needsAttention).length + '</span>)</span>';
        filterLists(node);
      };

      // Sync identities button
      var syncBtn = $("#libSyncIdentities", node);
      if (syncBtn) syncBtn.onclick = function() {
        syncBtn.disabled = true; syncBtn.textContent = "\u2026 Matching";
        window.API.syncArtists().then(function(res) {
          var syncTotal = (res && res.total) || 0;
          var prog = document.querySelector("#libMatchProgress");
          var bar = document.querySelector("#libMatchBar");
          var txt = document.querySelector("#libMatchText");
          if (prog && syncTotal > 0) { prog.style.display = ""; }
          if (txt && syncTotal > 0) { txt.textContent = "Matching 0 of " + syncTotal + "\u2026"; }
          if (bar) { bar.style.width = "0%"; }

          var attempts = 0, maxAttempts = Math.max(12, syncTotal * 2);
          function poll() {
            attempts++;
            loadFromAPI(node);
            // Count how many are still "matching"
            var stillMatching = state.libArtists.filter(function(a) { return a.status === "matching"; }).length;
            var done = syncTotal > 0 ? Math.max(0, syncTotal - stillMatching) : 0;
            var pct = syncTotal > 0 ? Math.min(100, Math.round(done / syncTotal * 100)) : 0;
            if (bar) { bar.style.width = pct + "%"; }
            if (txt && syncTotal > 0) { txt.textContent = done < syncTotal ? "Matching " + done + " of " + syncTotal + "\u2026" : "Matched " + syncTotal + " artists"; }
            var finished = stillMatching === 0 && attempts > 1;
            if (!finished && attempts < maxAttempts) {
              setTimeout(poll, 1500);
            } else {
              if (bar) { bar.style.width = "100%"; }
              if (txt && syncTotal > 0) { txt.textContent = "Matched " + syncTotal + " artists"; }
              setTimeout(function() {
                if (prog) { prog.style.display = "none"; }
                if (syncBtn) { syncBtn.disabled = false; syncBtn.innerHTML = IC.sync + " Match identities"; }
              }, 1200);
            }
          }
          setTimeout(poll, 1500);
        }).catch(function() {
          var prog = document.querySelector("#libMatchProgress");
          if (prog) { prog.style.display = "none"; }
          if (syncBtn) { syncBtn.disabled = false; syncBtn.innerHTML = IC.sync + " Match identities"; }
        });
      };

      var u = $("#libUpload", node);
      if (u) u.onchange = function() {
        var f = u.files && u.files[0]; if (!f) return;
        var r = new FileReader();
        r.onload = function() {
          var content = decodeFileContent(r.result);
          var parsed = parseFileWithCounts(f.name, content);
          if (!parsed || !parsed.artists.length) { BR.toast("No artists found", "Could not parse any artists from this file", "err"); u.value = ""; return; }
          showImportModal(parsed, node, f.name);
          u.value = "";
        };
        r.readAsArrayBuffer(f);
      };

      loadFromAPI(node).then(() => { if (node.isConnected) focusRequestedMatch(node); });

      // Shazam import handler
      var su = $("#libShazamUpload", node);
      if (su) su.onchange = function() {
        var f = su.files && su.files[0]; if (!f) return;
        var r = new FileReader();
        r.onload = function() {
          var parsed = parseShazamCSV(f.name, r.result);
          if (!parsed || !parsed.artists.length) { BR.toast("No artists found", "Could not parse Shazam export. Expected CSV with artist column.", "err"); su.value = ""; return; }
          showImportModal(parsed, node, f.name);
          su.value = "";
        };
        r.readAsText(f);
      };

    }
  };


  function renderDemoLibrary() {
    return '<div class="wrap demo-library lib-collection" id="library">' +
      '<div class="page-head"><div><p class="eyebrow">Your radar</p><h1>The <i>library</i></h1>' +
        '<p>Follow artists and labels to keep track of their releases.</p></div></div>' +
      '<div class="demo-library-search"><div class="search"><span aria-hidden="true">' + IC.search + '</span>' +
        '<input class="input" id="libSearch" aria-label="Search artists and labels" placeholder="Search artists and labels" value="' + esc(state._libQ || "") + '" autocomplete="off" />' +
        '<kbd aria-hidden="true">/</kbd></div>' +
        '<button type="button" class="btn btn-sm btn-ghost" id="libDemoClear" hidden>Clear search</button></div>' +
      '<button type="button" class="btn btn-sm" id="libTracklistImport">Import tracklist</button>' +
      '<p class="demo-library-status" id="libDemoStatus" role="status">Loading library…</p>' +
      '<div id="libDemoContent"></div></div>';
  }

  function demoAction(action, kind, id) {
    return ' data-demo-action="' + action + '" data-kind="' + kind + '" data-id="' + esc(id) + '"';
  }

  function demoLibraryColumn(items, kind, filtered) {
    var title = kind === "artist" ? "Artists" : "Labels";
    var empty = (filtered ? "No followed " + title.toLowerCase() + " match" : "No " + title.toLowerCase() + " followed");
    return '<section><div class="lib-col-head"><div class="lib-col-title"><h2 data-lib-heading="' + kind + '" tabindex="-1">' + title + '</h2>' +
      '<span class="ct" id="' + (kind === "artist" ? "libArtCt" : "libLblCt") + '">' + items.length + '</span></div></div>' +
      '<div class="lib-list" data-kind="' + kind + '">' + (items.length ? items.map(function(item) {
        return '<div class="lib-row-wrap"><div class="lib-row demo-library-row" data-id="' + esc(item.id) + '">' +
          profileArt(item) + '<h3 class="lib-profile-title" aria-label="' + esc(item.name) + '"><button type="button" class="lib-name demo-library-open"' + demoAction("open", kind, item.id) + '>' +
            esc(item.name) + '</button></h3><div class="lib-profile-actions">' +
          '<a class="lib-disc-btn lib-history-link" aria-label="' + esc(item.name + ' release history') + '" href="' + esc(BR.entityHistory.href({ kind, id: item.id, name: item.name })) + '">History</a>' +
          '<button type="button" class="btn btn-sm btn-ghost" aria-label="Remove ' + esc(item.name) + '"' +
            demoAction("remove", kind, item.id) + '>Remove</button></div></div>' + shelfBody() + '</div>';
      }).join("") : '<div class="lib-empty-state"><p class="lib-empty-title">' + empty + '</p></div>') +
      '</div></section>';
  }

  function initDemoLibrary(node) {
    var input = $("#libSearch", node), clear = $("#libDemoClear", node);
    var tracklistImport = $("#libTracklistImport", node);
    if (tracklistImport) tracklistImport.onclick = function() { window.BRTracklist?.open(tracklistImport, start); };
    var content = $("#libDemoContent", node), status = $("#libDemoStatus", node);
    var catalogue = window.BRDemo.catalogue;
    var available = [], request = 0, busy = false, loaded = false;

    async function readLibrary() {
      var results = await Promise.all([window.API.getArtists(), window.API.getLabels()]);
      if (!Array.isArray(results[0]?.artists) || !Array.isArray(results[1]?.labels)) throw new Error('Invalid library response');
      state.libArtists = results[0].artists;
      state.libLabels = results[1].labels;
      loaded = true;
      BR.renderRail();
    }

    async function update() {
      var searchId = ++request;
      var query = input.value.trim();
      state._libQ = input.value;
      clear.hidden = !input.value;
      available = [];
      try {
        var matches = query ? await Promise.all([window.API.searchArtists(query), window.API.searchLabels(query)]) : null;
        if (searchId !== request || !node.isConnected) return;
        var columns = ["artist", "label"].map(function(kind, index) {
          var followed = listFor(kind);
          var entries = matches ? matches[index].results : catalogue[kind + "s"];
          var extras = entries.filter(function(row) { return !followed.some(function(item) { return item.id === row.id; }); });
          if (!matches) {
            var hint = extras.find(function(item) { return item.name === catalogue.hints[kind]; });
            extras = hint ? [hint] : extras.slice(0, 1);
          }
          extras.forEach(function(row) { available.push({ kind: kind, item: row }); });
          return matches ? followed.filter(function(item) { return entries.some(function(row) { return row.id === item.id; }); }) : followed;
        });
        var followedHTML = (!query || columns[0].length || columns[1].length)
          ? shelfNav() + '<div class="lib-collection-sections">' + demoLibraryColumn(columns[0], "artist", !!query) + demoLibraryColumn(columns[1], "label", !!query) + '</div>' : '';
        content.innerHTML = (available.length ? '<section class="demo-library-suggestions"><h2>' +
          (query ? 'Available to add' : 'Suggested follows') + '</h2><div class="demo-library-suggestion-list">' +
          available.map(function(entry) {
            var item = entry.item;
            return '<button type="button" class="btn btn-sm"' + demoAction("add", entry.kind, item.id) +
              ' aria-label="Add ' + esc(item.name) + ' (' + entry.kind + ')">' + IC.plus +
              '<span>' + esc(item.name) + '</span><small>' + (entry.kind === "artist" ? 'Artist' : 'Label') + '</small></button>';
          }).join("") + '</div></section>' : '') + followedHTML;
        status.textContent = query && !available.length && !followedHTML ? 'No matches. Try a different name or clear the search.' : '';
        BR.organise?.paintDemo(node);
        bindShelfNav(node);
        bindShelves(node);
      } catch (_) {
        if (searchId !== request || !node.isConnected) return;
        content.innerHTML = '';
        status.textContent = 'Couldn’t search the catalogue. Try again.';
      }
    }

    async function start() {
      try {
        await readLibrary();
        await update();
      } catch (_) {
        status.textContent = 'Couldn’t load the library.';
        content.innerHTML = '<button type="button" class="btn btn-sm" data-demo-action="retry">Try again</button>';
      }
    }

    BR.organise?.mount(node);
    input.oninput = function() { if (loaded) update(); };
    clear.onclick = function() { input.value = ''; input.focus(); input.oninput(); };
    content.onclick = async function(e) {
      var button = e.target.closest('[data-demo-action]');
      if (!button || busy) return;
      var action = button.dataset.demoAction, kind = button.dataset.kind, id = button.dataset.id;
      if (action === "retry") { button.disabled = true; await start(); return; }
      if (kind !== "artist" && kind !== "label") return;
      var artist = kind === "artist";
      var saved = listFor(kind).find(function(item) { return item.id === id; });
      if (action === "open" && saved) {
        state._artist = artist ? saved : Object.assign({ libraryKind: "label" }, saved);
        state._artistId = saved.id;
        BR.goTo("artist");
        return;
      }
      var adding = action === "add";
      var entry = adding && available.find(function(item) { return item.kind === kind && item.item.id === id; });
      var item = adding ? entry && entry.item : action === "remove" && saved;
      if (!item) return;
      var queryBefore = input.value;
      busy = button.disabled = true;
      try {
        var result = adding
          ? await (artist ? window.API.ingestArtists([item.name]) : window.API.ingestLabels([item.name]))
          : await (artist ? window.API.deleteArtists([id]) : window.API.deleteLabels([id]));
        if (!result?.ok || (adding && !result.added)) throw new Error('Unconfirmed library change');
        await readLibrary();
        if (listFor(kind).some(function(row) { return row.id === id; }) !== adding) throw new Error('Library change not found');
        if (!adding) BR.organise?.forget(node, kind, id);
        if (node.isConnected) {
          if (adding && input.value === queryBefore) input.value = '';
          if (document.activeElement === button || document.activeElement === document.body) input.focus();
          await update();
        }
        BR.toast(adding ? (artist ? 'Artist added' : 'Label added') : 'Removed', item.name, 'ok');
      } catch (_) {
        BR.toast(adding ? 'Couldn’t add ' + item.name : 'Couldn’t remove ' + item.name,
          adding ? 'Choose a name from the catalogue and try again.' : 'Try again.', 'err');
      } finally {
        busy = button.disabled = false;
      }
    };
    start();
  }

  // Detect UTF-16 BOM and decode accordingly — Rekordbox exports UTF-16 LE
  function decodeFileContent(arrayBuffer) {
    var bytes = new Uint8Array(arrayBuffer);
    var enc = "utf-8";
    if (bytes[0] === 0xFF && bytes[1] === 0xFE) enc = "utf-16le";
    else if (bytes[0] === 0xFE && bytes[1] === 0xFF) enc = "utf-16be";
    return new TextDecoder(enc).decode(arrayBuffer);
  }

  // Parse a tab-separated line, stripping the BOM character if present on the first field
  function parseTSVLine(line) {
    return line.split("\t").map(function(c) { return c.replace(/^﻿/, "").trim(); });
  }

  function parseCSVLine(line) {
    var cols = [], current = "", inQuote = false;
    for (var i = 0; i < line.length; i++) {
      var c = line[i];
      if (inQuote) {
        if (c === '"') { if (line[i+1] === '"') { current += '"'; i++; } else inQuote = false; }
        else current += c;
      } else {
        if (c === '"') inQuote = true;
        else if (c === ',') { cols.push(current); current = ""; }
        else current += c;
      }
    }
    cols.push(current);
    return cols;
  }

  function parseShazamCSV(name, content) {
    var lines = content.split(/\r?\n/);
    if (!lines.length) return null;
    var headers = parseCSVLine(lines[0]);
    var artistIdx = -1, titleIdx = -1;
    for (var i = 0; i < headers.length; i++) {
      var h = headers[i].toLowerCase().replace(/[^a-z]/g, "");
      if (h === "artist" || h === "artistname") artistIdx = i;
      if (h === "title" || h === "track" || h === "trackname" || h === "name" || h === "song" || h === "songtitle") titleIdx = i;
    }
    if (artistIdx < 0) {
      var counts = {};
      for (var i = 0; i < lines.length; i++) {
        var a = lines[i].trim();
        if (!a) continue;
        var lc = a.toLowerCase();
        if (!counts[lc]) counts[lc] = { name: a, count: 0 };
        counts[lc].count++;
      }
      return { artists: Object.values(counts).sort(function(a, b) { return b.count - a.count; }), totalTracks: lines.length };
    }
    var counts = {};
    for (var i = 1; i < lines.length; i++) {
      var cols = parseCSVLine(lines[i]);
      if (!cols.length) continue;
      var a = (artistIdx < cols.length) ? cols[artistIdx].trim() : "";
      if (!a) continue;
      var lc = a.toLowerCase();
      if (!counts[lc]) counts[lc] = { name: a, count: 0 };
      counts[lc].count++;
    }
    return { artists: Object.values(counts).sort(function(a, b) { return b.count - a.count; }), totalTracks: lines.length - 1 };
  }

  function parseFile(name, content) {
    var ext = name.split(".").pop().toLowerCase(), artists = [];
    if (ext === "xml") { var m; var re = /<TRACK[^>]*>([\s\S]*?)<\/TRACK>/gi; while ((m = re.exec(content)) !== null) { var am = /Artist=["']([^"']*)["']/i.exec(m[1]); if (am) artists.push(am[1].trim()); } }
    else if (ext === "m3u" || ext === "m3u8") { var lines = content.split(/\r?\n/); for (var i = 0; i < lines.length; i++) { var line = lines[i].trim(); if (line.startsWith("#EXTINF:")) { var c = line.indexOf(","); if (c >= 0) { var info = line.slice(c+1).trim(); var d = info.indexOf(" - "); if (d >= 0) artists.push(info.slice(0, d).trim()); } } } }
    else {
      var lines = content.split(/\r?\n/);
      var firstLine = lines[0] || "";
      if (firstLine.indexOf("\t") >= 0) {
        var headers = parseTSVLine(firstLine).map(function(h) { return h.toLowerCase(); });
        var artistCol = -1;
        for (var i = 0; i < headers.length; i++) { if (headers[i] === "artist") { artistCol = i; break; } }
        for (var i = 1; i < lines.length; i++) {
          var line = lines[i]; if (!line.trim()) continue;
          var cols = parseTSVLine(line);
          var artist = artistCol >= 0 && artistCol < cols.length ? cols[artistCol] : "";
          if (artist) artists.push(artist);
        }
      } else {
        for (var i = 0; i < lines.length; i++) {
          var line = lines[i].trim(); if (!line || line.startsWith("#")) continue;
          var d = line.indexOf(" - ");
          artists.push(d >= 0 ? line.slice(0, d).trim() : line);
        }
      }
    }
    var seen = {}, uniq = [];
    for (var i = 0; i < artists.length; i++) { var a = artists[i]; if (a && !seen[a.toLowerCase()]) { seen[a.toLowerCase()] = true; uniq.push(a); } }
    return uniq;
  }


  function parseFileWithCounts(name, content) {
    var ext = name.split(".").pop().toLowerCase(), tracks = [];
    if (ext === "xml") { var m; var re = /<TRACK[^>]*>([\s\S]*?)<\/TRACK>/gi; while ((m = re.exec(content)) !== null) { var am = /Artist=["']([^"']*)["']/i.exec(m[1]); var tn = /Name=["']([^"']*)["']/i.exec(m[1]); if (am) tracks.push({ artist: am[1].trim(), title: (tn ? tn[1].trim() : "") }); } }
    else if (ext === "m3u" || ext === "m3u8") { var lines = content.split(/\r?\n/); for (var i = 0; i < lines.length; i++) { var line = lines[i].trim(); if (line.startsWith("#EXTINF:")) { var c = line.indexOf(","); if (c >= 0) { var info = line.slice(c+1).trim(); var d = info.indexOf(" - "); if (d >= 0) tracks.push({ artist: info.slice(0, d).trim(), title: info.slice(d+3).trim() }); else tracks.push({ artist: info, title: "" }); } } } }
    else {
      // Detect tab-separated format (Rekordbox .txt exports)
      var lines = content.split(/\r?\n/);
      var firstLine = lines[0] || "";
      if (firstLine.indexOf("\t") >= 0) {
        // TSV — find Artist and Track Title columns from header row
        var headers = parseTSVLine(firstLine).map(function(h) { return h.toLowerCase(); });
        var artistCol = -1, titleCol = -1;
        for (var i = 0; i < headers.length; i++) {
          if (headers[i] === "artist") artistCol = i;
          if (headers[i] === "track title" || headers[i] === "title" || headers[i] === "name") titleCol = i;
        }
        for (var i = 1; i < lines.length; i++) {
          var line = lines[i]; if (!line.trim()) continue;
          var cols = parseTSVLine(line);
          var artist = artistCol >= 0 && artistCol < cols.length ? cols[artistCol] : "";
          var title  = titleCol  >= 0 && titleCol  < cols.length ? cols[titleCol]  : "";
          if (artist) tracks.push({ artist: artist, title: title });
        }
      } else {
        // Plain text — one entry per line or "Artist - Title" format
        for (var i = 0; i < lines.length; i++) {
          var line = lines[i].trim(); if (!line || line.startsWith("#")) continue;
          var d = line.indexOf(" - ");
          if (d >= 0) tracks.push({ artist: line.slice(0, d).trim(), title: line.slice(d+3).trim() });
          else tracks.push({ artist: line, title: "" });
        }
      }
    }
    var counts = {};
    for (var i = 0; i < tracks.length; i++) {
      var a = tracks[i].artist; if (!a) continue;
      var lc = a.toLowerCase();
      if (!counts[lc]) counts[lc] = { name: a, count: 0 };
      counts[lc].count++;
    }
    var artists = Object.values(counts).sort(function(a, b) { return b.count - a.count; });
    return { artists: artists, totalTracks: tracks.length };
  }


  async function ingestWithUpdate(names, node) {
    var existing = new Set(state.libArtists.map(function(a) { return normName(a.name); }));
    var seen = new Set();
    names = names.filter(function(n) {
      var key = normName(n);
      if (!key || existing.has(key) || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (!names.length) {
      BR.toast("Nothing new", "No new artists to import.", "warn");
      return true;
    }

    var result = await saveLibraryNames("artist", names);
    if (confirmedIngest(result) && result.added > 0) window.API.syncArtists().catch(function() {});
    await loadFromAPI(node);
    if (!confirmedIngest(result)) {
      BR.toast("Couldn’t confirm import", "Check your library and try again.", "err");
      return false;
    }
    if (!result.added) BR.toast("Nothing new", "No new artists were added.", "warn");
    else BR.toast("Imported", result.added + (result.added === 1 ? " artist added" : " artists added"), "ok");
    return true;
  }

  async function saveLibraryNames(kind, names) {
    try {
      return await (kind === "artist" ? window.API.ingestArtists(names) : window.API.ingestLabels(names));
    } catch (_) {
      return null;
    }
  }

  function confirmedIngest(result) {
    return result?.ok === true && !result.error && Number.isInteger(result.added) && result.added >= 0;
  }

  function loadFromAPI(node) {
    const user = state.user?.id, api = window.API;
    return Promise.all([
      api.getArtists().catch(function() { return {}; }),
      api.getLabels().catch(function() { return {}; })
    ]).then(function(res) {
      if (state.user?.id !== user || window.API !== api) return;
      var artistsLoaded = Array.isArray(res[0]?.artists);
      var labelsLoaded = Array.isArray(res[1]?.labels);
      if (artistsLoaded) state.libArtists = res[0].artists.map(mapArtist);
      if (labelsLoaded) state.libLabels = res[1].labels.map(mapLabel);
      state._libLoaded = artistsLoaded && labelsLoaded; BR.persist(); reRender(node); BR.renderRail();
      return { artistsLoaded: artistsLoaded, labelsLoaded: labelsLoaded };
    }).catch(function(){});
  }

  function reRender(node) {
    if (!node.isConnected) return;
    var scope = node;
    var al = scope.querySelector('.lib-list[data-kind="artist"]');
    if (al) al.outerHTML = colHTML(state.libArtists, "artist");
    var ll = scope.querySelector('.lib-list[data-kind="label"]');
    if (ll) ll.outerHTML = colHTML(state.libLabels, "label");
    bindRows(scope); filterLists(scope); bindShelves(scope);
    updateLibrarySummary();
    updateInlineAddButtons(scope);
  }

  function updateLibrarySummary() {
    var matchedCount = state.libArtists.filter(function(a) { return (a.status || a.matchStatus) === "matched"; }).length;
    var needsCt = state.libArtists.concat(state.libLabels).filter(needsAttention).length;
    var tot = document.querySelector("#libCount"); if (tot) tot.textContent = state.libArtists.length;
    var term = document.querySelector("#libArtistTerm"); if (term) term.textContent = (state.libArtists.length === 1 ? 'artist' : 'artists') + ' followed';
    var matched = document.querySelector("#libMatchedCount"); if (matched) matched.textContent = matchedCount + " matched";
    var labels = document.querySelector("#libLabelSummary"); if (labels) labels.textContent = state.libLabels.length + (state.libLabels.length === 1 ? " label" : " labels");
    var needs = document.querySelector("#libNeedsCt"); if (needs) needs.textContent = needsCt;
    var sort = document.querySelector("#libSortArt"); if (sort) sort.textContent = state._libSort === "za" ? "Z\u2192A" : "A\u2192Z";
  }

  function filterLists(node) {
    var organise = BR.organise?.prepare(node);
    var q = (state._libQ || "").toLowerCase();
    if (BR.follow.urlLike(q.trim())) q = "";
    var attentionOnly = !!state._libNeedsAttention;
    $$(".lib-row", node).forEach(function(r) {
      var n = [r.dataset.name, r.dataset.matchedName].filter(Boolean).join(' ');
      var matchesText = !q || n.toLowerCase().indexOf(q) >= 0;
      var matchesAttention = !attentionOnly || r.dataset.status !== "matched";
      r.closest(".lib-row-wrap").style.display = (matchesText && matchesAttention && (!organise || organise.matches(r))) ? "" : "none";
    });
    var filtered = q || attentionOnly || organise?.filtered();
    var artCt = document.querySelector("#libArtCt"); if (artCt) { var v = 0; $$(".lib-list[data-kind='artist'] .lib-row-wrap", node).forEach(function(w) { if (w.style.display !== "none") v++; }); artCt.textContent = (filtered ? v + "/" : "") + state.libArtists.length; }
    var lblCt = document.querySelector("#libLblCt"); if (lblCt) { var lv = 0; $$(".lib-list[data-kind='label'] .lib-row-wrap", node).forEach(function(w) { if (w.style.display !== "none") lv++; }); lblCt.textContent = (filtered ? lv + "/" : "") + state.libLabels.length; }
    organise?.finish();
    $$('.lib-list', node).forEach(list => {
      const empty = list.querySelector('.lib-filter-empty');
      if (empty) empty.hidden = !(q || attentionOnly) || Array.from(list.querySelectorAll('.lib-row-wrap')).some(wrap => wrap.style.display !== 'none') || !!list.querySelector('.org-empty:not([hidden])');
    });
    updateLibrarySummary();
  }

  function listFor(k) { return k === "artist" ? state.libArtists : state.libLabels; }

  function focusRequestedMatch(node) {
    var req = state._matchFocus;
    if (!req || !req.id) return;
    state._matchFocus = null;
    BR.organise?.clearFilters(node);
    state._libQ = "";
    var search = node.querySelector("#libSearch");
    if (search) search.value = "";
    filterLists(node);
    setTimeout(function() {
      var rows = $$(".lib-row", node);
      var row = rows.find(function(r) {
        var key = r.dataset.key || "";
        return String(r.dataset.id || "") === String(req.id) && key.indexOf(req.kind + ":") === 0;
      });
      if (!row) return;
      row.scrollIntoView({ behavior: BR.prefersReduced && BR.prefersReduced() ? "auto" : "smooth", block: "center" });
      var item = req.kind === "artist"
        ? state.libArtists.find(function(a) { return String(a.id) === String(req.id); })
        : state.libLabels.find(function(l) { return String(l.id) === String(req.id); });
      var chip = row.querySelector(".chip.warn");
      if (!req.edit && req.kind === "artist" && item && item.candidates && item.candidates.length && chip) {
        chip.click();
        return;
      }
      var edit = row.querySelector(".lib-edit-btn");
      if (edit) edit.click();
    }, 80);
  }

  function updateInlineAddButtons(node) {
    var input = node.querySelector('#libSearch');
    if (!input) return;
    var value = input.value.trim(), isLink = BR.follow.urlLike(value);
    node.querySelector('#libInlineAdd').hidden = !value || isLink;
    node.querySelector('#libLookupLink').hidden = !isLink;
    ['#libAddArtistFromSearch', '#libAddLabelFromSearch'].forEach(function(id) {
      node.querySelector(id).hidden = !value || isLink;
    });
  } 

  function showImportModal(parsed, node, fileName) {
    var threshold = 1;
    var importing = false;
    function renderModal() {
      var filtered = parsed.artists.filter(function(a) { return a.count >= threshold; });
      var html = '<div class="import-modal">' +
        '<div class="import-modal-head"><p class="eyebrow">Import Preview</p><h2>' + esc(fileName || "File") + '</h2>' +
        '<button class="sheet-close" id="importClose" style="position:static;float:right">' + IC.x + '</button></div>' +
        '<div class="import-summary">' +
          '<div class="import-stat"><span class="count">' + parsed.totalTracks + '</span> tracks</div>' +
          '<div class="import-stat"><span class="count">' + parsed.artists.length + '</span> unique artists</div>' +
          '<div class="import-stat"><span class="count" id="importSelCount">' + filtered.length + '</span> will be imported</div>' +
        '</div>' +
        '<div class="import-threshold">' +
          '<p style="font-size:12px;color:var(--text-2);margin-bottom:8px">Min tracks per artist:</p>' +
          '<div class="pills">' +
            [1,2,3,5].map(function(t) {
              return '<span class="pill' + (threshold === t ? ' active' : '') + '" data-t="' + t + '">' + t + '+</span>';
            }).join("") +
          '</div>' +
        '</div>' +
        '<div class="import-artist-list" style="max-height:300px;overflow-y:auto;margin:16px 0;font-size:12px;font-family:var(--mono);color:var(--text-2)">' +
          filtered.map(function(a) { return '<div style="display:flex;justify-content:space-between;padding:4px 0;border-bottom:1px solid var(--line)"><span>' + esc(a.name) + '</span><span style="color:var(--text-4)">' + a.count + ' tracks</span></div>'; }).join("") +
        '</div>' +
        '<div class="import-actions" style="display:flex;gap:8px">' +
          '<button class="btn btn-primary" id="importConfirm" style="flex:1">Import ' + filtered.length + ' artists</button>' +
          '<button class="btn btn-ghost" id="importCancel">Cancel</button>' +
        '</div>' +
      '</div>';
      return html;
    }
    BR.openSheet(renderModal());
    document.getElementById("scrim").onclick = BR.closeSheet;
    document.getElementById("importClose").onclick = BR.closeSheet;
    document.getElementById("importCancel").onclick = BR.closeSheet;
    var pills = document.querySelectorAll("#sheet .pill[data-t]");
    pills.forEach(function(p) {
      p.onclick = function() {
        if (importing) return;
        threshold = parseInt(p.dataset.t);
        pills.forEach(function(x) { x.classList.toggle("active", parseInt(x.dataset.t) === threshold); });
        var filtered = parsed.artists.filter(function(a) { return a.count >= threshold; });
        var cnt = document.getElementById("importSelCount");
        if (cnt) cnt.textContent = filtered.length;
        var btn = document.getElementById("importConfirm");
        if (btn) btn.textContent = "Import " + filtered.length + " artists";
        var list = document.querySelector(".import-artist-list");
        if (list) {
          list.innerHTML = filtered.map(function(a) { return '<div style="display:flex;justify-content:space-between;padding:4px 0;border-bottom:1px solid var(--line)"><span>' + esc(a.name) + '</span><span style="color:var(--text-4)">' + a.count + ' tracks</span></div>'; }).join("");
        }
      };
    });
    document.getElementById("importConfirm").onclick = async function() {
      var btn = this;
      if (importing) return;
      importing = btn.disabled = true; btn.textContent = "Importing\u2026";
      var filtered = parsed.artists.filter(function(a) { return a.count >= threshold; });
      var names = filtered.map(function(a) { return a.name; });
      var done = await ingestWithUpdate(names, node);
      importing = false;
      if (!btn.isConnected) return;
      if (done) BR.closeSheet();
      else {
        btn.disabled = false;
        btn.textContent = "Import " + names.length + " artists";
      }
    };
  }

  function setProfileOpen(row, open) {
    const detail = row.closest('.lib-row-wrap').querySelector('.lib-detail');
    if (!detail) return;
    detail.style.display = open ? '' : 'none';
    row.classList.toggle('expanded', open);
    row.querySelector('.lib-name').setAttribute('aria-expanded', String(open));
    if (open) detail.querySelectorAll('.detail-inp, .detail-save').forEach(el => { el.style.display = ''; });
  }

  function bindRows(node) {
    $$(".lib-row", node).forEach(function(row) {
      row.onclick = function(e) {
        if (e.target.closest('input, button:not(.lib-name), a')) return;

        // Checkbox click — toggle selection
        if (e.target.closest(".lib-check")) {
          var key = row.dataset.key;
          if (state.selected.has(key)) { state.selected.delete(key); }
          else { state.selected.add(key); }
          refreshSel(node);
          node._libRangeAnchor = key;
          return;
        }

        var wrap = row.closest(".lib-row-wrap");
        var det = wrap.querySelector(".lib-detail");

        // Shift-click: multi-select
        if (e.shiftKey && node._libRangeAnchor) {
          var all = $$(".lib-row", node).filter(function(r) { return r.closest(".lib-row-wrap").style.display !== "none"; });
          var cur = all.indexOf(row);
          var anchor = all.findIndex(function(r) { return r.dataset.key === node._libRangeAnchor; });
          if (anchor !== -1 && cur !== -1) {
            var a = Math.min(anchor, cur), b = Math.max(anchor, cur);
            for (var i = a; i <= b; i++) { state.selected.add(all[i].dataset.key); }
            refreshSel(node);
            return;
          }
        }

        // Normal click: toggle the profile editor, closing any other editor.
        if (det) {
          var wasOpen = det.style.display !== "none";
          $$(".lib-row.expanded", node).forEach(function(r) {
            if (r !== row) setProfileOpen(r, false);
          });
          setProfileOpen(row, !wasOpen);
        }

        // Track last clicked for range select
        node._libRangeAnchor = row.dataset.key;
      };

      // Ambiguous chip click → resolve dialog
      var chip = row.querySelector(".chip.warn:not(.lib-sync-issue)");
      if (chip && row.dataset.key.startsWith('artist:')) chip.onclick = function(e) {
        e.stopPropagation();
        var artist = state.libArtists.find(function(a) { return a.id === row.dataset.id; });
        if (!artist || !artist.candidates || !artist.candidates.length) return;
        showResolveDialog(artist, node);
      };



      // Edit button → accordion-expand and focus first input
      var editBtn = row.querySelector(".lib-edit-btn");
      row.querySelector('.lib-sync-issue')?.addEventListener('click', function(e) {
        e.stopPropagation();
        editBtn?.click();
      });
      if (editBtn) editBtn.onclick = function(e) {
        e.stopPropagation();
        var wrap = row.closest(".lib-row-wrap");
        var det = wrap && wrap.querySelector(".lib-detail");
        if (!det) return;
        $$(".lib-row.expanded", node).forEach(function(r) {
          if (r !== row) setProfileOpen(r, false);
        });
        setProfileOpen(row, true);
        var inps = det.querySelectorAll(".detail-inp");
        var firstInp = row.querySelector('.lib-sync-issue') ? det.querySelector('[data-key=musicbrainz]') : inps[0];
        if (firstInp) firstInp.focus();
      };

    
      // Delete button -> delete this artist
      var delBtn = row.querySelector(".lib-del-btn");
      if (delBtn) delBtn.onclick = function(e) {
        e.stopPropagation();
        var id = delBtn.dataset.id;
        if (!id) return;
        var key = row.dataset.key || "";
        var isLabel = key.indexOf("label:") === 0;
        var item = isLabel ? state.libLabels.find(function(l) { return l.id === id; }) : state.libArtists.find(function(a) { return a.id === id; });
        var name = item ? item.name : "this item";
        if (!confirm("Delete " + name + "? ")) return;
        (isLabel ? window.API.deleteLabels([id]) : window.API.deleteArtists([id])).then(function(result) {
          if (!result?.ok || result.error) throw new Error("Remove failed");
          state.selected.delete(key);
          if (isLabel) state.libLabels = state.libLabels.filter(function(l) { return l.id !== id; });
          else state.libArtists = state.libArtists.filter(function(a) { return a.id !== id; });
          reRender(node); BR.persist();
          BR.toast("Deleted", name, "ok");
        }).catch(function() { BR.toast("Error", "Could not delete", "err"); });
      };
      var wrap = row.closest(".lib-row-wrap");
      var det = wrap.querySelector(".lib-detail");
      if (!det) return;
      // The inputs are already visible. Leave provider navigation to the browser.
      det.querySelectorAll('a[href]').forEach(function(link) {
        if (!['https:', 'http:'].includes(link.protocol)) link.removeAttribute('href');
        else link.rel = 'noopener noreferrer';
      });
      var save = det.querySelector(".detail-save");
      if (row.dataset.key.startsWith('label:')) {
        save.onclick = async function() {
          const inputs = [...det.querySelectorAll('.detail-inp')];
          const changes = {};
          const error = det.querySelector('[role=alert]');
          error.textContent = '';
          for (const input of inputs) {
            if (input.value.trim() !== input.defaultValue) changes[input.dataset.key] = input.value.trim();
          }
          if (!Object.keys(changes).length) { error.textContent = 'Enter or change a label URL first.'; return; }
          save.disabled = true;
          inputs.forEach(input => input.readOnly = true);
          try {
            const result = await window.API.updateLabel(row.dataset.id, changes);
            if (result?.status === 400) { error.textContent = 'Use an HTTPS link to a MusicBrainz or Discogs label profile, or a Bandcamp homepage.'; return; }
            if (!result?.ok || result.error) throw new Error();
            state.selected.delete(row.dataset.key);
            state._libLoaded = false;
            if (!node.isConnected) return;
            const refreshed = await loadFromAPI(node);
            updateBulk();
            if (!refreshed?.labelsLoaded) { BR.toast('Links saved', 'Reload the library to see them.', 'ok'); return; }
            const updated = $$('.lib-list[data-kind=label] .lib-row', node).find(r => r.dataset.id === row.dataset.id);
            if (updated && updated.closest('.lib-row-wrap').style.display !== 'none') updated.click();
            BR.toast('Label links saved', '', 'ok');
          } catch {
            error.textContent = 'Couldn’t confirm the save. Check the links and try again.';
          } finally {
            save.disabled = false;
            inputs.forEach(input => input.readOnly = false);
          }
        };
        return;
      }
      if (save) save.onclick = function(e) {
        e.stopPropagation();
        var id = save.dataset.id;
        var links = {};
        var error = det.querySelector('[role=alert]');
        error.textContent = '';
        det.querySelectorAll(".detail-inp").forEach(function(inp) {
          if (inp.dataset.key !== 'name' && inp.value.trim() !== inp.defaultValue) links[inp.dataset.key] = inp.value.trim();
        });
        var nameInp = det.querySelector(".detail-inp[data-key=name]"); var newName = nameInp ? nameInp.value.trim() : "";
        var payload = { matchedLinks: links }; if (newName && newName !== nameInp.defaultValue) payload.name = newName;
        if (!Object.keys(links).length && !payload.name) { error.textContent = 'Enter or change an artist name or profile URL first.'; return; }
        save.disabled = true;
        window.API.updateArtist(id, payload).then(function(result) {
          if (!result?.ok || result.error) { error.textContent = result?.error || 'Check the artist name and links, then try again.'; return; }
          BR.toast("Saved", "The next release check will use your changes. Existing releases are kept.", "ok");
          return loadFromAPI(node);
        }).catch(function() {
          BR.toast("Couldn’t confirm your changes", "Check the artist name and links, then try again.", "err");
        }).finally(function() { save.disabled = false; });
      };

      // Apple Music search toggle
      var amToggle = det.querySelector(".lib-am-toggle");
      if (amToggle) amToggle.onclick = function(e) {
        e.stopPropagation();
        var resultsDiv = det.querySelector(".lib-am-results");
        var chevSpan = amToggle.querySelector(".lib-am-chev");
        if (!resultsDiv || !chevSpan) return;
        var isOpen = resultsDiv.style.display !== "none";
        if (isOpen) {
          resultsDiv.style.display = "none";
          chevSpan.innerHTML = IC.chevD;
          return;
        }
        resultsDiv.style.display = "";
        chevSpan.innerHTML = IC.chevR;
        if (resultsDiv.dataset.loaded) return;
        resultsDiv.innerHTML = '<div style="padding:8px;color:var(--text-4);font-size:12px">Searching…</div>';
        var name = amToggle.dataset.name || "";
        window.API.searchArtists(name).then(function(res) {
          var artists = res.results || [];
          resultsDiv.dataset.loaded = "1";
          if (!artists.length) {
            resultsDiv.innerHTML = '<div style="padding:8px;color:var(--text-4);font-size:12px">No matches found</div>';
            return;
          }
          resultsDiv.innerHTML = artists.map(function(a) {
            return '<div class="lib-am-match" data-url="' + esc(a.url || "") + '" data-name="' + esc(a.name || "") + '">' +
              '<span class="lib-am-art"' + (a.artworkUrl ? ' style="background-image:url(' + esc(a.artworkUrl) + ')"' : '') + '></span>' +
              '<div class="lib-am-meta">' +
                '<div class="lib-am-name">' + esc(a.name) + '</div>' +
                '<div class="lib-am-genre">' + esc(a.genre || "Unknown genre") + '</div>' +
              '</div>' +
            '</div>';
          }).join("");
          // Click handler for each match
          resultsDiv.querySelectorAll(".lib-am-match").forEach(function(match) {
            match.onclick = function() {
              var url = match.dataset.url;
              var newName = match.dataset.name;
              var appleInp = det.querySelector('.detail-inp[data-key="apple_music"]');
              if (appleInp) appleInp.value = url;
              var nameInp = det.querySelector('.detail-inp[data-key="name"]');
              if (nameInp && newName) nameInp.value = newName;
              // Auto-save
              var saveBtn = det.querySelector(".detail-save");
              if (saveBtn) saveBtn.click();
            };
          });
        }).catch(function() {
          resultsDiv.innerHTML = '<div style="padding:8px;color:var(--err);font-size:12px">Search failed</div>';
        });
      };
    });
  }

  function refreshSel(node) { $$(".lib-row", node).forEach(function(r) { r.classList.toggle("sel", state.selected.has(r.dataset.key)); }); updateBulk(); }
  function updateBulk() { var b = document.querySelector("#bulkbar"); if (!b) return; b.classList.toggle("show", state.selected.size > 0); var c = document.querySelector("#bulkCt"); if (c) c.textContent = state.selected.size; BR.organise?.selection(b); }

  async function doDelete(node) {
    var artistIds = [], labelIds = [];
    $$(".lib-row.sel", node).forEach(function(row) {
      var id = row.dataset.id;
      if (!id) return;
      if ((row.dataset.key || "").indexOf("label:") === 0) labelIds.push(id);
      else artistIds.push(id);
    });
    var total = artistIds.length + labelIds.length;
    if (!total || !confirm("Remove " + total + " selected from your library?")) return;
    const jobs = [];
    if (artistIds.length) jobs.push(window.API.deleteArtists(artistIds));
    if (labelIds.length) jobs.push(window.API.deleteLabels(labelIds));
    const results = await Promise.allSettled(jobs);
    state.selected.clear();
    if (node.isConnected) await loadFromAPI(node);
    updateBulk();
    if (results.some(r => r.status !== "fulfilled" || !r.value?.ok || r.value.error)) {
      BR.toast("Couldn’t confirm every removal", "Check your library before trying again.", "err");
      return;
    }
    BR.toast("Removed", total + " item" + (total === 1 ? "" : "s"), "ok");
  }

  function showResolveDialog(artist, node) {
    var candidates = artist.candidates || [];
    var providerLabel = function(p) {
      return p === "apple_music" ? "Apple Music" : p === "spotify" ? "Spotify" : p === "discogs" ? "Discogs" : p;
    };
    var html =
      '<div style="padding:4px 0 12px">' +
        '<p class="eyebrow">Artist identity</p>' +
        '<h3 style="font-size:18px;font-weight:600;letter-spacing:-0.01em;margin-bottom:4px">' + esc(artist.name) + '</h3>' +
        '<p style="color:var(--text-3);font-size:13px">Choose the artist profile to follow.</p>' +
      '</div>' +
      '<div style="display:flex;flex-direction:column;gap:8px;margin-bottom:16px">' +
      candidates.map(function(c, i) {
        var prov = providerLabel(c.provider || "");
        var provIcon = c.provider === "apple_music" ? IC.apple : c.provider === "discogs" ? IC.discogs : IC.releases;
        return '<div class="resolve-opt" data-ci="' + i + '">' +
          '<div class="resolve-art">' +
            (c.artworkUrl
              ? '<img src="' + esc(c.artworkUrl) + '" style="width:100%;height:100%;object-fit:cover;border-radius:6px" onerror="this.remove()" />'
              : '<span style="color:var(--text-4);display:grid;place-items:center;height:100%">' + provIcon + '</span>') +
          '</div>' +
          '<div style="flex:1;min-width:0">' +
            '<div style="font-size:14px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + esc(c.name) + '</div>' +
            '<div style="font-size:11px;color:var(--text-3);margin-top:2px;display:flex;align-items:center;gap:4px">' +
              '<span style="width:14px;height:14px;display:inline-grid;place-items:center;opacity:0.7">' + provIcon + '</span>' +
              esc(prov) + ' \u00b7 ' + esc(c.providerId || '') + (c.genre ? ' \u00b7 ' + esc(c.genre) : '') +
            '</div>' +
          '</div>' +
          '<span class="resolve-check">' + IC.check + '</span>' +
        '</div>';
      }).join("") +
      '</div>' +
      '<div style="display:flex;gap:8px">' +
        '<button class="btn btn-primary" id="resolveConfirm" disabled style="flex:1">Confirm match</button>' +
        '<button class="btn btn-ghost" id="resolveCancel">Cancel</button>' +
      '</div>';

    BR.openSheet(html);
    document.querySelector("#scrim").onclick = BR.closeSheet;

    var selected = -1;
    var opts = document.querySelectorAll("#sheet .resolve-opt");
    opts.forEach(function(opt, i) {
      opt.onclick = function() {
        opts.forEach(function(o) { o.classList.remove("sel"); });
        opt.classList.add("sel");
        selected = i;
        document.querySelector("#resolveConfirm").disabled = false;
      };
    });

    document.querySelector("#resolveConfirm").onclick = function() {
      if (selected < 0) return;
      var btn = document.querySelector("#resolveConfirm");
      btn.disabled = true; btn.textContent = "Saving\u2026";
      window.API.resolveArtist(artist.id, selected, candidates[selected]).then(function(result) {
        if (!result?.ok || result.error) throw new Error("Match not saved");
        BR.closeSheet();
        loadFromAPI(node);  // node is the page container \u2014 correct reference
        BR.toast("Matched", artist.name + " identity confirmed", "ok");
      }).catch(function() {
        btn.disabled = false; btn.textContent = "Confirm match";
        BR.toast("Error", "Could not save \u2014 try again", "err");
      });
    };
    document.querySelector("#resolveCancel").onclick = BR.closeSheet;
  }
})();