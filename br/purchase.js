/* BandRaven — Purchase List (single-column To Buy) */
(function () {
  const BR = window.BR, IC = BR.IC, state = BR.state, $ = BR.$, $$ = BR.$$, esc = BR.esc;
  const demo = window.BRDemo;

  function linksFor(it) {
    var links = Object.assign({}, it.deepLinks || it.deep_links || {});
    if (it.bandcampUrl) links.bandcamp = it.bandcampUrl;
    if (it.discogsUrl) links.discogs = it.discogsUrl;
    if (it.beatportUrl) links.beatport = it.beatportUrl;
    if (it.appleMusicUrl) links.apple_music = it.appleMusicUrl;
    return links;
  }

  function coverHTML(it, cls) {
    var cv = it.cover || {};
    var bg = cv.bg || "var(--surface-2)";
    var art = it.art || it.coverUrl || it.cover_url || "";
    return '<span class="' + cls + '"><span class="pl-art-bg" style="background:' + bg + '"></span>' +
      (art ? '<img src="' + esc(art) + '" alt="" loading="lazy" onerror="this.remove()" />' : "") +
    '</span>';
  }

  function itemReleaseId(it) {
    return it.releaseId || it.release_id || "";
  }

  function releaseLike(it) {
    return {
      id: itemReleaseId(it) || it.id,
      artistName: it.artistName || it.artist || "",
      title: it.title || "",
      coverUrl: it.coverUrl || it.cover_url || it.art || null,
      label: it.label || null,
      genre: it.genre || null,
      releaseDate: it.releaseDate || it.release_date || null,
      releaseType: it.releaseType || it.release_type || null,
      source: it.source || null,
      deepLinks: linksFor(it),
      tracks: it.tracks || [],
    };
  }

  function marketplaceSearch(kind, it) {
    var q = encodeURIComponent(((it.artistName || it.artist || "") + " " + (it.title || "")).trim());
    if (!q) return "";
    if (kind === "beatport") return "https://www.beatport.com/search?q=" + q;
    if (kind === "discogs") return "https://www.discogs.com/search/?q=" + q + "&type=all";
    return "";
  }

  function metaText(it) {
    return [it.label, it.releaseDate || it.release_date, it.genre, it.releaseType || it.release_type]
      .filter(Boolean)
      .join(" · ");
  }

  function sourcePills(it) {
    var links = linksFor(it);
    var pills = [];
    if (links.bandcamp) pills.push('<span class="chip mono">Bandcamp</span>');
    if (links.beatport) pills.push('<span class="chip mono">Beatport</span>');
    if (links.discogs) pills.push('<span class="chip mono">Discogs</span>');
    if (links.apple_music) pills.push('<span class="chip mono">Apple Music</span>');
    if (!pills.length && it.source) pills.push('<span class="chip mono">' + esc(it.source) + '</span>');
    return pills.join("");
  }

  function sourceLinksHTML(it, compact) {
    if (demo) return "";
    var links = linksFor(it);
    var beatport = links.beatport || marketplaceSearch("beatport", it);
    var discogs = links.discogs || marketplaceSearch("discogs", it);
    var exactSuffix = compact ? "" : ' <span class="pl-link-kind">exact</span>';
    var searchSuffix = compact ? "" : ' <span class="pl-link-kind">search</span>';
    return [
      links.bandcamp ? '<a class="btn btn-sm pl-source-link" href="' + esc(links.bandcamp) + '" target="_blank">' + IC.bandcamp + ' Bandcamp' + exactSuffix + '</a>' : "",
      beatport ? '<a class="btn btn-sm pl-source-link' + (links.beatport ? "" : " ghost") + '" href="' + esc(beatport) + '" target="_blank"><span class="pl-bp">BP</span> Beatport' + (links.beatport ? exactSuffix : searchSuffix) + '</a>' : "",
      discogs ? '<a class="btn btn-sm pl-source-link' + (links.discogs ? "" : " ghost") + '" href="' + esc(discogs) + '" target="_blank">' + IC.discogs + ' Discogs' + (links.discogs ? exactSuffix : searchSuffix) + '</a>' : "",
      links.apple_music ? '<a class="btn btn-sm pl-source-link" href="' + esc(links.apple_music) + '" target="_blank">' + IC.apple + ' Apple Music' + exactSuffix + '</a>' : "",
    ].join("");
  }

  function itemHTML(it) {
    var queueId = itemReleaseId(it);
    var isQueued = !!(queueId && state.queue && state.queue.has(queueId));
    var meta = metaText(it);
    var canOpenPlayer = !!queueId || !!linksFor(it).bc_album_id || !!linksFor(it).bandcamp;
    return '<div class="pl-item" data-id="' + esc(it.id) + '">' +
      coverHTML(it, "pl-thumb") +
      '<div class="pl-meta">' +
        '<div class="pl-a">' + esc(it.artistName || it.artist || "") + '</div>' +
        '<div class="pl-t">' + esc(it.title || "") + '</div>' +
        (meta ? '<div class="pl-m">' + esc(meta) + '</div>' : "") +
        '<div class="pl-sources">' + sourcePills(it) + '</div>' +
      '</div>' +
      (demo ? '' : '<div class="pl-row-links">' + sourceLinksHTML(it, true) + '</div>') +
      '<div class="pl-acts">' +
        '<button class="pl-action pl-play" title="' + (demo ? "View release" : canOpenPlayer ? "Open player card" : "Open details") + '">' + (demo ? IC.info : IC.play || IC.link) + '</button>' +
        (queueId ? '<button class="pl-action pl-queue' + (isQueued ? ' on' : '') + '" title="' + (isQueued ? 'Remove from playlist queue' : 'Add to playlist queue') + '" data-queue-id="' + esc(queueId) + '">' + (IC.queue || IC.plus) + '</button>' : "") +
        '<button class="pl-action pl-del" title="Delete">' + IC.x + '</button>' +
      '</div>' +
    '</div>' +
    '<div class="pl-item-detail" data-detail-id="' + esc(it.id) + '">' +
      '<div class="pl-item-detail-inner">' +
        coverHTML(it, "pl-item-detail-art") +
        '<div class="pl-item-detail-meta">' +
          '<div class="pl-item-detail-artist">' + esc(it.artistName || it.artist || "") + '</div>' +
          '<div class="pl-item-detail-title">' + esc(it.title || "") + '</div>' +
          (meta ? '<div class="pl-item-detail-desc">' + esc(meta) + '</div>' : "") +
          '<div class="pl-item-detail-actions">' +
            '<button class="btn btn-sm btn-primary pl-open-card" data-id="' + esc(it.id) + '">' + (demo ? IC.info + ' <span>View release</span>' : (IC.play || IC.link) + ' <span>Open player card</span>') + '</button>' +
            (queueId ? '<button class="btn btn-sm pl-queue-detail' + (isQueued ? ' on' : '') + '" data-queue-id="' + esc(queueId) + '">' + (IC.queue || IC.plus) + ' <span>' + (demo ? (isQueued ? 'Remove from queue' : 'Add to queue') : (isQueued ? 'In playlist queue' : 'Add to playlist')) + '</span></button>' : "") +
            sourceLinksHTML(it, false) +
            '<button class="btn btn-sm btn-ghost pl-del-detail" data-id="' + esc(it.id) + '">Remove</button>' +
          '</div>' +
        '</div>' +
      '</div>' +
    '</div>';
  }

  var EMPTY_MSG = '<div class="pl-empty">Add releases from the detail sheet</div>';

  function plColsHTML(items) {
    return '<div class="pl-col" data-lane="buy">' +
      '<div class="pl-col-head"><span class="dot"></span><h2>' + (demo ? 'Saved releases' : 'To Buy') + '</h2><span class="ct mono">' + items.length + '</span></div>' +
      '<div class="pl-list">' +
        (items.length ? items.map(itemHTML).join("") : demo ? '<div class="pl-empty">' + (state._plQ ? 'No saved releases match your search.' : 'Save a release from Releases or import matches from Playlists.') + '</div>' : EMPTY_MSG) +
      '</div>' +
    '</div>';
  }

  function filtered() {
    var q = (state._plQ || "").toLowerCase();
    return state.purchase.filter(function(p) {
      return !q ||
        String(p.artist || p.artistName || "").toLowerCase().includes(q) ||
        String(p.title || "").toLowerCase().includes(q) ||
        String(p.label || "").toLowerCase().includes(q) ||
        String(p.genre || "").toLowerCase().includes(q);
    });
  }

  BR.pages.purchase = {
    render: function() {
      var items = filtered();
      return '<div class="wrap' + (demo ? ' demo-purchase' : '') + '">' +
        '<div class="page-head">' +
          '<div><p class="eyebrow">Wantlist</p><h1>Purchase <i>list</i></h1>' +
          '<p><span class="count" id="plCount">0</span>' + (demo ? ' saved. No orders are placed.' : ' to buy') + '</p></div>' +
          '<div class="page-head-actions">' +
            '<div class="search pl-search"><span>' + IC.search + '</span><input class="input" id="plSearch" placeholder="Filter purchases" /><kbd>/</kbd></div>' +
            (demo ? '<button class="btn btn-sm" id="demoPurchaseImport">Import sample playlist</button>' : '<button class="btn btn-sm" id="plOpenAll">' + IC.ext + 'Open Bandcamp links</button>') +
          '</div>' +
        '</div>' +
        '<div class="pl-cols" id="plCols">' + plColsHTML(items) + '</div>' +
      '</div>';
    },
    init: function(node) {
      if (window.API && window.API.getPurchaseItems) {
        window.API.getPurchaseItems().then(function(res) {
          if (res && res.ok && Array.isArray(res.items)) {
            state.purchase = res.items;
            BR.persist();
            BR.renderRail();
            rerender(node);
            BR.countUp($("#plCount", node), filtered().length, { dur: 200 });
          }
        }).catch(function() {});
      }
      BR.countUp($("#plCount", node), filtered().length, { dur: 700 });
      bind(node);
      if (demo) $("#plSearch", node).value = state._plQ || "";
      $("#plSearch", node).oninput = function(e) {
        state._plQ = e.target.value;
        rerender(node);
        if (demo) $("#plCount", node).textContent = filtered().length;
      };
      if (demo) {
        $("#demoPurchaseImport", node).onclick = function() { BR.goTo("apple-sync"); };
        return;
      }
      $("#plOpenAll", node).onclick = function() {
        var opened = 0;
        filtered().forEach(function(it) {
          var url = linksFor(it).bandcamp;
          if (url) { window.open(url, "_blank"); opened++; }
        });
        BR.toast("Opening Bandcamp", opened + " exact link" + (opened === 1 ? "" : "s") + " opened");
      };
    },
  };

  function rerender(node) {
    $("#plCols", node).innerHTML = plColsHTML(filtered());
    bind(node);
  }

  function openDetail(node, id) {
    var det = node.querySelector('.pl-item-detail[data-detail-id="' + id + '"]');
    var row = node.querySelector('.pl-item[data-id="' + id + '"]');
    if (!det || !row) return;
    var wasOpen = det.classList.contains("show");
    $$(".pl-item-detail.show", node).forEach(function(d) { d.classList.remove("show"); });
    $$(".pl-item.expanded", node).forEach(function(r) { r.classList.remove("expanded"); });
    if (!wasOpen) {
      det.classList.add("show");
      row.classList.add("expanded");
    }
  }

  function bandcampEmbedHTML(bcId) {
    return '<iframe style="border:0;width:100%;height:340px;border-radius:8px" ' +
      'src="https://bandcamp.com/EmbeddedPlayer/album=' + esc(bcId) +
      '/size=large/bgcol=0d0d0f/linkcol=6366f1/tracklist=true/artwork=small/transparent=true/" ' +
      'seamless></iframe>';
  }

  function playerSheetHTML(rel, item) {
    var links = linksFor(Object.assign({}, item || {}, rel || {}));
    var meta = metaText(Object.assign({}, item || {}, rel || {}));
    var tracks = Array.isArray(rel.tracks) ? rel.tracks : [];
    var hasBandcamp = !!links.bc_album_id;
    var playableTracks = tracks.filter(function(t) { return t.previewUrl; });
    return '<div class="pl-player-sheet">' +
      '<button class="sheet-close" id="plPlayerClose">' + IC.x + '</button>' +
      '<div class="pl-player-head">' +
        coverHTML(Object.assign({}, item || {}, rel || {}), "pl-player-art") +
        '<div class="pl-player-title">' +
          '<p class="eyebrow">Purchase player</p>' +
          '<h2>' + esc(rel.title || "") + '</h2>' +
          '<p>' + esc(rel.artistName || rel.artist || "") + '</p>' +
          (meta ? '<div class="pl-player-meta">' + esc(meta) + '</div>' : "") +
        '</div>' +
      '</div>' +
      '<div class="pl-player-links">' + sourceLinksHTML(Object.assign({}, item || {}, rel || {}), false) + '</div>' +
      '<div class="sheet-player-wrap compact" id="plPlayerWrap">' +
        (hasBandcamp ? '<div class="sheet-now-playing">' + (IC.play || "") + ' Bandcamp player opened below</div>' :
          playableTracks.length ? '<div class="sheet-now-playing">' + (IC.play || "") + ' Choose a preview track</div>' :
          '<div class="pl-player-empty">No embeddable player was found for this release yet.</div>') +
      '</div>' +
      (playableTracks.length ? '<div class="tracklist pl-player-tracks">' + tracks.map(function(t, i) {
        var hasPreview = t.previewUrl;
        return '<div class="track' + (hasPreview ? " track-playable" : "") + '" ' +
          (hasPreview ? 'data-preview="' + esc(t.previewUrl) + '"' : "") + '>' +
          '<span class="track-n">' + String(t.n || i + 1).padStart(2, "0") + '</span>' +
          '<span class="track-name">' + esc(t.name || t.title || "Track " + (i + 1)) + '</span>' +
          '<span class="track-dur">' + esc(t.dur || t.duration || "") + '</span>' +
          (hasPreview ? '<span class="track-play" title="30s preview">' + IC.play + '</span>' : "") +
        '</div>';
      }).join("") + '</div>' : "") +
    '</div>';
  }

  function openPlayerCard(node, id) {
    var item = state.purchase.find(function(x) { return x.id === id; });
    if (!item) return;
    var releaseId = itemReleaseId(item);
    if (demo) return BR.openReleaseDetail(releaseId, function() { rerender(node); });
    var fallback = releaseLike(item);

    BR.openSheet(playerSheetHTML(fallback, item));
    bindPlayerSheet(fallback, item);
    if (!releaseId || !window.API || !window.API.getRelease) return;

    window.API.getRelease(releaseId).then(function(res) {
      var rel = (res && res.release) || fallback;
      if (!rel.coverUrl && fallback.coverUrl) rel.coverUrl = fallback.coverUrl;
      BR.openSheet(playerSheetHTML(rel, item));
      bindPlayerSheet(rel, item);
    }).catch(function() {
      BR.toast("Player unavailable", "Could not load release details", "err");
    });
  }

  function bindPlayerSheet(rel, item) {
    var close = document.getElementById("plPlayerClose");
    if (close) close.onclick = BR.closeSheet;
    document.getElementById("scrim").onclick = BR.closeSheet;
    var links = linksFor(Object.assign({}, item || {}, rel || {}));
    if (links.bc_album_id && BR.player) {
      BR.player.openSheetId = rel.id || item.id;
      BR.player.showEmbed(rel, bandcampEmbedHTML(links.bc_album_id));
      BR.player.setExpanded(true);
    }
    $$(".pl-player-tracks .track-playable").forEach(function(row) {
      row.onclick = function() {
        var url = row.dataset.preview;
        var name = (row.querySelector(".track-name") || {}).textContent || rel.title || "Preview";
        if (url && BR.player) BR.player.playPreview(rel, name, url);
      };
    });
  }

  function bind(node) {
    $$(".pl-item", node).forEach(function(it) {
      it.onclick = function(e) {
        if (e.target.closest("button") || e.target.closest("a")) return;
        openDetail(node, it.dataset.id);
      };
      var play = $(".pl-play", it);
      if (play) play.onclick = function(e) {
        e.stopPropagation();
        openPlayerCard(node, it.dataset.id);
      };
      var del = $(".pl-del", it);
      if (del) del.onclick = function(e) {
        e.stopPropagation();
        removeItem(node, it.dataset.id);
      };
      var queue = $(".pl-queue", it);
      if (queue) queue.onclick = function(e) {
        e.stopPropagation();
        toggleQueue(queue, node);
      };
    });
    $$(".pl-open-card", node).forEach(function(btn) {
      btn.onclick = function(e) {
        e.stopPropagation();
        openPlayerCard(node, btn.dataset.id);
      };
    });
    $$(".pl-del-detail", node).forEach(function(btn) {
      btn.onclick = function(e) {
        e.stopPropagation();
        removeItem(node, btn.dataset.id);
      };
    });
    $$(".pl-queue-detail", node).forEach(function(btn) {
      btn.onclick = function(e) {
        e.stopPropagation();
        toggleQueue(btn, node);
      };
    });
  }

  function toggleQueue(btn, node) {
    var id = btn.dataset.queueId;
    if (!id) return;
    var item = state.purchase.find(function(x) { return String(itemReleaseId(x)) === String(id); });
    var title = item ? item.title : "Release";
    if (demo) {
      var queued = !state.queue.has(id);
      if (queued) state.queue.add(id); else state.queue.delete(id);
      BR.persist();
      $$("[data-queue-id]", node).forEach(function(control) {
        if (control.dataset.queueId !== id) return;
        control.classList.toggle("on", queued);
        control.title = queued ? "Remove from playlist queue" : "Add to playlist queue";
        if (control.classList.contains("pl-queue-detail")) control.querySelector("span").textContent = queued ? "Remove from queue" : "Add to queue";
      });
      BR.toast("Playlist queue", title + (queued ? " added" : " removed"), queued ? "ok" : "");
      return;
    }
    if (state.queue.has(id)) {
      state.queue.delete(id);
      BR.persist();
      btn.classList.remove("on");
      var s = btn.querySelector("span");
      if (s) s.textContent = "Add to playlist";
      BR.toast("Playlist queue", title + " removed", "");
      return;
    }
    state.queue.add(id);
    BR.persist();
    btn.classList.add("on");
    var s2 = btn.querySelector("span");
    if (s2) s2.textContent = "In playlist queue";
    BR.toast("Playlist queue", title + " added", "ok");
  }

  function removeItem(node, id) {
    var item = state.purchase.find(function(x) { return x.id === id; });
    if (!item) return;
    state.purchase = state.purchase.filter(function(x) { return x.id !== id; });
    BR.persist();
    var row = node.querySelector('.pl-item[data-id="' + id + '"]');
    var det = node.querySelector('.pl-item-detail[data-detail-id="' + id + '"]');
    if (row) { row.style.opacity = "0"; row.style.transform = "scale(0.98)"; row.style.transition = "all 0.2s"; }
    if (det) { det.style.display = "none"; }
    setTimeout(function() { rerender(node); }, 200);
    BR.toast("Deleted", (item.artistName || item.artist) + " — " + item.title, "");
    BR.countUp($("#plCount", node), filtered().length, { dur: 200 });
    BR.renderRail();
    if (window.API && window.API.deletePurchaseItem) {
      window.API.deletePurchaseItem(id).then(function(res) {
        if (!res || !res.ok) throw new Error((res && res.error) || "delete_failed");
      }).catch(function() {
        state.purchase.push(item);
        BR.persist();
        rerender(node);
        BR.countUp($("#plCount", node), filtered().length, { dur: 200 });
        BR.renderRail();
        BR.toast("Error", "Could not remove purchase item", "err");
      });
    }
  }
})();
