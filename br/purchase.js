/* BandRaven — Purchase List (single view, expandable items) */
(function () {
  const BR = window.BR, IC = BR.IC, state = BR.state, $ = BR.$, $$ = BR.$$, esc = BR.esc;

  function itemHTML(it) {
    var bcUrl = it.bandcampUrl || "";
    var discogsUrl = it.discogsUrl || "";
    var beatportUrl = it.beatportUrl || "";
    return '<div class="pl-item" data-id="' + esc(it.id) + '">' +
      '<div class="pl-item-main">' +
        '<span class="pl-thumb"><span style="position:absolute;inset:0;background:' + it.cover.bg + '"></span>' + (it.art ? '<img src="' + esc(it.art) + '" alt="" loading="lazy" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0;transition:opacity .3s" onload="this.style.opacity=1" onerror="this.remove()" />' : '') + '</span>' +
        '<div class="pl-meta"><div class="pl-a">' + esc(it.artist) + '</div><div class="pl-t">' + esc(it.title) + '</div></div>' +
        '<div class="pl-acts">' +
          '<button class="pl-bc" title="Open on Bandcamp">' + IC.bandcamp + '</button>' +
          '<button class="pl-del" title="Delete">' + IC.x + '</button>' +
          '<button class="pl-expand-btn" title="Show details">' + IC.chevD + '</button>' +
        '</div>' +
      '</div>' +
      '<div class="pl-detail" style="display:none">' +
        '<div class="pl-detail-links">' +
          (bcUrl ? '<a class="btn btn-sm sheet-link" href="' + esc(bcUrl) + '" target="_blank" rel="noopener">' + IC.bandcamp + ' Bandcamp</a>' : '') +
          (discogsUrl ? '<a class="btn btn-sm sheet-link" href="' + esc(discogsUrl) + '" target="_blank" rel="noopener">' + IC.discogs + ' Discogs</a>' : '') +
          (beatportUrl ? '<a class="btn btn-sm sheet-link" href="' + esc(beatportUrl) + '" target="_blank" rel="noopener"><span style="font-size:11px">BP</span> Beatport</a>' : '') +
          (!bcUrl && !discogsUrl && !beatportUrl ? '<span style="color:var(--text-4);font-size:12px">No external links available</span>' : '') +
        '</div>' +
      '</div>' +
    '</div>';
  }

  function buyItems() {
    const q = (state._plQ || "").toLowerCase();
    return state.purchase.filter(p => p.lane === "buy").filter(p => !q || p.artist.toLowerCase().includes(q) || p.title.toLowerCase().includes(q));
  }

  BR.pages.purchase = {
    render() {
      const items = buyItems();
      return '<div class="wrap">' +
        '<div class="page-head">' +
          '<div><p class="eyebrow">Wantlist</p><h1>Purchase <i>list</i></h1>' +
          '<p><span class="count" id="plCount">0</span> to buy</p></div>' +
          '<div class="page-head-actions">' +
            '<div class="search" style="width:200px"><span>' + IC.search + '</span><input class="input" id="plSearch" placeholder="Filter  /" /></div>' +
            '<button class="btn btn-sm" id="plOpenAll">' + IC.ext + ' Open all on Bandcamp</button>' +
          '</div>' +
        '</div>' +
        '<div class="pl-list" id="plList">' +
          (items.length ? items.map(itemHTML).join("") : '<div class="pl-empty">No items to buy. Add releases from the detail sheet.</div>') +
        '</div></div>';
    },
    init(node) {
      BR.countUp($("#plCount", node), buyItems().length, { dur: 700 });
      bind(node);
      var search = $("#plSearch", node);
      if (search) search.oninput = function() { state._plQ = search.value; rerender(node); };
      var openAll = $("#plOpenAll", node);
      if (openAll) openAll.onclick = function() {
        var items = buyItems();
        items.forEach(function(it) {
          if (it.bandcampUrl) window.open(it.bandcampUrl, "_blank");
        });
        BR.toast("Opening Bandcamp", items.length + " tab" + (items.length === 1 ? "" : "s") + " opened", "");
      };
    },
  };

  function rerender(node) {
    var list = node.querySelector("#plList");
    if (!list) return;
    var items = buyItems();
    list.innerHTML = items.length ? items.map(itemHTML).join("") : '<div class="pl-empty">No items to buy. Add releases from the detail sheet.</div>';
    bind(node);
  }

  function bind(node) {
    $$(".pl-item", node).forEach(function(it) {
      var bcBtn = it.querySelector(".pl-bc");
      if (bcBtn) bcBtn.onclick = function(e) {
        e.stopPropagation();
        var p = state.purchase.find(function(x) { return x.id === it.dataset.id; });
        if (p && p.bandcampUrl) { window.open(p.bandcampUrl, "_blank"); return; }
        BR.toast("No Bandcamp link", "This release doesn't have a Bandcamp URL", "");
      };
      var delBtn = it.querySelector(".pl-del");
      if (delBtn) delBtn.onclick = function(e) {
        e.stopPropagation();
        var id = it.dataset.id;
        var item = state.purchase.find(function(x) { return x.id === id; });
        if (!item) return;
        state.purchase = state.purchase.filter(function(x) { return x.id !== id; });
        BR.persist();
        it.style.opacity = "0"; it.style.transform = "scale(0.95)"; it.style.transition = "all 0.2s";
        var self = this;
        setTimeout(function() { it.remove(); if (!buyItems().length) rerender(node); }, 200);
        BR.toast("Deleted", item.artist + " — " + item.title, "");
        BR.countUp($("#plCount", node), buyItems().length, { dur: 200 });
      };
      var expandBtn = it.querySelector(".pl-expand-btn");
      if (expandBtn) expandBtn.onclick = function(e) {
        e.stopPropagation();
        var detail = it.querySelector(".pl-detail");
        if (!detail) return;
        var isOpen = detail.style.display !== "none";
        $$(".pl-detail", node).forEach(function(d) { d.style.display = "none"; });
        $$(".pl-expand-btn", node).forEach(function(b) { b.innerHTML = IC.chevD; });
        if (!isOpen) {
          detail.style.display = "";
          expandBtn.innerHTML = IC.chevU;
        }
      };
      it.onclick = function(e) {
        if (e.target.closest(".pl-bc") || e.target.closest(".pl-del") || e.target.closest(".pl-expand-btn")) return;
        var expandBtn = it.querySelector(".pl-expand-btn");
        if (expandBtn) expandBtn.click();
      };
    });
  }
})();
