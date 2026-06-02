/* BandRaven — Purchase List (kanban-lite) */
(function () {
  const BR = window.BR, IC = BR.IC, state = BR.state, $ = BR.$, $$ = BR.$$, esc = BR.esc;
  const LANES = [["buy", "To Buy", "var(--accent)"], ["ordered", "Ordered", "var(--warn)"], ["owned", "Owned", "var(--ok)"]];

  function itemHTML(it) {
    return `<div class="pl-item" draggable="true" data-id="${esc(it.id)}">
      <span class="pl-thumb"><span style="position:absolute;inset:0;background:${it.cover.bg}"></span>${it.art ? `<img src="${it.art}" alt="" loading="lazy" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0;transition:opacity .3s" onload="this.style.opacity=1" onerror="this.remove()" />` : ""}</span>
      <div class="pl-meta"><div class="pl-a">${esc(it.artist)}</div><div class="pl-t">${esc(it.title)}</div></div>
      <div class="pl-acts">
        <button class="pl-bc" title="Open on Bandcamp">${IC.bandcamp}</button>
        <button class="pl-del" title="Delete">${IC.x}</button>
      </div>
    </div>`;
  }
  function laneItems(lane) {
    const q = (state._plQ || "").toLowerCase();
    return state.purchase.filter(p => p.lane === lane).filter(p => !q || p.artist.toLowerCase().includes(q) || p.title.toLowerCase().includes(q));
  }
  function laneHTML([lane, title, color]) {
    const items = laneItems(lane);
    return `<div class="pl-col" data-lane="${lane}">
      <div class="pl-col-head"><span class="dot" style="background:${color}"></span><h2>${title}</h2><span class="ct mono">${items.length}</span></div>
      <div class="pl-list" data-lane="${lane}">
        ${items.length ? items.map(itemHTML).join("") : `<div class="pl-empty">Drop releases here</div>`}
      </div>
    </div>`;
  }

  BR.pages.purchase = {
    render() {
      const buy = state.purchase.filter(p => p.lane === "buy").length;
      return `<div class="wrap">
        <div class="page-head">
          <div><p class="eyebrow">Wantlist</p><h1>Purchase <i>list</i></h1>
          <p><span class="count" id="plCount">0</span> to buy · drag between lanes to update</p></div>
          <div class="page-head-actions">
            <div class="search" style="width:200px"><span>${IC.search}</span><input class="input" id="plSearch" placeholder="Filter" /><kbd>/</kbd></div>
            <button class="btn btn-sm" id="plOpenAll">${IC.ext}Open all on Bandcamp</button>
          </div>
        </div>
        <div class="pl-cols" id="plCols">${LANES.map(laneHTML).join("")}</div>
      </div>`;
    },
    init(node) {
      BR.countUp($("#plCount", node), state.purchase.filter(p => p.lane === "buy").length, { dur: 700 });
      bind(node);
      $("#plSearch", node).oninput = (e) => { state._plQ = e.target.value; rerender(node); };
      $("#plOpenAll", node).onclick = () => { const n = laneItems("buy").length; BR.toast("Opening Bandcamp", n + " tab" + (n === 1 ? "" : "s") + " queued"); };
    },
  };

  function rerender(node) {
    $("#plCols", node).innerHTML = LANES.map(laneHTML).join("");
    bind(node);
  }

  let dragId = null;
  function bind(node) {
    $$(".pl-item", node).forEach(it => {
      it.ondragstart = (e) => { dragId = it.dataset.id; it.classList.add("dragging"); e.dataTransfer.effectAllowed = "move"; };
      it.ondragend = () => { it.classList.remove("dragging"); dragId = null; };
      $(".pl-bc", it).onclick = (e) => { e.stopPropagation(); const p = state.purchase.find(x => x.id === it.dataset.id); BR.toast("Opening Bandcamp", p.artist + " — " + p.title); };
      $(".pl-del", it).onclick = (e) => {
        e.stopPropagation();
        var id = it.dataset.id;
        var item = state.purchase.find(function(x) { return x.id === id; });
        if (!item) return;
        state.purchase = state.purchase.filter(function(x) { return x.id !== id; });
        BR.persist();
        it.style.opacity = "0"; it.style.transform = "scale(0.95)"; it.style.transition = "all 0.2s";
        setTimeout(function() { it.remove(); rerender(node); }, 200);
        BR.toast("Deleted", item.artist + " — " + item.title, "");
        BR.countUp($("#plCount", node), state.purchase.filter(p => p.lane === "buy").length, { dur: 200 });
      };
    });
    $$(".pl-col", node).forEach(col => {
      col.ondragover = (e) => { e.preventDefault(); col.classList.add("dragover"); };
      col.ondragleave = () => col.classList.remove("dragover");
      col.ondrop = (e) => {
        e.preventDefault(); col.classList.remove("dragover");
        const item = state.purchase.find(x => x.id === dragId); if (!item) return;
        const lane = col.dataset.lane; if (item.lane === lane) return;
        item.lane = lane; BR.persist();
        rerender(node);
        const dropped = node.querySelector(`.pl-list[data-lane="${lane}"] [data-id="${CSS.escape(dragId)}"]`);
        if (dropped) dropped.classList.add("in");
        BR.countUp($("#plCount", node), state.purchase.filter(p => p.lane === "buy").length, { dur: 300 });
        const label = LANES.find(l => l[0] === lane)[1];
        BR.toast("Moved to " + label, item.artist + " — " + item.title, "ok");
        BR.renderRail();
      };
    });
  }
})();
