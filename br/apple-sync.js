/* BandRaven — Apple Music Playlist Sync page */
(function () {
  var BR = window.BR, IC = BR.IC, state = BR.state, $ = BR.$, $$ = BR.$$, esc = BR.esc;
  var demo = window.BRDemo;

  function demoQueueHTML() {
    var rows = Array.from(state.queue).map(function(id) {
      return demo.catalogue.releases.find(function(rel) { return rel.id === id; });
    }).filter(Boolean);
    if (!rows.length) return '<p>Queue is empty. Add a release from Releases or your purchase list.</p>';
    return '<ul class="demo-playlist-rows">' + rows.map(function(rel) {
      return '<li><img src="' + esc(rel.coverUrl) + '" alt=""><div><strong>' + esc(rel.title) + '</strong><small>' + esc(rel.artistName) + '</small></div>' +
        '<button class="btn btn-sm" type="button" data-demo-queue-open="' + esc(rel.id) + '">Open release</button>' +
        '<button class="btn btn-sm btn-ghost" type="button" aria-label="Remove ' + esc(rel.title) + ' from queue" data-demo-queue-remove="' + esc(rel.id) + '">Remove</button></li>';
    }).join('') + '</ul>';
  }

  function demoPlaylistsHTML() {
    var playlist = demo.catalogue.samplePlaylist;
    return '<div class="wrap demo-playlists">' +
      '<div class="page-head"><div><h1>Playlists</h1><p>Apple Music is not connected in this demo.</p></div></div>' +
      '<section class="card demo-playlist-card" aria-labelledby="demoPlaylistTitle">' +
        '<h2 id="demoPlaylistTitle">Import a sample playlist</h2>' +
        '<p><strong>' + esc(playlist.name) + '</strong> · ' + playlist.trackCount + ' tracks</p>' +
        '<p>Find matching releases in the demo catalogue, then choose which to add to your purchase list.</p>' +
        '<div class="demo-playlist-actions"><button class="btn btn-sm btn-primary" type="button" id="demoPlaylistMatch">Find matches</button>' +
        '<button class="btn btn-sm" type="button" id="demoPlaylistPurchase">View purchase list</button></div>' +
        '<p id="demoPlaylistStatus" role="status" aria-atomic="true"></p>' +
        '<div id="demoPlaylistMatches"></div>' +
        '<button class="btn btn-sm btn-primary" type="button" id="demoPlaylistAdd" hidden disabled>Add selected to purchase list</button>' +
      '</section>' +
      '<section class="card demo-playlist-card" aria-labelledby="demoQueueTitle">' +
        '<h2 id="demoQueueTitle">Playlist queue</h2><p>Keep releases here to listen to later. The queue stays in the demo.</p>' +
        '<div id="demoPlaylistQueue">' + demoQueueHTML() + '</div>' +
        '<button class="btn btn-sm" type="button" id="demoQueueBrowse">Browse releases</button>' +
      '</section></div>';
  }

  function bindDemoPlaylists(node) {
    var queue = node.querySelector('#demoPlaylistQueue');
    if (queue) queue.onclick = function(e) {
      var open = e.target.closest('[data-demo-queue-open]');
      var remove = e.target.closest('[data-demo-queue-remove]');
      function refreshQueue() { queue.innerHTML = demoQueueHTML(); }
      if (open) BR.openReleaseDetail(open.dataset.demoQueueOpen, refreshQueue);
      if (remove) {
        state.queue.delete(remove.dataset.demoQueueRemove);
        BR.persist();
        refreshQueue();
        (queue.querySelector('[data-demo-queue-remove]') || node.querySelector('#demoQueueBrowse'))?.focus();
      }
    };
    var browse = node.querySelector('#demoQueueBrowse');
    if (browse) browse.onclick = function() { BR.goTo('releases'); };

    var show = node.querySelector('#demoPlaylistMatch');
    if (!show) return;
    var add = node.querySelector('#demoPlaylistAdd');
    var matches = node.querySelector('#demoPlaylistMatches');
    var status = node.querySelector('#demoPlaylistStatus');
    var purchase = node.querySelector('#demoPlaylistPurchase');
    purchase.onclick = function() { state._plQ = ''; BR.goTo('purchase'); };
    var rows = [];
    var saving = false;
    var available = new Set();
    function renderMatches(selected) {
      var saved = new Set(state.purchase.map(function(item) { return item.releaseId; }));
      available = new Set(rows.filter(function(rel) { return !saved.has(rel.id); }).map(function(rel) { return rel.id; }));
      matches.innerHTML = rows.length ? '<ul class="demo-playlist-rows">' + rows.map(function(rel) {
        var title = '<span><strong>' + esc(rel.title) + '</strong><small>' + esc(rel.artistName) + '</small></span>';
        return '<li><img src="' + esc(rel.coverUrl) + '" alt="">' +
          (saved.has(rel.id) ? '<div>' + title + '<small>Already in purchase list</small></div>' :
            '<label><input class="demo-playlist-match" type="checkbox" value="' + esc(rel.id) + '"' +
              (selected?.has(rel.id) ? ' checked' : '') + '>' + title + '</label>') + '</li>';
      }).join('') + '</ul>' : '';
      add.hidden = !available.size;
      matches.onchange();
    }
    function selectedIds() {
      return Array.from(matches.querySelectorAll('.demo-playlist-match:checked'), function(box) { return box.value; })
        .filter(function(id) { return available.has(id); });
    }
    matches.onchange = function() { add.disabled = saving || !selectedIds().length; };
    show.onclick = async function() {
      show.disabled = true;
      status.textContent = 'Finding matches…';
      try {
        var results = await Promise.all([window.API.importFromApplePlaylist(demo.catalogue.samplePlaylist.id), window.API.getPurchaseItems()]);
        if (!results[0].ok || !results[1].ok) throw new Error('Demo matches unavailable');
        rows = results[0].matches;
        state.purchase = results[1].items;
        renderMatches();
        status.textContent = rows.length ? rows.length + ' releases found for ' + results[0].total + ' tracks.' : 'No matching releases found.';
        show.hidden = true;
        (matches.querySelector('.demo-playlist-match') || purchase).focus();
      } catch (_) {
        status.textContent = 'Could not load matches. Try again.';
      } finally {
        show.disabled = false;
      }
    };
    add.onclick = async function() {
      var ids = [...new Set(selectedIds())];
      if (saving || !ids.length) return;
      saving = true;
      add.disabled = true;
      try {
        var added = await Promise.allSettled(ids.map(function(id) { return window.API.addPurchaseItem({ releaseId: id }); }));
        var result = await window.API.getPurchaseItems();
        if (!result.ok) throw new Error('Demo purchase list unavailable');
        var count = added.filter(function(entry) { return entry.status === 'fulfilled' && entry.value.ok; }).length;
        state.purchase = result.items;
        BR.persist();
        BR.renderRail();
        renderMatches(new Set(ids));
        status.textContent = 'Added ' + count + (count === 1 ? ' release.' : ' releases.') +
          (count !== ids.length ? ' Some releases could not be added.' : '');
        purchase.focus();
      } catch (_) {
        status.textContent = 'Could not update the purchase list. Try again.';
      } finally {
        saving = false;
        matches.onchange();
      }
    };
  }

  var _playlists = [];
  var _status = null;
  var _weeklyInfo = null;
  var _customInfo = null;

  function fmtDate(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  }

  function connectedHTML() {
    return '<span class="chip ok"><span class="dot"></span>Connected</span>';
  }

  function notConnectedHTML() {
    return '<span class="chip"><span class="dot" style="background:var(--err)"></span>Not connected</span>';
  }

  function queuedReleaseIds() {
    return Array.from(state.queue || []);
  }

  function renderPage(node) {
    var isConnected = _status && _status.appleMusicConnected;
    var weeklyPlaylistId = _weeklyInfo && _weeklyInfo.weeklyPlaylistId;
    var customPlaylistId = _weeklyInfo && _weeklyInfo.customPlaylistId;
    var weeklyLastSync = _weeklyInfo && _weeklyInfo.weeklyLastSync;
    var customLastSync = _weeklyInfo && _weeklyInfo.customLastSync;
    var queueCount = queuedReleaseIds().length;

    node.innerHTML =
      '<div class="wrap">' +
        '<div class="page-head">' +
          '<div>' +
            '<p class="eyebrow">Apple Music</p>' +
            '<h1>Playlist <i>sync</i></h1>' +
            '<p>Push your BandRaven releases directly into Apple Music playlists.</p>' +
          '</div>' +
          '<div class="page-head-actions">' +
            (isConnected ? connectedHTML() : notConnectedHTML()) +
          '</div>' +
        '</div>' +

        (!isConnected ? (
          '<div class="set-block" style="max-width:520px">' +
            '<div style="text-align:center;padding:40px 20px">' +
              '<div style="font-size:40px;margin-bottom:16px;opacity:0.4">' + IC.apple + '</div>' +
              '<h3 style="margin-bottom:8px">Connect Apple Music first</h3>' +
              '<p style="color:var(--text-3);margin-bottom:20px">Go to Settings → Connections to connect your Apple Music account, then come back here to set up playlist sync.</p>' +
              '<button class="btn btn-primary" id="amSyncGoSettings">Go to Settings</button>' +
            '</div>' +
          '</div>'
        ) : (
          '<div class="apple-sync-grid">' +

            // ── Weekly New Releases ─────────────────────
            '<div class="set-block apple-sync-card" id="weeklyCard">' +
              '<div class="set-block-head">' +
                '<div>' +
                  '<h3>' + IC.releases + ' Weekly new releases</h3>' +
                  '<p class="desc">Creates a new Apple Music playlist each week with all releases from artists you follow that dropped this week.</p>' +
                '</div>' +
              '</div>' +
              '<div class="apple-sync-status" id="weeklyStatus">' +
                (weeklyLastSync
                  ? '<span class="chip ok"><span class="dot"></span>Last synced ' + fmtDate(weeklyLastSync) + '</span>'
                  : '<span class="chip" style="color:var(--text-3)">Not yet synced</span>') +
                (weeklyPlaylistId ? '<span class="chip mono" style="font-size:10px">Playlist exists</span>' : '') +
              '</div>' +
              '<div class="apple-sync-info" style="font-size:12px;color:var(--text-3);margin:8px 0 14px">' +
                'Playlist name: <span class="mono" style="color:var(--text-2)">BandRaven – Week of [date]</span>. A new playlist is created each week.' +
              '</div>' +
              '<button class="btn btn-primary btn-sm" id="weeklySync">Sync this week\'s releases</button>' +
              '<div class="apple-sync-result" id="weeklyResult" style="display:none"></div>' +
            '</div>' +

            // ── My Queue → Apple Music ──────────────────
            '<div class="set-block apple-sync-card" id="customCard">' +
              '<div class="set-block-head">' +
                '<div>' +
                  '<h3>' + IC.queue + ' My playlist queue</h3>' +
                  '<p class="desc">Push the releases you\'ve queued from the release detail sheet to a dedicated Apple Music playlist.</p>' +
                '</div>' +
              '</div>' +
              '<div class="apple-sync-status" id="customStatus">' +
                (customLastSync
                  ? '<span class="chip ok"><span class="dot"></span>Last synced ' + fmtDate(customLastSync) + '</span>'
                  : '<span class="chip" style="color:var(--text-3)">Not yet synced</span>') +
                (customPlaylistId ? '<span class="chip mono" style="font-size:10px">Playlist exists</span>' : '') +
              '</div>' +
              '<div class="apple-sync-info" style="font-size:12px;color:var(--text-3);margin:8px 0 2px">' +
                'Playlist name: <span class="mono" style="color:var(--text-2)">BandRaven – My Queue</span>. ' +
                '<span id="queueCountMsg">' + (queueCount > 0 ? queueCount + ' release' + (queueCount === 1 ? '' : 's') + ' queued.' : 'No releases queued yet — add them from the release detail sheet.') + '</span>' +
              '</div>' +
              (queueCount > 0
                ? '<div class="am-queue-grid" id="queuePreview"></div>'
                : '<div style="height:14px"></div>'
              ) +
              '<button class="btn btn-primary btn-sm" id="customSync"' + (queueCount === 0 ? ' disabled' : '') + '>Push queue to Apple Music</button>' +
              '<div class="apple-sync-result" id="customResult" style="display:none"></div>' +
            '</div>' +

            // ── Purchase List Import ────────────────────
            '<div class="set-block apple-sync-card" id="importCard">' +
              '<div class="set-block-head">' +
                '<div>' +
                  '<h3>' + IC.purchase + ' Purchase list import</h3>' +
                  '<p class="desc">Pick an Apple Music playlist and BandRaven will import the albums it finds into your purchase list.</p>' +
                '</div>' +
              '</div>' +
              '<p class="desc" style="margin:0 0 12px;font-size:12px;color:var(--text-3)">Use this to sync tracks you\'ve added to a playlist like "Purchase List" back into BandRaven\'s purchase list.</p>' +
              '<div style="display:flex;gap:8px;align-items:center;margin-bottom:12px">' +
                '<select class="input" id="importPlaylistSelect" style="flex:1;min-width:0"><option value="">Select a playlist…</option>' +
                  (_playlists.length
                    ? _playlists.map(function(p) { return '<option value="' + esc(p.id) + '">' + esc(p.name) + (p.trackCount ? ' (' + p.trackCount + ' tracks)' : '') + '</option>'; }).join("")
                    : '') +
                '</select>' +
                '<button class="btn btn-sm" id="refreshPlaylists">' + IC.sync + '</button>' +
              '</div>' +
              '<button class="btn btn-primary btn-sm" id="importSync">Import to purchase list</button>' +
              '<div class="apple-sync-result" id="importResult" style="display:none"></div>' +
            '</div>' +

          '</div>'
        )) +
      '</div>';

    bindPage(node, isConnected);
  }

  function bindPage(node, isConnected) {
    var goSettings = node.querySelector("#amSyncGoSettings");
    if (goSettings) goSettings.onclick = function() { BR.goTo("settings"); };

    if (!isConnected) return;

    // Populate queue preview
    var queuePreview = node.querySelector("#queuePreview");
    if (queuePreview) {
      var ids = queuedReleaseIds();
      var DATA = BR.DATA;

      function queueArtHTML(rel) {
        var cover = rel && (rel.coverUrl || rel.cover_url);
        if (cover) {
          return '<div class="am-queue-art"><div class="am-queue-art-bg" style="background:var(--surface-3)"></div>' +
            '<img src="' + esc(cover) + '" alt="" loading="lazy" onload="this.classList.add(\'loaded\')" onerror="this.remove()" /></div>';
        }
        var key = rel ? ((rel.artistName || rel.artist_name || "") + (rel.title || "") + (rel.id || "")) : "";
        var cv = DATA && DATA.cover ? DATA.cover(key) : { bg: "var(--surface-3)", motif: "" };
        return '<div class="am-queue-art"><div class="am-queue-art-bg" style="background:' + cv.bg + '"></div>' +
          '<div style="position:absolute;inset:0;mix-blend-mode:soft-light;opacity:0.9">' + cv.motif + '</div></div>';
      }

      function buildQueueCards(rels) {
        return ids.map(function(id) {
          var rel = rels.find(function(r) { return r.id === id; });
          if (!rel) {
            return '<div class="am-queue-card am-queue-card-unknown" data-queue-id="' + esc(id) + '">' +
              '<div class="am-queue-art am-queue-art-placeholder" style="background:var(--surface-3);border-radius:6px"></div>' +
              '<div class="am-queue-cap">' +
                '<div class="a" style="color:var(--text-4);font-style:italic">Release not found</div>' +
                '<div class="d" style="color:var(--text-4);font-size:10px">ID: ' + esc(String(id).slice(0, 8)) + '…</div>' +
              '</div>' +
              '<button class="am-queue-remove" title="Remove from queue">' + (IC.x || '×') + '</button>' +
            '</div>';
          }
          var artist = rel.artistName || rel.artist_name || "";
          var title = rel.title || "";
          var date = rel.releaseDate || rel.release_date || "";
          var type = rel.releaseType || rel.release_type || "";
          return '<div class="am-queue-card" data-queue-id="' + esc(id) + '">' +
            queueArtHTML(rel) +
            '<div class="am-queue-cap">' +
              '<div class="a">' + esc(artist) + ' · <span>' + esc(title) + '</span></div>' +
              (date || type ? '<div class="d">' + esc(date) + (date && type ? ' · ' : '') + esc(type) + '</div>' : '') +
            '</div>' +
            '<button class="am-queue-remove" title="Remove from queue">' + (IC.x || '×') + '</button>' +
          '</div>';
        }).join("");
      }

      function renderQueueCards(rels) {
        queuePreview.innerHTML = buildQueueCards(rels);
        queuePreview.querySelectorAll(".am-queue-remove").forEach(function(btn) {
          btn.onclick = function(e) {
            e.stopPropagation();
            var card = btn.closest(".am-queue-card");
            var qid = card && card.dataset.queueId;
            if (!qid) return;
            state.queue.delete(qid);
            BR.persist();
            card.remove();
            var remaining = queuePreview.querySelectorAll(".am-queue-card").length;
            var countMsg = node.querySelector("#queueCountMsg");
            if (countMsg) countMsg.textContent = remaining > 0 ? remaining + ' release' + (remaining === 1 ? '' : 's') + ' queued.' : 'No releases queued yet — add them from the release detail sheet.';
            var syncBtn = node.querySelector("#customSync");
            if (syncBtn) syncBtn.disabled = remaining === 0;
            if (remaining === 0) queuePreview.style.display = "none";
          };
        });
      }

      var cached = window.BR._liveReleases || [];
      if (cached.length) {
        renderQueueCards(cached);
      } else {
        queuePreview.innerHTML = '<div style="grid-column:1/-1;padding:8px 0;color:var(--text-3);font-size:12px">Loading…</div>';
        window.API.getReleases().then(function(res) {
          var rels = (res && res.releases) || [];
          window.BR._liveReleases = rels;
          renderQueueCards(rels);
        }).catch(function() { renderQueueCards([]); });
      }
    }

    // Weekly sync
    var weeklyBtn = node.querySelector("#weeklySync");
    var weeklyResult = node.querySelector("#weeklyResult");
    if (weeklyBtn) weeklyBtn.onclick = function() {
      weeklyBtn.disabled = true;
      weeklyBtn.textContent = "Syncing…";
      weeklyResult.style.display = "none";
      window.API.syncWeeklyPlaylist().then(function(res) {
        weeklyBtn.disabled = false;
        weeklyBtn.textContent = "Sync this week's releases";
        if (res.ok || res.added >= 0) {
          var msg = res.releases
            ? res.releases + " release" + (res.releases === 1 ? "" : "s") + ", " + res.added + " track" + (res.added === 1 ? "" : "s") + " added"
            : res.message || "Done";
          weeklyResult.style.display = "";
          weeklyResult.innerHTML = '<span class="chip ok" style="margin-top:8px"><span class="dot"></span>' + esc(msg) + '</span>';
          // Refresh to show updated sync date
          loadAndRender(node);
        } else {
          weeklyResult.style.display = "";
          weeklyResult.innerHTML = '<span class="chip" style="margin-top:8px;color:var(--err)">' + esc(res.error || "Sync failed") + '</span>';
        }
      }).catch(function() {
        weeklyBtn.disabled = false;
        weeklyBtn.textContent = "Sync this week's releases";
        weeklyResult.style.display = "";
        weeklyResult.innerHTML = '<span class="chip" style="margin-top:8px;color:var(--err)">Connection error</span>';
      });
    };

    // Custom / queue sync
    var customBtn = node.querySelector("#customSync");
    var customResult = node.querySelector("#customResult");
    if (customBtn) customBtn.onclick = function() {
      var ids = queuedReleaseIds();
      if (!ids.length) { BR.toast("No queued releases", "Add releases to your queue from the detail sheet first", ""); return; }
      customBtn.disabled = true;
      customBtn.textContent = "Pushing…";
      customResult.style.display = "none";
      window.API.syncCustomPlaylist(ids).then(function(res) {
        customBtn.disabled = false;
        customBtn.textContent = "Push queue to Apple Music";
        if (res.ok || res.added >= 0) {
          var msg = res.releases
            ? res.releases + " release" + (res.releases === 1 ? "" : "s") + ", " + res.added + " track" + (res.added === 1 ? "" : "s") + " pushed"
            : res.message || "Done";
          customResult.style.display = "";
          customResult.innerHTML = '<span class="chip ok" style="margin-top:8px"><span class="dot"></span>' + esc(msg) + '</span>';
          loadAndRender(node);
        } else {
          customResult.style.display = "";
          customResult.innerHTML = '<span class="chip" style="margin-top:8px;color:var(--err)">' + esc(res.error || "Sync failed") + '</span>';
        }
      }).catch(function() {
        customBtn.disabled = false;
        customBtn.textContent = "Push queue to Apple Music";
        customResult.style.display = "";
        customResult.innerHTML = '<span class="chip" style="margin-top:8px;color:var(--err)">Connection error</span>';
      });
    };

    // Refresh playlists
    var refreshBtn = node.querySelector("#refreshPlaylists");
    if (refreshBtn) refreshBtn.onclick = function() {
      refreshBtn.disabled = true;
      window.API.getApplePlaylists().then(function(res) {
        refreshBtn.disabled = false;
        if (res.playlists) {
          _playlists = res.playlists;
          var select = node.querySelector("#importPlaylistSelect");
          if (select) {
            var cur = select.value;
            select.innerHTML = '<option value="">Select a playlist…</option>' +
              _playlists.map(function(p) { return '<option value="' + esc(p.id) + '"' + (p.id === cur ? " selected" : "") + '>' + esc(p.name) + (p.trackCount ? ' (' + p.trackCount + ' tracks)' : '') + '</option>'; }).join("");
          }
        }
      }).catch(function() { refreshBtn.disabled = false; });
    };

    // Purchase import
    var importBtn = node.querySelector("#importSync");
    var importResult = node.querySelector("#importResult");
    if (importBtn) importBtn.onclick = function() {
      var select = node.querySelector("#importPlaylistSelect");
      var pid = select ? select.value : "";
      if (!pid) { BR.toast("Select a playlist", "Choose an Apple Music playlist to import from", ""); return; }
      importBtn.disabled = true;
      importBtn.textContent = "Importing…";
      importResult.style.display = "none";
      window.API.importFromApplePlaylist(pid).then(function(res) {
        if (res.matches && res.matches.length > 0) {
          var newItems = 0;
          var skipped = 0;
          var limitHit = false;
          var chain = Promise.resolve();
          res.matches.forEach(function(rel) {
            chain = chain.then(function() {
              var already = state.purchase.some(function(p) { return p.artist === rel.artistName && p.title === rel.title; });
              if (already || limitHit) { skipped++; return null; }
              return window.API.addPurchaseItem({
                releaseId: rel.id || null,
                artistName: rel.artistName || "",
                title: rel.title || "",
                coverUrl: rel.coverUrl || null,
                label: rel.label || null,
                releaseDate: rel.releaseDate || null,
                bandcampUrl: (rel.deepLinks && rel.deepLinks.bandcamp) || null,
                discogsUrl: (rel.deepLinks && rel.deepLinks.discogs) || null,
              }).then(function(addRes) {
                if (addRes && (addRes.error === "free_limit_reached" || addRes.error === "purchase_limit_reached")) {
                  limitHit = true;
                  skipped++;
                  return null;
                }
                if (!addRes || !addRes.ok || !addRes.item) { skipped++; return null; }
                var item = addRes.item;
                item.cover = { bg: "var(--surface-2)", motif: "" };
                state.purchase.push(item);
                newItems++;
                return item;
              });
            });
          });
          return chain.then(function() {
            importBtn.disabled = false;
            importBtn.textContent = "Import to purchase list";
            BR.persist();
            BR.renderRail();
            importResult.style.display = "";
            var msg = newItems + " new release" + (newItems === 1 ? "" : "s") + " added to your purchase list";
            if (res.matches.length > newItems) msg += " (" + (res.matches.length - newItems) + " skipped or already there)";
            importResult.innerHTML = '<span class="chip ok" style="margin-top:8px"><span class="dot"></span>' + esc(msg) + '</span>';
            BR.toast("Purchase list", msg, "ok");
          });
        } else if (res.matches) {
          importBtn.disabled = false;
          importBtn.textContent = "Import to purchase list";
          importResult.style.display = "";
          importResult.innerHTML = '<span class="chip" style="margin-top:8px;color:var(--text-3)">No matching releases found in BandRaven for those tracks.</span>';
        } else {
          importBtn.disabled = false;
          importBtn.textContent = "Import to purchase list";
          importResult.style.display = "";
          importResult.innerHTML = '<span class="chip" style="margin-top:8px;color:var(--err)">' + esc(res.error || "Import failed") + '</span>';
        }
      }).catch(function() {
        importBtn.disabled = false;
        importBtn.textContent = "Import to purchase list";
        importResult.style.display = "";
        importResult.innerHTML = '<span class="chip" style="margin-top:8px;color:var(--err)">Connection error</span>';
      });
    };
  }

  function loadAndRender(node) {
    Promise.all([
      fetch("/status", { credentials: "same-origin" }).then(function(r) { return r.json(); }),
      window.API.getApplePlaylists().catch(function() { return {}; }),
    ]).then(function(results) {
      _status = results[0];
      var playlistData = results[1];
      if (playlistData.playlists) _playlists = playlistData.playlists;
      _weeklyInfo = playlistData;
      renderPage(node);
    }).catch(function() {
      renderPage(node);
    });
  }

  BR.pages["apple-sync"] = {
    render: function() {
      if (demo) return demoPlaylistsHTML();
      return '<div class="wrap"><div style="text-align:center;padding:60px;color:var(--text-4)">Loading…</div></div>';
    },
    init: function(node) {
      if (demo) return bindDemoPlaylists(node);
      loadAndRender(node);
    },
  };
})();
