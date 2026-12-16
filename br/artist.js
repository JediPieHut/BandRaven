/* BandRaven — Artist discography */
(function () {
  var BR = window.BR, IC = BR.IC, state = BR.state, $ = BR.$, $$ = BR.$$, esc = BR.esc;

  BR.pages.artist = {
    render: function() { return renderDetail(state._artist, detailKind()); },
    init: function(node) { initDetail(node, state._artist, detailKind()); }
  };

  function detailKind() {
    return state._artist?.libraryKind === "label" ? "label" : "artist";
  }

  function renderDetail(a, kind) {
      a = a || {};
      var mg = a.matchedGenre || a.genre || "";
      var prov = a.matchedProvider ? esc(a.matchedProvider.replace(/_/g," ")) : "";
      var name = a.matchedName || a.name || (kind === "label" ? "Label" : "Artist");
      var art = a.matchedArtwork || a.artwork || "";
      var initial = esc((name.trim()[0] || "?").toUpperCase());
      var meta = [];
      if (window.BRDemo) meta.push(kind === "label" ? "Label" : "Artist");
      else if (prov) meta.push(prov);
      if (mg) meta.push(esc(mg));
      return '<div class="wrap"' + (window.BRDemo ? ' data-demo-library-detail="' + kind + '"' : '') + '>' +
        '<div class="page-head">' +
          '<div style="display:flex;align-items:center;gap:16px;flex:1;min-width:0">' +
            '<div class="artist-avatar"' + (art ? ' style="background-image:url(' + esc(art) + ')"' : '') + '>' + (art ? '' : '<span class="artist-avatar-i">' + initial + '</span>') + '</div>' +
            '<div style="min-width:0;flex:1">' +
              '<p class="eyebrow">' + (window.BRDemo ? '<button type="button" class="demo-library-back" id="libDemoBack">← Library</button>' : '<a href="javascript:BR.goTo(\'library\')">← Library</a>') + (meta.length ? ' · ' + meta.join(" · ") : "") + '</p>' +
              '<h1>' + esc(name) + '</h1>' +
              (a.matchedName && a.matchedName !== a.name ? '<p style="color:var(--text-3);font-size:13px;margin-top:4px">Also known as ' + esc(a.name) + '</p>' : '') +
            '</div>' +
          '</div>' +
          '<div class="page-head-actions">' +
            '<span class="chip mono" id="artistRelCt">…</span>' +
          '</div>' +
        '</div>' +
        '<div id="artistGrid">' +
          '<div class="rel-grid">' + skel() + '</div>' +
        '</div>' +
      '</div>';
  }

  function initDetail(node, a, kind) {
      if (!a) { BR.goTo("library"); return; }
      if (window.BRDemo) $("#libDemoBack", node).onclick = function() { BR.goTo("library"); };
      var isLabel = kind === "label";
      var wantId = String((isLabel ? a.id : state._artistId || a.id) || "");
      var wantName = (a.matchedName || a.name || "").toLowerCase().trim();

      (isLabel ? window.API.getLabelReleases(wantId) : window.API.getArtistReleases(wantId)).then(function(res) {
        if (res?.error || !Array.isArray(res?.releases)) throw new Error('Could not load catalogue releases');
        var all = (res && res.releases) || [];
        var rels = isLabel ? (BR.releaseCards?.group(all) || all) : all.filter(function(r) {
          var rid = String(r.artistId || r.artist_id || "");
          var rn = (r.artistName || r.artist_name || "").toLowerCase().trim();
          if (wantId && rid) return rid === wantId;
          return wantName && rn === wantName;
        });
        var ct = $("#artistRelCt", node);
        if (ct) ct.textContent = rels.length + (rels.length === 1 ? " release" : " releases");
        renderDiscography(rels, node);
      }).catch(function() {
        var ct = $("#artistRelCt", node); if (ct) ct.textContent = "—";
        var grid = $("#artistGrid", node);
        if (grid) grid.innerHTML = window.BRDemo
          ? demoEmpty("Couldn’t load releases", "Go back to your library and reopen this page.")
          : emptyState("Couldn’t load releases", "Check your connection and try again.");
      });
  }

  function skel() {
    var c = "";
    for (var i = 0; i < 5; i++) c += '<div class="skel"><div class="skel-art shimmerbg"></div><div class="skel-cap"><div class="skel-line shimmerbg"></div><div class="skel-line w60 shimmerbg"></div></div></div>';
    return c;
  }

  function emptyState(title, body) {
    return '<div class="rel-empty">' +
      '<div class="radar"><svg viewBox="0 0 180 180" fill="none"><circle cx="90" cy="90" r="78" stroke="var(--line-2)"/><circle cx="90" cy="90" r="52" stroke="var(--line)"/><circle cx="90" cy="90" r="26" stroke="var(--line)"/><g class="sweep"><path d="M90 90 L90 12 A78 78 0 0 1 158 52 Z" fill="url(#ag)"/></g><defs><radialGradient id="ag" cx="90" cy="90" r="78" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="var(--accent)" stop-opacity="0.3"/><stop offset="1" stop-color="var(--accent)" stop-opacity="0"/></radialGradient></defs></svg></div>' +
      '<h2>' + esc(title) + '</h2><p>' + esc(body) + '</p>' +
      '<button class="btn btn-primary btn-lg" onclick="BR.goTo(\'releases\')">' + IC.sync + ' Check for new music</button></div>';
  }

  function renderDiscography(releases, node) {
    var grid = $("#artistGrid", node);
    if (!grid) return;

    if (!releases.length) {
      grid.innerHTML = window.BRDemo
        ? demoEmpty("No releases to show", "You can still find other artists and labels in your library.")
        : emptyState("Nothing tracked yet", "No saved releases for this " + detailKind() + ". Check for new music from Releases.");
      return;
    }

    // (cutoff retained for potential future filtering; discography shows all tracked)

    // Group by month
    var groups = {};
    releases.forEach(function(r) {
      var d = r.releaseDate || r.release_date;
      if (d && typeof d === 'string' && d.match(/^\d{4}-\d{2}/)) {
        var k = d.slice(0, 7);
        (groups[k] = groups[k] || []).push(r);
      } else {
        (groups["0000-00"] = groups["0000-00"] || []).push(r);
      }
    });

    var html = "";
    var M = ["January","February","March","April","May","June","July","August","September","October","November","December"];
    var keys = Object.keys(groups).sort(function(a,b) {
      if (a === "0000-00") return -1;
      if (b === "0000-00") return 1;
      return a < b ? 1 : -1;
    });

    keys.forEach(function(k) {
      var label = k === "0000-00" ? "Releases" : (M[parseInt(k.split("-")[1],10)-1] || "") + " " + k.split("-")[0];
      html += '<div class="rel-group"><div class="rel-group-head"><h2>' + label + '</h2><span class="ct mono">' + groups[k].length + '</span></div><div class="rel-grid">';
      groups[k].forEach(function(r, i) {
        var art = r.coverUrl || r.cover_url || "";
        var artist = r.artistName || r.artist_name || "";
        var date = r.releaseDate || r.release_date || "";
        var type = r.releaseType || r.release_type || "Album";
        var cv = (window.DATA && window.DATA.cover) ? window.DATA.cover(artist + r.title + (r.id || "")) : { bg: "var(--surface-2)", motif: "" };
        html += '<div class="rel-card" data-id="' + esc(r.id) + '"' +
          (window.BRDemo ? ' tabindex="0" role="button" aria-label="' + esc(r.title) + '"' : '') +
          ' style="animation-delay:' + (i%5*40) + 'ms">' +
          '<div class="rel-art">' +
            '<div class="rel-art-bg" style="background:' + cv.bg + '"></div>' +
            (cv.motif ? '<div class="motif">' + cv.motif + '</div>' : '') +
            '<div class="grain"></div>' +
            (art ? '<img class="rel-art-img" src="' + esc(art) + '" alt="" loading="lazy" onload="this.classList.add(\'loaded\')" onerror="this.remove()" />' : '') +
            '<div class="rel-srcs"><span class="rel-src mono">' + esc(r.source || "?") + '</span></div>' +
          '</div>' +
          '<div class="rel-strip"><div class="a mono">' + esc(artist) + ' \u00b7 <span>' + esc(r.title) + '</span></div><div class="d">' + date + (type ? ' \u00b7 ' + type : '') + '</div></div>' +
          '<div class="rel-cap"><div class="a mono">' + esc(artist) + ' \u00b7 <span>' + esc(r.title) + '</span></div></div>' +
        '</div>';
      });
      html += '</div></div>';
    });

    grid.innerHTML = html;
    // Reveal cards (base .rel-card is opacity:0 until .in triggers the entrance)
    var reduce = BR.prefersReduced && BR.prefersReduced();
    $$(".rel-card", grid).forEach(function(card) {
      if (reduce) { card.classList.add("in"); }
      else { requestAnimationFrame(function() { card.classList.add("in"); }); }
      card.onclick = function() { if (BR.openReleaseDetail) BR.openReleaseDetail(card.dataset.id); };
      if (window.BRDemo) card.onkeydown = function(e) {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); card.click(); }
      };
    });
  }

  function demoEmpty(title, body) {
    return '<div class="lib-empty-state"><h2 class="lib-empty-title">' + esc(title) + '</h2>' +
      '<p class="lib-empty-sub">' + esc(body) + '</p></div>';
  }
})();
