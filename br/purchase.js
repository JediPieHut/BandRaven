/* BandRaven — Purchase List (single-column To Buy) */
(function () {
  const BR = window.BR, IC = BR.IC, state = BR.state, $ = BR.$, $$ = BR.$$, esc = BR.esc;

  function itemHTML(it) {
    var cv = it.cover || {};
    var bg = cv.bg || "var(--surface-2)";
    var queueId = it.releaseId || "";
    var isQueued = !!(queueId && state.queue && state.queue.has(queueId));
    return `<div class="pl-item" data-id="${esc(it.id)}">
      <span class="pl-thumb"><span style="position:absolute;inset:0;background:${bg}"></span>${it.art ? `<img src="${esc(it.art)}" alt="" loading="lazy" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0;transition:opacity .3s" onload="this.style.opacity=1" onerror="this.remove()" />` : ""}</span>
      <div class="pl-meta"><div class="pl-a">${esc(it.artist)}</div><div class="pl-t">${esc(it.title)}</div></div>
      <div class="pl-acts">
        <button class="pl-bc" title="Open on Bandcamp">${IC.bandcamp}</button>
        <button class="pl-del" title="Delete">${IC.x}</button>
      </div>
    </div>
    <div class="pl-item-detail" data-detail-id="${esc(it.id)}">
      <div class="pl-item-detail-inner">
        <div class="pl-item-detail-art"><span style="position:absolute;inset:0;background:${bg}"></span>${it.art ? `<img src="${esc(it.art)}" alt="" loading="lazy" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover" />` : ""}</div>
        <div class="pl-item-detail-meta">
          <div class="pl-item-detail-artist">${esc(it.artist)}</div>
          <div class="pl-item-detail-title">${esc(it.title)}</div>
          <div class="pl-item-detail-desc">${esc(it.label || "")}${it.releaseDate ? ' · ' + esc(it.releaseDate) : ''}${it.genre ? ' · ' + esc(it.genre) : ''}</div>
          <div class="pl-item-detail-actions">
            ${queueId ? '<button class="btn btn-sm pl-queue-detail' + (isQueued ? ' on' : '') + '" data-queue-id="' + esc(queueId) + '">' + (IC.queue || IC.plus) + ' <span>' + (isQueued ? 'In playlist queue' : 'Add to playlist') + '</span></button>' : ''}
            ${it.bandcampUrl ? '<a class="btn btn-sm" href="' + esc(it.bandcampUrl) + '" target="_blank">' + IC.bandcamp + ' Bandcamp</a>' : ''}
            ${it.discogsUrl ? '<a class="btn btn-sm" href="' + esc(it.discogsUrl) + '" target="_blank">' + IC.discogs + ' Discogs</a>' : ''}
            <button class="btn btn-sm btn-ghost pl-del-detail" data-id="${esc(it.id)}">Remove</button>
          </div>
        </div>
      </div>
    </div>`;
  }

  var EMPTY_MSG = '<div class="pl-empty" style="padding:18px;text-align:center;color:var(--text-4);font-size:12px;border:1px dashed var(--line);border-radius:var(--r-sm)">Add releases from the detail sheet</div>';

  function plColsHTML(items) {
    return '<div class="pl-col" data-lane="buy">' +
      '<div class="pl-col-head"><span class="dot" style="background:var(--accent)"></span><h2>To Buy</h2><span class="ct mono">' + items.length + '</span></div>' +
      '<div class="pl-list">' +
        (items.length ? items.map(itemHTML).join("") : EMPTY_MSG) +
      '</div>' +
    '</div>';
  }

  function filtered() {
    var q = (state._plQ || "").toLowerCase();
    return state.purchase.filter(function(p) { return !q || p.artist.toLowerCase().includes(q) || p.title.toLowerCase().includes(q); });
  }

  BR.pages.purchase = {
    render: function() {
      var items = filtered();
      return '<div class="wrap">' +
        '<div class="page-head">' +
          '<div><p class="eyebrow">Wantlist</p><h1>Purchase <i>list</i></h1>' +
          '<p><span class="count" id="plCount">0</span> to buy</p></div>' +
          '<div class="page-head-actions">' +
            '<div class="search" style="width:200px"><span>' + IC.search + '</span><input class="input" id="plSearch" placeholder="Filter" /><kbd>/</kbd></div>' +
            '<button class="btn btn-sm" id="plOpenAll">' + IC.ext + 'Open all on Bandcamp</button>' +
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
      $("#plSearch", node).oninput = function(e) { state._plQ = e.target.value; rerender(node); };
      $("#plOpenAll", node).onclick = function() {
        var items = filtered();
        items.forEach(function(it) { if (it.bandcampUrl) window.open(it.bandcampUrl, "_blank"); });
        var n = items.length;
        BR.toast("Opening Bandcamp", n + " tab" + (n === 1 ? "" : "s") + " opened");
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
    // Close all others
    $$(".pl-item-detail.show", node).forEach(function(d) { d.classList.remove("show"); });
    $$(".pl-item.expanded", node).forEach(function(r) { r.classList.remove("expanded"); });
    if (!wasOpen) {
      det.classList.add("show");
      row.classList.add("expanded");
    }
  }

  function bind(node) {
    $$(".pl-item", node).forEach(function(it) {
      it.onclick = function(e) {
        if (e.target.closest("button") || e.target.closest("a")) return;
        openDetail(node, it.dataset.id);
      };
      $(".pl-bc", it).onclick = function(e) {
        e.stopPropagation();
        var p = state.purchase.find(function(x) { return x.id === it.dataset.id; });
        if (p && p.bandcampUrl) window.open(p.bandcampUrl, "_blank");
      };
      $(".pl-del", it).onclick = function(e) {
        e.stopPropagation();
        removeItem(node, it.dataset.id);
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
        toggleQueue(btn);
      };
    });
  }

  function toggleQueue(btn) {
    var id = btn.dataset.queueId;
    if (!id) return;
    var item = state.purchase.find(function(x) { return String(x.releaseId || "") === String(id); });
    var title = item ? item.title : "Release";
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
    if (row) { row.style.opacity = "0"; row.style.transform = "scale(0.95)"; row.style.transition = "all 0.2s"; }
    if (det) { det.style.display = "none"; }
    setTimeout(function() { rerender(node); }, 200);
    BR.toast("Deleted", item.artist + " — " + item.title, "");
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
