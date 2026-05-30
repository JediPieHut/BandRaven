/* BandRaven — Library (Artists | Labels split) */
(function () {
  const BR = window.BR, IC = BR.IC, state = BR.state, $ = BR.$, $$ = BR.$$, esc = BR.esc;

  const STATUS = { matched: ["ok", "Matched"], pending: ["warn", "Pending"], notfound: ["err", "Not found"] };
  const prov = (p) => p === "apple" ? IC.apple : p === "spotify" ? IC.spotify : "";

  function sparkSVG(vals) {
    const max = Math.max(1, ...vals), w = 64, h = 22, step = w / (vals.length - 1);
    const pts = vals.map((v, i) => `${(i * step).toFixed(1)},${(h - 2 - (v / max) * (h - 4)).toFixed(1)}`).join(" ");
    return `<svg class="lib-spark" viewBox="0 0 ${w} ${h}" fill="none"><polyline points="${pts}" stroke="var(--text-4)" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }

  function rowHTML(item, key) {
    const [cls, label] = STATUS[item.status];
    return `<div class="lib-row" data-key="${key}">
      <span class="lib-check">${IC.check}</span>
      <span class="lib-name">${esc(item.name)}${item.prov ? `<span class="prov">${prov(item.prov)}</span>` : ""}</span>
      ${sparkSVG(item.spark)}
      <span class="lib-status"><span class="chip ${cls}"><span class="dot"></span>${label}</span></span>
    </div>`;
  }

  function colHTML(title, items, kind) {
    return `<div>
      <div class="lib-col-head"><div><h2>${title}<span class="ct">${items.length}</span></h2></div></div>
      <div class="lib-add" data-kind="${kind}">
        <button class="lib-add-btn" title="Add ${title.toLowerCase()}">${IC.plus}</button>
        <div class="lib-add-input"><input class="input" placeholder="Add ${kind === "artist" ? "an artist" : "a label"} — press Enter" /></div>
      </div>
      <div class="lib-list" data-kind="${kind}">${items.map((it, i) => rowHTML(it, kind + ":" + i)).join("")}</div>
    </div>`;
  }

  BR.pages.library = {
    render() {
      return `<div class="wrap">
        <div class="page-head">
          <div><p class="eyebrow">Your radar</p><h1>The <i>library</i></h1>
          <p><span class="count" id="libCount">0</span> sources followed · sparklines show release frequency</p></div>
        </div>
        <div class="lib-split">
          ${colHTML("Artists", state.libArtists, "artist")}
          ${colHTML("Labels", state.libLabels, "label")}
        </div>
      </div>
      <div class="bulkbar" id="bulkbar">
        <span class="ct"><span id="bulkCt">0</span> selected</span>
        <span class="sep"></span>
        <button class="btn btn-sm" id="bulkSync">${IC.sync}Enable sync</button>
        <button class="btn btn-sm btn-danger" id="bulkDel">${IC.trash}Delete</button>
        <button class="btn btn-sm btn-ghost" id="bulkClear">Clear</button>
      </div>`;
    },
    init(node) {
      const total = state.libArtists.length + state.libLabels.length;
      BR.countUp($("#libCount", node), total, { dur: 800 });
      state.selected.clear();
      bindAdd(node); bindRows(node); updateBulk();
      $("#bulkClear", node).onclick = () => { state.selected.clear(); refreshSel(node); };
      $("#bulkDel", node).onclick = () => doDelete(node);
      $("#bulkSync", node).onclick = () => { BR.toast("Sync enabled", state.selected.size + " sources now syncing", "ok"); state.selected.clear(); refreshSel(node); };
    },
  };

  function listFor(kind) { return kind === "artist" ? state.libArtists : state.libLabels; }

  function bindAdd(node) {
    $$(".lib-add", node).forEach(add => {
      const btn = $(".lib-add-btn", add), input = $("input", add);
      btn.onclick = () => { add.classList.toggle("open"); if (add.classList.contains("open")) setTimeout(() => input.focus(), 60); };
      input.onkeydown = (e) => {
        if (e.key === "Enter" && input.value.trim()) {
          const name = input.value.trim(), kind = add.dataset.kind;
          const item = { name, status: "pending", prov: null, spark: BR.DATA.rng(BR.DATA.hash(name))() ? Array.from({ length: 12 }, () => Math.round(Math.random() * 6)) : [] };
          listFor(kind).unshift(item);
          input.value = "";
          const list = node.querySelector(`.lib-list[data-kind="${kind}"]`);
          list.insertAdjacentHTML("afterbegin", rowHTML(item, kind + ":0"));
          reindex(node);
          const row = list.firstElementChild; row.classList.add("adding", "flash");
          setTimeout(() => row.classList.remove("flash"), 620);
          bindRows(node);
          BR.countUp($("#libCount", node), state.libArtists.length + state.libLabels.length, { dur: 300 });
          BR.toast("Added", name + " — matching…");
          BR.renderRail();
          // simulate match resolving
          setTimeout(() => {
            item.status = "matched"; item.prov = "apple";
            const r = node.querySelector(`.lib-list[data-kind="${kind}"]`).firstElementChild;
            if (r) { r.outerHTML = rowHTML(item, kind + ":0"); reindex(node); bindRows(node); }
          }, 1600);
        }
        if (e.key === "Escape") { add.classList.remove("open"); input.value = ""; }
      };
    });
  }

  function reindex(node) {
    ["artist", "label"].forEach(kind => {
      $$(`.lib-list[data-kind="${kind}"] .lib-row`, node).forEach((r, i) => r.dataset.key = kind + ":" + i);
    });
  }

  let lastIdx = null;
  function bindRows(node) {
    $$(".lib-row", node).forEach(row => {
      row.onclick = (e) => {
        const key = row.dataset.key;
        const all = $$(".lib-row", node);
        if (e.shiftKey && lastIdx != null) {
          const cur = all.indexOf(row); const [a, b] = [Math.min(lastIdx, cur), Math.max(lastIdx, cur)];
          for (let i = a; i <= b; i++) { state.selected.add(all[i].dataset.key); }
        } else {
          state.selected.has(key) ? state.selected.delete(key) : state.selected.add(key);
          lastIdx = all.indexOf(row);
        }
        refreshSel(node);
      };
    });
  }
  function refreshSel(node) {
    $$(".lib-row", node).forEach(r => r.classList.toggle("sel", state.selected.has(r.dataset.key)));
    updateBulk();
  }
  function updateBulk() {
    const bar = $("#bulkbar"); if (!bar) return;
    bar.classList.toggle("show", state.selected.size > 0);
    const ct = $("#bulkCt"); if (ct) ct.textContent = state.selected.size;
  }
  function doDelete(node) {
    const keys = [...state.selected];
    // collect by kind desc index to splice safely
    const byKind = { artist: [], label: [] };
    keys.forEach(k => { const [kind, i] = k.split(":"); byKind[kind].push(+i); });
    ["artist", "label"].forEach(kind => { byKind[kind].sort((a, b) => b - a).forEach(i => listFor(kind).splice(i, 1)); });
    const n = keys.length; state.selected.clear();
    // re-render columns
    const split = $(".lib-split", node);
    split.innerHTML = colHTML("Artists", state.libArtists, "artist") + colHTML("Labels", state.libLabels, "label");
    bindAdd(node); bindRows(node); updateBulk();
    BR.countUp($("#libCount", node), state.libArtists.length + state.libLabels.length, { dur: 300 });
    BR.toast("Removed", n + " source" + (n === 1 ? "" : "s") + " deleted", "ok");
    BR.renderRail();
  }
})();
