/* BandRaven — Releases page: grid, search, detail sheet with integrated player */
(function () {
  var BR = window.BR, IC = BR.IC, DATA = BR.DATA, state = BR.state, $ = BR.$, $$ = BR.$$, esc = BR.esc;

  var liveReleases = [];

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
  function monthKey(d) { return (d || "").slice(0, 7) || "0000-00"; }
  function monthLabel(k) {
    if (k === "0000-00") return "Undated";
    var parts = k.split("-");
    var M = ["January","February","March","April","May","June","July","August","September","October","November","December"];
    return (M[+parts[1] - 1] || "") + " " + parts[0];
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

  /* ── card ────────────────────────────────────── */
  function cardHTML(rel, idx) {
    var date = rel.releaseDate || rel.release_date || "";
    var type = rel.releaseType || rel.release_type || "Album";
    var artist = rel.artistName || rel.artist_name || "";
    var isNew = rel.isNew && !state.dismissed.has(rel.id);
    return '<div class="rel-card' + (isNew ? " rel-card-new" : "") + '" data-id="' + rel.id + '" style="animation-delay:' + ((idx % 5) * 40) + 'ms">' +
      artHTML(rel) +
      (isNew ? '<span class="rel-new"></span>' : '') +
      '<div class="rel-srcs">' + sourceBadge(rel) + '</div>' +
      '<div class="rel-strip"><div class="a">' + esc(artist) + '</div><div class="t">' + esc(rel.title) + '</div><div class="d">' + date + (type ? ' · ' + type : '') + '</div></div>' +
      '<div class="rel-cap"><div class="a">' + esc(artist) + '</div><div class="t">' + esc(rel.title) + '</div></div>' +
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
    var q = "";
    var visible = liveReleases;
    var groups = {};
    visible.forEach(function(r) {
      var k = monthKey(r.releaseDate || r.release_date);
      (groups[k] = groups[k] || []).push(r);
    });
    var i = 0, html = "";
    Object.keys(groups).sort().reverse().forEach(function(k) {
      html += '<div class="rel-group"><div class="rel-group-head"><h2>' + monthLabel(k) + '</h2><span class="ct mono">' + groups[k].length + '</span></div>' +
        '<div class="rel-grid">' + groups[k].map(function(r) { return cardHTML(r, i++); }).join("") + '</div></div>';
    });
    return html;
  }

  /* ── page ────────────────────────────────────── */
  BR.pages.releases = {
    render: function() {
      var newCt = liveReleases.filter(function(r) { return r.isNew && !state.dismissed.has(r.id); }).length;
      return '<div class="wrap">' +
        '<div class="page-head"><div>' +
          '<p class="eyebrow">Radar</p><h1>New <i>releases</i></h1>' +
          '<p><span class="count" id="relCount">0</span> tracked' + (newCt ? ' · <span style="color:var(--accent)">' + newCt + ' new</span>' : '') + '</p>' +
        '</div></div>' +
        '<div class="rel-toolbar">' +
          '<div class="search"><span>' + IC.search + '</span><input class="input" id="relSearch" placeholder="Search releases  /" /></div>' +
          '<button class="btn btn-primary" id="relSyncBtn">' +
            '<span class="sync-ico" style="display:inline-grid;place-items:center;width:16px;height:16px">' + IC.sync + '</span>' +
            '<span class="sync-label">Check for new music</span>' +
          '</button>' +
        '</div>' +
        '<div id="relGrid">' + (state.relView === "loading" ? skeletonHTML() : gridHTML()) + '</div></div>';
    },
    init: function(node) {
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
        // hide empty groups
        $$(".rel-group", node).forEach(function(g) {
          var visible = $$(".rel-card", g).some(function(c) { return c.style.display !== "none"; });
          g.style.display = visible ? "" : "none";
        });
      };

      bindGrid(node);
      var fab = $("#relSyncBtn", node);
      if (fab) fab.onclick = function() { doSync(node); };
      var es = document.querySelector("#emptySync"); if (es) es.onclick = function() { doSync(node); };

      if (!liveReleases.length) loadReleases().then(function() { renderGrid(node); });
    },
  };

  function renderGrid(node) {
    var g = document.querySelector("#relGrid"); if (!g) return;
    g.innerHTML = gridHTML(); animateCards(node); bindGrid(node);
    var cnt = document.querySelector("#relCount");
    if (cnt) cnt.textContent = liveReleases.length;
    // Re-bind the empty-state button every time the grid is replaced
    var es = document.querySelector("#emptySync");
    if (es) es.onclick = function() { doSync(node); };
  }

  function animateCards(scope) {
    if (BR.prefersReduced && BR.prefersReduced()) { $$(".rel-card", scope || document).forEach(function(c) { c.classList.add("in"); }); return; }
    $$(".rel-card", scope || document).forEach(function(c) { requestAnimationFrame(function() { c.classList.add("in"); }); });
  }

  function bindGrid(node) {
    $$(".rel-card", node).forEach(function(card) {
      card.onclick = function(e) {
        if (e.target.closest(".rel-act")) return;
        openDetail(card.dataset.id);
      };
    });
  }

  /* ── sync ────────────────────────────────────── */
  var syncing = false;
  function setSyncBtn(loading) {
    var btn = document.querySelector("#relSyncBtn");
    if (!btn) return;
    btn.classList.toggle("syncing", loading);
    btn.disabled = loading;
    var label = btn.querySelector(".sync-label");
    if (label) label.textContent = loading ? "Checking…" : "Check for new music";
  }
  function doSync(node) {
    if (syncing) return;
    syncing = true;
    var countBefore = liveReleases.length;
    var fab = document.querySelector("#relSyncBtn");
    setSyncBtn(true);
    var g = document.querySelector("#relGrid");
    if (g) g.innerHTML = skeletonHTML();

    window.API.startReleaseSync().then(function(res) {
      var total = (res && res.total) || 0;

      if (total === 0) {
        return loadReleases().then(function() {
          doneSync(node, fab, "", countBefore, "Add artists to your library first");
        });
      }

      // Poll every 4s, rendering the grid each time so releases appear as they arrive.
      var attempts = 0;
      var maxAttempts = Math.min(Math.ceil(total * 3 / 4), 12) + 2;
      function poll() {
        loadReleases().then(function() {
          state.relView = "ready";
          renderGrid(node);
          attempts++;
          if (attempts < maxAttempts) {
            setTimeout(poll, 4000);
          } else {
            doneSync(node, fab, "ok", countBefore);
          }
        }).catch(function() {
          doneSync(node, fab, "err", countBefore);
        });
      }
      setTimeout(poll, 3500);

    }).catch(function() {
      loadReleases().then(function() { state.relView = "ready"; renderGrid(node); });
      doneSync(node, fab, "err", countBefore);
    });
  }

  function doneSync(node, fab, kind, countBefore, overrideMsg) {
    state.relView = "ready";
    renderGrid(node);
    setSyncBtn(false);
    var added = liveReleases.length - countBefore;
    var msg = overrideMsg || (
      kind === "err"  ? "Sync failed — check your connection" :
      added > 0       ? added + " new release" + (added === 1 ? "" : "s") + " found" :
      liveReleases.length > 0 ? "Up to date — " + liveReleases.length + " releases tracked" :
                        "No releases found — try matching artist identities first"
    );
    var toastKind = kind || (added > 0 ? "ok" : "");
    BR.toast(kind === "err" ? "Error" : "Sync complete", msg, toastKind);
    syncing = false;

    // Kick off artwork backfill and keep polling so art appears as it resolves
    if (kind !== "err" && liveReleases.length > 0) {
      window.API.resolveArtwork().catch(function() {});
      var artPolls = 0;
      var maxArtPolls = 8;
      function artPoll() {
        loadReleases().then(function() {
          renderGrid(node);
          artPolls++;
          if (artPolls < maxArtPolls) setTimeout(artPoll, 4000);
        });
      }
      setTimeout(artPoll, 3000);
    }
  }

  async function loadReleases() {
    try {
      var res = await window.API.getReleases();
      if (res.releases) liveReleases = res.releases;
    } catch (e) { console.error("loadReleases", e); }
  }

  /* ── detail sheet ────────────────────────────── */
  function openDetail(id) {
    var rel = liveReleases.find(function(r) { return r.id === id; });
    if (!rel) return;

    // Show sheet immediately with loading state
    BR.openSheet(sheetLoadingHTML(rel));
    document.getElementById("sheetClose").onclick = BR.closeSheet;
    document.getElementById("scrim").onclick = BR.closeSheet;

    // Fetch enriched detail (lazy-resolves tracklist + Bandcamp embed)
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
    return '<div class="sheet-hero">' + artHTML(rel, "") +
      '<div class="fade"></div><button class="sheet-close" id="sheetClose">' + IC.x + '</button></div>' +
      '<div class="sheet-body">' +
        '<div class="sheet-titleblock">' +
          '<p class="eyebrow">' + esc(rel.label || "") + (rel.releaseType ? ' · ' + rel.releaseType : '') + '</p>' +
          '<h2>' + esc(rel.title) + '</h2>' +
          '<div class="by">' + esc(rel.artistName || rel.artist_name || "") + '</div>' +
        '</div>' +
        '<div class="sheet-player" style="display:flex;align-items:center;justify-content:center;min-height:80px">' +
          '<span style="color:var(--text-4);font-size:13px">Loading…</span>' +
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

    // Player: Bandcamp embed (needs numeric album ID) > Apple Music embed > Apple Music link > fallback
    var playerHTML = "";
    if (bcAlbumId) {
      playerHTML = '<iframe style="border:0;width:100%;height:340px;border-radius:8px" ' +
        'src="https://bandcamp.com/EmbeddedPlayer/album=' + esc(bcAlbumId) +
        '/size=large/bgcol=0d0d0f/linkcol=6366f1/tracklist=true/artwork=small/transparent=true/" ' +
        'seamless></iframe>';
    } else if (rel.amEmbedUrl || rel.am_embed_url) {
      var embedUrl = rel.amEmbedUrl || rel.am_embed_url;
      playerHTML = '<iframe allow="autoplay *; encrypted-media *; fullscreen *; clipboard-write" ' +
        'frameborder="0" height="450" ' +
        'style="width:100%;overflow:hidden;border-radius:10px" ' +
        'sandbox="allow-forms allow-popups allow-same-origin allow-scripts allow-storage-access-by-user-activation allow-top-navigation-by-user-activation" ' +
        'src="' + esc(embedUrl) + '"></iframe>';
    } else if (appleUrl) {
      playerHTML = '<div style="padding:16px 0"><a href="' + esc(appleUrl) + '" target="_blank" ' +
        'class="btn btn-primary" style="width:100%;justify-content:center">' + IC.apple + ' Open in Apple Music</a></div>';
    } else if (bandcampUrl) {
      playerHTML = '<div style="padding:16px 0"><a href="' + esc(bandcampUrl) + '" target="_blank" ' +
        'class="btn btn-primary" style="width:100%;justify-content:center">' + IC.bandcamp + ' Open on Bandcamp</a></div>';
    } else {
      playerHTML = '<div style="padding:32px;text-align:center;color:var(--text-4)"><p>No preview available</p></div>';
    }

    // Tracklist
    var tracksHTML = "";
    if (rel.tracks && rel.tracks.length) {
      tracksHTML = '<div class="tracklist">' +
        rel.tracks.map(function(t, i) {
          var hasPreview = t.previewUrl;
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

    var html =
      '<div class="sheet-hero">' + artHTML(rel, "") +
        '<div class="fade"></div>' +
        '<button class="sheet-close" id="sheetClose">' + IC.x + '</button>' +
      '</div>' +
      '<div class="sheet-body">' +
        '<div class="sheet-titleblock">' +
          '<p class="eyebrow">' +
            esc(rel.label || "") +
            (rel.releaseType ? (rel.label ? ' · ' : '') + esc(rel.releaseType) : '') +
            (rel.genre ? ' · ' + esc(rel.genre) : '') +
          '</p>' +
          '<h2>' + esc(rel.title) + '</h2>' +
          '<div class="by">' + esc(rel.artistName || rel.artist_name || "") + '</div>' +
        '</div>' +
        '<div class="sheet-meta">' +
          (rel.releaseDate || rel.release_date ? '<span class="chip mono">' + esc(rel.releaseDate || rel.release_date) + '</span>' : '') +
          sourceChips.join("") +
        '</div>' +
        '<div class="sheet-player">' + playerHTML + '</div>' +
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
        '</div>' +
      '</div>';

    sheet.innerHTML = html;
    document.getElementById("sheetClose").onclick = BR.closeSheet;
    document.getElementById("scrim").onclick = BR.closeSheet;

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

    // 30s preview player
    var currentAudio = null;
    $$(".track-playable", sheet).forEach(function(row) {
      row.onclick = function(e) {
        if (e.target.closest(".track-play")) {
          e.stopPropagation();
          var url = row.dataset.preview;
          if (currentAudio) { currentAudio.pause(); currentAudio = null; $$(".track-playable.playing", sheet).forEach(function(r) { r.classList.remove("playing"); }); }
          if (row.classList.contains("playing")) { row.classList.remove("playing"); return; }
          currentAudio = new Audio(url);
          currentAudio.play();
          row.classList.add("playing");
          currentAudio.onended = function() { row.classList.remove("playing"); currentAudio = null; };
        }
      };
    });
  }
})();
