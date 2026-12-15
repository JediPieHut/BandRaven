/* BandRaven — Releases page: grid, search, detail sheet with integrated player */
(function () {
  var BR = window.BR, IC = BR.IC, DATA = BR.DATA, state = BR.state, $ = BR.$, $$ = BR.$$, esc = BR.esc;

  var demo = window.BRDemo;
  var liveReleases = [];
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
    var artist = normName(rel.artistName || rel.artist_name || "");
    var title = normReleaseTitle(rel.title || "");
    var date = String(rel.releaseDate || rel.release_date || "").slice(0, 10);
    if (artist && title) return "name:" + artist + ":" + title + ":" + date;
    return "title:" + title + ":" + date;
  }
  function releaseMergeScore(rel) {
    var links = releaseLinks(rel);
    return (links.bandcamp ? 8 : 0) + (links.bc_album_id ? 3 : 0) + (rel.artistId || rel.artist_id ? 4 : 0) +
      (rel.coverUrl || rel.cover_url ? 2 : 0) + (Array.isArray(rel.tracks) && rel.tracks.length ? 1 : 0) + (links.apple_music ? 1 : 0);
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
    });
    return merged;
  }
  function dedupeReleaseRows(rows, labelName) {
    var byKey = new Map();
    (rows || []).forEach(function(r) {
      var key = releaseDedupeKey(r);
      var existing = byKey.get(key);
      byKey.set(key, existing ? mergeReleaseRows(existing, r, labelName) : Object.assign({}, r, { label: labelName || r.label }));
    });
    return Array.from(byKey.values());
  }
  function mapArtistRow(a) {
    return { id: a.id, name: a.name, status: a.matchStatus || "unmatched", matchedProvider: a.matchedProvider, matchedName: a.matchedName, matchedLinks: a.matchedLinks, matchedArtwork: a.matchedArtwork, syncEnabled: a.syncEnabled, candidates: a.ambiguousCandidates };
  }
  function mapLabelRow(l) {
    return { id: l.id, name: l.name, status: l.matchStatus || "unmatched", matchedProvider: l.matchedProvider, matchedName: l.matchedName, matchedLinks: l.matchedLinks, matchedArtwork: l.matchedArtwork };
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
  function openLibraryMatch(kind, item) {
    state._matchFocus = { kind: kind, id: item && item.id, name: item && item.name };
    BR.goTo("library");
  }
  function notifyNeedsMatch(kind, item) {
    var name = (item && (item.name || item.matchedName)) || (kind === "label" ? "This label" : "This artist");
    BR.toast(kind === "label" ? "Label needs a match" : "Artist needs a match", name + " was added, but BandRaven could not match it automatically.", "warn", {
      label: kind === "label" ? "Match label" : "Match artist",
      onClick: function() { openLibraryMatch(kind, item); },
    });
  }
  function waitForArtistMatch(name) {
    var attempts = 0;
    return new Promise(function(resolve) {
      function poll() {
        attempts++;
        refreshArtistsFromAPI().then(function(artists) {
          var artist = findByName(artists, name);
          var status = artist && (artist.status || artist.matchStatus || "unmatched");
          if (attempts < 30 && (!artist || (status !== "matched" && status !== "ambiguous" && status !== "not_found"))) {
            setTimeout(poll, 1500);
            return;
          }
          resolve(artist || null);
        }).catch(function() { resolve(null); });
      }
      poll();
    });
  }
  function activeReleaseNode(node) {
    if (node && node.isConnected && node.querySelector && node.querySelector("#relGrid")) return node;
    var view = document.querySelector("#view");
    if (view && view.querySelector("#relGrid")) return view;
    return document;
  }
  function showArtistReleaseGrid(node) {
    var scope = activeReleaseNode(node);
    state.relTab = "artists";
    $$(".pill[data-rel-tab]", scope).forEach(function(p) {
      p.classList.toggle("active", p.dataset.relTab === "artists");
    });
    var av = scope.querySelector("#relArtistsView");
    var lv = scope.querySelector("#relLabelsView");
    if (av) av.style.display = "";
    if (lv) lv.style.display = "none";
    return scope;
  }
  function refreshArtistReleaseGrid(node, opts) {
    opts = opts || {};
    var attempts = 0;
    var beforeCount = typeof opts.beforeCount === "number" ? opts.beforeCount : liveReleases.length;
    var expectedAdded = opts.expectedAdded || 0;
    return new Promise(function(resolve) {
      function run() {
        attempts++;
        loadReleases().then(function() {
          state.relView = "ready";
          var scope = showArtistReleaseGrid(node);
          renderGrid(scope);
          if (expectedAdded > 0 && liveReleases.length <= beforeCount && attempts < 4) {
            setTimeout(run, 700);
            return;
          }
          resolve(liveReleases);
        }).catch(function() {
          if (attempts < 4) {
            setTimeout(run, 700);
            return;
          }
          resolve(liveReleases);
        });
      }
      run();
    });
  }
  function syncMatchedArtist(name, node) {
    BR.toast("Matching artist", name, "");
    var countBefore = liveReleases.length;
    return window.API.syncArtists().then(function() {
      return waitForArtistMatch(name);
    }).then(function(artist) {
      if (!artist || artist.status !== "matched") {
        if (artist) notifyNeedsMatch("artist", artist);
        return { ok: false, matched: false };
      }
      BR.toast("Checking releases", artist.matchedName || artist.name, "");
      return window.API.syncArtist(artist.id, activeMonthsBack()).then(function(res) {
        if (!res?.ok || res.error) throw new Error("Release check failed");
        var added = (res && res.added) || 0;
        return refreshArtistReleaseGrid(node, { beforeCount: countBefore, expectedAdded: added }).then(function() {
          BR.toast("Music check complete", added > 0 ? added + " release" + (added === 1 ? "" : "s") + " added" : "No new releases found", added > 0 ? "ok" : "");
          return { ok: true, matched: true, added: added };
        });
      });
    });
  }
  function syncMatchedLabel(label, node, openDetail) {
    if (!label || label.status !== "matched") {
      if (label) notifyNeedsMatch("label", label);
      if (node && (state.relTab || "artists") === "labels") renderLabelsView(node);
      return Promise.resolve({ ok: false, matched: false });
    }
    BR.toast("Checking label releases", label.matchedName || label.name, "");
    return window.API.syncLabel(label.id, null, LABEL_FETCH_COUNT).then(function(res) {
      return refreshLabelsFromAPI().then(function(labels) {
        var fresh = labels.find(function(l) { return l.id === label.id; }) || label;
        if (openDetail) {
          selectedLabelId = fresh.id;
          return window.API.getLabelReleases(fresh.id).then(function(lr) {
            renderLabelReleases(fresh, lr.releases || [], node);
            return res;
          });
        }
        return res;
      }).then(function() {
        var added = (res && res.added) || 0;
        BR.toast("Label check complete", added > 0 ? added + " release" + (added === 1 ? "" : "s") + " added" : "No new releases found", added > 0 ? "ok" : "");
        return { ok: true, matched: true, added: added };
      });
    });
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
    btn.innerHTML = IC.plus + '<span>' + (tab === "labels" ? "Add label" : "Add artist") + '</span>';
    btn.title = tab === "labels" ? "Add search text as a label" : "Add search text as an artist";
    btn.hidden = !inp.value.trim();
  }

  /* ── artwork ─────────────────────────────────── */
  function artHTML(rel, cls) {
    var cover = rel.coverUrl || rel.cover_url;
    if (cover) {
      return '<div class="rel-art ' + (cls || "") + '"><div class="rel-art-bg" style="background:var(--surface-2)"></div>' +
        '<div class="grain"></div>' +
        '<img class="rel-art-img" src="' + esc(cover) + '" alt="" loading="lazy" onload="this.classList.add(\'loaded\')" onerror="this.remove()" /></div>';
    }
    var cv = DATA.cover ? DATA.cover(rel.artistName + rel.title + (rel.id || "")) : { bg: "var(--surface-2)", motif: "" };
    return '<div class="rel-art ' + (cls || "") + '"><div class="rel-art-bg" style="background:' + cv.bg + '"></div>' +
      '<div class="motif">' + cv.motif + '</div><div class="grain"></div></div>';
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
    if (links.bandcamp) sources.push("bandcamp");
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

  function releaseTypeValue(rel) {
    return rel.releaseType || rel.release_type || "Album";
  }

  function isReleasePurchased(rel) {
    var artist = releaseArtistName(rel);
    var title = rel.title || "";
    return state.purchase.some(function(p) {
      if (p.releaseId && rel.id && String(p.releaseId) === String(rel.id)) return true;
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
    return liveReleases.concat(liveLabelReleases || []).find(function(r) { return String(r.id || "") === String(id || ""); }) || null;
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
  function cardHTML(rel, idx) {
    var date = releaseDateValue(rel);
    var type = releaseTypeValue(rel);
    var artist = releaseArtistName(rel);
    var artistId = releaseArtistId(rel);
    var label = rel.label || "";
    var isNew = rel.isNew && !state.dismissed.has(rel.id);
    var isQueued = state.queue.has(rel.id);
    var isPurchased = isReleasePurchased(rel);
    var showLabel = label && label.toLowerCase() !== artist.toLowerCase();
    var meta = [date, type].filter(Boolean).join(" \u00b7 ");
    return '<div class="rel-card' + (isNew ? " rel-card-new" : "") + '" data-id="' + esc(rel.id) + '" data-artist-id="' + esc(artistId) + '" data-artist-name="' + esc(artist) + '" style="animation-delay:' + ((idx % 5) * 40) + 'ms">' +
      artHTML(rel) +
      (isNew ? '<span class="rel-new mono">New</span>' : '') +
      '<span class="rel-type-badge mono">' + esc(typeBadgeLabel(rel)) + '</span>' +
      '<div class="rel-danger-actions" aria-label="Remove actions">' +
        (demo ? '<button type="button" class="rel-act rel-del" title="Hide release" aria-label="Hide release" data-tip="Hide release">' : '<button type="button" class="rel-act rel-del" title="Delete release" aria-label="Delete release" data-tip="Delete release">') + (IC.trash || IC.x || "\u00d7") + '</button>' +
        (demo && !artistId ? '' : '<button type="button" class="rel-act rel-unfollow" title="Unfollow artist and delete artist releases" aria-label="Unfollow artist and delete all releases from this artist" data-tip="Unfollow artist">' + (IC.userX || IC.user || IC.trash) + '</button>') +
      '</div>' +
      '<div class="rel-save-actions" aria-label="Save release actions">' +
        '<button type="button" class="rel-card-action rel-queue' + (isQueued ? ' on' : '') + '" title="' + (isQueued ? 'Remove from playlist queue' : 'Add release to playlist queue') + '" aria-label="' + (isQueued ? 'Remove from playlist queue' : 'Add release to playlist queue') + '">' +
          '<span class="rel-action-ico">' + (IC.queue || IC.plus) + '</span><span class="rel-action-label">' + (isQueued ? 'Queued' : 'Playlist') + '</span>' +
        '</button>' +
        '<button type="button" class="rel-card-action rel-buy' + (isPurchased ? ' on' : '') + '" title="' + purchaseActionLabel(isPurchased) + '" aria-label="' + purchaseActionLabel(isPurchased) + '">' +
          '<span class="rel-action-ico">' + (IC.card || IC.cart || IC.purchase || IC.plus) + '</span><span class="rel-action-label">' + (isPurchased ? 'In buy list' : 'Buy list') + '</span>' +
        '</button>' +
      '</div>' +
      '<div class="rel-srcs">' + sourceBadge(rel) + (demo && hasPreview(rel) ? '<span class="rel-src mono">Preview</span>' : '') + '</div>' +
      '<div class="rel-cap"><div class="a mono">' + esc(artist) + ' \u00b7 <span>' + esc(rel.title) + '</span></div>' +
        (showLabel ? '<div class="l mono">' + esc(label) + '</div>' : '') +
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
          '<p>Paste a few artists you follow — one per line. BandRaven checks Bandcamp, Apple Music, and Discogs and builds your release feed. Labels can be added from the Labels tab.</p>' +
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
    return !!releaseLinks(rel)[SRC_KEY[pill]];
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
    var visible = liveReleases.filter(function(r) {
      var d = r.releaseDate || r.release_date;
      if (!d) return true;
      if (typeof d !== "string") return true;
      if (d === "undefined" || d === "null" || d === "NaN") return true;
      if (!d.match(/^\d{4}-\d{2}-\d{2}$/)) return true;
      return d >= cutoffStr;
    });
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
        liveLabels = res.labels.map(function(l) { return { id: l.id, name: l.name, matchStatus: l.matchStatus, matchedLinks: l.matchedLinks, matchedArtwork: l.matchedArtwork, matchedName: l.matchedName, matchedProvider: l.matchedProvider }; });
        renderLabelsView(node);
      }
    }).catch(function() {});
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
      html += '<div class="rel-card lbl-card" data-label-id="' + esc(l.id) + '" style="animation-delay:' + (i % 5 * 40) + 'ms">' +
        '<div class="rel-art lbl-art">' +
          (l.matchedArtwork ? '<img class="lbl-art-img" src="' + esc(l.matchedArtwork) + '" alt="" />' : '<span class="lbl-art-fallback">' + IC.library + '</span>') +
        '</div>' +
        '<div class="rel-cap lbl-card-cap">' +
          '<div class="a lbl-card-name">' + esc(l.matchedName || l.name) + '</div>' +
        '</div>' +
      '</div>';
    });
    html += '</div>';
    labelsGrid.innerHTML = html;
    if (demo) applyRelSearch(node);
    animateCards(labelsGrid);

    $$(".lbl-card", labelsGrid).forEach(function(card) {
      card.onclick = function() {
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
    window.API.getLabels().then(function(res) {
      if (selectedLabelId !== labelId) return;
      var labels = (res.labels || []);
      liveLabels = labels.map(function(l) { return { id: l.id, name: l.name, matchStatus: l.matchStatus, matchedLinks: l.matchedLinks, matchedArtwork: l.matchedArtwork, matchedName: l.matchedName, matchedProvider: l.matchedProvider }; });
      label = liveLabels.find(function(l) { return l.id === labelId; }) || label;
    }).catch(function() {});
    window.API.getLabelReleases(labelId).then(function(res) {
      if (selectedLabelId !== labelId) return;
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

  function renderLabelReleases(label, labelReleases, node, fetchedMsg) {
    var grid = node.querySelector("#labelsGrid");
    if (!grid) return;
    labelReleases = dedupeReleaseRows(labelReleases, label.name);
    liveLabelReleases = labelReleases;

    var filtered = labelReleases.filter(function(r) {
      return !r.dismissed;
    });

    var fetchMoreBtn = demo ? '' :
      '<div class="lbl-fetch-more" id="lblFetchMoreWrap">' +
        (fetchedMsg ? '<p class="lbl-fetch-msg">' + esc(fetchedMsg) + '</p>' : '') +
        '<button class="btn btn-sm" id="lblFetchMore">' + IC.search + ' Fetch ' + LABEL_FETCH_COUNT + ' more releases</button>' +
      '</div>';

    var labelHeader =
      '<div class="lbl-detail-header">' +
        '<button class="btn btn-sm btn-ghost" id="lblBack">\u2190 All labels</button>' +
        '<h2>' + esc(label.matchedName || label.name) + '</h2>' +
        '<span class="ct mono">' + filtered.length + ' release' + (filtered.length === 1 ? '' : 's') + '</span>' +
        (demo ? '' : '<button class="btn btn-sm lbl-sync-btn lbl-refresh-btn" id="lblRefresh" data-id="' + esc(label.id) + '">' + IC.sync + ' Refresh</button>') +
      '</div>';

    if (!filtered.length) {
      grid.innerHTML = labelHeader +
        '<div class="lbl-empty">' +
          (demo ? '<p>No releases to show for this label.</p>' : '<p>No synced releases yet.</p>' +
          '<p>Fetch more to explore the label\u2019s catalog.</p>') +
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
          renderLabelReleases(label, liveLabelReleases, node);
          BR.toast(esc(label.matchedName || label.name),
            added > 0 ? added + ' release' + (added === 1 ? '' : 's') + ' added' : 'No new releases',
            added > 0 ? 'ok' : '');
        });
      }).catch(function() {
        if (stopProgress) stopProgress();
        BR.toast('Error', 'Refresh failed', 'err');
        // Re-render to restore the button to its idle state
        window.API.getLabelReleases(label.id).then(function(lr) {
          renderLabelReleases(label, lr.releases || [], node);
        }).catch(function() {});
      });
    };
  }

  function bindFetchMore(label, node) {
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
        var msg = added > 0
          ? added + ' new release' + (added === 1 ? '' : 's') + ' loaded'
          : 'No more unseen releases found for this label.';
        return window.API.getLabelReleases(label.id).then(function(lr) {
          liveLabelReleases = lr.releases || [];
          renderLabelReleases(label, liveLabelReleases, node, msg);
          if (added > 0) BR.toast(esc(label.matchedName || label.name), added + ' more release' + (added === 1 ? '' : 's') + ' loaded', 'ok');
        });
      }).catch(function() {
        if (stopProgress) stopProgress();
        BR.toast('Error', 'Could not fetch more releases', 'err');
        // Re-render to restore the button
        window.API.getLabelReleases(label.id).then(function(lr) {
          renderLabelReleases(label, lr.releases || [], node, 'Fetch failed. Try again.');
        }).catch(function() {});
      });
    };
  }

  /* ── page ────────────────────────────────────── */
  BR.pages.releases = {
    render: function() {
      var newCt = liveReleases.filter(function(r) { return r.isNew && !state.dismissed.has(r.id); }).length;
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
        '<div id="relArtistsView"' + (tab === "labels" ? ' style="display:none"' : '') + '>' +
          '<div id="syncPanel" style="display:none"></div>' +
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
      if (search) search.oninput = function() {
        refreshAddButton(node);
        if (demo) { applyRelSearch(node); return; }
        // When the field is cleared, reveal everything; otherwise apply the query.
        if (!search.value) {
          $$(".rel-card", node).forEach(function(c) { c.style.display = ""; });
          $$(".rel-month-sep", node).forEach(function(sep) { sep.style.display = ""; });
        } else {
          applyRelSearch(node);
        }
      };
      if (search) search.onkeydown = function(e) {
        if (e.key !== "Enter") return;
        var addBtn = node.querySelector("#relAddFromSearch");
        if (!addBtn || addBtn.disabled || (demo && addBtn.hidden) || !search.value.trim()) return;
        e.preventDefault();
        addFromSearch(node, addBtn);
      };

      var addBtn = node.querySelector("#relAddFromSearch");
      if (addBtn) addBtn.onclick = function() { addFromSearch(node, addBtn); };
      refreshAddButton(node);

      bindGrid(node);
      var fab = $("#relSyncBtn", node);
      if (fab) fab.onclick = function() { if (demo) refreshDemoReleases(node, fab); else doSync(node); };
      bindEmptySeed(node);

      if (demo || !liveReleases.length) loadReleases().then(function() { if (!demo || node.isConnected) renderGrid(node); });
    },
  };

  function handleLimitReached(btn) {
    if (btn) {
      btn.disabled = false;
      refreshAddButton(btn.closest(".view-enter") || document);
    }
  }

  /* ── persistent-dock player helpers ─────────────────────────────────────
     The live Bandcamp <iframe> lives ONLY in the dock (#pdockEmbed),
     created via BR.player.showEmbed and never reparented (reparenting reloads
     an iframe and kills playback). Opening a card just reflects player state;
     it never stops audio. Playback changes only on explicit user action. */

  function bandcampEmbedHTML(bcId) {
    return '<iframe style="border:0;width:100%;height:340px;border-radius:8px" ' +
      'src="https://bandcamp.com/EmbeddedPlayer/album=' + esc(bcId) +
      '/size=large/bgcol=0d0d0f/linkcol=6366f1/tracklist=true/artwork=small/transparent=true/" ' +
      'seamless></iframe>';
  }

  // Reflect the current player in the dock for the open card, without changing playback.
  // Expanded (pinned as the card footer) only when this very card is the active embed;
  // otherwise the dock stays as the floating mini-bar, or hidden when nothing plays.
  function syncDockForOpenCard(id) {
    var pd = document.getElementById("playerDock");
    if (!pd || !BR.player) return;
    var cur = BR.player.cur;
    if (!cur) { pd.classList.add("sheet-hidden"); return; }
    pd.classList.remove("sheet-hidden");
    BR.player.show();
    BR.player.setExpanded(cur.kind === "embed" && cur.id === id);
  }

  function nowPlayingHint() {
    return '<div class="sheet-now-playing">' + (IC.play || "") + ' Playing below</div>';
  }

  function setSheetPlayerWrap(html, compact) {
    var wrap = document.querySelector("#sheetPlayerWrap");
    if (!wrap) return null;
    wrap.innerHTML = html || "";
    wrap.classList.toggle("compact", !!compact);
    return wrap;
  }

  // Load an embed into the dock as the result of an explicit user play (or idle auto-load).
  function playEmbedInDock(rel, embedHTML, engaged) {
    BR.player.showEmbed(rel, embedHTML);
    if (engaged) BR.player.engaged = true;
    BR.player.setExpanded(true);
    setSheetPlayerWrap(nowPlayingHint(), true);
  }

  // Resolve a Bandcamp bc_album_id lazily, then load it into the dock. `engaged` marks
  // an explicit user play; without it this is an idle auto-load that must not clobber
  // anything that started playing in the meantime.
  function resolveAndLoadEmbed(rel, engaged) {
    if (!rel || !rel.id || !window.API || !window.API.getRelease) return;
    if (engaged) setSheetPlayerWrap('<div class="sheet-player-loading">Loading player…</div>', true);
    window.API.getRelease(rel.id).then(function(res) {
      var detail = (res && res.release) || res || {};
      var links = detail.deepLinks || detail.deep_links || {};
      var bcId = links.bc_album_id || "";
      if (!bcId) { if (!engaged) setSheetPlayerWrap("", true); return; }
      if (BR.player.openSheetId !== rel.id) return;               // user moved on
      if (!engaged && BR.player.cur && BR.player.cur.id !== rel.id) return; // idle: don't clobber
      playEmbedInDock(detail.id ? detail : rel, bandcampEmbedHTML(bcId), engaged);
    }).catch(function() {});
  }

  // Decide what the open card shows + how the dock reflects state. Never stops audio
  // except the idle auto-load branch (nothing was playing).
  function applyPlayerForOpenCard(rel, hasEmbed, embedHTML, lazyBandcamp) {
    var cur = BR.player.cur;

    // This card is already the active player → keep it; just show/pin the dock.
    if (cur && cur.id === rel.id) {
      syncDockForOpenCard(rel.id);
      setSheetPlayerWrap(cur.kind === "embed" ? nowPlayingHint() : "", true);
      return;
    }

    // No embed for this card → nothing in the wrap; previews (if any) play via the
    // tracklist. Keep whatever else is playing visible as the mini-bar.
    if (!hasEmbed) {
      setSheetPlayerWrap("", false);
      syncDockForOpenCard(rel.id);
      return;
    }

    // Embed available and nothing is playing → auto-load it (no playback to interrupt).
    if (!cur) {
      if (lazyBandcamp) resolveAndLoadEmbed(rel, false);
      else playEmbedInDock(rel, embedHTML, false);
      return;
    }

    // Embed available but something ELSE is playing → offer a Play button; don't touch
    // the dock so the current track keeps playing (shown as the mini-bar).
    syncDockForOpenCard(rel.id);
    setSheetPlayerWrap('<button class="sheet-play-cta" id="sheetPlayCta">' +
      (IC.playFill || IC.play || "") + ' <span>Play</span></button>', true);
    var cta = document.getElementById("sheetPlayCta");
    if (cta) cta.onclick = function() {
      if (lazyBandcamp) resolveAndLoadEmbed(rel, true);
      else playEmbedInDock(rel, embedHTML, true);
    };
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
    var inp = node.querySelector("#relSearch");
    if (!inp) return;
    var q = inp.value.trim();
    if (!q) return;
    var addingLabel = (state.relTab || "artists") === "labels";
    var existing = addingLabel ? state.libLabels : state.libArtists;
    if (existing.some(function(i) { return normName(i.name) === normName(q); })) {
      BR.toast("Duplicate", q + " is already in your library", "warn");
      return;
    }
    if (demo) return followDemoSearch(node, btn, inp, q, addingLabel);
    btn.disabled = true;
    btn.innerHTML = "\u2026";

    if (addingLabel) {
      window.API.ingestLabels([q]).then(function(res) {
        if (res && (res.error === "free_limit_reached" || res.error === "label_limit_reached")) { handleLimitReached(btn); return; }
        return refreshLabelsFromAPI().then(function(labels) {
          var label = findByName(labels, q);
          inp.value = "";
          btn.disabled = false;
          refreshAddButton(node);
          if (label && res.added > 0) return syncMatchedLabel(label, node, true);
          renderLabelsView(node);
          BR.toast("Already in library", q, "");
          return null;
        }).then(function() {
          inp.value = "";
          btn.disabled = false;
          refreshAddButton(node);
        });
      }).catch(function() {
        BR.toast("Error", "Could not add " + q, "err");
        btn.disabled = false;
        refreshAddButton(node);
      });
      return;
    }

    window.API.ingestArtists([q]).then(function(res) {
      if (res && (res.error === "free_limit_reached" || res.error === "artist_limit_reached")) { handleLimitReached(btn); return; }
      if (!res || !res.ok || res.error) throw new Error("Artist write failed");
      return refreshArtistsFromAPI().then(function(artists) {
        if (!findByName(artists, q)) throw new Error("Artist not found in library");
        inp.value = "";
        btn.disabled = false;
        refreshAddButton(node);
        if (res.added > 0) {
          return syncMatchedArtist(q, node).then(function(syncRes) {
            if (syncRes && syncRes.matched) doSync(node);
          }).catch(function() { BR.toast("Artist saved", "Could not check for releases.", "err"); });
        }
        BR.toast("Already in library", q, "");
      });
    }).catch(function() {
      BR.toast("Could not confirm artist was added", q, "err");
      btn.disabled = false;
      refreshAddButton(node);
    });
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

  function renderGrid(node) {
    var scope = (node && node.isConnected) ? node : document;
    var g = scope.querySelector("#relGrid"); if (!g) return;
    g.innerHTML = (state.relView === "loading" || !_loadedOnce) ? skeletonHTML() : gridHTML();
    animateCards(scope); bindGrid(scope);
    var cnt = scope.querySelector("#relCount");
    if (cnt) cnt.textContent = liveReleases.length;
    bindEmptySeed(scope);
    applyRelSearch(scope); // keep an active search applied across re-renders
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
    $$(".rel-card", node).forEach(function(card) {
      card.onclick = function(e) {
        if (e.target.closest(".rel-act") || e.target.closest(".rel-card-action")) return;
        openDetail(card.dataset.id);
      };
      var rel = findReleaseById(card.dataset.id);
      if (!rel) return;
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

  function dismissCard(id, card) {
    if (!id) return;
    state.dismissed.add(id);
    state.queue.delete(id);
    BR.persist();
    window.API.dismissRelease(id).catch(function() {});
    // Also remove from liveReleases so it doesn't come back on renderGrid
    liveReleases = liveReleases.filter(function(r) { return r.id !== id; });
    liveLabelReleases = (liveLabelReleases || []).filter(function(r) { return r.id !== id; });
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

    var totalJobs = (prog.total || 0) + (prog.labelTotal || 0);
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
    if (prog.total > 0) metaParts.push(prog.done + " of " + prog.total + " artists");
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
      var total = (res && res.total) || 0;
      if (total === 0) {
        hidePanel();
        return loadReleases().then(function() {
          state.relView = "ready"; renderGrid(node); setSyncBtn(false);
          BR.toast("Library", "Add artists to your library first", "");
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
              BR.toast("Sync complete", msg, added > 0 ? "ok" : "");
              syncing = false;
              // Panel fades out after a moment
              setTimeout(hidePanel, 2000);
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
          BR.toast("Sync complete", liveReleases.length + " releases tracked", "");
          syncing = false;
        }
      }, maxMs);

    }).catch(function() {
      hidePanel();
      loadReleases().then(function() { state.relView = "ready"; renderGrid(node); });
      setSyncBtn(false);
      BR.toast("Sync failed", "Check your connection", "err");
      syncing = false;
    });
  }

  function startArtPoll(node) {
    var polls = 0;
    function artPoll() {
      loadReleases().then(function() { renderGrid(node); polls++; if (polls < 8) setTimeout(artPoll, 4000); });
    }
    setTimeout(artPoll, 3000);
  }

  async function loadReleases() {
    try {
      var res = await window.API.getReleases();
      if (res.releases) liveReleases = res.releases;
      if (res.releases) state.liveReleaseCount = res.releases.length;
      window.BR._liveReleases = liveReleases;
    } catch (e) { console.error("loadReleases", e); }
    finally { _loadedOnce = true; }
  }

  /* ── detail sheet ────────────────────────────── */
  function openDetail(id, onQueueChange) {
    var rel = liveReleases.find(function(r) { return r.id === id; })
           || liveLabelReleases.find(function(r) { return r.id === id; })
           || (demo && demo.catalogue.releases.find(function(r) { return r.id === id; }));
    if (!rel) return;

    BR.player.openSheetId = id;
    // Opening a card never touches playback — only reflect the current player's state.
    syncDockForOpenCard(id);

    // Show sheet immediately with loading state
    BR.openSheet(sheetLoadingHTML(rel));
    document.getElementById("sheetClose").onclick = BR.closeSheet;
    document.getElementById("scrim").onclick = BR.closeSheet;

    // Fetch enriched detail (lazy-resolves tracklist + Bandcamp embed)
    window.API.getRelease(id).then(function(res) {
      if (demo && BR.player.openSheetId !== id) return;
      var enriched = res.release || rel;
      if (!enriched.coverUrl && rel.coverUrl) enriched.coverUrl = rel.coverUrl;
      renderDetailSheet(enriched, onQueueChange);
    }).catch(function() {
      if (!demo || BR.player.openSheetId === id) renderDetailSheet(rel, onQueueChange);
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
    var bandcampUrl = links.bandcamp || "";
    var bcAlbumId = links.bc_album_id || "";
    var appleUrl = links.apple_music || "";
    var discogsUrl = links.discogs || "";
    var beatportUrl = links.beatport || "";

    // Player: Bandcamp embeds use the persistent dock so the live iframe is never
    // reparented. Apple-only releases rely on BandRaven's preview-track player and
    // the source link; Apple album iframes are too tall/bright for the detail sheet.
    var embedHTML = "";
    var hasEmbed = false;
    var lazyBandcampPlayer = false;
    if (bcAlbumId) {
      embedHTML = bandcampEmbedHTML(bcAlbumId);
      hasEmbed = true;
    } else if (bandcampUrl) {
      // bc_album_id not resolved yet — applyPlayerForOpenCard will lazily resolve it.
      lazyBandcampPlayer = true;
      hasEmbed = true;
    }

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

    var hasBandcampMatch = !!(bandcampUrl || bcAlbumId);

    // Tracklist previews are Apple/iTunes-backed; hide them when Bandcamp wins
    // the player slot so the Bandcamp embed remains the only in-card player.
    var tracksHTML = demo ? '<p class="demo-preview-note">' + (hasPreview(rel) ? 'Listen to a short preview.' : 'No preview clips for this release.') + '</p>' : '';
    if (!hasBandcampMatch && rel.tracks && rel.tracks.length) {
      tracksHTML += '<div class="tracklist">' +
        rel.tracks.map(function(t, i) {
          var hasPreview = t.previewUrl;
          var trackName = esc(t.name || t.title || "Track " + (i + 1));
          return '<div class="track' + (hasPreview ? " track-playable" : "") + '" ' +
            (hasPreview ? 'data-preview="' + esc(t.previewUrl) + '"' : '') + '>' +
            '<span class="track-n">' + String(t.n || i + 1).padStart(2, "0") + '</span>' +
            '<span class="track-name">' + esc(t.name || t.title || "Track " + (i + 1)) + '</span>' +
            '<span class="track-dur">' + esc(t.dur || t.duration || "") + '</span>' +
            (hasPreview ? (demo ? '<button class="track-play demo-preview-play" type="button" title="Toggle preview" aria-label="Play preview: ' + trackName + '">' + IC.play + '</button>' : '<span class="track-play" title="30s preview">' + IC.play + '</span>') : '') +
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
                '<a id="eyebrowArtist">' + artistName + '</a>' +
                ' \u00b7 ' + releaseTitle +
                (rel.label ? ' \u00b7 ' + (demo ? labelName : '<a id="eyebrowLabel">' + labelName + '</a>') : '') +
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
        actionHTML +
        (demo ? '' : '<div class="sheet-links">' +
          (appleUrl ? '<a class="btn btn-sm sheet-link" href="' + esc(appleUrl) + '" target="_blank">' + (IC.apple || "") + ' Apple Music</a>' : "") +
          (bandcampUrl ? '<a class="btn btn-sm sheet-link" href="' + esc(bandcampUrl) + '" target="_blank">' + (IC.bandcamp || "") + ' Bandcamp</a>' : "") +
          (discogsUrl ? '<a class="btn btn-sm sheet-link" href="' + esc(discogsUrl) + '" target="_blank">' + (IC.discogs || "") + ' Discogs</a>' : "") +
          (beatportUrl ? '<a class="btn btn-sm sheet-link" href="' + esc(beatportUrl) + '" target="_blank"><span style="font-size:11px">BP</span> Beatport</a>' : "") +
        '</div>') +
        tracksHTML +
      '</div>' +
      '<div class="sheet-player-wrap" id="sheetPlayerWrap"></div>';

    sheet.innerHTML = html;
    document.getElementById("sheetClose").onclick = BR.closeSheet;
    document.getElementById("scrim").onclick = BR.closeSheet;

    // Reconcile the player for the freshly-opened card. This NEVER mutates playback
    // except the idle auto-load case (nothing was playing) — opening a card cannot
    // stop audio that is already playing in another card.
    applyPlayerForOpenCard(rel, hasEmbed, embedHTML, lazyBandcampPlayer);

    
    // Eyebrow label → for now shows a toast; future: label page
    var el = document.getElementById("eyebrowLabel");
    if (el) el.onclick = function(e) {
      e.preventDefault();
      var lbl = rel.label || "";
      BR.toast("Label", lbl, "");
    };

    // Follow artist button
    var fa = document.getElementById("sheetFollowArtist");
    if (fa) fa.onclick = function() {
      var nm = rel.artistName || rel.artist_name || "";
      var already = state.libArtists.some(function(a) { return normName(a.name) === normName(nm); });
      if (already) { BR.toast("Already following", nm + " is in your library", ""); return; }
      fa.disabled = true;
      window.API.ingestArtists([nm]).then(function(res) {
        if (res && (res.error === "free_limit_reached" || res.error === "artist_limit_reached")) { fa.disabled = false; handleLimitReached(null); return { limited: true }; }
        if (!res || !res.ok || res.error) throw new Error("Artist write failed");
        return refreshArtistsFromAPI().then(function(artists) {
          if (!findByName(artists, nm)) throw new Error("Artist not found in library");
          return { added: res.added > 0 };
        });
      }).then(function(result) {
        if (result && result.limited) return;
        BR.persist(); BR.renderRail();
        fa.disabled = false;
        fa.classList.add("on");
        fa.disabled = true;
        fa.innerHTML = (IC.check || "") + " Following Artist";
        BR.toast("Following", nm + " is in your library", "ok");
        if (!result.added) return;
        if (demo) return loadReleases().then(function() { renderGrid(document); });
        return syncMatchedArtist(nm, document).catch(function() {
          BR.toast("Artist saved", "Could not check for releases.", "err");
        });
      }).catch(function() { fa.disabled = false; BR.toast("Could not confirm artist was followed", nm, "err"); });
    };

    // Follow label button
    var fl = document.getElementById("sheetFollowLabel");
    if (fl) fl.onclick = function() {
      var lbl = rel.label || "";
      var already = state.libLabels.some(function(l) { return normName(l.name) === normName(lbl); });
      if (already) { BR.toast("Already following", lbl + " is in your library", ""); return; }
      fl.disabled = true;
      window.API.ingestLabels([lbl]).then(function(res) {
        if (res && (res.error === "free_limit_reached" || res.error === "label_limit_reached")) { fl.disabled = false; handleLimitReached(null); return { limited: true }; }
        return refreshLabelsFromAPI().then(function(labels) {
          var label = findByName(labels, lbl);
          if (!demo && label && res.added > 0) return syncMatchedLabel(label, document, false);
          return null;
        });
      }).then(function(result) {
        if (result && result.limited) return;
        BR.persist(); BR.renderRail();
        fl.disabled = false;
        fl.classList.add("on");
        fl.disabled = true;
        fl.innerHTML = (IC.check || "") + " Following Label";
        BR.toast("Following", lbl + " added to your library", "ok");
      }).catch(function() { fl.disabled = false; BR.toast("Error", "Could not follow label", "err"); });
    };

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

    // 30s preview clips → routed through the persistent player dock so they keep
    // playing (with the track title shown) when the card is collapsed.
    $$(".track-playable", sheet).forEach(function(row) {
      row.onclick = function(e) {
        if (!e.target.closest(".track-play")) return;
        e.stopPropagation();
        var url = row.dataset.preview;
        var name = (row.querySelector(".track-name") || {}).textContent || "";
        var isCurrent = BR.player.cur && BR.player.cur.kind === "preview" &&
          BR.player.cur.id === rel.id && BR.player.cur.track === name && BR.player.audio;
        if (isCurrent) { BR.player.togglePreview(); row.classList.toggle("playing", BR.player.playing); return; }
        $$(".track-playable.playing", sheet).forEach(function(r) { r.classList.remove("playing"); });
        row.classList.add("playing");
        BR.player.playPreview(rel, name, url);
      };
    });

    // Keep the currently-playing track highlighted when the card is re-opened.
    if (BR.player.cur && BR.player.cur.kind === "preview" && BR.player.cur.id === rel.id && BR.player.playing) {
      $$(".track-playable", sheet).forEach(function(row) {
        var name = (row.querySelector(".track-name") || {}).textContent || "";
        if (name === BR.player.cur.track) row.classList.add("playing");
      });
    }
  }
  BR.openReleaseDetail = openDetail;
})();
