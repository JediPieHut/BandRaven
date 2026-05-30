/* BandRaven — Releases with real API sync */
(function () {
  const BR = window.BR, IC = BR.IC, DATA = BR.DATA, state = BR.state, $ = BR.$, $$ = BR.$$, esc = BR.esc;

  var liveReleases = [];

  function artHTML(rel, cls) {
    var bg = "", motif = "", img = "";
    if (rel.coverUrl || rel.cover_url) {
      img = '<img class="rel-art-img" src="' + esc(rel.coverUrl || rel.cover_url) + '" alt="" loading="lazy" onload="this.classList.add(\'loaded\')" onerror="this.remove()" />';
      bg = 'background:var(--surface-2)';
    } else {
      var cv = DATA.cover ? DATA.cover(rel.artistName + rel.title + (rel.id || "")) : { bg: "var(--surface-2)", motif: "" };
      bg = 'background:' + cv.bg;
      motif = '<div class="motif">' + cv.motif + '</div>';
    }
    return '<div class="rel-art ' + (cls || "") + '"><div class="rel-art-bg" style="' + bg + '"></div>' + motif + '<div class="grain"></div>' + img + '</div>';
  }

  function monthKey(d) { return (d || "").slice(0, 7); }
  function monthLabel(k) {
    var parts = k.split("-");
    var M = ["January","February","March","April","May","June","July","August","September","October","November","December"];
    return M[+parts[1] - 1] + " " + parts[0];
  }

  function cardHTML(rel, idx) {
    var date = rel.releaseDate || rel.release_date || "";
    var type = rel.releaseType || rel.release_type || "Album";
    var artist = rel.artistName || rel.artist_name || "";
    var srcLabel = (rel.source || "?").slice(0, 2).toUpperCase();
    return '<div class="rel-card" data-id="' + rel.id + '" style="animation-delay:' + ((idx % 5) * 40) + 'ms">' +
      artHTML(rel) +
      '<span class="rel-src mono">' + esc(srcLabel) + '</span>' +
      '<div class="rel-strip"><div class="a">' + esc(artist) + '</div><div class="t">' + esc(rel.title) + '</div><div class="d">' + date + (type ? ' \u00b7 ' + type : '') + '</div></div>' +
      '<div class="rel-cap"><div class="a">' + esc(artist) + '</div><div class="t">' + esc(rel.title) + '</div></div></div>';
  }

  function skeletonHTML() {
    var c = "";
    for (var i = 0; i < 10; i++) c += '<div class="skel"><div class="skel-art shimmerbg"></div><div class="skel-cap"><div class="skel-line shimmerbg"></div><div class="skel-line w60 shimmerbg"></div></div></div>';
    return '<div class="rel-grid">' + c + '</div>';
  }

  function emptyHTML() {
    return '<div class="rel-empty">' +
      '<div class="radar"><svg viewBox="0 0 180 180" fill="none"><circle cx="90" cy="90" r="78" stroke="var(--line-2)"/><circle cx="90" cy="90" r="52" stroke="var(--line)"/><circle cx="90" cy="90" r="26" stroke="var(--line)"/><line x1="90" y1="90" x2="90" y2="12" stroke="var(--line-2)"/><line x1="90" y1="90" x2="168" y2="90" stroke="var(--line-2)"/><g class="sweep"><path d="M90 90 L90 12 A78 78 0 0 1 158 52 Z" fill="url(#rg)"/></g><circle class="ping" cx="128" cy="58" r="2" fill="var(--accent)"/><defs><radialGradient id="rg" cx="90" cy="90" r="78" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="var(--accent)" stop-opacity="0.35"/><stop offset="1" stop-color="var(--accent)" stop-opacity="0"/></radialGradient></defs></svg></div>' +
      '<h2>All quiet.</h2><p>No releases found yet. Hit sync to check for new music.</p>' +
      '<button class="btn btn-primary btn-lg" id="emptySync">Check for new music</button></div>';
  }

  function gridHTML() {
    if (!liveReleases.length) return emptyHTML();
    var groups = {};
    liveReleases.forEach(function(r) {
      var d = r.releaseDate || r.release_date || "2026-01";
      var k = monthKey(d);
      (groups[k] = groups[k] || []).push(r);
    });
    var i = 0, html = "";
    Object.keys(groups).sort().reverse().forEach(function(k) {
      html += '<div class="rel-group"><div class="rel-group-head"><h2>' + monthLabel(k) + '</h2><span class="ct mono">' + groups[k].length + '</span></div>' +
        '<div class="rel-grid">' + groups[k].map(function(r) { return cardHTML(r, i++); }).join("") + '</div></div>';
    });
    return html;
  }

  BR.pages.releases = {
    render: function() {
      var newCt = liveReleases.filter(function(r) { return r.isNew && !state.dismissed.has(r.id); }).length;
      return '<div class="wrap">' +
        '<div class="page-head"><div>' +
          '<p class="eyebrow">Radar</p><h1>New <i>releases</i></h1>' +
          '<p><span class="count" id="relCount">0</span> tracked' + (newCt ? ' \u00b7 <span style="color:var(--accent)">' + newCt + ' new</span>' : '') + '</p>' +
        '</div></div>' +
        '<div class="rel-toolbar"><div class="search"><span>' + IC.search + '</span><input class="input" id="relSearch" placeholder="Search releases  /" /></div></div>' +
        '<div id="relGrid">' + (state.relView === "loading" ? skeletonHTML() : gridHTML()) + '</div></div>' +
        '<button class="fab" id="relSyncBtn" title="Check for new music">' +
          '<svg class="fab-arc" viewBox="0 0 64 64"><circle cx="32" cy="32" r="30" pathLength="100" stroke-dasharray="100" stroke-dashoffset="100" id="fabArc"/></svg>' +
          '<span class="sync-ico" style="display:grid;place-items:center">' + IC.sync + '</span></button>';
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
      };

      bindGrid(node);
      $("#relSyncBtn", node).onclick = sync;
      var es = document.querySelector("#emptySync"); if (es) es.onclick = sync;

      // Load on first visit
      if (!liveReleases.length) loadReleases().then(function() { renderGrid(node); });
    },
  };

  function renderGrid(node) {
    var g = document.querySelector("#relGrid"); if (!g) return;
    g.innerHTML = gridHTML(); animateCards(node); bindGrid(node);
  }

  function animateCards(scope) {
    if (BR.prefersReduced()) { $$(".rel-card", scope).forEach(function(c) { c.classList.add("in"); }); return; }
    $$(".rel-card", scope).forEach(function(c) { requestAnimationFrame(function() { c.classList.add("in"); }); });
  }

  function bindGrid(node) {
    $$(".rel-card", node).forEach(function(card) {
      card.onclick = function(e) { if (e.target.closest(".rel-act")) return; openDetail(card.dataset.id); };
    });
  }

  var syncing = false;
  function sync(node) {
    if (syncing) return; syncing = true;
    var fab = document.querySelector("#relSyncBtn"); if (fab) fab.classList.add("syncing");
    state.relView = "loading";
    var g = document.querySelector("#relGrid"); if (g) g.innerHTML = skeletonHTML();

    window.API.startReleaseSync().then(function() {
      // Poll: reload after delay since sync is async
      return new Promise(function(r) { setTimeout(r, 2500); });
    }).then(function() {
      return loadReleases();
    }).then(function() {
      state.relView = "ready";
      renderGrid(node);
      if (fab) fab.classList.remove("syncing");
      BR.toast("Sync complete", liveReleases.length + " releases on your radar", "ok");
      syncing = false;
    }).catch(function(e) {
      state.relView = "ready";
      renderGrid(node);
      if (fab) fab.classList.remove("syncing");
      BR.toast("Sync failed", "", "err");
      syncing = false;
    });
  }

  async function loadReleases() {
    try {
      var res = await window.API.getReleases();
      if (res.releases) liveReleases = res.releases;
    } catch (e) {
      console.error("loadReleases", e);
    }
  }

  /* ── detail sheet ──────────────────────────── */
  function openDetail(id) {
    var rel = liveReleases.find(function(r) { return r.id === id; });
    if (!rel) return;

    var links = rel.deepLinks || rel.deep_links || {};
    var bandcampUrl = links.bandcamp || "";
    var appleUrl = links.apple_music || "";

    var playerHTML = "";
    if (bandcampUrl) {
      var bcMatch = bandcampUrl.match(/bandcamp\.com\/(?:album\/)?([^/]+)/);
      if (bcMatch) {
        playerHTML = '<iframe style="border:0;width:100%;height:340px" src="https://bandcamp.com/EmbeddedPlayer/album=' + encodeURIComponent(bcMatch[1]) + '/size=large/bgcol=080808/linkcol=6366f1/tracklist=true/artwork=small/transparent=true/" seamless></iframe>';
      }
    }
    if (!playerHTML && (rel.amEmbedUrl || rel.am_embed_url)) {
      var embedUrl = rel.amEmbedUrl || rel.am_embed_url;
      playerHTML = '<iframe allow="autoplay *; encrypted-media *; fullscreen *; clipboard-write" frameborder="0" height="450" style="width:100%;overflow:hidden;border-radius:10px" sandbox="allow-forms allow-popups allow-same-origin allow-scripts allow-storage-access-by-user-activation allow-top-navigation-by-user-activation" src="' + embedUrl + '"></iframe>';
    }
    if (!playerHTML && appleUrl) {
      playerHTML = '<div style="padding:20px;text-align:center"><a href="' + esc(appleUrl) + '" target="_blank" class="btn btn-primary btn-lg" style="width:100%">' + IC.apple + ' Open in Apple Music</a></div>';
    }
    if (!playerHTML) {
      playerHTML = '<div style="padding:40px;text-align:center;color:var(--text-4)"><p>No preview available</p></div>';
    }

    var tracksHTML = "";
    if (rel.tracks && rel.tracks.length) {
      tracksHTML = '<div class="tracklist" style="margin-top:16px">' +
        rel.tracks.map(function(t, i) {
          return '<div class="track"><span class="track-n">' + String(i + 1).padStart(2, "0") + '</span><span class="track-name">' + esc(t.name || t.title || "Track " + (i + 1)) + '</span><span class="track-dur">' + (t.dur || t.duration || "") + '</span></div>';
        }).join("") + '</div>';
    }

    BR.openSheet(
      '<div class="sheet-hero">' + artHTML(rel, "") + '<div class="fade"></div><button class="sheet-close" id="sheetClose">' + IC.x + '</button></div>' +
      '<div class="sheet-body">' +
        '<div class="sheet-titleblock"><p class="eyebrow">' + esc(rel.label || "") + (rel.releaseType ? ' \u00b7 ' + (rel.releaseType || rel.release_type) : '') + '</p><h2>' + esc(rel.title) + '</h2><div class="by">' + esc(rel.artistName || rel.artist_name || "") + '</div></div>' +
        '<div class="sheet-meta"><span class="chip mono">' + esc(rel.releaseDate || rel.release_date || "") + '</span><span class="chip mono">' + esc(rel.source || "?") + '</span></div>' +
        '<div class="sheet-player">' + playerHTML + '</div>' +
        '<div class="sheet-links" style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap">' +
          (appleUrl ? '<a class="btn sheet-link" href="' + esc(appleUrl) + '" target="_blank">' + IC.apple + ' Apple Music</a>' : "") +
          (links.discogs ? '<a class="btn sheet-link" href="' + esc(links.discogs) + '" target="_blank">' + IC.discogs + ' Discogs</a>' : "") +
          (bandcampUrl ? '<a class="btn sheet-link" href="' + esc(bandcampUrl) + '" target="_blank">' + IC.bandcamp + ' Bandcamp</a>' : "") +
        '</div>' +
        tracksHTML +
      '</div>'
    );

    document.querySelector("#sheetClose").onclick = BR.closeSheet;
    document.querySelector("#scrim").onclick = BR.closeSheet;
  }
})();
