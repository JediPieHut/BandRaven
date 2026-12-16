/* BandRaven — Releases page: grid, search, detail sheet with integrated player */
(function () {
  var BR = window.BR, IC = BR.IC, DATA = BR.DATA, state = BR.state, $ = BR.$, $$ = BR.$$, esc = BR.esc;

  var demo = window.BRDemo;
  var liveReleases = [];
  var serverScopedFeed = false;
  var feedRevision = 0;
  var previous = {};
  var displayedReleases = new Map(), labelCoverCache = new Map();
  var mediaCache = new Map(), mediaPending = new Map(), mediaQueue = [], mediaActive = 0;
  var mediaObservers = new WeakMap();
  var mediaRetryDelay = 11000;
  var _loadedOnce = false; // false until the first release fetch resolves — drives skeletons
  var sheetAudio = null; // module-scoped so playback survives sheet swaps
  function normName(s) { return String(s || "").toLowerCase().normalize("NFC").replace(/[^\p{L}\p{M}\p{N}\s]/gu, "").replace(/\s+/g, " ").trim(); }
  function normReleaseTitle(s) { return String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, ""); }
  function activeMonthsBack() {
    var n = parseInt((state._settings && state._settings.monthsBack) || 3, 10);
    return (isFinite(n) && n > 0) ? Math.min(12, n) : 3;
  }
  function releaseLinks(rel) { return (rel && (rel.deepLinks || rel.deep_links)) || {}; }
  function releaseDedupeKey(rel) {
    var links = releaseLinks(rel);
    if (links.bc_album_id) return "bc:" + links.bc_album_id;
    if (links.bandcamp) return "bcurl:" + String(links.bandcamp).toLowerCase().split("?")[0].replace(/\/$/, "");
    return rel.id;
  }
  function releaseMergeScore(rel) {
    var links = releaseLinks(rel);
    return (state.queue.has(rel.id) ? 64 : 0) + (rel.artistId || rel.artist_id ? 32 : 0) +
      (links._bc_manual_embed ? 16 : 0) + (links.apple_music ? 8 : 0) + (links.bc_album_id ? 4 : 0);
  }
  function mergeReleaseRows(a, b, labelName) {
    var base = releaseMergeScore(b) > releaseMergeScore(a) ? b : a;
    var other = base === a ? b : a;
    var links = Object.assign({}, releaseLinks(other), releaseLinks(base));
    var merged = Object.assign({}, other, base, {
      artistId: base.artistId || base.artist_id || other.artistId || other.artist_id,
      artistName: base.artistName || base.artist_name || other.artistName || other.artist_name,
      releaseDate: base.releaseDate || base.release_date || other.releaseDate || other.release_date,
      releaseType: base.releaseType || base.release_type || other.releaseType || other.release_type,
      source: links.bandcamp ? "bandcamp" : (base.source || other.source),
      coverUrl: base.coverUrl || base.cover_url || other.coverUrl || other.cover_url,
      label: labelName || base.label || other.label,
      genre: base.genre || other.genre,
      deepLinks: links,
      deep_links: links,
      tracks: (Array.isArray(base.tracks) && base.tracks.length) ? base.tracks : other.tracks,
      amEmbedUrl: base.amEmbedUrl || base.am_embed_url || other.amEmbedUrl || other.am_embed_url,
      isNew: !!(base.isNew || base.is_new || other.isNew || other.is_new),
      _releaseIds: (base._releaseIds || [base.id]).concat(other._releaseIds || [other.id]),
    });
    return merged;
  }
  function editionText(value) {
    return String(value || '').normalize('NFC').toLowerCase().replace(/[‘’]/gu, "'")
      .replace(/\s*[-‐‑–]\s*/gu, '-').replace(/\s+/gu, ' ').trim();
  }
  function editionTitle(row) {
    return editionText(row.source === 'apple_music' ? String(row.title || '').replace(/\s+[-–]\s+(?:EP|Single)$/iu, '') : row.title);
  }
  function editionBucket(row) {
    var credit = editionText(releaseArtistName(row)), title = editionTitle(row), date = releaseDateValue(row);
    return credit && title && exactDate(date) ? JSON.stringify([credit, title, date]) : null;
  }
  function compatibleEdition(a, b) {
    var linksA = releaseLinks(a), linksB = releaseLinks(b);
    var providers = ['apple_music', 'musicbrainz', 'discogs', 'bandcamp', 'bc_album_id', 'bc_track_id'];
    if (providers.some(p => linksA[p] && linksB[p] && linksA[p] !== linksB[p])) return false;
    if (linksA._bc_manual_embed && linksB._bc_manual_embed && linksA._bc_manual_embed !== linksB._bc_manual_embed) return false;
    var aid = releaseArtistId(a), bid = releaseArtistId(b), al = editionText(a.label), bl = editionText(b.label);
    if (aid && bid && aid !== bid) return false;
    if (['_barcode', '_catalog_number'].some(k => linksA[k] && linksB[k] && editionText(linksA[k]) !== editionText(linksB[k]))) return false;
    // “Album” is a provider default, not positive evidence of an LP pressing.
    var typeA = editionText(releaseTypeValue(a)), typeB = editionText(releaseTypeValue(b));
    if (typeA !== typeB && (typeA !== 'album' && typeB !== 'album' || /compilation|remix|reissue|deluxe/u.test(typeA + ' ' + typeB))) return false;
    var tracks = r => (r.tracks || []).map(t => editionText(t.name).replace(/ \(original mix\)$/u, '')).sort().join('\u0000');
    var jointTracks = a.tracks?.length && b.tracks?.length;
    if (jointTracks && tracks(a) !== tracks(b)) return false;
    if (providers.some(p => linksA[p] && linksA[p] === linksB[p] && !(p === 'discogs' && /\/master\//u.test(linksA[p])))) return true;
    var labelEvidence = al && al === bl && (jointTracks || ['_barcode', '_catalog_number'].some(k => linksA[k] && editionText(linksA[k]) === editionText(linksB[k])));
    if (!(aid && aid === bid) && !labelEvidence) return false;
    return !!(a.source && b.source && a.source !== b.source && !(al && bl && al !== bl));
  }
  function dedupeReleaseRows(rows, labelName) {
    var byKey = new Map();
    (rows || []).forEach(function(row) {
      var r = Object.assign({}, row, { label: labelName || row.label });
      var key = (demo ? releaseDedupeKey(r) : editionBucket(r)) || Symbol();
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key).push(r);
    });
    return Array.from(byKey.values()).flatMap(function(group) {
      // Require a clique. A third plausible pressing must not choose one of two
      // conflicting observations; do not bind different editions transitively.
      if (!demo && !group.every((a, i) => group.slice(i + 1).every(b => compatibleEdition(a, b)))) return group;
      return [group.reduce((a, b) => mergeReleaseRows(a, b, labelName))];
    });
  }
  function displayRows(rows, labelName) {
    var display = dedupeReleaseRows(rows, labelName);
    var byId = new Map(rows.map(row => [row.id, row]));
    if (!demo) display.forEach(function(row) {
      var source = mediaSource(row, byId);
      var cached = source && mediaCache.get(source.key);
      if (cached?.until > Date.now()) applyReleaseMedia(row, cached.value);
    });
    displayedReleases = new Map(display.map(row => [String(row.id), row]));
    return display;
  }
  function mapArtistRow(a) {
    return { id: a.id, name: a.name, status: a.matchStatus || "unmatched", matchedProvider: a.matchedProvider, matchedName: a.matchedName, matchedLinks: a.matchedLinks, matchedArtwork: a.matchedArtwork, syncEnabled: a.syncEnabled, candidates: a.ambiguousCandidates };
  }
  function mapLabelRow(l) {
    return { id: l.id, name: l.name, status: l.matchStatus || "unmatched", matchedProvider: l.matchedProvider, matchedProviderId: l.matchedProviderId,
      matchedName: l.matchedName, matchedLinks: l.matchedLinks, matchedArtwork: l.matchedArtwork };
  }
  function refreshArtistsFromAPI() {
    return window.API.getArtists().then(function(ar) {
      if (!ar || !Array.isArray(ar.artists) || ar.error) throw new Error("Artist readback failed");
      state.libArtists = ar.artists.map(mapArtistRow);
      BR.persist(); BR.renderRail();
      return state.libArtists;
    });
  }
  function refreshLabelsFromAPI() {
    return window.API.getLabels().then(function(lr) {
      if (lr.labels) {
        state.libLabels = lr.labels.map(mapLabelRow);
        liveLabels = state.libLabels.slice();
      }
      BR.persist(); BR.renderRail();
      return state.libLabels;
    });
  }
  function findByName(items, name) {
    var key = normName(name);
    return (items || []).find(function(i) { return normName(i.name) === key || normName(i.matchedName || "") === key; });
  }

  function activeReleaseNode(node) {
    if (node && node.isConnected && node.querySelector && node.querySelector("#relGrid")) return node;
    var view = document.querySelector("#view");
    if (view && view.querySelector("#relGrid")) return view;
    return document;
  }

  function refreshAddButton(node) {
    var btn = node && node.querySelector("#relAddFromSearch");
    var inp = node && node.querySelector("#relSearch");
    if (!btn || !inp) return;
    var tab = state.relTab || "artists";
    if (demo) {
      var isLabel = tab === "labels";
      var match = findByName(demo.catalogue[tab], inp.value.trim());
      var existing = isLabel ? state.libLabels : state.libArtists;
      btn.hidden = !match || !!findByName(existing, match.name);
      btn.innerHTML = IC.plus + '<span>' + (isLabel ? 'Follow label' : 'Follow artist') + '</span>';
      var hint = node.querySelector('#demoReleaseHint');
      if (hint) hint.textContent = 'Try searching for ' + demo.catalogue.hints[isLabel ? 'label' : 'artist'] + '.';
      return;
    }
    btn.innerHTML = IC.search + '<span>' + (BR.follow.urlLike(inp.value.trim()) ? 'Look up link' : 'Find artists and labels') + '</span>';
    btn.hidden = !inp.value.trim();
  }

  /* ── artwork ─────────────────────────────────── */
  function coverURL(value) {
    if (typeof value !== 'string' || /[\s\\]/u.test(value)) return '';
    if (/^data:image\/svg\+xml,%3Csvg/i.test(value)) return value;
    try {
      var url = new URL(value);
      if (url.protocol === 'https:' && !url.username && !url.password && !url.port) return url.href;
    } catch { /* No remote cover. */ }
    if (demo && /^\/br\/(?:demo|assets)[a-z0-9/_.-]+$/iu.test(value) && !value.includes('..')) return value;
    return '';
  }
  function artHTML(rel, cls) {
    var cover = coverURL(rel.coverUrl || rel.cover_url);
    var cv = DATA.cover ? DATA.cover(rel.artistName + rel.title + (rel.id || "")) : { bg: "var(--surface-2)", motif: "" };
    return '<div class="rel-art ' + (cls || "") + '"><div class="rel-art-bg" style="background:' + cv.bg + '"></div>' +
      '<div class="motif">' + cv.motif + '</div><div class="grain"></div>' + (cover ? coverImage(cover) : '') + '</div>';
  }
  function coverImage(cover) {
    return '<img class="rel-art-img" src="' + esc(cover) + '" alt="" loading="lazy" onload="this.classList.add(\'loaded\')" onerror="this.remove()" />';
  }
  function readMediaJSON(path) {
    return fetch(path, { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(24000) })
      .then(function(res) {
        if (res.status === 429 || res.status === 503) return { incomplete: true };
        if (!res.ok) throw new Error('Release unavailable');
        return res.json();
      });
  }
  function mediaTask(task) {
    return new Promise(function(resolve, reject) { mediaQueue.push({ task, resolve, reject }); drainMedia(); });
  }
  function drainMedia() {
    while (mediaActive < 2 && mediaQueue.length) {
      mediaActive++;
      runMedia(mediaQueue.shift());
    }
  }
  function runMedia(work) {
    Promise.resolve().then(work.task).then(work.resolve, work.reject).finally(function() { mediaActive--; drainMedia(); });
  }
  function cacheMedia(cache, key, value, incomplete) {
    cache.set(key, { value: value, until: Date.now() + (incomplete ? 10000 : 600000) });
    if (cache.size > 400) cache.delete(cache.keys().next().value);
    return value;
  }
  function mediaSource(rel, byId) {
    var members = (rel._releaseIds || [rel.id]).map(id => byId.get(id)).filter(Boolean);
    var linked = row => releaseLinks(row).apple_music || row.amEmbedUrl || row.am_embed_url;
    var candidate = members.find(linked) || members.find(row => releaseLinks(row).discogs) || rel;
    if (!linked(candidate) && !releaseLinks(candidate).discogs) return null;
    var account = previousAccount();
    return { account: account, id: candidate.id, key: JSON.stringify([account, candidate.id, linked(candidate), releaseLinks(candidate).discogs]) };
  }
  function releaseMedia(rel) {
    var source = mediaSource(rel, new Map(liveReleases.concat(liveLabelReleases).map(row => [row.id, row])));
    if (!source) return Promise.resolve(null);
    var { account, key } = source;
    var cached = mediaCache.get(key);
    if (cached?.until > Date.now()) return Promise.resolve(cached.value);
    if (mediaPending.has(key)) return mediaPending.get(key);
    var request = mediaTask(function() {
      if (account !== previousAccount()) return null;
      return readMediaJSON('/library/releases/' + encodeURIComponent(source.id) + '/media')
        .then(value => account === previousAccount() ? cacheMedia(mediaCache, key, value, value.incomplete) : null);
    }).catch(() => null).finally(() => mediaPending.delete(key));
    mediaPending.set(key, request);
    return request;
  }
  function applyReleaseMedia(rel, media) {
    if (!media) return;
    if (!coverURL(rel.coverUrl || rel.cover_url) && coverURL(media.coverUrl)) rel.coverUrl = media.coverUrl;
    if (media.appleMusicUrl && !releaseLinks(rel).apple_music) {
      rel.deepLinks = Object.assign({}, releaseLinks(rel), { apple_music: media.appleMusicUrl });
      rel.deep_links = rel.deepLinks;
    }
  }
  function observeCards(root, selector, action) {
    if (!root?.querySelectorAll) return;
    mediaObservers.get(root)?.disconnect();
    if (typeof IntersectionObserver !== 'function') { $$(selector, root).slice(0, 8).forEach(card => action(card)); return; }
    var observer = new IntersectionObserver(function(entries) {
      entries.forEach(function(entry) {
        if (!entry.isIntersecting) return;
        observer.unobserve(entry.target);
        if (entry.target.isConnected) action(entry.target);
      });
    }, { rootMargin: '180px' });
    mediaObservers.set(root, observer);
    $$(selector, root).forEach(card => observer.observe(card));
  }

  /* ── grouping ────────────────────────────────── */
  function monthKey(d) {
    var s = String(d || "").trim();
    if (s.match(/^\d{4}-\d{2}/)) return s.slice(0, 7);
    if (s.match(/^\d{4}/)) return s.slice(0, 4) + "-01";
    return "0000-00";
  }
  function monthLabel(k) {
    if (k === "0000-00") return "Releases";
    if (!k || typeof k !== "string") return "Releases";
    var parts = k.split("-");
    if (parts.length < 2) return "Releases";
    var idx = parseInt(parts[1], 10) - 1;
    var M = ["January","February","March","April","May","June","July","August","September","October","November","December"];
    return (M[idx] || "Month") + " " + parts[0];
  }

  /* ── source badges ───────────────────────────── */
  var SOURCE_LABELS = {
    apple_music: "AM",
    discogs: "DC",
    musicbrainz: "MB",
    bandcamp: "BC",
    bandcamp_rss: "BC",
    bandcamp_search: "BC",
    spotify: "SP",
  };
  var SOURCE_ICONS = {
    apple_music: "apple",
    discogs: "discogs",
    bandcamp: "bandcamp",
    bandcamp_rss: "bandcamp",
    bandcamp_search: "bandcamp",
  };

  function sourceBadge(rel) {
    if (demo) return '<span class="rel-src mono">Demo</span>';
    var links = rel.deepLinks || rel.deep_links || {};
    var sources = [];
    if (links.apple_music) sources.push("apple_music");
    if (links.discogs) sources.push("discogs");
    if (links.musicbrainz) sources.push("musicbrainz");
    if (links.bandcamp || links.bc_album_id || links.bc_track_id || links._bc_manual_embed) sources.push("bandcamp");
    if (!sources.length) sources.push(rel.source || "?");
    return sources.map(function(s) {
      return '<span class="rel-src mono" title="' + s.replace(/_/g, " ") + '">' +
        (SOURCE_LABELS[s] || s.slice(0, 2).toUpperCase()) + '</span>';
    }).join("");
  }

  function releaseArtistName(rel) {
    return rel.artistName || rel.artist_name || "";
  }

  function releaseArtistId(rel) {
    return rel.artistId || rel.artist_id || "";
  }

  function releaseDateValue(rel) {
    return rel.releaseDate || rel.release_date || "";
  }
  function exactDate(date) {
    return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
  }
  function isReleased(rel, cutoff, today) {
    var date = releaseDateValue(rel);
    return date >= cutoff && date <= today && exactDate(date);
  }

  function releaseTypeValue(rel) {
    return rel.releaseType || rel.release_type || "Album";
  }

  function isReleasePurchased(rel) {
    var artist = releaseArtistName(rel);
    var title = rel.title || "";
    var ids = (rel._releaseIds || [rel.id]).map(String);
    return state.purchase.some(function(p) {
      if (p.releaseId && ids.includes(String(p.releaseId))) return true;
      return normName(p.artist || p.artistName || "") === normName(artist) &&
        normReleaseTitle(p.title || "") === normReleaseTitle(title);
    });
  }

  function purchasePayload(rel) {
    var links = releaseLinks(rel);
    return {
      releaseId: rel.id || null,
      artistName: releaseArtistName(rel),
      title: rel.title,
      coverUrl: rel.coverUrl || rel.cover_url || null,
      label: rel.label || null,
      genre: rel.genre || null,
      releaseDate: releaseDateValue(rel) || null,
      bandcampUrl: links.bandcamp || null,
      discogsUrl: links.discogs || null,
    };
  }

  function findReleaseById(id) {
    return displayedReleases.get(String(id)) || liveReleases.concat(liveLabelReleases || []).find(function(r) { return String(r.id || "") === String(id || ""); }) || null;
  }

  function typeBadgeLabel(rel) {
    var t = String(releaseTypeValue(rel)).toUpperCase();
    if (t.indexOf("EP") > -1) return "EP";
    if (t.indexOf("SINGLE") > -1) return "SINGLE";
    if (t.indexOf("COMP") > -1) return "COMP";
    if (t.indexOf("REMIX") > -1) return "REMIX";
    if (t.indexOf("ALBUM") > -1 || t.indexOf("LP") > -1) return "LP";
    return t.slice(0, 6);
  }

  /* ── card ────────────────────────────────────── */
  function cardPreview(rel) {
    return demo && Array.isArray(rel.tracks) && rel.tracks.find(function(track) { return BR.player.demoClip(track.previewUrl); });
  }

  function cardPlayerHTML(rel) {
    var title = cardPreview(rel) ? 'Play preview' : BR.player.sources(rel).some(function(source) { return source.src; }) ? 'Open player' : '';
    return title ? '<button type="button" class="rel-card-action rel-card-player">' +
      '<span class="rel-action-ico" aria-hidden="true">' + IC.play + '</span><span>' + title + '</span></button>' : '';
  }

  function cardHTML(rel, idx, options) {
    var readOnly = options?.readOnly;
    var date = releaseDateValue(rel);
    var type = releaseTypeValue(rel);
    var artist = releaseArtistName(rel);
    var artistId = releaseArtistId(rel);
    var label = rel.label || "";
    var today = new Date().toISOString().slice(0, 10);
    var isNew = rel.isNew && !state.dismissed.has(rel.id) && isReleased(rel, '0000-01-01', today);
    var isQueued = state.queue.has(rel.id);
    var isPurchased = isReleasePurchased(rel);
    var showLabel = label && label.toLowerCase() !== artist.toLowerCase();
    var artistLink = BR.entityHistory.nameLink({ kind: 'artist', name: artist, id: artistId });
    var labelLink = BR.entityHistory.nameLink({ kind: 'label', name: label, id: rel.labelId || rel.label_id });
    var dateNote = /^\d{4}(?:-\d\d)?$/.test(date) ? 'Approximate date' : date > today ? 'Upcoming' : '';
    var meta = [date, dateNote, type].filter(Boolean).join(" \u00b7 ");
    return '<div class="rel-card' + (isNew ? " rel-card-new" : "") + '" data-id="' + esc(rel.id) + '" data-artist-id="' + esc(artistId) + '" data-artist-name="' + esc(artist) + '" style="animation-delay:' + (((idx || 0) % 5) * 40) + 'ms">' +
      artHTML(rel) +
      (isNew ? '<span class="rel-new mono">New</span>' : '') +
      '<span class="rel-type-badge mono">' + esc(typeBadgeLabel(rel)) + '</span>' +
      (readOnly ? '' : '<div class="rel-danger-actions" aria-label="Remove actions">' +
        (demo ? '<button type="button" class="rel-act rel-del" title="Hide release" aria-label="Hide release" data-tip="Hide release">' : '<button type="button" class="rel-act rel-del" title="Delete release" aria-label="Delete release" data-tip="Delete release">') + (IC.trash || IC.x || "\u00d7") + '</button>' +
        (demo && !artistId ? '' : '<button type="button" class="rel-act rel-unfollow" title="Unfollow artist and delete artist releases" aria-label="Unfollow artist and delete all releases from this artist" data-tip="Unfollow artist">' + (IC.userX || IC.user || IC.trash) + '</button>') +
      '</div>') +
      '<div class="rel-save-actions">' + cardPlayerHTML(rel) +
        (readOnly ? '' : '<button type="button" class="rel-card-action rel-queue' + (isQueued ? ' on' : '') + '" title="' + (isQueued ? 'Remove from playlist queue' : 'Add release to playlist queue') + '" aria-label="' + (isQueued ? 'Remove from playlist queue' : 'Add release to playlist queue') + '">' +
          '<span class="rel-action-ico">' + (IC.queue || IC.plus) + '</span><span class="rel-action-label">' + (isQueued ? 'Queued' : 'Playlist') + '</span>' +
        '</button>' +
        '<button type="button" class="rel-card-action rel-buy' + (isPurchased ? ' on' : '') + '" title="' + purchaseActionLabel(isPurchased) + '" aria-label="' + purchaseActionLabel(isPurchased) + '">' +
          '<span class="rel-action-ico">' + (IC.card || IC.cart || IC.purchase || IC.plus) + '</span><span class="rel-action-label">' + (isPurchased ? 'In buy list' : 'Buy list') + '</span>' +
        '</button>') +
      '</div>' +
      '<div class="rel-srcs">' + sourceBadge(rel) + (demo && hasPreview(rel) ? '<span class="rel-src mono">Preview</span>' : '') + '</div>' +
      '<div class="rel-cap"><div class="a mono">' + artistLink + ' \u00b7 <span>' + esc(rel.title) + '</span></div>' +
        (showLabel ? '<div class="l mono">' + labelLink + '</div>' : '') +
        (meta ? '<div class="d mono">' + esc(meta) + '</div>' : '') +
      '</div>' +
    '</div>';
  }

  function skeletonHTML() {
    var c = "";
    for (var i = 0; i < 10; i++) c += '<div class="skel"><div class="skel-art shimmerbg"></div><div class="skel-cap"><div class="skel-line shimmerbg"></div><div class="skel-line w60 shimmerbg"></div></div></div>';
    return '<div class="rel-grid">' + c + '</div>';
  }

  function emptyHTML() {
    if (demo) return '<div class="rel-empty"><h2>No releases to show</h2>' +
      '<p>Follow artists from the demo catalogue to see their recent releases here.</p>' +
      '<button class="btn btn-sm" type="button" id="demoReleaseLibrary">Open library</button></div>';
    return '<div class="rel-empty">' +
      '<div class="radar"><svg viewBox="0 0 180 180" fill="none"><circle cx="90" cy="90" r="78" stroke="var(--line-2)"/><circle cx="90" cy="90" r="52" stroke="var(--line)"/><circle cx="90" cy="90" r="26" stroke="var(--line)"/><line x1="90" y1="90" x2="90" y2="12" stroke="var(--line-2)"/><line x1="90" y1="90" x2="168" y2="90" stroke="var(--line-2)"/><g class="sweep"><path d="M90 90 L90 12 A78 78 0 0 1 158 52 Z" fill="url(#rg)"/></g><circle class="ping" cx="128" cy="58" r="2" fill="var(--accent)"/><defs><radialGradient id="rg" cx="90" cy="90" r="78" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="var(--accent)" stop-opacity="0.35"/><stop offset="1" stop-color="var(--accent)" stop-opacity="0"/></radialGradient></defs></svg></div>' +
      (((state.libArtists || []).length || (state.libLabels || []).length)
        ? '<h2>All quiet.</h2>' +
          '<p>No releases in your current window. Run a check to scan your artists and labels, or widen the sync window in Settings &rsaquo; Library.</p>' +
          '<button class="btn btn-primary" id="emptySync" style="margin-top:12px">Check for new music</button>'
        : '<h2>Start your radar.</h2>' +
          '<p>Paste a few artists you follow, one per line. BandRaven checks Apple Music and Discogs for releases. Choose a MusicBrainz profile to check that catalogue too.</p>' +
          '<textarea class="input" id="emptySeed" rows="5" placeholder="Four Tet\nKettama\nObjekt" style="width:min(360px,100%);margin:14px auto 10px;display:block;resize:vertical;font-family:var(--mono);font-size:13px;line-height:1.6"></textarea>' +
          '<button class="btn btn-primary" id="emptyAddSync">Add and check for releases</button>') +
      '</div>';
  }

  function bindEmptySeed(scope) {
    var demoLibrary = scope.querySelector('#demoReleaseLibrary');
    if (demoLibrary) demoLibrary.onclick = function() { BR.goTo('library'); };
    var syncBtn = scope.querySelector("#emptySync");
    if (syncBtn) syncBtn.onclick = function() { doSync(scope); };
    var btn = scope.querySelector("#emptyAddSync");
    if (!btn) return;
    btn.onclick = function() {
      var ta = scope.querySelector("#emptySeed");
      var names = ((ta && ta.value) || "").split(/\n+/).map(function(s) { return s.trim(); }).filter(Boolean);
      if (!names.length) { BR.toast("Add artists", "Paste at least one artist name first", ""); if (ta) ta.focus(); return; }
      btn.disabled = true; btn.textContent = "Adding…";
      window.API.ingestArtists(names).then(function(res) {
        if (res && (res.error === "free_limit_reached" || res.error === "artist_limit_reached")) { handleLimitReached(btn); return false; }
        if (!res || !res.ok || res.error) throw new Error("Artist write failed");
        return refreshArtistsFromAPI();
      }).then(function(artists) {
        if (!artists) return false;
        // Kick off identity matching in the background, then run the release
        // sync — name-based search works before matching completes.
        return window.API.syncArtists().catch(function() {}).then(function() { return true; });
      }).then(function(saved) {
        if (!saved) return;
        btn.disabled = false;
        doSync(scope);
      }).catch(function() {
        btn.disabled = false; btn.textContent = "Add and check for releases";
        BR.toast("Could not add artists", "Try again.", "err");
      });
    };
  }

  function monthSepHTML(k, count, isFirst) {
    return '<div class="rel-month-sep' + (isFirst ? ' rel-month-sep-first' : '') + '" data-month-key="' + esc(k) + '">' +
      '<span class="rel-month-label">' + monthLabel(k) + '</span>' +
      '<span class="rel-month-ct mono">' + count + '</span>' +
    '</div>';
  }

  /* ── filter + sort toolbar ───────────────────── */
  // Pill → release-type tokens to match (case-insensitive substring). "LP" also
  // matches "Album" since most sources label full-lengths that way.
  var TYPE_MATCH = {
    LP: ["LP", "ALBUM"], EP: ["EP"], SINGLE: ["SINGLE"],
    COMPILATION: ["COMPILATION", "COMP"], REMIX: ["REMIX"],
  };
  var TYPE_PILLS = [["LP", "LP"], ["EP", "EP"], ["SINGLE", "SINGLE"], ["COMPILATION", "COMP"], ["REMIX", "REMIX"]];
  var SRC_PILLS = [["BANDCAMP", "BC"], ["APPLE", "AM"], ["DISCOGS", "DC"]];

  function filterKey(key) { return demo ? 'bandraven:demo:' + key : key; }
  function lsGet(key, dflt) { try { var v = localStorage.getItem(filterKey(key)); return v == null ? dflt : v; } catch (e) { return dflt; } }
  function lsGetArr(key) { try { return JSON.parse(localStorage.getItem(filterKey(key)) || "[]") || []; } catch (e) { return []; } }
  var relSort = lsGet("br_rel_sort", "newest");
  var relTypes = lsGetArr("br_rel_types");   // e.g. ["LP","EP"]
  var relSrcs = demo ? [] : lsGetArr("br_rel_srcs");     // e.g. ["BANDCAMP"]
  var previewOnly = !!demo && lsGet('br_rel_preview', '0') === '1';

  function hasPreview(rel) {
    return Array.isArray(rel.tracks) && rel.tracks.some(function(track) { return track.previewUrl; });
  }

  function persistFilters() {
    try {
      localStorage.setItem(filterKey("br_rel_sort"), relSort);
      localStorage.setItem(filterKey("br_rel_types"), JSON.stringify(relTypes));
      if (demo) localStorage.setItem(filterKey('br_rel_preview'), previewOnly ? '1' : '0');
      else localStorage.setItem(filterKey("br_rel_srcs"), JSON.stringify(relSrcs));
    } catch (e) {}
  }

  function matchesType(rel, pill) {
    var t = String(releaseTypeValue(rel)).toUpperCase();
    return (TYPE_MATCH[pill] || [pill]).some(function (x) { return t.indexOf(x) > -1; });
  }
  // Source pill (BANDCAMP/APPLE/DISCOGS) → canonical deepLinks key.
  var SRC_KEY = { BANDCAMP: "bandcamp", APPLE: "apple_music", DISCOGS: "discogs" };
  function matchesSrc(rel, pill) {
    var links = releaseLinks(rel);
    return !!(links[SRC_KEY[pill]] || (pill === 'BANDCAMP' && (links.bc_album_id || links.bc_track_id || links._bc_manual_embed)) ||
      (pill === 'APPLE' && (rel.amEmbedUrl || rel.am_embed_url)));
  }

  function filterAndSort(list) {
    var out = list;
    if (relTypes.length) out = out.filter(function (r) { return relTypes.some(function (p) { return matchesType(r, p); }); });
    if (relSrcs.length) out = out.filter(function (r) { return relSrcs.some(function (p) { return matchesSrc(r, p); }); });
    if (previewOnly) out = out.filter(hasPreview);
    out = out.slice();
    out.sort(function (a, b) {
      if (relSort === "artist") {
        var an = releaseArtistName(a).toLowerCase(), bn = releaseArtistName(b).toLowerCase();
        if (an !== bn) return an < bn ? -1 : 1;
        return (releaseDateValue(b) || "").localeCompare(releaseDateValue(a) || "");
      }
      var da = releaseDateValue(a) || "", db = releaseDateValue(b) || "";
      return relSort === "oldest" ? da.localeCompare(db) : db.localeCompare(da);
    });
    return out;
  }

  function pillHTML(cls, val, label, active) {
    return '<button type="button" class="rel-fpill ' + cls + (active ? " active" : "") + '" data-val="' + esc(val) + '">' + esc(label) + '</button>';
  }
  function filterBarHTML() {
    if (!liveReleases.length) return "";
    var sortOpts = [["newest", "Newest first"], ["oldest", "Oldest first"], ["artist", "Artist A–Z"]];
    var types = '<div class="rel-filter-group">' +
      pillHTML("rel-type-pill", "ALL", "ALL", !relTypes.length) +
      TYPE_PILLS.map(function (p) { return pillHTML("rel-type-pill", p[0], p[1], relTypes.indexOf(p[0]) > -1); }).join("") + '</div>';
    var srcs = demo ? '<div class="rel-filter-group"><button type="button" class="rel-fpill' + (previewOnly ? ' active' : '') + '" id="relPreviewOnly" aria-pressed="' + previewOnly + '">With previews</button></div>' : '<div class="rel-filter-group">' +
      pillHTML("rel-src-pill", "ALL", "ALL", !relSrcs.length) +
      SRC_PILLS.map(function (p) { return pillHTML("rel-src-pill", p[0], p[1], relSrcs.indexOf(p[0]) > -1); }).join("") + '</div>';
    var sort = '<div class="rel-filter-group rel-filter-sort"><select class="rel-sort-select" id="relSortSelect" aria-label="Sort releases">' +
      sortOpts.map(function (o) { return '<option value="' + o[0] + '"' + (relSort === o[0] ? " selected" : "") + '>' + o[1] + '</option>'; }).join("") + '</select></div>';
    return '<div class="rel-filter-bar">' + sort + types + srcs + '</div>';
  }
  function filterEmptyHTML() {
    return '<div class="rel-filter-empty"><p>No releases match your filters.</p>' +
      '<button type="button" class="btn btn-sm" id="relFilterClear">Clear filters</button></div>';
  }

  function togglePill(arr, val) {
    if (val === "ALL") { arr.length = 0; return; }
    var i = arr.indexOf(val);
    if (i > -1) arr.splice(i, 1); else arr.push(val);
  }

  function bindFilterBar(scope) {
    var sel = scope.querySelector("#relSortSelect");
    if (sel) sel.onchange = function () { relSort = sel.value; persistFilters(); renderGrid(scope); };
    $$(".rel-type-pill", scope).forEach(function (p) {
      p.onclick = function () { togglePill(relTypes, p.dataset.val); persistFilters(); renderGrid(scope); };
    });
    $$(".rel-src-pill", scope).forEach(function (p) {
      p.onclick = function () { togglePill(relSrcs, p.dataset.val); persistFilters(); renderGrid(scope); };
    });
    var preview = scope.querySelector('#relPreviewOnly');
    if (preview) preview.onclick = function () {
      previewOnly = !previewOnly;
      persistFilters();
      renderGrid(scope);
      scope.querySelector('#relPreviewOnly')?.focus();
    };
    var clear = scope.querySelector("#relFilterClear");
    if (clear) clear.onclick = function () { relTypes.length = 0; relSrcs.length = 0; previewOnly = false; persistFilters(); renderGrid(scope); };
  }

  function gridHTML() {
    if (!liveReleases.length) return emptyHTML();
    // Honour the configured lookback instead of forcing the default window.
    var cutoff = new Date();
    cutoff.setMonth(cutoff.getMonth() - activeMonthsBack());
    cutoff.setHours(0, 0, 0, 0);
    var cutoffStr = cutoff.toISOString().slice(0, 10);
    var today = new Date().toISOString().slice(0, 10);
    // The enabled feed already scopes dated rows to the saved coverage.
    if (serverScopedFeed) cutoffStr = '0000-01-01';
    var visible = displayRows(liveReleases.filter(r => isReleased(r, cutoffStr, today)));
    if (!visible.length) return emptyHTML();
    var bar = filterBarHTML();
    var filtered = filterAndSort(visible);
    // Filters can produce zero matches even when the radar has releases — show
    // an inline message, NOT the empty-state activation flow.
    if (!filtered.length) return bar + filterEmptyHTML();

    // Artist sort is a flat A–Z grid (month separators don't apply).
    if (relSort === "artist") {
      var fi = 0;
      return bar + '<div class="rel-grid">' + filtered.map(function(r) { return cardHTML(r, fi++); }).join("") + '</div>';
    }

    var groups = {};
    filtered.forEach(function(r) {
      var k = monthKey(r.releaseDate || r.release_date);
      (groups[k] = groups[k] || []).push(r);
    });
    // Undated group ("0000-00") first (freshly synced Bandcamp w/ no date);
    // remaining months ordered by the chosen sort direction.
    var keys = Object.keys(groups).sort(function(a, b) {
      if (a === "0000-00") return -1;
      if (b === "0000-00") return 1;
      if (relSort === "oldest") return a < b ? -1 : a > b ? 1 : 0;
      return a < b ? 1 : a > b ? -1 : 0;
    });
    var i = 0, html = bar + '<div class="rel-grid">';
    keys.forEach(function(k, ki) {
      html += monthSepHTML(k, groups[k].length, ki === 0);
      html += groups[k].map(function(r) { return cardHTML(r, i++); }).join("");
    });
    html += '</div>';
    return html;
  }

  /* ── Labels view state ───────────────────────── */
  var liveLabels = [];
  var liveLabelReleases = [];
  var selectedLabelId = null;
  var LABEL_FETCH_COUNT = 10;

  function loadLabels(node) {
    window.API.getLabels().then(function(res) {
      if (res.labels) {
        liveLabels = res.labels.map(function(l) { return Object.assign(mapLabelRow(l), { matchStatus: l.matchStatus }); });
        renderLabelsView(node);
      }
    }).catch(function() {});
  }

  function labelCoverResult(label) {
    if (demo) return Promise.resolve({ covers: [...new Set(demo.catalogue.releases.filter(r => editionText(r.label) === editionText(label.name))
      .map(r => coverURL(r.coverUrl)).filter(Boolean))].slice(0, 4) });
    if (!label?.id || !previousAccount()) return Promise.resolve({ covers: [] });
    var account = previousAccount(), key = JSON.stringify([account, label.id, label.matchedProvider, label.matchedProviderId,
      label.matchedLinks?.discogs, label.matchedLinks?.musicbrainz]);
    var cached = labelCoverCache.get(key);
    if (cached?.until > Date.now()) return Promise.resolve(cached.value);
    if (mediaPending.has(key)) return mediaPending.get(key);
    var request = mediaTask(function() {
      if (account !== previousAccount()) return { covers: [] };
      return readMediaJSON('/library/labels/' + encodeURIComponent(label.id) + '/release-covers').then(function(data) {
        var covers = Array.isArray(data.covers) ? [...new Set(data.covers.map(coverURL).filter(Boolean))].slice(0, 4) : [];
        return account === previousAccount() ? cacheMedia(labelCoverCache, key, { covers: covers, incomplete: data.incomplete }, data.incomplete || !covers.length) : { covers: [] };
      });
    }).catch(() => ({ covers: [] })).finally(() => mediaPending.delete(key));
    mediaPending.set(key, request);
    return request;
  }

  function labelCovers(label) {
    return labelCoverResult(label).then(value => value.covers);
  }

  function paintLabelCovers(art, covers) {
    if (!covers.length) return;
    var mosaic = document.createElement('span');
    mosaic.dataset.releaseCoverMosaic = '';
    mosaic.style.cssText = 'position:absolute;inset:0;display:grid;grid-template-columns:repeat(' + (covers.length === 1 ? 1 : 2) + ',minmax(0,1fr));grid-auto-rows:minmax(0,1fr);background:var(--surface-2)';
    covers.forEach(function(cover) {
      var img = document.createElement('img');
      img.alt = ''; img.loading = 'lazy';
      img.style.cssText = 'width:100%;height:100%;object-fit:cover;min-height:0';
      if (covers.length === 3 && mosaic.childNodes.length === 2) img.style.gridColumn = '1 / -1';
      img.onerror = function() { img.remove(); if (!mosaic.childElementCount) mosaic.remove(); };
      img.src = cover;
      mosaic.append(img);
    });
    art.querySelector('[data-release-cover-mosaic]')?.remove();
    art.append(mosaic);
  }

  function renderLabelsView(node) {
    var labelsGrid = node.querySelector("#labelsGrid");
    if (!labelsGrid) return;
    if (!liveLabels.length) {
      labelsGrid.innerHTML = '<div style="text-align:center;padding:48px;color:var(--text-4)">No labels yet. Add labels from your Library page.</div>';
      return;
    }
    var html = '<div class="rel-grid">';
    liveLabels.forEach(function(l, i) {
      var logo = coverURL(l.matchedArtwork);
      html += '<div class="rel-card lbl-card" data-label-id="' + esc(l.id) + '" style="animation-delay:' + (i % 5 * 40) + 'ms">' +
        '<div class="rel-art lbl-art">' +
          '<span class="lbl-art-fallback">' + IC.library + '</span>' +
          (logo ? '<img class="lbl-art-img" src="' + esc(logo) + '" alt="" />' : '') +
        '</div>' +
        '<div class="rel-cap lbl-card-cap">' +
          '<div class="a lbl-card-name">' + BR.entityHistory.nameLink({ kind: 'label', name: l.name, id: l.id }) + '</div>' +
        '</div>' +
      '</div>';
    });
    html += '</div>';
    labelsGrid.innerHTML = html;
    if (demo) applyRelSearch(node);
    animateCards(labelsGrid);

    function loadSleeves(card, retried) {
      var art = card.querySelector('.lbl-art');
      var label = liveLabels.find(l => String(l.id) === card.dataset.labelId);
      var account = previousAccount();
      if (label && art) labelCoverResult(label).then(function(result) {
        if (!card.isConnected || account !== previousAccount()) return;
        paintLabelCovers(art, result.covers);
        if (result.incomplete && !retried) setTimeout(function() {
          if (card.isConnected && account === previousAccount()) loadSleeves(card, true);
        }, mediaRetryDelay);
      });
    }
    observeCards(labelsGrid, '.lbl-card', function(card) {
      var logo = card.querySelector('.lbl-art-img');
      if (!logo) loadSleeves(card);
      else if (logo.complete && !logo.naturalWidth) { logo.remove(); loadSleeves(card); }
      else logo.addEventListener('error', function() { logo.remove(); loadSleeves(card); }, { once: true });
    });

    $$(".lbl-card", labelsGrid).forEach(function(card) {
      card.onclick = function(e) {
        if (e.target.closest('a')) return;
        var lid = card.dataset.labelId;
        if (!lid) return;
        card.classList.add("lbl-card-loading");
        card.setAttribute("aria-busy", "true");
        openLabelDetail(lid, node);
      };
    });
  }

  function showLabelsOverview(node) {
    selectedLabelId = null;
    renderLabelsView(node);
  }

  function formatLabelFetchStatus(prog) {
    if (!prog || prog.phase === "idle") {
      return { main: "Starting fetch", meta: "ETA calculating" };
    }
    if (prog.phase === "done") {
      return {
        main: "Fetch complete",
        meta: (prog.added || 0) + " release" + ((prog.added || 0) === 1 ? "" : "s") + " found",
      };
    }
    if (prog.phase === "error") {
      return { main: "Fetch failed", meta: "Try again" };
    }

    var done = prog.done || 0;
    var total = prog.total || 0;
    var eta = "";
    if (done > 0 && total > done && prog.startedAt) {
      var elapsed = Date.now() - prog.startedAt;
      eta = fmtEta((elapsed / done) * (total - done));
    }
    var meta = [];
    if (total > 0) meta.push(done + "/" + total + " checked");
    if (prog.added > 0) meta.push(prog.added + " found");
    meta.push(eta || "ETA calculating");
    return {
      main: prog.status || "Fetching label releases",
      meta: (prog.current ? prog.current + " · " : "") + meta.join(" · "),
    };
  }

  function renderLabelFetchButton(btn, prog) {
    if (!btn) return;
    var status = formatLabelFetchStatus(prog);
    btn.classList.add("lbl-sync-progress");
    btn.innerHTML =
      '<span class="lbl-sync-main">' + IC.sync + ' ' + esc(status.main) + '</span>' +
      '<span class="lbl-sync-meta">' + esc(status.meta) + '</span>';
  }

  function renderLabelFetchMoreStatus(wrap, prog) {
    if (!wrap) return;
    var status = formatLabelFetchStatus(prog);
    wrap.innerHTML =
      '<div class="lbl-fetch-status">' +
        '<div class="lbl-fetch-status-main">' + esc(status.main) + '</div>' +
        '<div class="lbl-fetch-status-meta">' + esc(status.meta) + '</div>' +
      '</div>';
  }

  function startLabelProgressPoll(labelId, render, done) {
    var stopped = false;
    var interval = null;
    function stop() {
      stopped = true;
      if (interval) clearInterval(interval);
    }
    function poll() {
      if (stopped || !window.API.getLabelSyncProgress) return;
      window.API.getLabelSyncProgress(labelId).then(function(prog) {
        if (stopped) return;
        render(prog || {});
        if (prog && (prog.phase === "done" || prog.phase === "error")) {
          stop();
          if (done) done(prog);
        }
      }).catch(function() {});
    }
    poll();
    interval = setInterval(poll, 1000);
    return stop;
  }

  function openLabelDetail(labelId, node) {
    selectedLabelId = labelId;
    var label = liveLabels.find(function(l) { return l.id === labelId; });
    if (!label) return;
    renderLabelDetailLoading(label, node);
    window.API.getLabelReleases(labelId).then(function(res) {
      if (selectedLabelId !== labelId) return;
      label = res.label || label;
      var releases = (res.releases || []);
      renderLabelReleases(label, releases, node);
    }).catch(function() {
      if (selectedLabelId !== labelId) return;
      showLabelsOverview(node);
      BR.toast("Error", "Could not load label releases", "err");
    });
  }

  function renderLabelDetailLoading(label, node) {
    var grid = node.querySelector("#labelsGrid");
    if (!grid) return;
    var labelHeader =
      '<div class="lbl-detail-header">' +
        '<button class="btn btn-sm btn-ghost" id="lblBack">\u2190 All labels</button>' +
        '<h2>' + esc(label.matchedName || label.name) + '</h2>' +
        '<span class="ct mono">Loading releases</span>' +
      '</div>';
    var placeholders = '<div class="rel-grid lbl-release-grid lbl-loading-grid" aria-live="polite">';
    for (var i = 0; i < 6; i++) {
      placeholders +=
        '<div class="rel-card lbl-loading-card in" aria-hidden="true">' +
          '<div class="rel-art"></div>' +
          '<div class="rel-cap"><div class="lbl-loading-line"></div><div class="lbl-loading-line short"></div></div>' +
        '</div>';
    }
    placeholders += '</div>';
    grid.innerHTML = labelHeader + placeholders;
    var back = grid.querySelector("#lblBack");
    if (back) back.onclick = function() { showLabelsOverview(node); };
  }

  function editSyncProfile(kind, id) {
    BR.state._matchFocus = { kind, id, edit: true };
    BR.goTo('library');
  }

  function renderLabelReleases(label, labelReleases, node, fetchedMsg) {
    var grid = node.querySelector("#labelsGrid");
    if (!grid) return;
    liveLabelReleases = labelReleases;
    labelReleases = displayRows(labelReleases, label.name);

    var filtered = labelReleases.filter(function(r) {
      return !r.dismissed;
    });

    var fetchMoreBtn = demo ? '' :
      '<div class="lbl-fetch-more" id="lblFetchMoreWrap">' +
        (fetchedMsg || label.syncIssue ? '<p class="lbl-fetch-msg" role="status">' + esc(fetchedMsg || label.syncIssue) + '</p>' : '') +
        (label.syncIssue ? '<button class="btn btn-sm" type="button" data-edit-label-profile>Edit profile links</button> ' : '') +
        '<button class="btn btn-sm" id="lblFetchMore">' + IC.search + ' Fetch ' + LABEL_FETCH_COUNT + ' more releases</button>' +
      '</div>';

    var labelHeader =
      '<div class="lbl-detail-header">' +
        '<button class="btn btn-sm btn-ghost" id="lblBack">\u2190 All labels</button>' +
        '<h2>' + esc(label.matchedName || label.name) + '</h2>' +
        '<span class="ct mono">' + filtered.length + ' release' + (filtered.length === 1 ? '' : 's') + '</span>' +
        '<a class="btn btn-sm" href="' + esc(BR.entityHistory.href({ kind: 'label', name: label.name, id: label.id })) + '">History</a>' +
        (demo ? '' : '<button class="btn btn-sm lbl-sync-btn lbl-refresh-btn" id="lblRefresh" data-id="' + esc(label.id) + '">' + IC.sync + ' Refresh</button>') +
      '</div>';

    if (!filtered.length) {
      grid.innerHTML = labelHeader +
        '<div class="lbl-empty">' +
          (demo ? '<p>No releases to show for this label.</p>' : '<p>No synced releases yet.</p>' +
          (label.syncIssue ? '' : '<p>Fetch more to explore the label\u2019s catalogue.</p>')) +
        '</div>' +
        fetchMoreBtn;
      var back = grid.querySelector("#lblBack");
      if (back) back.onclick = function() { showLabelsOverview(node); };
      bindFetchMore(label, node);
      bindLabelRefresh(label, node);
      return;
    }

    var i = 0;
    filtered.sort(function(a, b) {
      var ad = a.releaseDate || a.release_date || "";
      var bd = b.releaseDate || b.release_date || "";
      return ad < bd ? 1 : ad > bd ? -1 : 0;
    });
    var releaseRows = '<div class="rel-grid lbl-release-grid">';
    releaseRows += filtered.map(function(r) { return cardHTML(r, i++); }).join("");
    releaseRows += '</div>';

    grid.innerHTML = labelHeader + releaseRows + fetchMoreBtn;
    if (demo) applyRelSearch(node);
    animateCards(grid);
    bindGrid(node);
    var back = grid.querySelector("#lblBack");
    if (back) back.onclick = function() { showLabelsOverview(node); };
    bindFetchMore(label, node);
    bindLabelRefresh(label, node);
  }

  function bindLabelRefresh(label, node) {
    var btn = node.querySelector("#lblRefresh");
    if (!btn) return;
    btn.onclick = function(e) {
      e.stopPropagation();
      btn.disabled = true;
      renderLabelFetchButton(btn, {
        phase: "searching",
        status: "Starting refresh",
        current: label.matchedName || label.name || "",
        total: 0,
        done: 0,
        added: 0,
        startedAt: Date.now(),
      });
      var stopProgress = startLabelProgressPoll(label.id, function(prog) {
        renderLabelFetchButton(btn, prog);
      });
      var months = activeMonthsBack();
      window.API.syncLabel(label.id, months).then(function(res) {
        if (stopProgress) stopProgress();
        var added = res.added || 0;
        return window.API.getLabelReleases(label.id).then(function(lr) {
          liveLabelReleases = lr.releases || [];
          renderLabelReleases(lr.label || label, liveLabelReleases, node, res.warning);
          if (res.warning) return;
          BR.toast(esc(label.matchedName || label.name),
            added > 0 ? added + ' release' + (added === 1 ? '' : 's') + ' added' : 'No new releases',
            added > 0 ? 'ok' : '');
        });
      }).catch(function(error) {
        if (stopProgress) stopProgress();
        BR.toast('Refresh failed', error.message || 'Try again.', 'err');
        // Re-render to restore the button to its idle state
        window.API.getLabelReleases(label.id).then(function(lr) {
          renderLabelReleases(label, lr.releases || [], node);
        }).catch(function() {});
      });
    };
  }

  function bindFetchMore(label, node) {
    var edit = node.querySelector('[data-edit-label-profile]');
    if (edit) edit.onclick = () => editSyncProfile('label', label.id);
    var btn = node.querySelector("#lblFetchMore");
    if (!btn) return;
    btn.onclick = function() {
      btn.disabled = true;
      var wrap = node.querySelector("#lblFetchMoreWrap");
      renderLabelFetchMoreStatus(wrap, {
        phase: "searching",
        status: "Starting label fetch",
        current: label.matchedName || label.name || "",
        total: 0,
        done: 0,
        added: 0,
        startedAt: Date.now(),
      });
      var stopProgress = startLabelProgressPoll(label.id, function(prog) {
        renderLabelFetchMoreStatus(wrap, prog);
      });
      window.API.syncLabel(label.id, null, LABEL_FETCH_COUNT).then(function(res) {
        if (stopProgress) stopProgress();
        var added = res.added || 0;
        var msg = res.warning || (added > 0
          ? added + ' new release' + (added === 1 ? '' : 's') + ' loaded'
          : 'No more unseen releases found for this label.');
        return window.API.getLabelReleases(label.id).then(function(lr) {
          liveLabelReleases = lr.releases || [];
          renderLabelReleases(lr.label || label, liveLabelReleases, node, msg);
          if (added > 0) BR.toast(esc(label.matchedName || label.name), added + ' more release' + (added === 1 ? '' : 's') + ' loaded', 'ok');
        });
      }).catch(function(error) {
        if (stopProgress) stopProgress();
        var message = error.message || 'Couldn’t load the catalogue. Try again.';
        renderLabelReleases(error.status === 422 ? { ...label, syncIssue: message } : label, liveLabelReleases, node, message);
      });
    };
  }

  /* ── page ────────────────────────────────────── */
  BR.pages.releases = {
    render: function() {
      var tab = state.relTab || "artists";
      return '<header class="rel-header">' +
          '<div class="rel-header-inner">' +
            '<div class="rel-header-left">' +
              '<h1 class="rel-header-title">New <i>releases</i> <span class="rel-header-count" id="relCount">0</span></h1>' +
              '<div class="rel-header-pills">' +
                '<span class="pill' + (tab === "artists" ? ' active' : '') + '" data-rel-tab="artists">Artists</span>' +
                '<span class="pill' + (tab === "labels" ? ' active' : '') + '" data-rel-tab="labels">Labels</span>' +
              '</div>' +
              '<div class="rel-header-sep"></div>' +
              '<div class="rel-header-search-wrap">' +
                '<div class="search rel-header-search">' +
                '<span>' + IC.search + '</span>' +
                '<input class="input" id="relSearch"' + (demo ? ' placeholder="Search the demo catalogue" aria-label="Search the demo catalogue" aria-describedby="demoReleaseHint"' : ' placeholder="Search or add artist / label" aria-label="Search releases or add to catalog"') + ' autocomplete="off" />' +
                '<kbd>/</kbd>' +
                '</div>' +
                '<button class="btn btn-sm btn-ghost rel-add-from-search" id="relAddFromSearch" hidden></button>' +
              '</div>' +
            '</div>' +
            '<div class="rel-header-right">' +
              '<button class="btn btn-primary btn-sm" id="relSyncBtn">' +
                '<span class="sync-ico" style="display:inline-grid;place-items:center;width:16px;height:16px">' + IC.sync + '</span>' +
                '<span class="sync-label">' + (demo ? 'Refresh demo releases' : 'Check for new music') + '</span>' +
              '</button>' +
            '</div>' +
          '</div>' +
        '</header>' +
        '<div class="wrap" style="padding-top:var(--s4)">' +
        (demo ? '<p class="demo-release-hint" id="demoReleaseHint"></p><p class="demo-release-hint" id="demoReleaseNoResults" role="status" hidden>No matches in this view.</p>' : '') +
        (demo ? '' : '<section class="follow-panel" id="relFollowPanel" aria-label="Find artists and labels" hidden></section>') +
        '<div id="syncPanel" style="display:none"></div>' +
        '<div id="relArtistsView"' + (tab === "labels" ? ' style="display:none"' : '') + '>' +
          '<div class="rel-previous" id="relPrevious">' +
            '<button type="button" class="btn btn-sm" id="relPreviousButton" disabled>Load previous 3 months</button>' +
            '<div class="rel-previous-copy"><div id="relPreviousDates"></div>' +
            '<div id="relPreviousStatus" role="status" aria-live="polite"></div>' +
            '<a id="relPreviousLibrary" href="#library" hidden>Open Library</a></div>' +
          '</div>' +
          '<div id="relGrid">' + (state.relView === "loading" || !_loadedOnce ? skeletonHTML() : gridHTML()) + '</div>' +
        '</div>' +
        '<div id="relLabelsView"' + (tab === "artists" ? ' style="display:none"' : '') + '>' +
          '<div id="labelsGrid">' +
            '<div style="text-align:center;padding:48px;color:var(--text-4)">Loading labels\u2026</div>' +
          '</div>' +
        '</div></div>';
    },
    init: function(node) {
      var tab = state.relTab || "artists";
      // Tab toggle
      $$(".pill[data-rel-tab]", node).forEach(function(p) {
        p.onclick = function() {
          var t = p.dataset.relTab;
          state.relTab = t;
          $$(".pill[data-rel-tab]", node).forEach(function(x) { x.classList.toggle("active", x.dataset.relTab === t); });
          var av = node.querySelector("#relArtistsView");
          var lv = node.querySelector("#relLabelsView");
          if (av) av.style.display = t === "artists" ? "" : "none";
          if (lv) lv.style.display = t === "labels" ? "" : "none";
          if (t === "labels") {
            if (demo) selectedLabelId = null;
            loadLabels(node);
          }
          refreshAddButton(node);
          if (demo) applyRelSearch(node);
        };
      });
      if (tab === "labels") loadLabels(node);

      var total = liveReleases.length;
      var cnt = document.querySelector("#relCount"); if (cnt && total > 0) BR.countUp(cnt, total, { dur: 900 });
      if (state.relView !== "loading") animateCards(node);

      var search = $("#relSearch", node);
      var finder = demo ? null : BR.follow.mount($("#relFollowPanel", node), function(result) { return verifyReleaseFollow(result, node); });
      function openSearch(button) {
        if (demo) return addFromSearch(node, button);
        finder.open(search.value, state.relTab === 'labels' ? 'label' : 'artist');
      }
      if (search) search.oninput = function(e) {
        refreshAddButton(node);
        if (demo) { applyRelSearch(node); return; }
        finder.reset();
        if (e?.inputType === 'insertFromPaste' && BR.follow.urlLike(search.value.trim())) finder.open(search.value);
        // When the field is cleared, reveal everything; otherwise apply the query.
        if (!search.value) {
          $$(".rel-card", node).forEach(function(c) { c.style.display = ""; });
          $$(".rel-month-sep", node).forEach(function(sep) { sep.style.display = ""; });
        } else {
          applyRelSearch(node);
        }
      };
      if (search) search.onkeydown = function(e) {
        if (e.key !== "Enter" || e.isComposing) return;
        var addBtn = node.querySelector("#relAddFromSearch");
        if (!addBtn || addBtn.disabled || (demo && addBtn.hidden) || !search.value.trim()) return;
        e.preventDefault();
        openSearch(addBtn);
      };

      var addBtn = node.querySelector("#relAddFromSearch");
      if (addBtn) addBtn.onclick = function() { openSearch(addBtn); };
      refreshAddButton(node);

      bindGrid(node);
      var fab = $("#relSyncBtn", node);
      if (fab) fab.onclick = function() { if (demo) refreshDemoReleases(node, fab); else doSync(node); };
      bindEmptySeed(node);

      bindPrevious(node);
      loadReleases().then(function() { if (node.isConnected) renderGrid(node); });
    },
  };

  function dateRange(range) {
    if (range && exactDate(range.since) && exactDate(range.until) && range.since <= range.until) {
      return { since: range.since, until: range.until };
    }
    throw new Error('Invalid previous release dates');
  }

  function rangeText(range) { return range.since + ' to ' + range.until; }
  function sameRange(a, b) { return a.since === b.since && a.until === b.until; }
  function previousAccount() { return demo ? 'demo' : state.user?.id; }
  function releaseMonths() { return state._settings?.monthsBack || 3; }

  function paintPrevious() {
    var button = document.querySelector('#relPreviousButton');
    if (!button) return;
    button.textContent = previous.busy === 'dates' ? 'Checking dates' : previous.busy ? 'Loading previous releases' :
      previous.refresh ? 'Retry updating releases' : previous.next ? 'Load previous 3 months' : 'Retry loading dates';
    button.disabled = false;
    button.setAttribute('aria-disabled', String(!!previous.busy));
    document.querySelector('#relPreviousDates').textContent = previous.next ? 'Next: ' + rangeText(previous.next) : '';
    document.querySelector('#relPreviousStatus').textContent = previous.message || '';
    document.querySelector('#relPreviousLibrary').hidden = !previous.unlinked;
  }

  async function checkPrevious(view) {
    view.busy = 'dates';
    view.message = '';
    view.unlinked = 0;
    paintPrevious();
    try {
      view.months = releaseMonths();
      view.next = dateRange(await window.API.getPreviousReleaseWindow(view.months));
    }
    catch (_) { view.message = 'Could not load previous release dates. Try again.'; }
    finally {
      view.busy = null;
      if (view === previous && view.account === previousAccount()) paintPrevious();
    }
  }

  function bindPrevious(node) {
    var button = node.querySelector('#relPreviousButton');
    if (!button) return;
    var account = previousAccount();
    if (previous.account !== account) previous = { account: account };
    var view = previous;
    node.querySelector('#relPreviousLibrary').onclick = function(event) {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      BR.goTo('library');
    };
    button.onclick = function() {
      if (view.busy) return;
      if (!view.next) checkPrevious(view);
      else loadPrevious(view, node);
    };
    if (!view.busy && !view.refresh && !view.retryRange) checkPrevious(view);
    else paintPrevious();
  }

  async function loadPrevious(view, node) {
    var requested = view.retryRange || view.next;
    var stillActive = function() { return node.isConnected && state.route === 'releases' && state.relTab !== 'labels'; };
    var updated = false;
    view.busy = 'releases';
    view.message = '';
    paintPrevious();
    try {
      if (!view.refresh) {
        var total = 0, unlinked = 0, skipped = 0, partial = false, fault;
        for (var attempt = 1; attempt <= 6; attempt++) {
          var result;
          try {
            result = await window.API.loadPreviousReleaseWindow(requested, view.months);
            if (!sameRange(requested, dateRange(result)) || !Number.isSafeInteger(result.added) || result.added < 0 || typeof result.partial !== 'boolean') {
              throw new Error('Invalid previous release result');
            }
            view.next = dateRange(result.next);
          } catch (error) {
            fault = error;
            break;
          }
          view.retryRange = null;
          total += result.added;
          partial = result.partial;
          unlinked = result.unlinked || 0;
          skipped = Math.max(skipped, result.skippedSources || 0);
          // continueWindow attests to checkpoint progress even when no new rows were added.
          if (!partial || result.continueWindow !== true || !sameRange(requested, view.next) || !stillActive() ||
              view !== previous || view.account !== previousAccount() || attempt === 6) break;
          view.message = total + ' added so far. Still checking ' + rangeText(requested) + '.';
          paintPrevious();
        }
        var message = total ? total + (total === 1 ? ' release added for ' : ' releases added for ') : 'No releases added for ';
        if (fault?.status === 409 && fault.next) {
          view.next = dateRange(fault.next);
          view.retryRange = null;
          view.refresh = 'The next dates changed. Check them before loading more.';
        } else {
          if (fault) view.retryRange = requested;
          if (fault && attempt === 1) throw fault;
          var unfinished = fault || (partial && (!skipped || sameRange(requested, view.next)));
          view.refresh = message + rangeText(requested) + '.' + (unfinished ? ' The scan didn’t finish.' : '');
        }
        if (skipped > 0) view.refresh += skipped === 1 ? ' 1 source was skipped.' : ' ' + skipped + ' sources were skipped.';
        view.unlinked = unlinked;
        if (unlinked > 0) view.refresh += unlinked === 1 ? ' 1 follow needs a supported catalogue link.' : ' ' + unlinked + ' follows need supported catalogue links.';
      }
      if (view !== previous || view.account !== previousAccount()) return;
      if (!await loadReleases(view.months)) throw new Error('Release grid refresh failed');
      if (view !== previous || view.account !== previousAccount()) return;
      view.message = view.refresh;
      view.refresh = null;
      updated = true;
    } catch (_) {
      view.message = view.refresh ? 'Could not update the release grid. Try again.' : 'Could not load previous releases. Try again.';
    } finally {
      view.busy = null;
      if (view === previous && view.account === previousAccount()) {
        var spot = updated ? releaseScrollSpot() : null;
        paintPrevious();
        if (updated) renderGrid(document, spot);
      }
    }
  }

  function handleLimitReached(btn) {
    if (btn) {
      btn.disabled = false;
      refreshAddButton(btn.closest(".view-enter") || document);
    }
  }

  async function refreshDemoReleases(node, button) {
    button.disabled = true;
    try {
      var result = await window.API.startReleaseSync();
      if (!result.ok) throw new Error('Demo refresh failed');
      await loadReleases();
      if (!node.isConnected) return;
      renderGrid(node);
      if (state.relTab === 'labels') {
        if (selectedLabelId && liveLabels.some(function(label) { return label.id === selectedLabelId; })) openLabelDetail(selectedLabelId, node);
        else loadLabels(node);
      }
      BR.toast('Demo releases refreshed', '', 'ok');
    } catch (_) {
      BR.toast('Could not refresh demo releases', 'Try again.', 'err');
    } finally {
      button.disabled = false;
    }
  }

  async function followDemoSearch(node, btn, inp, name, addingLabel) {
    var match = findByName(demo.catalogue[addingLabel ? 'labels' : 'artists'], name);
    if (!match) return;
    btn.disabled = true;
    try {
      var result = addingLabel ? await window.API.ingestLabels([match.name]) : await window.API.ingestArtists([match.name]);
      if (!result.ok || result.error) throw new Error('Demo follow failed');
      var followed = addingLabel ? await refreshLabelsFromAPI() : await refreshArtistsFromAPI();
      var entry = findByName(followed, match.name);
      if (!entry) throw new Error('Demo follow not found');
      inp.value = '';
      if (addingLabel) {
        if (state.relTab === 'labels') openLabelDetail(entry.id, node);
      } else {
        await loadReleases();
        if (node.isConnected) renderGrid(node);
      }
      BR.toast('Following', match.name, 'ok');
    } catch (_) {
      BR.toast('Could not follow ' + match.name, 'Try again.', 'err');
    } finally {
      btn.disabled = false;
      refreshAddButton(node);
    }
  }

  function addFromSearch(node, btn) {
    var inp = node.querySelector('#relSearch');
    if (!demo || !inp?.value.trim()) return;
    return followDemoSearch(node, btn, inp, inp.value.trim(), state.relTab === 'labels');
  }

  async function verifyReleaseFollow(result, node) {
    const items = await (result.kind === 'artist' ? refreshArtistsFromAPI() : refreshLabelsFromAPI());
    if (node?.isConnected && result.kind === 'label' && state.relTab === 'labels') renderLabelsView(node);
    return items.some(item => item.id === result.id);
  }

  // Apply the current #relSearch query to the rendered cards (display toggling +
  // month-separator hiding). Extracted so it can be re-applied after renderGrid,
  // which rebuilds the grid and would otherwise drop an active search.
  function applyRelSearch(scope) {
    scope = scope || document;
    var search = scope.querySelector("#relSearch");
    if (!search || (!demo && !search.value)) return;
    var q = (demo ? search.value.trim() : search.value).toLowerCase();
    if (demo) {
      var panel = scope.querySelector(state.relTab === 'labels' ? '#relLabelsView' : '#relArtistsView');
      var cards = panel ? $$('.rel-card:not(.lbl-loading-card)', panel) : [];
      var visible = 0;
      cards.forEach(function(card) {
        var match = !q || (card.querySelector('.rel-cap')?.textContent || '').toLowerCase().includes(q);
        card.style.display = match ? '' : 'none';
        if (match) visible++;
      });
      var noResults = scope.querySelector('#demoReleaseNoResults');
      if (noResults) noResults.hidden = !q || !cards.length || visible > 0;
      if (!panel) return;
      scope = panel;
    } else {
      $$(".rel-card", scope).forEach(function(c) {
        var a = (c.querySelector(".a") || {}).textContent || "";
        c.style.display = (!q || a.toLowerCase().indexOf(q) >= 0) ? "" : "none";
      });
    }
    $$(".rel-month-sep", scope).forEach(function(sep) {
      var next = sep.nextElementSibling, hasVisible = false;
      while (next && !next.classList.contains("rel-month-sep")) {
        if (next.classList.contains("rel-card") && next.style.display !== "none") { hasVisible = true; break; }
        next = next.nextElementSibling;
      }
      sep.style.display = hasVisible ? "" : "none";
    });
  }

  function releaseScrollSpot() {
    var main = document.querySelector('#main');
    var grid = document.querySelector('#relGrid');
    if (!main?.scrollTop || !grid) return null;
    var headerBottom = document.querySelector('.rel-header').getBoundingClientRect().bottom;
    var card = $$('.rel-card', grid).find(function(item) {
      var rect = item.getBoundingClientRect();
      return rect.height && rect.bottom > headerBottom && rect.top < main.getBoundingClientRect().bottom;
    });
    return card ? { id: card.dataset.id, top: card.getBoundingClientRect().top } : null;
  }

  function renderGrid(node, spot) {
    var scope = (node && node.isConnected) ? node : document;
    var g = scope.querySelector("#relGrid"); if (!g) return;
    var main = document.querySelector('#main');
    var scroll = main?.scrollTop;
    g.innerHTML = (state.relView === "loading" || !_loadedOnce) ? skeletonHTML() : gridHTML();
    animateCards(scope); bindGrid(scope);
    var cnt = scope.querySelector("#relCount");
    if (cnt) cnt.textContent = liveReleases.length;
    bindEmptySeed(scope);
    applyRelSearch(scope); // keep an active search applied across re-renders
    if (scroll) main.scrollTop = scroll;
    if (spot) {
      var card = g.querySelector('.rel-card[data-id="' + CSS.escape(spot.id) + '"]');
      if (card?.getClientRects().length) main.scrollTop += card.getBoundingClientRect().top - spot.top;
    }
  }

  function purchaseActionLabel(saved) {
    return saved ? (demo ? 'View purchase list' : 'In purchase list') : 'Add release to purchase list';
  }

  function updateCardActionState(card, rel) {
    if (!card || !rel) return;
    var q = card.querySelector(".rel-queue");
    var queued = state.queue.has(rel.id);
    if (q) {
      q.classList.toggle("on", queued);
      q.title = queued ? "Remove from playlist queue" : "Add release to playlist queue";
      q.setAttribute("aria-label", q.title);
      var qLabel = q.querySelector(".rel-action-label");
      if (qLabel) qLabel.textContent = queued ? "Queued" : "Playlist";
    }
    var b = card.querySelector(".rel-buy");
    var purchased = isReleasePurchased(rel);
    if (b) {
      b.classList.toggle("on", purchased);
      b.title = purchaseActionLabel(purchased);
      b.setAttribute("aria-label", b.title);
      var bLabel = b.querySelector(".rel-action-label");
      if (bLabel) bLabel.textContent = purchased ? "In buy list" : "Buy list";
    }
  }

  function updateDemoCardActions(rel) {
    $$('.rel-card[data-id]').forEach(function(card) {
      if (card.dataset.id === rel.id) updateCardActionState(card, rel);
    });
  }

  function toggleQueueFromCard(rel, card) {
    if (!rel || !rel.id) return;
    if (state.queue.has(rel.id)) {
      state.queue.delete(rel.id);
      BR.toast("Playlist queue", (rel.title || "Release") + " removed", "");
    } else {
      state.queue.add(rel.id);
      BR.toast("Playlist queue", (rel.title || "Release") + " added", "ok");
    }
    BR.persist();
    updateCardActionState(card, rel);
  }

  function addReleaseToPurchase(rel, btn, done) {
    if (!rel || !rel.title) return Promise.resolve(null);
    if (isReleasePurchased(rel)) {
      BR.toast("Already added", (rel.title || "Release") + " is in your buy list", "");
      if (done) done(null);
      return Promise.resolve(null);
    }
    var cv = DATA.cover ? DATA.cover(releaseArtistName(rel) + rel.title + (rel.id || "")) : { bg: "var(--surface-2)", motif: "" };
    if (btn) btn.disabled = true;
    return window.API.addPurchaseItem(purchasePayload(rel)).then(function(res) {
      if (btn) btn.disabled = false;
      if (!res || !res.ok || !res.item) {
        BR.toast("Error", (res && res.error) || "Could not add to buy list", "err");
        if (done) done(null);
        return null;
      }
      var item = res.item;
      item.cover = cv;
      if (!BR.state.purchase.some(function(p) { return p.id === item.id; })) BR.state.purchase.push(item);
      BR.persist();
      BR.renderRail();
      BR.toast("Buy List", (rel.title || "Release") + " added", "ok");
      if (done) done(item);
      return item;
    }).catch(function() {
      if (btn) btn.disabled = false;
      BR.toast("Error", "Could not add to buy list", "err");
      if (done) done(null);
      return null;
    });
  }

  function removeArtistCardsFromDom(artistId, artistName) {
    var key = normName(artistName);
    $$(".rel-card[data-id]", document).forEach(function(c) {
      var sameId = artistId && c.dataset.artistId === artistId;
      var sameName = key && normName(c.dataset.artistName || "") === key;
      if (sameId || sameName) c.remove();
    });
    updateLabelReleaseCount();
  }

  function updateLabelReleaseCount() {
    var ct = document.querySelector("#labelsGrid .lbl-detail-header .ct");
    if (!ct) return;
    ct.textContent = liveLabelReleases.length + ' release' + (liveLabelReleases.length === 1 ? '' : 's');
  }

  function showUnfollowArtistConfirm(rel) {
    var artistId = releaseArtistId(rel);
    var artistName = releaseArtistName(rel);
    if (!artistId) {
      BR.toast("Artist link missing", "Open the release detail to manage this artist.", "warn");
      return;
    }
    var count = liveReleases.concat(liveLabelReleases || []).filter(function(r) {
      return releaseArtistId(r) === artistId || normName(releaseArtistName(r)) === normName(artistName);
    }).length;
    var overlay = document.createElement("div");
    overlay.className = "rel-confirm-backdrop";
    overlay.innerHTML =
      '<div class="rel-confirm" role="dialog" aria-modal="true" aria-labelledby="relConfirmTitle">' +
        '<button type="button" class="rel-confirm-x" aria-label="Cancel">' + (IC.x || "\u00d7") + '</button>' +
        '<p class="eyebrow">Danger zone</p>' +
        '<h2 id="relConfirmTitle">Unfollow ' + esc(artistName || "artist") + '?</h2>' +
        '<p>This removes the artist from your library and deletes ' + count + ' visible release' + (count === 1 ? '' : 's') + ' by this artist from BandRaven.</p>' +
        '<div class="rel-confirm-actions">' +
          '<button type="button" class="btn btn-sm btn-ghost" id="relConfirmCancel">Cancel</button>' +
          '<button type="button" class="btn btn-sm btn-danger" id="relConfirmDelete">' + (IC.trash || "") + ' Unfollow and delete</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(overlay);
    requestAnimationFrame(function() { overlay.classList.add("show"); });
    function close() {
      overlay.classList.remove("show");
      setTimeout(function() { overlay.remove(); }, 180);
    }
    overlay.onclick = function(e) { if (e.target === overlay) close(); };
    overlay.querySelector(".rel-confirm-x").onclick = close;
    overlay.querySelector("#relConfirmCancel").onclick = close;
    overlay.querySelector("#relConfirmDelete").onclick = function() {
      var btn = overlay.querySelector("#relConfirmDelete");
      btn.disabled = true;
      btn.innerHTML = (IC.sync || "") + " Deleting...";
      window.API.deleteArtistReleases(artistId).then(function() {
        return window.API.deleteArtists([artistId]);
      }).then(function() {
        var removeKey = normName(artistName);
        var removedIds = [];
        liveReleases = liveReleases.filter(function(r) {
          var remove = releaseArtistId(r) === artistId || normName(releaseArtistName(r)) === removeKey;
          if (remove && r.id) removedIds.push(r.id);
          return !remove;
        });
        liveLabelReleases = (liveLabelReleases || []).filter(function(r) {
          var remove = releaseArtistId(r) === artistId || normName(releaseArtistName(r)) === removeKey;
          if (remove && r.id) removedIds.push(r.id);
          return !remove;
        });
        removedIds.forEach(function(id) { state.queue.delete(id); });
        state.libArtists = state.libArtists.filter(function(a) { return a.id !== artistId; });
        state.liveReleaseCount = liveReleases.length;
        BR.persist();
        BR.renderRail();
        close();
        var scope = activeReleaseNode(document);
        if ((state.relTab || "artists") === "artists") renderGrid(scope);
        else removeArtistCardsFromDom(artistId, artistName);
        BR.toast("Artist removed", (artistName || "Artist") + " and their releases were removed", "ok");
        refreshArtistsFromAPI().catch(function() {});
      }).catch(function() {
        btn.disabled = false;
        btn.innerHTML = (IC.trash || "") + " Unfollow and delete";
        BR.toast("Could not delete artist", "Try again from the Library page.", "err");
      });
    };
  }

  function animateCards(scope) {
    if (BR.prefersReduced && BR.prefersReduced()) { $$(".rel-card", scope || document).forEach(function(c) { c.classList.add("in"); }); return; }
    $$(".rel-card", scope || document).forEach(function(c) { requestAnimationFrame(function() { c.classList.add("in"); }); });
  }

  function bindGrid(node) {
    var scope = node.querySelector(state.relTab === 'labels' ? '#labelsGrid' : '#relGrid') || node;
    if (!demo) observeCards(scope, '.rel-card[data-id]', hydrateReleaseCard);
    $$(".rel-card", node).forEach(function(card) {
      card.onclick = function(e) {
        if (e.target.closest(".rel-act, .rel-card-action, a")) return;
        openDetail(card.dataset.id);
      };
      var rel = findReleaseById(card.dataset.id);
      if (!rel) return;
      bindCardPlayer(card, rel);
      var delBtn = card.querySelector(".rel-del");
      if (delBtn) delBtn.onclick = function(e) {
        e.stopPropagation();
        dismissCard(card.dataset.id, card);
      };
      var queueBtn = card.querySelector(".rel-queue");
      if (queueBtn) queueBtn.onclick = function(e) {
        e.stopPropagation();
        toggleQueueFromCard(rel, card);
      };
      var buyBtn = card.querySelector(".rel-buy");
      if (buyBtn) buyBtn.onclick = function(e) {
        e.stopPropagation();
        if (demo && isReleasePurchased(rel)) { state._plQ = ''; BR.goTo('purchase'); return; }
        addReleaseToPurchase(rel, buyBtn, function() { updateCardActionState(card, rel); });
      };
      var unfollowBtn = card.querySelector(".rel-unfollow");
      if (unfollowBtn) unfollowBtn.onclick = function(e) {
        e.stopPropagation();
        showUnfollowArtistConfirm(rel);
      };
    });
    bindFilterBar(node);
  }

  function bindCardPlayer(card, rel) {
    var playerBtn = card.querySelector('.rel-card-player');
    if (!playerBtn) return;
    playerBtn.onclick = function(e) {
      e.stopPropagation();
      var track = cardPreview(rel);
      if (track) BR.player.playPreview(rel, track.name || rel.title, track.previewUrl, playerBtn);
      else BR.player.open(rel, playerBtn);
    };
  }

  function hydrateReleaseCard(card, row, retried) {
    var rel = row || findReleaseById(card.dataset.id);
    if (!rel) return;
    var playable = BR.player.sources(rel).some(source => source.src);
    if (playable && coverURL(rel.coverUrl || rel.cover_url)) return;
    var account = previousAccount();
    releaseMedia(rel).then(function(media) {
      if (!media || !card.isConnected || account !== previousAccount()) return;
      applyReleaseMedia(rel, media);
      var art = card.querySelector('.rel-art');
      var cover = coverURL(rel.coverUrl || rel.cover_url);
      if (cover && art && !art.querySelector('img')) art.insertAdjacentHTML('beforeend', coverImage(cover));
      var actions = card.querySelector('.rel-save-actions');
      if (!playable && actions && !actions.querySelector('.rel-card-player')) {
        actions.insertAdjacentHTML('afterbegin', cardPlayerHTML(rel));
        bindCardPlayer(card, rel);
      }
      var sources = card.querySelector('.rel-srcs');
      if (sources) sources.innerHTML = sourceBadge(rel);
      if (media.incomplete && !retried) setTimeout(function() {
        if (card.isConnected && account === previousAccount()) hydrateReleaseCard(card, rel, true);
      }, mediaRetryDelay);
    });
  }

  function dismissCard(id, card) {
    if (!id) return;
    var ids = new Set(findReleaseById(id)?._releaseIds || [id]);
    ids.forEach(function(value) {
      state.dismissed.add(value);
      state.queue.delete(value);
      window.API.dismissRelease(value).catch(function() {});
    });
    BR.persist();
    // Also remove from liveReleases so it doesn't come back on renderGrid
    liveReleases = liveReleases.filter(function(r) { return !ids.has(r.id); });
    liveLabelReleases = (liveLabelReleases || []).filter(function(r) { return !ids.has(r.id); });
    state.liveReleaseCount = liveReleases.length;
    if (card) {
      // Find the preceding month separator so we can clean it up if the section empties
      var sep = null;
      var prev = card.previousElementSibling;
      while (prev) {
        if (prev.classList.contains("rel-month-sep")) { sep = prev; break; }
        prev = prev.previousElementSibling;
      }
      card.style.opacity = "0"; card.style.transform = "scale(0.95)"; card.style.transition = "all 0.2s";
      setTimeout(function() {
        card.remove();
        if (sep) {
          var sibling = sep.nextElementSibling, hasCards = false;
          while (sibling && !sibling.classList.contains("rel-month-sep")) {
            if (sibling.classList.contains("rel-card")) { hasCards = true; break; }
            sibling = sibling.nextElementSibling;
          }
          if (!hasCards) sep.remove();
        }
        updateLabelReleaseCount();
        var cnt = document.querySelector("#relCount");
        if (cnt) cnt.textContent = liveReleases.length;
      }, 200);
    }
  }

  /* ── sync + live progress ────────────────────── */
  var syncing = false;
  var _progressInterval = null;

  function setSyncBtn(loading) {
    var btn = document.querySelector("#relSyncBtn");
    if (!btn) return;
    btn.classList.toggle("syncing", loading);
    btn.disabled = loading;
    var label = btn.querySelector(".sync-label");
    if (label) label.textContent = loading ? "Checking…" : "Check for new music";
  }

  function fmtEta(ms) {
    if (ms <= 0) return "";
    var s = Math.round(ms / 1000);
    if (s < 60) return "~" + s + "s left";
    return "~" + Math.ceil(s / 60) + "m left";
  }

  function showPanel(html) {
    var p = document.querySelector("#syncPanel");
    if (p) { p.style.display = ""; p.innerHTML = html; }
  }
  function ensurePanel() {
    var p = document.querySelector("#syncPanel");
    if (!p) return;
    if (!p.querySelector(".sync-bar-fill")) {
      p.style.display = "";
      p.innerHTML =
        '<div class="sync-panel">' +
          '<div class="sync-panel-head">' +
            '<span class="sync-panel-status"></span>' +
            '<span class="sync-panel-meta"></span>' +
          '</div>' +
          '<div class="sync-bar-track">' +
            '<div class="sync-bar-fill"></div>' +
          '</div>' +
        '</div>';
    }
  }
  function hidePanel() {
    var p = document.querySelector("#syncPanel");
    if (p) { p.style.display = "none"; p.innerHTML = ""; }
  }

  function renderPanel(prog, startedAt) {
    if (!prog || prog.phase === "idle") { hidePanel(); return; }
    ensurePanel();

    var totalJobs = prog.total || 0;
    var doneJobs = (prog.done || 0) + (prog.labelDone || 0);
    var pct = totalJobs > 0 ? Math.round(Math.min(100, (doneJobs / totalJobs) * 100)) : 0;
    if (prog.phase === "done") pct = 100;

    var eta = "";
    if (doneJobs > 1 && totalJobs > doneJobs) {
      var elapsed = Date.now() - startedAt;
      var msPerJob = elapsed / doneJobs;
      eta = fmtEta(msPerJob * (totalJobs - doneJobs));
    }

    var statusLine = prog.phase === "done"
      ? "Done"
      : (prog.current || prog.labelCurrent)
        ? "Searching <strong>" + esc(prog.current || prog.labelCurrent || "") + "</strong>" + (prog.sources ? " \u2014 " + esc(prog.sources) : "")
        : "Starting\u2026";

    var metaParts = [];
    var artistTotal = (prog.total || 0) - (prog.labelTotal || 0);
    if (artistTotal > 0) metaParts.push(prog.done + " of " + artistTotal + " artists");
    if (prog.labelTotal > 0) metaParts.push(prog.labelDone + " of " + prog.labelTotal + " labels");
    if (prog.added > 0) metaParts.push(prog.added + " found");
    if (eta) metaParts.push(eta);

    var metaLine = prog.phase === "done"
      ? (prog.added > 0
          ? prog.added + " new release" + (prog.added === 1 ? "" : "s") + " found"
          : "Up to date")
      : metaParts.length > 0
        ? metaParts.join(" \u00b7 ")
        : "";

    var p = document.querySelector("#syncPanel");
    var status = p && p.querySelector(".sync-panel-status");
    var meta = p && p.querySelector(".sync-panel-meta");
    var bar = p && p.querySelector(".sync-bar-fill");
    if (status) status.innerHTML = statusLine;
    if (meta) meta.innerHTML = metaLine;
    if (bar) {
      bar.style.width = pct + "%";
      bar.classList.toggle("done", prog.phase === "done");
    }
  }

  function doSync(node) {
    if (syncing) return;
    syncing = true;
    var countBefore = liveReleases.length;
    var startedAt = Date.now();
    setSyncBtn(true);
    // Show panel immediately — renders skeleton progress while we wait for first API response
    renderPanel({ phase: "searching", total: 0, done: 0, current: "", sources: "", added: 0 }, startedAt);

    window.API.startReleaseSync().then(function(res) {
      if (!res?.ok || res.error) throw Error(res?.error || 'Try again.');
      var total = (res && res.total) || 0;
      if (total === 0) {
        hidePanel();
        return loadReleases().then(function() {
          state.relView = "ready"; renderGrid(node); setSyncBtn(false);
          BR.toast("Library", "Follow an artist or label first.", "");
          syncing = false;
        });
      }

      // Poll progress every 1.5s for panel; reload releases every 5s so cards appear live
      var relPollTimer, done = false;

      function pollProgress() {
        window.API.getSyncProgress().then(function(prog) {
          renderPanel(prog, startedAt);
          if (prog.phase === "done") {
            clearInterval(relPollTimer);
            clearInterval(_progressInterval);
            _progressInterval = null;
            done = true;
            loadReleases().then(function() {
              state.relView = "ready";
              renderGrid(node);
              setSyncBtn(false);
              var added = liveReleases.length - countBefore;
              var msg = added > 0
                ? added + " new release" + (added === 1 ? "" : "s") + " added"
                : liveReleases.length > 0 ? "Up to date — " + liveReleases.length + " releases" : "No releases found";
              if (prog.issues?.length) {
                showPanel('<section class="sync-panel" aria-label="Catalogue sync results"><div><strong>Some catalogues could not be fully checked</strong></div><ul>' + prog.issues.map(issue =>
                  '<li><strong>' + esc(issue.name || issue.kind) + '</strong>: ' + esc(issue.message) +
                  (issue.edit ? ' <button type="button" class="btn btn-sm" data-edit-sync="' + esc(issue.id) + '" data-kind="' + esc(issue.kind) + '">Edit profile links</button>' : '') + '</li>').join('') + '</ul></section>');
                $$('#syncPanel [data-edit-sync]', node).forEach(button => {
                  button.onclick = () => editSyncProfile(button.dataset.kind, button.dataset.editSync);
                });
                BR.toast('Sync needs attention', 'See the catalogue results above the release list.', 'warn');
              } else {
                BR.toast("Sync complete", msg, added > 0 ? "ok" : "");
                setTimeout(hidePanel, 2000);
              }
              syncing = false;
              // Artwork backfill
              window.API.resolveArtwork().catch(function() {});
              startArtPoll(node);
            });
          }
        }).catch(function() {});
      }

      // Poll progress every 1.5s; poll releases every 6s so cards appear as they're found
      var progressInterval = setInterval(pollProgress, 1500);
      relPollTimer = setInterval(function() {
        if (done) { clearInterval(relPollTimer); return; }
        loadReleases().then(function() { state.relView = "ready"; renderGrid(node); });
      }, 6000);

      // Store interval ref so the done handler can clear it
      _progressInterval = progressInterval;

      // Safety timeout — give up after max(90s, total*6s)
      var maxMs = Math.max(90000, total * 6000);
      setTimeout(function() {
        if (!done) {
          clearInterval(_progressInterval); _progressInterval = null;
          clearInterval(relPollTimer);
          hidePanel();
          loadReleases().then(function() { state.relView = "ready"; renderGrid(node); });
          setSyncBtn(false);
          BR.toast('Sync is still running', 'Check again shortly to see the result.', 'warn');
          syncing = false;
        }
      }, maxMs);

    }).catch(function(error) {
      hidePanel();
      loadReleases().then(function() { state.relView = "ready"; renderGrid(node); });
      setSyncBtn(false);
      BR.toast("Sync failed", error.message || 'Check your connection and try again.', "err");
      syncing = false;
    });
  }

  function startArtPoll(node) {
    var polls = 0;
    async function artPoll() {
      if (!node.isConnected) return;
      var revision = feedRevision;
      var account = previousAccount();
      try {
        // Artwork work updates recent rows. Never traverse the archive on a timer
        // or replace the full feed with the first page.
        var page = await window.API.getReleases(null, releaseMonths());
        if (!node.isConnected || revision !== feedRevision || account !== previousAccount()) return;
        var covers = new Map((page.releases || []).map(function(row) { return [row.id, row.coverUrl || row.cover_url]; }));
        var changed = false;
        liveReleases.forEach(function(row) {
          var cover = covers.get(row.id);
          if (cover && (row.coverUrl || row.cover_url) !== cover) { row.coverUrl = cover; changed = true; }
        });
        if (changed) renderGrid(node, releaseScrollSpot());
      } catch (_) { /* Retry tolerates transient artwork reads. */ }
      finally { if (node.isConnected && ++polls < 8) setTimeout(artPoll, 4000); }
    }
    setTimeout(artPoll, 3000);
  }

  async function loadReleases(months = releaseMonths()) {
    var revision = ++feedRevision;
    var account = previousAccount();
    try {
      var rows = new Map(), cursors = new Set(), cursor, scoped = !!demo;
      do {
        var res = await window.API.getReleases(cursor, months);
        if (!Array.isArray(res.releases)) throw new Error('Release feed unavailable');
        if (revision !== feedRevision || account !== previousAccount()) return false;
        scoped = scoped || Object.hasOwn(res, 'nextCursor');
        res.releases.forEach(function(row) { if (!rows.has(row.id)) rows.set(row.id, row); });
        cursor = res.nextCursor;
        if (cursor) {
          if (cursors.has(cursor)) throw new Error('The release feed repeated a cursor');
          cursors.add(cursor);
        }
      } while (cursor);
      liveReleases = Array.from(rows.values());
      serverScopedFeed = scoped;
      state.liveReleaseCount = liveReleases.length;
      window.BR._liveReleases = liveReleases;
      return true;
    } catch (e) { console.error("loadReleases", e); return false; }
    finally { if (revision === feedRevision) _loadedOnce = true; }
  }

  BR.getReleaseFeed = async function() {
    if (!_loadedOnce || !liveReleases.length) await loadReleases();
    return liveReleases;
  };

  BR.releaseCards = Object.freeze({ group: dedupeReleaseRows, render: cardHTML, art: artHTML,
    labelCovers: labelCovers, paintLabelCovers: paintLabelCovers,
    // History cards are read-only unless the caller deliberately uses the Releases feed.
    bindPlayer: bindCardPlayer,
    hydrate: hydrateReleaseCard,
  });

  /* ── detail sheet ────────────────────────────── */
  function openDetail(id, onQueueChange, scopedRow) {
    var rel = scopedRow?.id === id ? scopedRow :
      findReleaseById(id) || (demo && demo.catalogue.releases.find(function(r) { return r.id === id; }));
    if (!rel) return;

    BR.player.openSheetId = id;
    // For link-only releases keep the stored data and offer the original.
    var links = releaseLinks(rel);
    if (!demo && links.bandcamp && !BR.player.sources(rel).some(function(source) {
      return source.key === "bandcamp" && source.src;
    })) {
      BR.openSheet("");
      renderDetailSheet(rel, onQueueChange);
      return;
    }

    // Show sheet immediately with loading state
    BR.openSheet(sheetLoadingHTML(rel));
    document.getElementById("sheetClose").onclick = BR.closeSheet;
    document.getElementById("scrim").onclick = BR.closeSheet;

    // Fetch existing rich details, never as a side effect of loading a player.
    window.API.getRelease(id).then(function(res) {
      if (BR.player.openSheetId !== id) return;
      var enriched = Object.assign({}, rel, { deepLinks: Object.assign({}, releaseLinks(res.release), releaseLinks(rel)),
        coverUrl: rel.coverUrl || res.release?.coverUrl,
        tracks: rel.tracks?.length ? rel.tracks : res.release?.tracks });
      renderDetailSheet(enriched, onQueueChange);
    }).catch(function() {
      if (BR.player.openSheetId === id) renderDetailSheet(rel, onQueueChange);
    });
  }

  function sheetLoadingHTML(rel) {
    return '<div class="sheet-hero">' + artHTML(rel, "") +
      '<button class="sheet-close" id="sheetClose">' + IC.x + '</button></div>' +
      '<div class="sheet-footer">' +
        '<div class="sheet-titleblock">' +
          '<p class="eyebrow">' +
            esc(rel.artistName || rel.artist_name || "") +
            ' \u00b7 ' + esc(rel.title) +
            (rel.label ? ' \u00b7 ' + esc(rel.label) : '') +
          '</p>' +
        '</div>' +
        '<div class="sheet-meta">' +
          (rel.releaseDate || rel.release_date ? '<span class="chip mono">' + esc(rel.releaseDate || rel.release_date) + '</span>' : '') +
        '</div>' +
        '<div style="display:flex;align-items:center;gap:8px;color:var(--text-4);font-size:13px;padding:var(--s3) 0">' +
          '<span class="spin" style="width:14px;height:14px;border:2px solid var(--line-3);border-top-color:var(--accent);border-radius:50%;display:inline-block;animation:spin 700ms linear infinite"></span>' +
          'Loading\u2026' +
        '</div>' +
      '</div>';
  }

  function renderDetailSheet(rel, onQueueChange) {
    var sheet = document.querySelector("#sheet");
    if (!sheet) return;

    var links = demo ? {} : rel.deepLinks || rel.deep_links || {};
    var providers = demo ? [] : BR.player.sources(rel);
    var bandcampUrl = providers.find(function(p) { return p.key === "bandcamp"; })?.href;
    var appleUrl = providers.find(function(p) { return p.key === "apple"; })?.href;
    var discogsUrl = links.discogs || "";
    var musicbrainzUrl = /^https:\/\/musicbrainz\.org\/release\/[0-9a-f-]{36}$/i.test(links.musicbrainz || '') ? links.musicbrainz : '';
    var beatportUrl = links.beatport || "";

    var date = rel.releaseDate || rel.release_date || "";

    /* ── action buttons ──────────────────────── */
    var isPurchased = isReleasePurchased(rel);
    var isQueued = BR.state.queue.has(rel.id);

    var actionHTML = '<div class="sheet-actions">' +
      '<button class="btn btn-sm' + (isQueued ? " on" : "") + '" id="sheetAddQueue">' +
        (IC.queue || IC.plus) + ' <span>' + (demo ? (isQueued ? 'Remove from queue' : 'Add to queue') : (isQueued ? "In Playlist Queue" : "Add to Playlist Queue")) + '</span>' +
      '</button>' +
      '<button class="btn btn-sm btn-primary' + (isPurchased ? " on" : "") + '" id="sheetAddPurchase">' +
        (IC.cart || IC.plus) + ' <span>' + (demo ? (isPurchased ? 'View purchase list' : 'Save to purchase list') : (isPurchased ? "In Buy List" : "Add to Buy List")) + '</span>' +
      '</button>' +
    '</div>';

    var tracksHTML = demo ? '<p class="demo-preview-note">' + (hasPreview(rel) ? 'Listen to a short preview.' : 'No preview clips for this release.') + '</p>' : '';
    if (rel.tracks && rel.tracks.length) {
      tracksHTML += '<div class="tracklist">' +
        rel.tracks.map(function(t, i) {
          var clip = demo && BR.player.demoClip(t.previewUrl);
          var trackName = esc(t.name || t.title || "Track " + (i + 1));
          return '<div class="track' + (clip ? " track-playable" : "") + '" ' +
            (clip ? 'data-preview="' + esc(clip) + '" data-release-id="' + esc(rel.id) + '"' : '') + '>' +
            '<span class="track-n">' + esc(String(t.n || i + 1).padStart(2, "0")) + '</span>' +
            '<span class="track-name">' + trackName + '</span>' +
            '<span class="track-dur">' + esc(t.dur || t.duration || "") + '</span>' +
            (clip ? '<button class="track-play demo-preview-play" type="button" aria-label="Play preview: ' + trackName + '">' + IC.play + '</button>' : '') +
            '</div>';
        }).join("") +
      '</div>';
    }

    // Source chips
    var sourceChips = [];
    if (appleUrl) sourceChips.push('<span class="chip mono">Apple Music</span>');
    if (discogsUrl) sourceChips.push('<span class="chip mono">Discogs</span>');
    if (bandcampUrl) sourceChips.push('<span class="chip mono">Bandcamp</span>');
    if (!sourceChips.length) sourceChips.push('<span class="chip mono">' + esc(rel.source || "?") + '</span>');

    var artistName = esc(rel.artistName || rel.artist_name || "");
    var labelName = esc(rel.label || "");
    var artistEntity = { kind: 'artist', name: releaseArtistName(rel), id: releaseArtistId(rel) };
    var labelEntity = { kind: 'label', name: rel.label || '', id: rel.labelId || rel.label_id };
    var releaseTitle = esc(rel.title);

    var artistAlready = state.libArtists.some(function(a) { return normName(a.name) === normName(rel.artistName || rel.artist_name || ""); });
    var labelAlready = rel.label && state.libLabels.some(function(l) { return normName(l.name) === normName(rel.label || ""); });
    var artistBtnText = artistAlready ? "Following Artist" : "Follow Artist";
    var labelBtnText = labelAlready ? "Following Label" : "Follow Label";

    var html =
      '<div class="sheet-hero">' + artHTML(rel, "") +
        '<button class="sheet-close" id="sheetClose">' + IC.x + '</button>' +
      '</div>' +
      '<div class="sheet-footer">' +
        '<div class="sheet-info-card">' +
          '<div class="sheet-info-art">' + artHTML(rel, "sheet-art-small") + '</div>' +
          '<div class="sheet-info-main">' +
            '<div class="sheet-titleblock">' +
              '<p class="eyebrow">' +
                BR.entityHistory.nameLink(artistEntity, 'id="eyebrowArtist"') +
                ' \u00b7 ' + releaseTitle +
                (rel.label ? ' \u00b7 ' + BR.entityHistory.nameLink(labelEntity, 'id="eyebrowLabel"') : '') +
              '</p>' +
            '</div>' +
            '<div class="sheet-meta">' +
              (date ? '<span class="chip mono">' + esc(date) + '</span>' : '') +
              sourceChips.join("") +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div class="sheet-follow">' +
          '<button class="btn btn-sm' + (artistAlready ? ' on' : '') + '"' + (artistAlready ? ' disabled' : '') + ' id="sheetFollowArtist">' + (artistAlready ? (IC.check || "") : (IC.plus || "+")) + ' ' + artistBtnText + '</button>' +
          (rel.label ? '<button class="btn btn-sm' + (labelAlready ? ' on' : '') + '"' + (labelAlready ? ' disabled' : '') + ' id="sheetFollowLabel">' + (labelAlready ? (IC.check || "") : (IC.plus || "+")) + ' ' + labelBtnText + '</button>' : '') +
        '</div>' +
        (demo ? '' : '<section class="follow-panel" id="sheetFollowPanel" aria-label="Find artists and labels" hidden></section>') +
        actionHTML +
        (demo ? '' : '<div class="sheet-links">' +
          (appleUrl ? '<a class="btn btn-sm sheet-link" href="' + esc(appleUrl) + '" target="_blank">' + (IC.apple || "") + ' Apple Music</a>' : "") +
          (bandcampUrl ? '<a class="btn btn-sm sheet-link" href="' + esc(bandcampUrl) + '" target="_blank">' + (IC.bandcamp || "") + ' Bandcamp</a>' : "") +
          (musicbrainzUrl ? '<a class="btn btn-sm sheet-link" href="' + esc(musicbrainzUrl) + '" target="_blank" rel="noopener noreferrer">MusicBrainz</a>' : "") +
          (discogsUrl ? '<a class="btn btn-sm sheet-link" href="' + esc(discogsUrl) + '" target="_blank">' + (IC.discogs || "") + ' Discogs</a>' : "") +
          (beatportUrl ? '<a class="btn btn-sm sheet-link" href="' + esc(beatportUrl) + '" target="_blank"><span style="font-size:11px">BP</span> Beatport</a>' : "") +
        '</div>') +
        '<div id="sheetPlayerWrap">' + (demo ? '' : providers.some(function(p) { return p.src; }) ?
          '<button class="btn btn-sm btn-primary br-dock-entry" id="sheetPlayCta" type="button">' + IC.play + ' Listen</button>' :
          '<p class="br-dock-hint">' + (providers.length ? 'Listen on the original site.' : 'No playback source is available for this release.') + '</p>') + '</div>' +
        (demo || providers.some(p => p.key === 'bandcamp' && p.src) ? '' :
          '<details class="sheet-links"><summary>Add Bandcamp player</summary>' +
          '<form id="sheetBandcampPlayer"><p>Copy the player from Bandcamp’s Share / Embed menu.</p>' +
          '<label>Embed code or player URL <input name="embed" required maxlength="4000" /></label>' +
          '<label><input type="checkbox" required name="confirmed" /> This player is for this release.</label>' +
          '<button class="btn btn-sm" type="submit">Save Bandcamp player</button><p role="status"></p></form></details>') +
        tracksHTML +
      '</div>';

    sheet.innerHTML = html;
    BR.social?.mountListeningShare(sheet.querySelector('#sheetPlayerWrap'), rel.id);
    document.getElementById("sheetClose").onclick = BR.closeSheet;
    document.getElementById("scrim").onclick = BR.closeSheet;

    var listen = document.getElementById("sheetPlayCta");
    if (listen) listen.onclick = function() { BR.player.open(rel, listen); };

    if (!demo && !rel._mediaChecked && (!coverURL(rel.coverUrl || rel.cover_url) || !providers.some(p => p.src))) {
      var footer = sheet.querySelector('.sheet-footer');
      releaseMedia(rel).then(function(media) {
        if (!media || !footer.isConnected) return;
        var oldCover = rel.coverUrl, oldApple = releaseLinks(rel).apple_music;
        applyReleaseMedia(rel, media);
        rel._mediaChecked = !media.incomplete;
        if ((oldCover !== rel.coverUrl || oldApple !== releaseLinks(rel).apple_music) && !sheet.querySelector('#sheetBandcampPlayer')?.matches(':focus-within')) {
          renderDetailSheet(rel, onQueueChange);
        }
      });
    }
    var bandcampForm = demo ? null : sheet.querySelector('#sheetBandcampPlayer');
    if (bandcampForm) bandcampForm.onsubmit = async function(event) {
      event.preventDefault();
      var form = new FormData(bandcampForm), submit = bandcampForm.querySelector('button'), status = bandcampForm.querySelector('[role=status]');
      var account = previousAccount();
      submit.disabled = true;
      try {
        var response = await fetch('/library/releases/' + encodeURIComponent(rel.id) + '/bandcamp-player', {
          method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ embed: form.get('embed'), confirmed: form.get('confirmed') === 'on' }),
        });
        var result = await response.json();
        if (!response.ok || !result.deepLinks?._bc_manual_embed) throw new Error(result.error || 'Could not save the player.');
        if (account !== previousAccount()) return;
        var readback = (await window.API.getRelease(rel.id))?.release;
        if (releaseLinks(readback)._bc_manual_embed !== result.deepLinks._bc_manual_embed) throw new Error('Could not confirm the saved player.');
        if (account !== previousAccount()) return;
        var fields = { _bc_manual_embed: result.deepLinks._bc_manual_embed, _bc_manual_url: result.deepLinks._bc_manual_url };
        liveReleases.concat(liveLabelReleases, [rel, displayedReleases.get(String(rel.id))]).filter(r => r?.id === rel.id).forEach(function(r) {
          r.deepLinks = Object.assign({}, releaseLinks(r), fields); r.deep_links = r.deepLinks;
        });
        if (state.relTab === 'labels' && selectedLabelId) {
          var label = liveLabels.find(l => l.id === selectedLabelId);
          if (label) renderLabelReleases(label, liveLabelReleases, document);
        } else renderGrid(document, releaseScrollSpot());
        if (bandcampForm.isConnected) {
          renderDetailSheet(rel, onQueueChange);
          sheet.querySelector('#sheetPlayCta')?.focus();
        }
      } catch (error) {
        status.textContent = error.message || 'Could not save the player.';
      } finally { submit.disabled = false; }
    };



    var fa = document.getElementById('sheetFollowArtist');
    var fl = document.getElementById('sheetFollowLabel');
    if (!demo) {
      var finder = BR.follow.mount(sheet.querySelector('#sheetFollowPanel'), function(result) { return verifyReleaseFollow(result); });
      if (fa) fa.onclick = () => finder.open(artistEntity.name, 'artist');
      if (fl) fl.onclick = () => finder.open(labelEntity.name, 'label');
    } else {
      function bindDemoFollow(button, entity) {
        if (!button) return;
        button.onclick = async function() {
          button.disabled = true;
          try {
            var artist = entity.kind === 'artist';
            var result = await (artist ? window.API.ingestArtists([entity.name]) : window.API.ingestLabels([entity.name]));
            if (!result?.ok || result.error) throw Error();
            var rows = await (artist ? refreshArtistsFromAPI() : refreshLabelsFromAPI());
            if (!findByName(rows, entity.name)) throw Error();
            button.classList.add('on');
            button.innerHTML = (IC.check || '') + (artist ? ' Following Artist' : ' Following Label');
            BR.toast('Following', entity.name, 'ok');
            if (artist && result.added) await loadReleases().then(function() { renderGrid(document); });
          } catch {
            button.disabled = false;
            BR.toast('Could not confirm follow', entity.name, 'err');
          }
        };
      }
      bindDemoFollow(fa, artistEntity);
      bindDemoFollow(fl, labelEntity);
    }

    // Add to purchase list
    var purchaseBtn = document.getElementById("sheetAddPurchase");
    if (purchaseBtn) purchaseBtn.onclick = function() {
      if (demo && isReleasePurchased(rel)) { state._plQ = ''; BR.goTo('purchase'); return; }
      addReleaseToPurchase(rel, purchaseBtn, function(item) {
        if (!item) return;
        purchaseBtn.classList.add("on");
        var span = purchaseBtn.querySelector("span");
        if (span) span.textContent = demo ? 'View purchase list' : "In Buy List";
        if (demo) updateDemoCardActions(rel);
      });
    };

    // Add to playlist queue
    var queueBtn = document.getElementById("sheetAddQueue");
    if (queueBtn) queueBtn.onclick = function() {
      if (demo) {
        var queued = !state.queue.has(rel.id);
        if (queued) state.queue.add(rel.id); else state.queue.delete(rel.id);
        queueBtn.classList.toggle('on', queued);
        queueBtn.querySelector('span').textContent = queued ? 'Remove from queue' : 'Add to queue';
        BR.persist();
        updateDemoCardActions(rel);
        if (onQueueChange) onQueueChange();
        BR.toast('Playlist queue', rel.title + (queued ? ' added' : ' removed'), queued ? 'ok' : '');
        return;
      }
      if (BR.state.queue.has(rel.id)) {
        BR.state.queue.delete(rel.id);
        BR.persist();
        BR.toast("Playlist Queue", esc(rel.title) + " removed", "");
        queueBtn.classList.remove("on");
        var s = queueBtn.querySelector("span");
        if (s) s.textContent = "Add to Playlist Queue";
        return;
      }
      BR.state.queue.add(rel.id);
      BR.persist();
      BR.toast("Playlist Queue", esc(rel.title) + " added", "ok");
      queueBtn.classList.add("on");
      var s2 = queueBtn.querySelector("span");
      if (s2) s2.textContent = "In Playlist Queue";
    };

    $$(".track-playable", sheet).forEach(function(row) {
      row.onclick = function(e) {
        var button = e.target.closest(".track-play");
        if (!button) return;
        e.stopPropagation();
        var name = (row.querySelector(".track-name") || {}).textContent || "";
        BR.player.playPreview(rel, name, row.dataset.preview, button);
      };
    });
    BR.player.syncRows();
  }
  BR.openReleaseDetail = openDetail;
})();
