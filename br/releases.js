/* BandRaven — Releases page: grid, search, detail sheet with integrated player */
(function () {
  var BR = window.BR, IC = BR.IC, DATA = BR.DATA, state = BR.state, $ = BR.$, $$ = BR.$$, esc = BR.esc;

  var liveReleases = [];
  var sheetAudio = null; // module-scoped so playback survives sheet swaps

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
    beatport: "BP",
  };
  var SOURCE_ICONS = {
    apple_music: "apple",
    discogs: "discogs",
    bandcamp: "bandcamp",
    bandcamp_rss: "bandcamp",
    bandcamp_search: "bandcamp",
    beatport: "beatport",
  };

  function sourceBadge(rel) {
    var links = rel.deepLinks || rel.deep_links || {};
    var sources = [];
    if (links.apple_music) sources.push("apple_music");
    if (links.discogs) sources.push("discogs");
    if (links.bandcamp) sources.push("bandcamp");
    if (links.beatport) sources.push("beatport");
    if (!sources.length) sources.push(rel.source || "?");
    return sources.map(function(s) {
      var url = links[s.replace("_rss", "").replace("_search", "")];
      var tag = '<span class="rel-src mono" title="' + s.replace(/_/g, " ") + '">' +
        (SOURCE_LABELS[s] || s.slice(0, 2).toUpperCase()) + '</span>';
      return url ? '<a class="rel-src-link" href="' + esc(url) + '" target="_blank" rel="noopener">' + tag + '</a>' : tag;
    }).join("");
  }

  /* ── card ────────────────────────────────────── */
  function cardHTML(rel, idx) {
    var date = rel.releaseDate || rel.release_date || "";
    var type = rel.releaseType || rel.release_type || "Album";
    var artist = rel.artistName || rel.artist_name || "";
    var isNew = rel.isNew && !state.dismissed.has(rel.id);
    var links = rel.deepLinks || rel.deep_links || {};
    var appleUrl = links.apple_music || "";
    var bandcampUrl = links.bandcamp || "";
    var beatportUrl = links.beatport || "";
    return '<div class="rel-card' + (isNew ? " rel-card-new" : "") + '" data-id="' + rel.id + '" data-artist-id="' + (rel.artistId || rel.artist_id || "") + '" style="animation-delay:' + ((idx % 5) * 40) + 'ms">' +
      artHTML(rel) +
      (isNew ? '<span class="rel-new"></span>' : '') +
      '<div class="rel-srcs">' + sourceBadge(rel) + '</div>' +
      '<div class="rel-cap">' +
        '<div class="rel-cap-top">' +
          '<div class="rel-cap-main">' +
            '<div class="a">' + esc(artist) + '</div>' +
            '<div class="t">' + esc(rel.title) + '</div>' +
          '</div>' +
          '<div class="rel-cap-top-actions">' +
            '<button class="rel-cap-btn rel-cap-dismiss" title="Dismiss release">' + (IC.x || "×") + '</button>' +
            '<button class="rel-cap-btn rel-cap-unfollow" title="Unfollow & remove artist" data-artist-id="' + esc(rel.artistId || rel.artist_id || "") + '">🚫</button>' +
          '</div>' +
        '</div>' +
      '</div>' +
    '</div>';
  }

  function skeletonHTML() {
    var c = "";
    for (var i = 0; i < 10; i++) c += '<div class="skel"><div class="skel-art shimmerbg"></div><div class="skel-cap"><div class="skel-line shimmerbg"></div><div class="skel-line w60 shimmerbg"></div></div></div>';
    return '<div class="rel-grid">' + c + '</div>';
  }

  function emptyHTML() {
    return '<div class="rel-empty">' +
      '<div class="radar"><svg viewBox="0 0 180 180" fill="none"><circle cx="90" cy="90" r="78" stroke="var(--line-2)"/><circle cx="90" cy="90" r="52" stroke="var(--line)"/><circle cx="90" cy="90" r="26" stroke="var(--line)"/><line x1="90" y1="90" x2="90" y2="12" stroke="var(--line-2)"/><line x1="90" y1="90" x2="168" y2="90" stroke="var(--line-2)"/><g class="sweep"><path d="M90 90 L90 12 A78 78 0 0 1 158 52 Z" fill="url(#rg)"/></g><circle class="ping" cx="128" cy="58" r="2" fill="var(--accent)"/><defs><radialGradient id="rg" cx="90" cy="90" r="78" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="var(--accent)" stop-opacity="0.35"/><stop offset="1" stop-color="var(--accent)" stop-opacity="0"/></radialGradient></defs></svg></div>' +
      '<h2>All quiet.</h2><p>No releases found. Add artists to your library, match their identities, then hit sync.</p>' +
      '<button class="btn btn-primary btn-lg" id="emptySync">Check for new music</button></div>';
  }

  function gridHTML() {
    if (!liveReleases.length) return emptyHTML();
    var threeMonthsAgo = new Date();
    threeMonthsAgo.setMonth(threeMonthsAgo.getMonth() - 3);
    threeMonthsAgo.setHours(0, 0, 0, 0);
    var cutoffStr = threeMonthsAgo.toISOString().slice(0, 10);
    var visible = liveReleases.filter(function(r) {
      var d = r.releaseDate || r.release_date;
      if (!d) return true;
      if (typeof d !== "string") return true;
      if (d === "undefined" || d === "null" || d === "NaN") return true;
      if (!d.match(/^\d{4}-\d{2}-\d{2}$/)) return true;
      return d >= cutoffStr;
    });
    if (!visible.length) return emptyHTML();
    var groups = {};
    visible.forEach(function(r) {
      var k = monthKey(r.releaseDate || r.release_date);
      (groups[k] = groups[k] || []).push(r);
    });
    var i = 0, html = "";
    // Sort dated groups newest-first; put undated group ("0000-00") first
    // since those are freshly synced Bandcamp releases with no date metadata
    var keys = Object.keys(groups).sort(function(a, b) {
      if (a === "0000-00") return -1;
      if (b === "0000-00") return 1;
      return a < b ? 1 : a > b ? -1 : 0; // descending date
    });
    keys.forEach(function(k) {
      html += '<div class="rel-group"><div class="rel-group-head"><h2>' + monthLabel(k) + '</h2><span class="ct mono">' + groups[k].length + '</span></div>' +
        '<div class="rel-grid">' + groups[k].map(function(r) { return cardHTML(r, i++); }).join("") + '</div></div>';
    });
    return html;
  }

  /* ── label art (procedural compilation grid) ─── */
  function labelArtHTML(label) {
    if (label.matchedArtwork) {
      return '<img src="' + esc(label.matchedArtwork) + '" alt="" style="width:100%;height:100%;object-fit:cover" />';
    }
    var cells = "";
    for (var i = 0; i < 4; i++) {
      var cv = DATA.cover(label.name + "_lbl_" + i);
      cells += '<div style="background:' + cv.bg + ';position:relative;overflow:hidden">' +
        '<div class="motif">' + cv.motif + '</div>' +
        '<div class="grain"></div>' +
      '</div>';
    }
    return '<div style="display:grid;grid-template-columns:1fr 1fr;grid-template-rows:1fr 1fr;width:100%;height:100%">' + cells + '</div>';
  }

  /* ── Labels view state ───────────────────────── */
  var liveLabels = [];
  var liveLabelReleases = [];
  var selectedLabelId = null;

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
      html += '<div class="rel-card lbl-card" data-label-id="' + esc(l.id) + '" style="animation-delay:' + (i%5*40) + 'ms">' +
        '<div class="rel-art" style="display:grid;place-items:center">' +
          labelArtHTML(l) +
        '</div>' +
        '<div class="rel-cap" style="padding:12px">' +
          '<div class="rel-cap-main"><div class="a">' + esc(l.matchedName || l.name) + '</div></div>' +
          '<div style="display:flex;gap:6px;margin-top:8px">' +
            '<button class="btn btn-sm lbl-sync-btn" data-id="' + esc(l.id) + '">' + IC.sync + ' Fetch releases</button>' +
          '</div>' +
        '</div>' +
      '</div>';
    });
    html += '</div>';
    labelsGrid.innerHTML = html;
    animateCards(labelsGrid);

    $$(".lbl-card", labelsGrid).forEach(function(card) {
      card.onclick = function(e) {
        if (e.target.closest(".lbl-sync-btn")) return;
        var lid = card.dataset.labelId;
        if (!lid) return;
        openLabelDetail(lid, node);
      };
      var syncBtn = card.querySelector(".lbl-sync-btn");
      if (syncBtn) syncBtn.onclick = function(e) {
        e.stopPropagation();
        var lid = syncBtn.dataset.id;
        syncBtn.disabled = true; syncBtn.textContent = "Fetching…";
        var months = (state._settings && state._settings.monthsBack) || 12;
        window.API.syncLabel(lid, months).then(function(res) {
          BR.toast("Label sync", (res.added || 0) + " releases found", res.added > 0 ? "ok" : "");
          syncBtn.disabled = false; syncBtn.innerHTML = IC.sync + " Fetch releases";
        }).catch(function() {
          BR.toast("Error", "Label sync failed", "err");
          syncBtn.disabled = false; syncBtn.innerHTML = IC.sync + " Fetch releases";
        });
      };
    });
  }

  function openLabelDetail(labelId, node) {
    selectedLabelId = labelId;
    var label = liveLabels.find(function(l) { return l.id === labelId; });
    if (!label) return;
    Promise.all([
      window.API.getLabelReleases(labelId),
      window.API.getLabels()
    ]).then(function(res) {
      var releases = (res[0].releases || []);
      var labels = (res[1].labels || []);
      liveLabels = labels.map(function(l) { return { id: l.id, name: l.name, matchStatus: l.matchStatus, matchedLinks: l.matchedLinks, matchedArtwork: l.matchedArtwork, matchedName: l.matchedName, matchedProvider: l.matchedProvider }; });
      renderLabelReleases(label, releases, node);
    }).catch(function() {
      BR.toast("Error", "Could not load label releases", "err");
    });
  }

  function renderLabelReleases(label, labelReleases, node) {
    var grid = node.querySelector("#labelsGrid");
    if (!grid) return;
    liveLabelReleases = labelReleases;
    var artistReleases = liveLabelReleases.filter(function(r) { return !r.dismissed; });
    var monthsBack = (state._settings && state._settings.monthsBack) || 3;
    var cutoff = new Date();
    cutoff.setMonth(cutoff.getMonth() - monthsBack);
    cutoff.setHours(0, 0, 0, 0);
    var cutoffStr = cutoff.toISOString().slice(0, 10);
    var filtered = artistReleases.filter(function(r) {
      var d = r.releaseDate || r.release_date;
      return d && typeof d === "string" && d.match(/^\d{4}-\d{2}-\d{2}$/) && d >= cutoffStr;
    });
    if (!filtered.length) {
      grid.innerHTML = '<div style="text-align:center;padding:40px;color:var(--text-4)">' +
        '<h2 style="font-size:18px;font-weight:600;color:var(--text)">' + esc(label.matchedName || label.name) + '</h2>' +
        '<p style="margin-top:8px">No recent releases found for this label.</p>' +
        '<button class="btn btn-sm btn-primary" id="lblBack" style="margin-top:16px">' + IC.arrow + ' Back to labels</button></div>';
      var back = grid.querySelector("#lblBack");
      if (back) back.onclick = function() { renderLabelsView(node); };
      return;
    }
    var groups = {};
    filtered.forEach(function(r) {
      var k = monthKey(r.releaseDate || r.release_date);
      (groups[k] = groups[k] || []).push(r);
    });
    var i = 0, html = '<div style="display:flex;align-items:center;gap:12px;margin-bottom:20px">' +
      '<button class="btn btn-sm btn-ghost" id="lblBack"><span style="font-size:16px;margin-right:4px">←</span> All labels</button>' +
      '<h2 style="font-size:20px;font-weight:600">' + esc(label.matchedName || label.name) + '</h2>' +
      '<span class="ct mono" style="color:var(--text-4)">' + filtered.length + ' releases</span></div>' +
      '<div class="rel-grid">' + filtered.map(function(r) { return cardHTML(r, i++); }).join("") + '</div>';
    grid.innerHTML = html;
    animateCards(grid);
    bindGrid(node);
    var back = grid.querySelector("#lblBack");
    if (back) back.onclick = function() { renderLabelsView(node); };
  }

  /* ── page ────────────────────────────────────── */
  BR.pages.releases = {
    render: function() {
      var newCt = liveReleases.filter(function(r) { return r.isNew && !state.dismissed.has(r.id); }).length;
      var tab = state.relTab || "artists";
      return '<div class="wrap">' +
        '<div class="page-head"><div>' +
          '<p class="eyebrow">Radar</p><h1>New <i>releases</i></h1>' +
          '<p><span class="count" id="relCount">0</span> tracked' + (newCt ? ' · <span style="color:var(--accent)">' + newCt + ' new</span>' : '') + '</p>' +
        '</div></div>' +
        '<div style="display:flex;align-items:center;gap:12px;margin-bottom:var(--s5)">' +
          '<div class="pills">' +
            '<span class="pill' + (tab === "artists" ? ' active' : '') + '" data-rel-tab="artists">Artists</span>' +
            '<span class="pill' + (tab === "labels" ? ' active' : '') + '" data-rel-tab="labels">Labels</span>' +
          '</div>' +
          '<div class="search" style="flex:1;max-width:260px"><span>' + IC.plus + '</span>' +
            '<input class="input" id="relQuickAdd" placeholder="' + (tab === "artists" ? "Add artist…" : "Add label…") + '" /></div>' +
        '</div>' +
        '<div id="relArtistsView"' + (tab === "labels" ? ' style="display:none"' : '') + '>' +
          '<div class="rel-toolbar">' +
            '<div class="search"><span>' + IC.search + '</span><input class="input" id="relSearch" placeholder="Search releases  /" />' +
              '<button class="btn btn-sm" id="relSearchAddArtist" style="flex-shrink:0">' + IC.plus + ' Add to library</button></div>' +
            '<button class="btn btn-primary" id="relSyncBtn">' +
              '<span class="sync-ico" style="display:inline-grid;place-items:center;width:16px;height:16px">' + IC.sync + '</span>' +
              '<span class="sync-label">Check for new music</span>' +
            '</button>' +
          '</div>' +
          '<div id="syncPanel" style="display:none"></div>' +
          '<div id="relGrid">' + (state.relView === "loading" ? skeletonHTML() : gridHTML()) + '</div>' +
        '</div>' +
        '<div id="relLabelsView"' + (tab === "artists" ? ' style="display:none"' : '') + '>' +
          '<div class="rel-toolbar" style="margin-bottom:var(--s5)">' +
            '<div class="search"><span>' + IC.search + '</span><input class="input" id="relLabelSearch" placeholder="Search labels" />' +
              '<button class="btn btn-sm" id="relSearchAddLabel" style="flex-shrink:0">' + IC.plus + ' Add to library</button></div>' +
            '<button class="btn btn-primary" id="lblFetchAllBtn">' +
              '<span class="sync-ico" style="display:inline-grid;place-items:center;width:16px;height:16px">' + IC.sync + '</span>' +
              '<span class="sync-label"> Fetch releases</span>' +
            '</button>' +
          '</div>' +
          '<div id="labelsGrid">' +
            '<div style="text-align:center;padding:48px;color:var(--text-4)">Loading labels…</div>' +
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
          if (t === "labels") loadLabels(node);
          var qa = node.querySelector("#relQuickAdd");
          if (qa) qa.placeholder = t === "artists" ? "Add artist…" : "Add label…";
        };
      });
      var quickAdd = node.querySelector("#relQuickAdd");
      if (quickAdd) quickAdd.onkeydown = function(e) {
        if (e.key !== "Enter") return;
        var name = quickAdd.value.trim(); if (!name) return;
        var isLabels = state.relTab === "labels";
        quickAdd.value = "";
        (isLabels ? window.API.ingestLabels([name]) : window.API.ingestArtists([name])).then(function() {
          BR.toast("Added", name + " added to library", "ok");
          if (isLabels) {
            loadLabels(node);
          } else {
            // Reload artists from API to get real IDs
            window.API.getArtists().then(function(res) {
              if (res.artists) {
                state.libArtists = res.artists.map(function(a) {
                  return { id: a.id, name: a.name, status: a.matchStatus || "unmatched", matchedProvider: a.matchedProvider, matchedName: a.matchedName, matchedLinks: a.matchedLinks, matchedArtwork: a.matchedArtwork };
                });
              }
              BR.renderRail();
            }).catch(function() {});
          }
        }).catch(function() { BR.toast("Error", "Could not add " + name, "err"); });
      };
      if (tab === "labels") loadLabels(node);

      // Fetch releases for all followed labels (12 months back)
      var lblFetchBtn = node.querySelector("#lblFetchAllBtn");
      if (lblFetchBtn) lblFetchBtn.onclick = function() {
        if (!liveLabels.length) { BR.toast("No labels", "Add labels in your Library first", ""); return; }
        lblFetchBtn.disabled = true;
        var label = lblFetchBtn.querySelector(".sync-label");
        var total = liveLabels.length, done = 0, added = 0;
        if (label) label.textContent = " 0 / " + total;
        var queue = liveLabels.slice();
        function next() {
          if (!queue.length) {
            lblFetchBtn.disabled = false;
            if (label) label.textContent = " Fetch releases";
            BR.toast("Labels synced", added + " release" + (added === 1 ? "" : "s") + " added", added > 0 ? "ok" : "");
            return;
          }
          var lbl = queue.shift();
          window.API.syncLabel(lbl.id, 12).then(function(res) {
            added += res.added || 0;
            done++;
            if (label) label.textContent = " " + done + " / " + total;
            next();
          }).catch(function() { done++; if (label) label.textContent = " " + done + " / " + total; next(); });
        }
        next();
      };

      var total = liveReleases.length;
      var cnt = document.querySelector("#relCount"); if (cnt && total > 0) BR.countUp(cnt, total, { dur: 900 });
      if (state.relView !== "loading") animateCards(node);
      var search = $("#relSearch", node);
      if (search) search.oninput = function() {
        var q = search.value.toLowerCase();
        $$(".rel-card", node).forEach(function(c) {
          var a = (c.querySelector(".a") || {}).textContent || "";
          var t = (c.querySelector(".t") || {}).textContent || "";
          c.style.display = (!q || a.toLowerCase().indexOf(q) >= 0 || t.toLowerCase().indexOf(q) >= 0) ? "" : "none";
        });
        $$(".rel-group", node).forEach(function(g) {
          var visible = $$(".rel-card", g).some(function(c) { return c.style.display !== "none"; });
          g.style.display = visible ? "" : "none";
        });
      };
      bindGrid(node);
      var fab = $("#relSyncBtn", node);
      if (fab) fab.onclick = function() { doSync(node); };
      var es = document.querySelector("#emptySync"); if (es) es.onclick = function() { doSync(node); };

      // Search + add artist (share the search input)
      var artistSearch = $("#relSearch", node);
      var addArtistBtn = node.querySelector("#relSearchAddArtist");
      function addArtist() {
        var name = artistSearch ? artistSearch.value.trim() : "";
        if (!name) return;
        if (addArtistBtn) addArtistBtn.disabled = true;
        window.API.ingestArtists([name]).then(function(res) {
          BR.toast("Artist added", name + " added to library", "ok");
          if (addArtistBtn) addArtistBtn.disabled = false;
        }).catch(function() {
          BR.toast("Error", "Could not add artist", "err");
          if (addArtistBtn) addArtistBtn.disabled = false;
        });
      }
      if (addArtistBtn) addArtistBtn.onclick = addArtist;

      // Search + add label
      var labelSearch = node.querySelector("#relLabelSearch");
      var addLabelBtn = node.querySelector("#relSearchAddLabel");
      function addLabelFromSearch() {
        var name = labelSearch ? labelSearch.value.trim() : "";
        if (!name) return;
        if (addLabelBtn) addLabelBtn.disabled = true;
        window.API.ingestLabels([name]).then(function(res) {
          BR.toast("Label added", name + " added to library", "ok");
          if (addLabelBtn) addLabelBtn.disabled = false;
          loadLabels(node);
        }).catch(function() {
          BR.toast("Error", "Could not add label", "err");
          if (addLabelBtn) addLabelBtn.disabled = false;
        });
      }
      if (addLabelBtn) addLabelBtn.onclick = addLabelFromSearch;
      if (labelSearch) labelSearch.oninput = function() {
        var q = labelSearch.value.toLowerCase();
        $$(".lbl-card", node).forEach(function(c) {
          var a = (c.querySelector(".rel-cap-main .a") || {}).textContent || "";
          c.style.display = (!q || a.toLowerCase().indexOf(q) >= 0) ? "" : "none";
        });
      };

      if (!liveReleases.length) loadReleases().then(function() { renderGrid(node); });
    },
  };

  function renderGrid(node) {
    // Scope to node when available, fall back to document for stale-closure safety
    var scope = (node && node.isConnected) ? node : document;
    var g = scope.querySelector("#relGrid"); if (!g) return;
    g.innerHTML = gridHTML();
    // Animate cards using a scope that will actually find them
    var animScope = (node && node.isConnected) ? node : document;
    animateCards(animScope); bindGrid(animScope);
    var cnt = scope.querySelector("#relCount");
    if (cnt) cnt.textContent = liveReleases.length;
    // Re-bind the empty-state button every time the grid is replaced
    var es = scope.querySelector("#emptySync");
    if (es) es.onclick = function() { doSync(animScope); };
  }

  function animateCards(scope) {
    if (BR.prefersReduced && BR.prefersReduced()) { $$(".rel-card", scope || document).forEach(function(c) { c.classList.add("in"); }); return; }
    $$(".rel-card", scope || document).forEach(function(c) { requestAnimationFrame(function() { c.classList.add("in"); }); });
  }

  function bindGrid(node) {
    $$(".rel-card", node).forEach(function(card) {
      card.onclick = function(e) {
        if (e.target.closest(".rel-cap-btn") || e.target.closest(".rel-cap-link")) return;
        openDetail(card.dataset.id);
      };
      // Dismiss release button in caption area
      var delBtn = card.querySelector(".rel-cap-dismiss");
      if (delBtn) delBtn.onclick = function(e) {
        e.stopPropagation();
        dismissCard(card.dataset.id, card);
      };
      // Unfollow / remove artist button in caption area
      var unfollowBtn = card.querySelector(".rel-cap-unfollow");
      if (unfollowBtn) unfollowBtn.onclick = function(e) {
        e.stopPropagation();
        var artistId = unfollowBtn.dataset.artistId;
        if (!artistId) return;
        var artistName = (card.querySelector(".rel-cap-main .a") || card.querySelector(".rel-strip .a") || {}).textContent || "this artist";
        if (!confirm("Remove " + artistName + " from your library? All their releases will be removed.")) return;
        // Remove all releases by this artist from the grid
        liveReleases = liveReleases.filter(function(r) { return r.artistId !== artistId && r.artist_id !== artistId; });
        state.liveReleaseCount = liveReleases.length;
        // Dismiss from visual grid
        $$('.rel-card[data-artist-id="' + artistId + '"]').forEach(function(c) {
          var wrap = c.closest(".rel-group");
          c.style.opacity = "0"; c.style.transform = "scale(0.95)"; c.style.transition = "all 0.2s";
          setTimeout(function() {
            c.remove();
            if (wrap && !wrap.querySelector(".rel-card")) wrap.remove();
          }, 200);
        });
        // Delete artist from library
        window.API.deleteArtists([artistId]).catch(function() {});
        BR.persist();
        // Update count
        var cnt = document.querySelector("#relCount");
        if (cnt) cnt.textContent = liveReleases.length;
        BR.toast("Removed", artistName + " and all releases", "ok");
        BR.renderRail();
      };
    });
  }

  function dismissCard(id, card) {
    if (!id) return;
    state.dismissed.add(id);
    BR.persist();
    window.API.dismissRelease(id).catch(function() {});
    // Also remove from liveReleases so it doesn't come back on renderGrid
    liveReleases = liveReleases.filter(function(r) { return r.id !== id; });
      state.liveReleaseCount = liveReleases.length;
    if (card) {
      var wrap = card.closest(".rel-group");
      card.style.opacity = "0"; card.style.transform = "scale(0.95)"; card.style.transition = "all 0.2s";
      setTimeout(function() {
        card.remove();
        if (wrap && !wrap.querySelector(".rel-card")) wrap.remove();
        // Update count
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

    var pct = prog.total > 0 ? Math.round(Math.min(100, (prog.done / prog.total) * 100)) : 0;
    if (prog.phase === "done") pct = 100;

    var eta = "";
    if (prog.done > 1 && prog.total > prog.done) {
      var elapsed = Date.now() - startedAt;
      var msPerArtist = elapsed / prog.done;
      eta = fmtEta(msPerArtist * (prog.total - prog.done));
    }

    var statusLine = prog.phase === "done"
      ? "Done"
      : prog.current
        ? "Searching <strong>" + esc(prog.current) + "</strong>" + (prog.sources ? " &mdash; " + esc(prog.sources) : "")
        : "Starting…";

    var metaLine = prog.phase === "done"
      ? (prog.added > 0
          ? prog.added + " new release" + (prog.added === 1 ? "" : "s") + " found"
          : "Up to date")
      : prog.total > 0
        ? (prog.done + " of " + prog.total + " artists")
            + (prog.added > 0 ? " &middot; " + prog.added + " found" : "")
            + (eta ? " &middot; " + eta : "")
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
    } catch (e) { console.error("loadReleases", e); }
  }

  /* ── detail sheet ────────────────────────────── */
  function openDetail(id) {
    var rel = liveReleases.find(function(r) { return r.id === id; }) ||
              liveLabelReleases.find(function(r) { return r.id === id; });
    if (!rel) return;

    BR.player.openSheetId = id;

    // Show sheet immediately with loading state
    BR.openSheet(sheetLoadingHTML(rel));
    document.getElementById("sheetClose").onclick = BR.closeSheet;
    document.getElementById("scrim").onclick = BR.closeSheet;

    // If this release is already loaded in the player dock, re-expand it at once
    if (BR.player.cur && BR.player.cur.id === id) BR.player.setExpanded(true);
    window.API.getRelease(id).then(function(res) {
      var enriched = res.release || rel;
      // Keep cover from local cache if server didn't return one
      if (!enriched.coverUrl && rel.coverUrl) enriched.coverUrl = rel.coverUrl;
      renderDetailSheet(enriched);
    }).catch(function() {
      renderDetailSheet(rel);
    });
  }

  function sheetLoadingHTML(rel) {
    var artistName = rel.artistName || rel.artist_name || "";
    return '<div class="sheet-hero">' + artHTML(rel, "") +
      '<div class="fade"></div><button class="sheet-close" id="sheetClose">' + IC.x + '</button></div>' +
      '<div class="sheet-body">' +
        '<div class="sheet-titleblock">' +
          '<p class="eyebrow">' + esc(rel.label || "") + (artistName ? (rel.label ? ' · ' : '') + esc(artistName) : '') + '</p>' +
          '<h2>' + esc(rel.title) + '</h2>' +
        '</div>' +
        '<div class="sheet-loading" style="display:flex;align-items:center;gap:8px;color:var(--text-4);font-size:13px;padding:8px 0">' +
          '<span class="spin" style="width:14px;height:14px;border:2px solid var(--line-3);border-top-color:var(--accent);border-radius:50%;display:inline-block;animation:spin 700ms linear infinite"></span>' +
          'Loading…' +
        '</div>' +
      '</div>';
  }

  function renderDetailSheet(rel) {
    var sheet = document.querySelector("#sheet");
    if (!sheet) return;

    var links = rel.deepLinks || rel.deep_links || {};
    var bandcampUrl = links.bandcamp || "";
    var bcAlbumId = links.bc_album_id || "";
    var appleUrl = links.apple_music || "";
    var discogsUrl = links.discogs || "";
    var beatportUrl = links.beatport || "";

    // Both Bandcamp and Apple Music embeds route through the persistent dock
    // so playback survives sheet close — the dock minimises to a mini-bar.
    var playerHTML = "";
    if (bcAlbumId) {
      playerHTML = '<iframe style="border:0;width:100%;height:340px;border-radius:8px" ' +
        'src="https://bandcamp.com/EmbeddedPlayer/album=' + esc(bcAlbumId) +
        '/size=large/bgcol=0d0d0f/linkcol=6366f1/tracklist=true/artwork=small/transparent=true/" ' +
        'seamless></iframe>';
    } else if (rel.amEmbedUrl || rel.am_embed_url) {
      playerHTML = '<iframe allow="autoplay *; encrypted-media *; fullscreen *; clipboard-write" ' +
        'frameborder="0" height="450" ' +
        'style="width:100%;overflow:hidden;border-radius:10px" ' +
        'sandbox="allow-forms allow-popups allow-same-origin allow-scripts allow-storage-access-by-user-activation allow-top-navigation-by-user-activation" ' +
        'src="' + esc(rel.amEmbedUrl || rel.am_embed_url) + '"></iframe>';
    }
    var sheetEmbedHTML = "";

    var date = rel.releaseDate || rel.release_date || "";

    /* ── action buttons ──────────────────────── */
    var isPurchased = BR.state.purchase.some(function(p) { return p.artist === (rel.artistName || rel.artist_name) && p.title === rel.title; });
    var isQueued = BR.state.queue.has(rel.id);

    var actionHTML = '<div class="sheet-actions">' +
      '<button class="btn btn-sm' + (isQueued ? " on" : "") + '" id="sheetAddQueue" style="flex:none">' +
        (IC.queue || IC.plus) + ' <span>' + (isQueued ? "In playlist queue" : "Add to playlist") + '</span>' +
      '</button>' +
      '<button class="btn btn-sm btn-primary' + (isPurchased ? " on" : "") + '" id="sheetAddPurchase" style="flex:none;margin-left:auto">' +
        (IC.cart || IC.plus) + ' <span>' + (isPurchased ? "In purchase list" : "Add to purchase") + '</span>' +
      '</button>' +
    '</div>';

    // Tracklist — hide 30s preview buttons when Bandcamp embed is present (it has its own player)
    var showTrackPreviews = !bcAlbumId;
    var tracksHTML = "";
    if (rel.tracks && rel.tracks.length) {
      tracksHTML = '<div class="tracklist">' +
        rel.tracks.map(function(t, i) {
          var hasPreview = showTrackPreviews && t.previewUrl;
          return '<div class="track' + (hasPreview ? " track-playable" : "") + '" ' +
            (hasPreview ? 'data-preview="' + esc(t.previewUrl) + '"' : '') + '>' +
            '<span class="track-n">' + String(t.n || i + 1).padStart(2, "0") + '</span>' +
            '<span class="track-name">' + esc(t.name || t.title || "Track " + (i + 1)) + '</span>' +
            '<span class="track-dur">' + esc(t.dur || t.duration || "") + '</span>' +
            (hasPreview ? '<span class="track-play" title="30s preview">' + IC.play + '</span>' : '') +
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

    var artistName = rel.artistName || rel.artist_name || "";
    var html =
      '<div class="sheet-hero">' + artHTML(rel, "") +
        '<div class="fade"></div>' +
        '<button class="sheet-close" id="sheetClose">' + IC.x + '</button>' +
      '</div>' +
      '<div class="sheet-body">' +
        '<div class="sheet-titleblock">' +
          '<p class="eyebrow">' +
            esc(rel.label || "") +
            (artistName ? (rel.label ? ' · ' : '') + esc(artistName) : '') +
            (rel.genre ? ' · ' + esc(rel.genre) : '') +
          '</p>' +
          '<h2>' + esc(rel.title) + '</h2>' +
        '</div>' +
        (artistName ? '<div style="display:flex;align-items:center;gap:8px;margin-bottom:var(--s4)">' +
          '<span class="chip mono" style="font-size:11px">' + esc(artistName) + '</span>' +
          '<button class="btn btn-sm" id="sheetFollowArtist" style="font-size:11px;padding:0 10px;height:24px">' + IC.plus + ' Follow artist</button>' +
        '</div>' : '') +
        '<div class="sheet-meta">' +
          (date ? '<span class="chip mono">' + esc(date) + '</span>' : '') +
          sourceChips.join("") +
        '</div>' +
        (rel.label ? '<div style="display:flex;align-items:center;gap:8px;margin-bottom:var(--s4)">' +
          '<span class="chip mono" style="font-size:11px">' + esc(rel.label) + '</span>' +
          '<button class="btn btn-sm" id="sheetFollowLabel" style="font-size:11px;padding:0 10px;height:24px">' + IC.plus + ' Follow label</button>' +
        '</div>' : '') +
        sheetEmbedHTML +
        actionHTML +
        // Deep links row
        '<div class="sheet-links">' +
          (appleUrl ? '<a class="btn btn-sm sheet-link" href="' + esc(appleUrl) + '" target="_blank">' + (IC.apple || "") + ' Apple Music</a>' : "") +
          (bandcampUrl ? '<a class="btn btn-sm sheet-link" href="' + esc(bandcampUrl) + '" target="_blank">' + (IC.bandcamp || "") + ' Bandcamp</a>' : "") +
          (discogsUrl ? '<a class="btn btn-sm sheet-link" href="' + esc(discogsUrl) + '" target="_blank">' + (IC.discogs || "") + ' Discogs</a>' : "") +
          (beatportUrl ? '<a class="btn btn-sm sheet-link" href="' + esc(beatportUrl) + '" target="_blank"><span style="font-size:11px">BP</span> Beatport</a>' : "") +
        '</div>' +
        tracksHTML +
        // Dismiss button
        '<div style="margin-top:16px;padding-top:16px;border-top:1px solid var(--line)">' +
          '<button class="btn btn-sm btn-ghost" id="sheetDismiss">' + (IC.x || "×") + ' Dismiss release</button>' +
          (rel.artistId ? '<button class="btn btn-sm btn-ghost" id="sheetUnfollow" style="color:var(--err);margin-left:auto">' + (IC.x || "×") + ' Unfollow artist</button>' : "") +
        '</div>' +
      '</div>';

    sheet.innerHTML = html;
    document.getElementById("sheetClose").onclick = BR.closeSheet;
    document.getElementById("scrim").onclick = BR.closeSheet;

    // Apple Music embeds route through the persistent dock so playback
    // survives card collapse. Bandcamp embeds are rendered inline (above)
    // and we hide the dock to avoid the inbuilt player showing behind the
    // Bandcamp iframe.
    if (playerHTML) BR.player.showEmbed(rel, playerHTML);
    else BR.player.hide();

    // Dismiss handler
    var dismissBtn = document.getElementById("sheetDismiss");
    if (dismissBtn) dismissBtn.onclick = function() {
      state.dismissed.add(rel.id);
      BR.persist();
      window.API.dismissRelease(rel.id).catch(function() {});
      BR.closeSheet();
      // Remove card from grid
      var card = document.querySelector('.rel-card[data-id="' + rel.id + '"]');
      if (card) {
        var wrap = card.closest(".rel-group");
        card.style.opacity = "0"; card.style.transform = "scale(0.95)"; card.style.transition = "all 0.2s";
        setTimeout(function() {
          card.remove();
          // Hide group if empty
          if (wrap && !wrap.querySelector(".rel-card")) wrap.remove();
        }, 200);
      }
    };

    // Unfollow artist
    var unfollowBtn = document.getElementById("sheetUnfollow");
    if (unfollowBtn) unfollowBtn.onclick = function() {
      var artistId = rel.artistId;
      var artistName = rel.artistName || rel.artist_name || "";
      if (!artistId) return;
      if (!confirm("Unfollow " + artistName + "? No more releases from this artist will be tracked.")) return;
      window.API.deleteArtists([artistId]).then(function() {
        // Also dismiss all releases from this artist
        liveReleases = liveReleases.filter(function(r) { return r.artistId !== artistId; });
        state.liveReleaseCount = liveReleases.length;
        // Remove cards from grid
        $$('.rel-card[data-id]').forEach(function(c) {
          var release = liveReleases.find(function(r) { return r.id === c.dataset.id; });
          if (!release) {
            var wrap = c.closest(".rel-group");
            c.style.opacity = "0"; c.style.transform = "scale(0.95)"; c.style.transition = "all 0.2s";
            setTimeout(function() {
              c.remove();
              if (wrap && !wrap.querySelector(".rel-card")) wrap.remove();
            }, 200);
          }
        });
        BR.closeSheet();
        BR.toast("Unfollowed", artistName + " removed from library", "ok");
        // Update count
        var cnt = document.querySelector("#relCount");
        if (cnt) cnt.textContent = liveReleases.length;
      }).catch(function() {
        BR.toast("Error", "Could not unfollow " + artistName, "err");
      });
    };

    // Follow artist
    var followArtistBtn = document.getElementById("sheetFollowArtist");
    if (followArtistBtn && artistName) followArtistBtn.onclick = function() {
      followArtistBtn.disabled = true;
      window.API.ingestArtists([artistName]).then(function(res) {
        if (res.added > 0) {
          BR.toast("Following", artistName + " added to your library", "ok");
          followArtistBtn.innerHTML = IC.check + ' Following';
          BR.renderRail();
        } else {
          BR.toast("Already following", artistName + " is in your library", "");
          followArtistBtn.innerHTML = IC.check + ' Following';
        }
      }).catch(function() {
        followArtistBtn.disabled = false;
        BR.toast("Error", "Could not add artist", "err");
      });
    };

    // Follow label
    var followLabelBtn = document.getElementById("sheetFollowLabel");
    if (followLabelBtn && rel.label) followLabelBtn.onclick = function() {
      followLabelBtn.disabled = true;
      window.API.ingestLabels([rel.label]).then(function(res) {
        if (res.added > 0) {
          BR.toast("Following", rel.label + " added to your library", "ok");
          followLabelBtn.innerHTML = IC.check + ' Following';
          state.libLabels.push({ id: res.id || ("_" + Date.now()), name: rel.label, status: "unmatched", matchedLinks: {} });
          BR.renderRail();
        } else {
          BR.toast("Already following", rel.label + " is in your library", "");
          followLabelBtn.innerHTML = IC.check + ' Following';
        }
      }).catch(function() {
        followLabelBtn.disabled = false;
        BR.toast("Error", "Could not add label", "err");
      });
    };

    // Add to purchase list
    var purchaseBtn = document.getElementById("sheetAddPurchase");
    if (purchaseBtn) purchaseBtn.onclick = function() {
      var already = BR.state.purchase.some(function(p) { return p.artist === (rel.artistName || rel.artist_name) && p.title === rel.title; });
      if (already) {
        BR.toast("Already added", esc(rel.title) + " is in your purchase list", "");
        return;
      }
      var cv = DATA.cover ? DATA.cover((rel.artistName || rel.artist_name) + rel.title + (rel.id || "")) : { bg: "var(--surface-2)", motif: "" };
      BR.state.purchase.push({
        id: "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        artist: rel.artistName || rel.artist_name || "",
        title: rel.title,
        cover: cv,
        art: rel.coverUrl || null,
        lane: "buy",
        bandcampUrl: links.bandcamp || null,
        discogsUrl: links.discogs || null,
        beatportUrl: links.beatport || null,
      });
      BR.persist();
      BR.toast("Purchase list", esc(rel.title) + " added", "ok");
      purchaseBtn.classList.add("on");
      var span = purchaseBtn.querySelector("span");
      if (span) span.textContent = "In purchase list";
    };

    // Add to playlist queue
    var queueBtn = document.getElementById("sheetAddQueue");
    if (queueBtn) queueBtn.onclick = function() {
      if (BR.state.queue.has(rel.id)) {
        BR.state.queue.delete(rel.id);
        BR.persist();
        BR.toast("Playlist queue", esc(rel.title) + " removed", "");
        queueBtn.classList.remove("on");
        var s = queueBtn.querySelector("span");
        if (s) s.textContent = "Add to playlist";
        return;
      }
      BR.state.queue.add(rel.id);
      BR.persist();
      BR.toast("Playlist queue", esc(rel.title) + " added", "ok");
      queueBtn.classList.add("on");
      var s2 = queueBtn.querySelector("span");
      if (s2) s2.textContent = "In playlist queue";
    };

    // 30s track previews — route through the dock so they keep playing on card collapse
    $$(".track-playable", sheet).forEach(function(row) {
      row.onclick = function(e) {
        if (!e.target.closest(".track-play")) return;
        e.stopPropagation();
        var url = row.dataset.preview;
        var name = (row.querySelector(".track-name") || {}).textContent || "";
        var isCurrent = BR.player.cur && BR.player.cur.kind === "preview" &&
          BR.player.cur.id === rel.id && BR.player.cur.track === name && BR.player.audio;
        if (isCurrent) { BR.player.togglePreview(); return; }
        $$(".track-playable.playing", sheet).forEach(function(r) { r.classList.remove("playing"); });
        row.classList.add("playing");
        BR.player.playPreview(rel, name, url);
      };
    });
    // Keep the currently-playing track highlighted when the card is re-opened
    if (BR.player.cur && BR.player.cur.kind === "preview" && BR.player.cur.id === rel.id && BR.player.playing) {
      $$(".track-playable", sheet).forEach(function(row) {
        var name = (row.querySelector(".track-name") || {}).textContent || "";
        if (name === BR.player.cur.track) row.classList.add("playing");
      });
    }
  }
  BR.openReleaseDetail = openDetail;
})();
