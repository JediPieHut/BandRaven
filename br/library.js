/* BandRaven — Library with API integration */
(function () {
  var BR = window.BR, IC = BR.IC, state = BR.state, $ = BR.$, $$ = BR.$$, esc = BR.esc;

  var STATUS = { matched: ["ok", "Matched"], ambiguous: ["warn", "Resolve ›"], pending: ["warn", "Pending"], unmatched: ["err", "New"], matching: ["pending", "..."], not_found: ["err", "Not found"] };
  function prov(p) { return p === "apple_music" ? IC.apple : p === "spotify" ? IC.spotify : p === "discogs" ? IC.discogs : ""; }

  function rowHTML(item, key) {
    var s = item.status || item.matchStatus || "unmatched";
    var info = STATUS[s] || STATUS.unmatched;
    var cls = info[0], label = info[1];
    var pIcon = item.matchedProvider || item.matched_provider || "";
    var links = item.matchedLinks || item.matched_links || {};
    return '<div class="lib-row-wrap">' +
      '<div class="lib-row" data-key="' + key + '" data-id="' + esc(item.id || "") + '">' +
        '<span class="lib-check">' + IC.check + '</span>' +
        '<span class="lib-name">' + esc(item.name) +
          (item.matchedName || item.matched_name ? ' <span style="color:var(--text-3);font-size:11px">\u2192 ' + esc(item.matchedName || item.matched_name) + '</span>' : "") +
          (pIcon ? '<span class="prov">' + prov(pIcon) + '</span>' : "") +
        '</span>' +
        '<span class="lib-status"><span class="chip ' + cls + '"><span class="dot"></span>' + label + '</span></span>' +
        '<button class="lib-edit-btn" title="Edit links" data-id="' + esc(item.id || "") + '">' + IC.pencil + '</button><button class="lib-del-btn" title="Delete artist" data-id="' + esc(item.id || "") + '">' + IC.x + '</button>' +
      '</div>' +
      '<div class="lib-detail" style="display:none;padding:0 12px 12px 44px;border-bottom:1px solid var(--line)">' +
        '<div style="display:flex;flex-direction:column;gap:8px;max-width:480px">' +
          '<div style="display:flex;align-items:center;gap:8px"><span style="width:20px;text-align:center">' + (IC.user || '&nbsp;') + '</span><span style="font-size:11px;width:80px;color:var(--text-3)">Name</span>' +
            '<input class="input detail-inp" data-key="name" value="' + esc(item.name) + '" placeholder="Artist name" style="width:200px;height:30px;font-size:12px;display:none" /></div>' +
          '<div style="display:flex;align-items:center;gap:8px"><span style="width:20px;text-align:center">' + IC.apple + '</span><span style="font-size:11px;width:80px;color:var(--text-3)">Apple Music</span>' +
            (links.apple_music ? '<a href="' + esc(links.apple_music) + '" target="_blank" style="font-size:13px;color:var(--accent);text-decoration:underline;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(links.apple_music) + '</a>' : '<span style="font-size:13px;color:var(--text-4);flex:1">—</span>') +
            '<input class="input detail-inp" data-key="apple_music" value="' + esc(links.apple_music || "") + '" placeholder="https://music.apple.com/..." style="width:200px;height:30px;font-size:12px;display:none" /></div>' +
          '<div class="lib-am-search">' +
            '<button class="lib-am-toggle" data-id="' + esc(item.id || "") + '" data-name="' + esc(item.name) + '"><span class="lib-am-chev">' + IC.chevD + '</span> Find Apple Music matches</button>' +
            '<div class="lib-am-results" style="display:none"></div>' +
          '</div>' +
          '<div style="display:flex;align-items:center;gap:8px"><span style="width:20px;text-align:center">' + IC.discogs + '</span><span style="font-size:11px;width:80px;color:var(--text-3)">Discogs</span>' +
            (links.discogs ? '<a href="' + esc(links.discogs) + '" target="_blank" style="font-size:13px;color:var(--accent);text-decoration:underline;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(links.discogs) + '</a>' : '<span style="font-size:13px;color:var(--text-4);flex:1">—</span>') +
            '<input class="input detail-inp" data-key="discogs" value="' + esc(links.discogs || "") + '" placeholder="https://www.discogs.com/artist/..." style="width:200px;height:30px;font-size:12px;display:none" /></div>' +
          '<div style="display:flex;align-items:center;gap:8px"><span style="width:20px;text-align:center">' + IC.bandcamp + '</span><span style="font-size:11px;width:80px;color:var(--text-3)">Bandcamp</span>' +
            (links.bandcamp ? '<a href="' + esc(links.bandcamp) + '" target="_blank" style="font-size:13px;color:var(--accent);text-decoration:underline;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(links.bandcamp) + '</a>' : '<span style="font-size:13px;color:var(--text-4);flex:1">—</span>') +
            '<input class="input detail-inp" data-key="bandcamp" value="' + esc(links.bandcamp || "") + '" placeholder="https://...bandcamp.com" style="width:200px;height:30px;font-size:12px;display:none" /></div>' +
          '<div class="lib-bc-search">' +
            '<button class="lib-bc-toggle" data-id="' + esc(item.id || "") + '" data-name="' + esc(item.name) + '"><span class="lib-am-chev">' + IC.chevD + '</span> Find Bandcamp page</button>' +
            '<div class="lib-bc-results" style="display:none"></div>' +
          '</div>' +
          '<button class="btn btn-sm btn-primary detail-save" data-id="' + esc(item.id) + '" style="align-self:flex-start;margin-top:4px;display:none">Save</button>' +
        '</div></div></div>';
  }

  function colHTML(items, kind) {
    if (!items || !items.length) return '<div class="lib-list" data-kind="' + kind + '"><div style="padding:24px;text-align:center;color:var(--text-4);font-size:13px">' + (kind === "artist" ? "Upload a playlist to get started" : "No labels yet") + '</div></div>';
    var dir = state._libSort || "az";
    var s = items.slice().sort(function(a, b) { var na = (a.name||"").toLowerCase(), nb = (b.name||"").toLowerCase(); return na < nb ? (dir==="za"?1:-1) : na > nb ? (dir==="za"?-1:1) : 0; });
    return '<div class="lib-list" data-kind="' + kind + '">' + s.map(function(it, i) { return rowHTML(it, kind + ":" + i); }).join("") + '</div>';
  }

  BR.pages.library = {
    render: function() {
      var q = state._libQ || "";
      var total = state.libArtists.length + state.libLabels.length;
      var unmatchedCt = state.libArtists.filter(function(a) { var s = a.status || a.matchStatus || "unmatched"; return s === "unmatched" || s === "not_found" || s === "ambiguous"; }).length;
      return '<div class="wrap">' +
        '<div class="page-head">' +
          '<div style="flex:1;min-width:0"><p class="eyebrow">Your radar</p><h1>The <i>library</i></h1><p><span class="count" id="libCount">' + total + '</span> artists tracked &middot; <span style="color:var(--accent)">' + state.libArtists.filter(function(a){return (a.status||a.matchStatus)==='matched'}).length + ' matched</span></p></div>' +
          '<div class="page-head-actions" style="flex-shrink:0;display:flex;flex-direction:column;gap:8px;align-items:flex-end">' +
            '<div class="search" style="width:220px"><span>' + IC.search + '</span><input class="input" id="libSearch" placeholder="Search artists   /" value="' + esc(q) + '" /></div>' +
            '<div style="display:flex;gap:6px;margin-top:4px">' +
              '<button class="btn btn-sm btn-ghost' + (state._libFilterUnmatched ? ' on' : '') + '" id="libUnmatchedToggle" style="font-size:11px">' + (state._libFilterUnmatched ? IC.check + ' ' : '') + 'Needs attention (' + unmatchedCt + ')</button>' +
            '</div>' +
            '<div style="display:flex;gap:8px">' +
              '<button class="btn btn-sm btn-primary" id="libSyncIdentities">' + IC.sync + ' Match identities</button>' +
              '<label class="btn btn-sm" style="cursor:pointer">' + IC.plus + ' Upload playlist<input type="file" id="libUpload" accept=".txt,.m3u,.m3u8,.xml" style="display:none" /></label>' +
              '<span style="font-size:10px;color:var(--text-3);line-height:28px">.txt .m3u8 .xml</span></div>' +
            '<div id="libImportProgress" style="display:none;width:100%;max-width:400px">' +
              '<div style="display:flex;align-items:center;gap:10px">' +
                '<span id="libImportText" style="font-size:12px;color:var(--text-3);white-space:nowrap">Importing...</span>' +
                '<div style="flex:1;height:3px;background:var(--surface-4);border-radius:2px;overflow:hidden">' +
                  '<div id="libImportBar" style="height:100%;background:var(--ok);width:0%;transition:width 0.3s var(--ease);border-radius:2px"></div>' +
                '</div>' +
              '</div>' +
            '</div>' +
            
'<div id="libMatchProgress" style="display:none;width:100%;max-width:400px">' +
              '<div style="display:flex;align-items:center;gap:10px">' +
                '<span id="libMatchText" style="font-size:12px;color:var(--text-3);white-space:nowrap;min-width:130px">Matching…</span>' +
                '<div style="flex:1;height:3px;background:var(--surface-4);border-radius:2px;overflow:hidden">' +
                  '<div id="libMatchBar" style="height:100%;background:var(--accent);width:0%;transition:width 0.5s var(--ease);border-radius:2px"></div>' +
                '</div>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div class="lib-split">' +
          '<div><div class="lib-col-head"><div><h2>Artists<span class="ct" id="libArtCt">' + state.libArtists.length + '</span></h2></div>' +
            '<button class="btn btn-sm btn-ghost" id="libSortArt" style="font-family:var(--mono);font-size:11px">' + (state._libSort === "za" ? "Z\u2192A" : "A\u2192Z") + '</button></div>' +
            '<div class="lib-add" data-kind="artist"><button class="lib-add-btn">' + IC.plus + '</button><div class="lib-add-input"><input class="input" placeholder="Add an artist — press Enter" /></div></div>' +
            colHTML(state.libArtists, "artist") + '</div>' +
          '<div><div class="lib-col-head"><div><h2>Labels<span class="ct" id="libLblCt">' + state.libLabels.length + '</span></h2></div></div>' +
            '<div class="lib-add" data-kind="label"><button class="lib-add-btn">' + IC.plus + '</button><div class="lib-add-input"><input class="input" placeholder="Add a label" /></div></div>' +
            colHTML(state.libLabels, "label") + '</div>' +
        '</div></div>' +
      '<div class="bulkbar" id="bulkbar"><span class="ct"><span id="bulkCt">0</span> selected</span><span class="sep"></span>' +
        '<button class="btn btn-sm btn-danger" id="bulkDel">' + IC.trash + ' Delete</button>' +
        '<button class="btn btn-sm btn-ghost" id="bulkClear">Clear</button></div>';
    },
    init: function(node) {
      state.selected.clear();
      bindAdd(node); bindRows(node); updateBulk();
      document.querySelector("#bulkClear").onclick = function() { state.selected.clear(); refreshSel(node); };
      document.querySelector("#bulkDel").onclick = function() { doDelete(node); };

      var s = $("#libSearch", node); if (s) s.oninput = function() { state._libQ = s.value; filterLists(node); };
      var unmatchedBtn = $("#libUnmatchedToggle", node);
      if (unmatchedBtn) unmatchedBtn.onclick = function() {
        state._libFilterUnmatched = !state._libFilterUnmatched;
        unmatchedBtn.classList.toggle("on", state._libFilterUnmatched);
        if (state._libFilterUnmatched) {
          unmatchedBtn.innerHTML = IC.check + " Needs attention (" + state.libArtists.filter(function(a) { var st = a.status || a.matchStatus || "unmatched"; return st === "unmatched" || st === "not_found" || st === "ambiguous"; }).length + ")";
        } else {
          unmatchedBtn.innerHTML = "Needs attention (" + state.libArtists.filter(function(a) { var st = a.status || a.matchStatus || "unmatched"; return st === "unmatched" || st === "not_found" || st === "ambiguous"; }).length + ")";
        }
        filterLists(node);
      };
      var sb = $("#libSortArt", node); if (sb) sb.onclick = function() { state._libSort = (state._libSort === "za") ? "az" : "za"; reRender(node); };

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
        r.onload = function() { var artists = parseFile(f.name, r.result); ingest(artists, node); u.value = ""; };
        r.readAsText(f);
      };

      if (!state._libLoaded) loadFromAPI(node);
    }
  };

  function parseFile(name, content) {
    var ext = name.split(".").pop().toLowerCase(), artists = [];
    if (ext === "xml") { var m; var re = /<TRACK[^>]*>([\s\S]*?)<\/TRACK>/gi; while ((m = re.exec(content)) !== null) { var am = /Artist=["']([^"']*)["']/i.exec(m[1]); if (am) artists.push(am[1].trim()); } }
    else if (ext === "m3u" || ext === "m3u8") { var lines = content.split(/\r?\n/); for (var i = 0; i < lines.length; i++) { var line = lines[i].trim(); if (line.startsWith("#EXTINF:")) { var c = line.indexOf(","); if (c >= 0) { var info = line.slice(c+1).trim(); var d = info.indexOf(" - "); if (d >= 0) artists.push(info.slice(0, d).trim()); } } } }
    else { var lines = content.split(/\r?\n/); for (var i = 0; i < lines.length; i++) { var line = lines[i].trim(); if (!line || line.startsWith("#")) continue; var d = line.indexOf(" - "); artists.push(d >= 0 ? line.slice(0, d).trim() : line); } }
    // Return raw per-track list (may contain repeats) so callers can count frequencies
    return artists.filter(Boolean);
  }

  function ingest(rawArtists, node) {
    if (!rawArtists.length) return BR.toast("No artists found", "", "err");
    // Deduplicate to count unique artists
    var seen = {}, uniq = [];
    rawArtists.forEach(function(a) { if (a && !seen[a.toLowerCase()]) { seen[a.toLowerCase()] = true; uniq.push(a); } });
    if (!uniq.length) return BR.toast("No artists found", "", "err");
    // For multi-artist playlists show frequency analysis before import
    if (uniq.length > 2) {
      showPlaylistAnalysis(rawArtists, node);
      return;
    }
    doImport(uniq, node);
  }

  function showPlaylistAnalysis(artists, node) {
    var freq = {};
    var totalTracks = artists.length;
    artists.forEach(function(a) { freq[a] = (freq[a] || 0) + 1; });
    var entries = Object.keys(freq).map(function(n) { return { name: n, count: freq[n], pct: Math.round(freq[n] / totalTracks * 100) }; }).sort(function(a, b) { return b.count - a.count; });
    var top10 = entries.slice(0, 10);
    var others = entries.slice(10);
    var othersCount = others.reduce(function(s, e) { return s + e.count; }, 0);

    var html = '<div style="padding:8px 0 16px">' +
      '<p class="eyebrow">Playlist analysis</p>' +
      '<h3 style="font-size:18px;font-weight:600;letter-spacing:-0.01em;margin-bottom:4px">' + totalTracks + ' tracks · ' + entries.length + ' unique artists</h3>' +
      '<p style="color:var(--text-3);font-size:13px">The top ' + Math.min(10, entries.length) + ' artists account for ' + top10.reduce(function(s, e) { return s + e.count; }, 0) + ' of ' + totalTracks + ' tracks.</p>' +
      '<div style="margin:16px 0 12px;display:flex;flex-direction:column;gap:6px">' +
      top10.map(function(e) {
        return '<div style="display:flex;align-items:center;gap:8px">' +
          '<span style="width:80px;font-size:12px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + esc(e.name) + '</span>' +
          '<div style="flex:1;height:6px;background:var(--surface-4);border-radius:3px;overflow:hidden">' +
            '<div style="height:100%;background:var(--accent);border-radius:3px;width:' + e.pct + '%"></div>' +
          '</div>' +
          '<span style="font-family:var(--mono);font-size:11px;color:var(--text-3);width:40px;text-align:right">' + e.count + '</span>' +
          '<span style="font-family:var(--mono);font-size:10px;color:var(--text-4);width:36px;text-align:right">' + e.pct + '%</span>' +
        '</div>';
      }).join("") +
      (othersCount > 0 ? '<div style="display:flex;align-items:center;gap:8px;color:var(--text-4)">' +
        '<span style="font-size:12px">+' + (entries.length - 10) + ' more</span>' +
        '<div style="flex:1;height:6px;background:var(--surface-4);border-radius:3px;overflow:hidden">' +
          '<div style="height:100%;background:var(--text-4);border-radius:3px;width:' + Math.round(othersCount / totalTracks * 100) + '%"></div>' +
        '</div>' +
        '<span style="font-family:var(--mono);font-size:11px;width:40px;text-align:right">' + othersCount + '</span>' +
        '<span style="font-family:var(--mono);font-size:10px;width:36px;text-align:right">' + Math.round(othersCount / totalTracks * 100) + '%</span>' +
      '</div>' : '') +
      '</div>' +
      '<div style="display:flex;align-items:center;gap:12px;margin-bottom:16px;padding:12px;background:var(--surface-2);border-radius:var(--r-sm)">' +
        '<label style="font-size:12px;color:var(--text-3);white-space:nowrap">Minimum tracks:</label>' +
        '<input class="input" id="plMinTracks" type="number" min="1" max="' + top10[0].count + '" value="2" style="width:60px;height:32px;text-align:center;font-size:13px" />' +
        '<span style="font-size:11px;color:var(--text-4)" id="plFilterPreview">Filters to artists with ≥2 tracks</span>' +
      '</div>' +
      '<div style="display:flex;gap:8px">' +
        '<button class="btn btn-primary" id="plImportFiltered" style="flex:1">Import filtered</button>' +
        '<button class="btn" id="plImportAll">Import all (' + entries.length + ')</button>' +
        '<button class="btn btn-ghost" id="plCancel">Cancel</button>' +
      '</div>' +
    '</div>';

    BR.openSheet(html);
    document.querySelector("#scrim").onclick = BR.closeSheet;

    var minInput = document.querySelector("#plMinTracks");
    var preview = document.querySelector("#plFilterPreview");
    if (minInput) minInput.oninput = function() {
      var min = parseInt(minInput.value, 10) || 1;
      var filtered = entries.filter(function(e) { return e.count >= min; });
      if (preview) preview.textContent = 'Filters to ' + filtered.length + ' artists with \u2265' + min + ' tracks';
    };

    document.querySelector("#plImportFiltered").onclick = function() {
      var min = parseInt((minInput || {}).value, 10) || 2;
      var filtered = entries.filter(function(e) { return e.count >= min; }).map(function(e) { return e.name; });
      BR.closeSheet();
      doImport(filtered, node);
    };

    document.querySelector("#plImportAll").onclick = function() {
      BR.closeSheet();
      doImport(entries.map(function(e) { return e.name; }), node);
    };

    document.querySelector("#plCancel").onclick = BR.closeSheet;
  }

  function doImport(artists, node) {
    if (!artists.length) return BR.toast("No artists to import", "", "err");
    var prog = document.querySelector("#libImportProgress");
    var bar = document.querySelector("#libImportBar");
    var txt = document.querySelector("#libImportText");
    if (prog) prog.style.display = "";
    if (bar) bar.style.width = "0%";
    if (txt) txt.textContent = "Importing " + artists.length + " artists\u2026";
    var importStart = Date.now();
    var timer = setInterval(function() {
      var pct = Math.min(95, Math.round((Date.now() - importStart) / 20));
      if (bar) bar.style.width = pct + "%";
    }, 200);
    window.API.ingestArtists(artists).then(function() {
      clearInterval(timer);
      if (bar) bar.style.width = "100%";
      if (txt) txt.textContent = "Done \u2014 " + artists.length + " artists imported";
      setTimeout(function() { if (prog) prog.style.display = "none"; }, 1200);
      loadFromAPI(node); BR.toast("Imported", artists.length + " artists", "ok"); BR.persist();
    }).catch(function() {
      clearInterval(timer);
      if (txt) txt.textContent = "Import failed";
      if (bar) bar.style.background = "var(--err)";
      setTimeout(function() { if (prog) prog.style.display = "none"; }, 2000);
      BR.toast("Offline", "Artists saved locally", "");
    });
  }

  function loadFromAPI(node) {
    Promise.all([
      window.API.getArtists(),
      window.API.getLabels()
    ]).then(function(res) {
      if (res[0].artists) {
        state.libArtists = res[0].artists.map(function(a) { return { id: a.id, name: a.name, status: a.matchStatus || "unmatched", matchedProvider: a.matchedProvider, matchedName: a.matchedName, matchedLinks: a.matchedLinks, matchedArtwork: a.matchedArtwork, syncEnabled: a.syncEnabled, candidates: a.ambiguousCandidates }; });
      }
      if (res[1].labels) {
        state.libLabels = res[1].labels.map(function(l) { return { id: l.id, name: l.name, status: l.matchStatus || "unmatched", matchedProvider: l.matchedProvider, matchedName: l.matchedName, matchedLinks: l.matchedLinks, matchedArtwork: l.matchedArtwork, syncEnabled: l.syncEnabled }; });
      }
      state._libLoaded = true;
      BR.persist();
      reRender(node);
    }).catch(function(){});
  }

  function reRender(node) {
    var al = node.querySelector('.lib-list[data-kind="artist"]'); if (al) al.outerHTML = colHTML(state.libArtists, "artist");
    var ll = node.querySelector('.lib-list[data-kind="label"]'); if (ll) ll.outerHTML = colHTML(state.libLabels, "label");
    bindRows(node); filterLists(node);
    var artCt = document.querySelector("#libArtCt"); if (artCt) artCt.textContent = state.libArtists.length;
    var tot = document.querySelector("#libCount"); if (tot) tot.textContent = state.libArtists.length + state.libLabels.length;
  }

  function filterLists(node) {
    var q = (state._libQ || "").toLowerCase();
    var unmatchedOnly = state._libFilterUnmatched;
    $$(".lib-row", node).forEach(function(r) {
      var n = (r.querySelector(".lib-name") || {}).textContent || "";
      var id = r.dataset.id;
      var visible = !q || n.toLowerCase().indexOf(q) >= 0;
      if (visible && unmatchedOnly) {
        var artist = state.libArtists.find(function(a) { return a.id === id; });
        if (artist) {
          var st = artist.status || artist.matchStatus || "unmatched";
          visible = st === "unmatched" || st === "not_found" || st === "ambiguous";
        } else { visible = false; }
      }
      r.closest(".lib-row-wrap").style.display = visible ? "" : "none";
    });
    var artCt = document.querySelector("#libArtCt"); if (artCt) { var v = 0; $$(".lib-list[data-kind='artist'] .lib-row-wrap", node).forEach(function(w) { if (w.style.display !== "none") v++; }); artCt.textContent = (q || unmatchedOnly ? v + "/" : "") + state.libArtists.length; }
  }

  function listFor(k) { return k === "artist" ? state.libArtists : state.libLabels; }

  function bindAdd(node) {
    $$(".lib-add", node).forEach(function(add) {
      var btn = add.querySelector(".lib-add-btn"), input = add.querySelector("input");
      btn.onclick = function() { add.classList.toggle("open"); if (add.classList.contains("open")) setTimeout(function() { input.focus(); }, 60); };
      input.onkeydown = function(e) {
        if (e.key === "Enter" && input.value.trim()) {
          var kind = add.dataset.kind;
          if (kind === "artist") { ingest([input.value.trim()], node); }
          else {
            window.API.ingestLabels([input.value.trim()]).then(function() {
              loadFromAPI(node);
            }).catch(function() {
              listFor(kind).unshift({ name: input.value.trim(), status: "unmatched", matchedLinks: {} }); reRender(node); BR.persist();
            });
          }
          input.value = ""; add.classList.remove("open");
        }
      };
    });
  }

  var lastIdx = null;
  function bindRows(node) {
    $$(".lib-row", node).forEach(function(row) {
      row.onclick = function(e) {
        if (e.target.closest("input") || e.target.closest("button") || e.target.closest("a")) return;

        // Checkbox click — toggle selection
        if (e.target.closest(".lib-check")) {
          var key = row.dataset.key;
          if (state.selected.has(key)) { state.selected.delete(key); }
          else { state.selected.add(key); }
          refreshSel(node);
          // Track last index for range select
          var all = $$(".lib-row", node).filter(function(r) { return r.closest(".lib-row-wrap").style.display !== "none"; });
          lastIdx = all.indexOf(row);
          return;
        }

        var wrap = row.closest(".lib-row-wrap");
        var det = wrap.querySelector(".lib-detail");

        // Shift-click: multi-select
        if (e.shiftKey && lastIdx != null) {
          var all = $$(".lib-row", node).filter(function(r) { return r.closest(".lib-row-wrap").style.display !== "none"; });
          var cur = all.indexOf(row);
          var a = Math.min(lastIdx, cur), b = Math.max(lastIdx, cur);
          for (var i = a; i <= b; i++) { state.selected.add(all[i].dataset.key); }
          refreshSel(node);
          return;
        }

        // Normal click: expand this row, collapse all others
        if (det) {
          var wasOpen = det.style.display !== "none";
          // Close all other expanded rows
          $$(".lib-row.expanded", node).forEach(function(r) {
            if (r === row) return;
            r.classList.remove("expanded");
            var w = r.closest(".lib-row-wrap");
            var d = w && w.querySelector(".lib-detail");
            if (d) d.style.display = "none";
          });
          if (wasOpen) {
            det.style.display = "none";
            row.classList.remove("expanded");
          } else {
            det.style.display = "";
            // Show all URL inputs and save button when expanding
            det.querySelectorAll(".detail-inp").forEach(function(inp) { inp.style.display = ""; });
            var sb = det.querySelector(".detail-save"); if (sb) sb.style.display = "";
            row.classList.add("expanded");
          }
        }

        // Track last clicked for range select
        var all = $$(".lib-row", node).filter(function(r) { return r.closest(".lib-row-wrap").style.display !== "none"; });
        lastIdx = all.indexOf(row);
      };

      // Ambiguous chip click → resolve dialog
      var chip = row.querySelector(".chip.warn");
      if (chip) chip.onclick = function(e) {
        e.stopPropagation();
        var artist = state.libArtists.find(function(a) { return a.id === row.dataset.id; });
        if (!artist || !artist.candidates || !artist.candidates.length) return;
        showResolveDialog(artist, node);
      };

      // Edit button → accordion-expand and focus first input
      var editBtn = row.querySelector(".lib-edit-btn");
      if (editBtn) editBtn.onclick = function(e) {
        e.stopPropagation();
        var wrap = row.closest(".lib-row-wrap");
        var det = wrap && wrap.querySelector(".lib-detail");
        if (!det) return;
        // Close all other expanded rows
        $$(".lib-row.expanded", node).forEach(function(r) {
          if (r === row) return;
          r.classList.remove("expanded");
          var w = r.closest(".lib-row-wrap");
          var d = w && w.querySelector(".lib-detail");
          if (d) d.style.display = "none";
        });
        det.style.display = "";
        row.classList.add("expanded");
        // Show all URL inputs and save button
        var inps = det.querySelectorAll(".detail-inp");
        inps.forEach(function(inp) { inp.style.display = ""; });
        var firstInp = inps[0]; if (firstInp) setTimeout(function() { firstInp.focus(); }, 100);
        var saveBtn = det.querySelector(".detail-save");
        if (saveBtn) saveBtn.style.display = "";
      };

    
      // Delete button -> delete this artist
      var delBtn = row.querySelector(".lib-del-btn");
      if (delBtn) delBtn.onclick = function(e) {
        e.stopPropagation();
        var id = delBtn.dataset.id;
        if (!id) return;
        var item = state.libArtists.find(function(a) { return a.id === id; }) || state.libLabels.find(function(l) { return l.id === id; });
        var name = item ? item.name : "this item";
        var isLabel = !state.libArtists.find(function(a) { return a.id === id; });
        if (!confirm("Delete " + name + "?" + (isLabel ? "" : " All releases for this artist will be removed."))) return;
        var del = isLabel ? window.API.deleteLabels([id]) : window.API.deleteArtists([id]);
        del.then(function() {
          state.libArtists = state.libArtists.filter(function(a) { return a.id !== id; });
          state.libLabels = state.libLabels.filter(function(l) { return l.id !== id; });
          reRender(node); BR.persist();
          BR.toast("Deleted", name, "ok");
        }).catch(function() { BR.toast("Error", "Could not delete", "err"); });
      };
      var wrap = row.closest(".lib-row-wrap");
      var det = wrap.querySelector(".lib-detail");
      if (!det) return;
      det.addEventListener("click", function(e) {
        var a = e.target.closest("a");
        if (!a) return;
        e.preventDefault();
        var field = a.parentElement;
        field.querySelector("input").style.display = "";
        det.querySelector(".detail-save").style.display = "";
      });
      var save = det.querySelector(".detail-save");
      if (save) save.onclick = function(e) {
        e.stopPropagation();
        var id = save.dataset.id;
        var links = {};
        det.querySelectorAll(".detail-inp").forEach(function(inp) { if (inp.value.trim()) links[inp.dataset.key] = inp.value.trim(); });
        var nameInp = det.querySelector(".detail-inp[data-key=name]"); var newName = nameInp ? nameInp.value.trim() : "";
        var payload = { matchedLinks: links }; if (newName) payload.name = newName;
        window.API.updateArtist(id, payload).then(function() {
          // Flush old releases so next sync re-fetches with new URLs
          window.API.deleteArtistReleases(id).catch(function() {});
          BR.toast("Saved", "", "ok"); loadFromAPI(node);
        });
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

      // Bandcamp page search toggle
      var bcToggle = det.querySelector(".lib-bc-toggle");
      if (bcToggle) bcToggle.onclick = function(e) {
        e.stopPropagation();
        var resultsDiv = det.querySelector(".lib-bc-results");
        var chevSpan = bcToggle.querySelector(".lib-am-chev");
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
        var name = bcToggle.dataset.name || "";
        window.API.searchBandcampArtist(name).then(function(res) {
          var bands = res.results || [];
          resultsDiv.dataset.loaded = "1";
          if (!bands.length) {
            resultsDiv.innerHTML = '<div style="padding:8px;color:var(--text-4);font-size:12px">No Bandcamp page found</div>';
            return;
          }
          resultsDiv.innerHTML = bands.map(function(b) {
            return '<div class="lib-am-match" data-url="' + esc(b.url || "") + '" data-name="' + esc(b.name || "") + '">' +
              '<span class="lib-am-art" style="' + (b.imageUrl ? 'background-image:url(' + esc(b.imageUrl) + ')' : 'background:var(--surface-3)') + '">' +
                (!b.imageUrl ? IC.bandcamp : '') +
              '</span>' +
              '<div class="lib-am-meta">' +
                '<div class="lib-am-name">' + esc(b.name) + '</div>' +
                '<div class="lib-am-genre" style="color:var(--accent)">' + esc(b.url || "") + '</div>' +
              '</div>' +
            '</div>';
          }).join("");
          resultsDiv.querySelectorAll(".lib-am-match").forEach(function(match) {
            match.onclick = function() {
              var url = match.dataset.url;
              var bcInp = det.querySelector('.detail-inp[data-key="bandcamp"]');
              if (bcInp) { bcInp.style.display = ""; bcInp.value = url; }
              var saveBtn = det.querySelector(".detail-save");
              if (saveBtn) { saveBtn.style.display = ""; saveBtn.click(); }
              resultsDiv.style.display = "none";
              chevSpan.innerHTML = IC.chevD;
            };
          });
        }).catch(function() {
          resultsDiv.innerHTML = '<div style="padding:8px;color:var(--err);font-size:12px">Search failed</div>';
        });
      };
    });
  }

  function refreshSel(node) { $$(".lib-row", node).forEach(function(r) { r.classList.toggle("sel", state.selected.has(r.dataset.key)); }); updateBulk(); }
  function updateBulk() { var b = document.querySelector("#bulkbar"); if (!b) return; b.classList.toggle("show", state.selected.size > 0); var c = document.querySelector("#bulkCt"); if (c) c.textContent = state.selected.size; }

  function doDelete(node) {
    var artistIds = [], labelIds = [];
    $$(".lib-row.sel", node).forEach(function(row) {
      var id = row.dataset.id;
      if (!id) return;
      if (state.libArtists.find(function(a) { return a.id === id; })) {
        artistIds.push(id);
        state.libArtists = state.libArtists.filter(function(a) { return a.id !== id; });
      } else {
        labelIds.push(id);
        state.libLabels = state.libLabels.filter(function(l) { return l.id !== id; });
      }
    });
    var dels = [];
    if (artistIds.length) dels.push(window.API.deleteArtists(artistIds));
    if (labelIds.length) dels.push(window.API.deleteLabels(labelIds));
    Promise.all(dels).catch(function() {});
    state.selected.clear(); reRender(node); BR.persist();
    BR.toast("Removed", (artistIds.length + labelIds.length) + " item" + ((artistIds.length + labelIds.length) === 1 ? "" : "s"), "ok");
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
        '<p style="color:var(--text-3);font-size:13px">Multiple matches found \u2014 pick the right one below.</p>' +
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
              esc(prov) + (c.genre ? ' \u00b7 ' + esc(c.genre) : '') +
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
      window.API.resolveArtist(artist.id, selected).then(function() {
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
