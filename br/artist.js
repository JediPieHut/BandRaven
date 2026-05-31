/* BandRaven — Artist discography */
(function () {
  var BR = window.BR, IC = BR.IC, state = BR.state, $ = BR.$, $$ = BR.$$, esc = BR.esc;

  BR.pages.artist = {
    render: function() {
      var a = state._artist || {};
      var mg = a.matchedGenre || "";
      return '<div class="wrap">' +
        '<div class="page-head">' +
          '<div style="display:flex;align-items:center;gap:16px;flex:1;min-width:0">' +
            '<div style="width:64px;height:64px;border-radius:8px;background:var(--surface-3);flex-shrink:0;' + (a.matchedArtwork ? 'background-image:url(' + esc(a.matchedArtwork) + ');background-size:cover;background-position:center' : 'display:grid;place-items:center') + '">' + (a.matchedArtwork ? '' : '<span style="font-size:24px">🎵</span>') + '</div>' +
            '<div style="min-width:0">' +
              '<p class="eyebrow"><a href="javascript:BR.goTo(\'library\')" style="color:var(--text-3)"><button class="btn btn-sm btn-primary" id="artistSync">Fetch releases</button> ← Librarynbsp;</a>' + (a.matchedProvider ? ' · ' + esc(a.matchedProvider.replace(/_/g,' ')) : '') + (mg ? ' · ' + esc(mg) : '') + '</p>' +
              '<h1>' + esc(a.matchedName || a.name || "Artist") + '</h1>' +
              (a.matchedName && a.matchedName !== a.name ? '<p style="color:var(--text-3);font-size:13px">Also known as: ' + esc(a.name) + '</p>' : '') +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div id="artistGrid" style="margin-top:24px">' +
          '<div style="text-align:center;padding:48px 0;color:var(--text-4)">Loading discography…</div>' +
        '</div>' +
      '</div>';
    },
    init: function(node) {
      var artistId = state._artistId;
      if (!artistId) { BR.toast("Not found", "No artist selected", "err"); BR.goTo("library"); return; }
      // Load artist detail + releases in parallel
      function loadArtist() {
        Promise.all([
          window.API.getArtist(artistId),
          window.API.getArtistReleases(artistId)
        ]).then(function(res) {
          var artist = res[0]; var releases = (res[1].releases || []);
          if (artist.error) { BR.toast("Not found", "Artist not in your library", "err"); BR.goTo("library"); return; }
          state._artist = artist;
          renderDiscography(releases, node);
          var btn = $("#artistSync", node);
          if (btn) { btn.disabled = false; btn.textContent = "Fetch releases"; }
        }).catch(function() {
          BR.toast("Error", "Could not load artist", "err");
          var btn = $("#artistSync", node);
          if (btn) { btn.disabled = false; btn.textContent = "Fetch releases"; }
        });
      }
      loadArtist();

      // Fetch releases button
      var syncBtn = $("#artistSync", node);
      if (syncBtn) syncBtn.onclick = function() {
        syncBtn.disabled = true; syncBtn.textContent = "Fetching…";
        var months = (state._settings && state._settings.monthsBack) || 12;
        window.API.syncArtist(artistId, months).then(function(res) {
          BR.toast("Sync complete", (res.added || 0) + " new releases added", "ok");
          loadArtist();
        }).catch(function() {
          BR.toast("Error", "Sync failed", "err");
          loadArtist();
        });
      };
    }
  };

  function renderDiscography(releases, node) {
    var grid = $("#artistGrid", node);
    if (!grid) return;

    if (!releases.length) {
      grid.innerHTML = '<div style="text-align:center;padding:32px;color:var(--text-4)">No releases found for this artist.</div>';
      return;
    }

    var monthsBack = (state._settings && state._settings.monthsBack) || 3;
    var cutoff = new Date();
    cutoff.setMonth(cutoff.getMonth() - monthsBack);
    cutoff.setHours(0, 0, 0, 0);
    var cutoffStr = cutoff.toISOString().slice(0, 10);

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
      html += '<div class="rel-group"><h3 class="rel-month">' + label + '<span> · ' + groups[k].length + '</span></h3><div class="rel-cards">';
      groups[k].forEach(function(r, i) {
        var art = r.coverUrl || r.cover_url || "";
        var artist = r.artistName || r.artist_name || "";
        var date = r.releaseDate || r.release_date || "";
        var type = r.releaseType || r.release_type || "Album";
        html += '<div class="rel-card" data-id="' + esc(r.id) + '" style="animation-delay:' + (i%5*40) + 'ms">' +
          '<div class="rel-art">' +
            (art ? '<img src="' + esc(art) + '" alt="" loading="lazy" />' : '<span class="rel-art-fb" style="background:var(--surface-3)"></span>') +
            '<div class="rel-srcs"><span class="rel-src mono">' + esc(r.source || "?") + '</span></div>' +
          '</div>' +
          '<div class="rel-strip"><div class="a">' + esc(artist) + '</div><div class="t">' + esc(r.title) + '</div><div class="d">' + date + (type ? ' · ' + type : '') + '</div></div>' +
          '<div class="rel-cap"><div class="a">' + esc(artist) + '</div><div class="t">' + esc(r.title) + '</div></div>' +
        '</div>';
      });
      html += '</div></div>';
    });

    grid.innerHTML = html;
    // Bind card clicks
    $$(".rel-card", grid).forEach(function(card) {
      card.onclick = function() { if (BR.openReleaseDetail) BR.openReleaseDetail(card.dataset.id); };
    });
  }
})();
