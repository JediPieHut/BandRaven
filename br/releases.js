/* BandRaven — Releases (hero screen) */
(function () {
  const BR = window.BR, IC = BR.IC, DATA = BR.DATA, state = BR.state, $ = BR.$, $$ = BR.$$, esc = BR.esc;

  const artistNames = new Set(DATA.artists.map(a => a.name));
  function artHTML(rel, cls) {
    return `<div class="rel-art ${cls || ""}">
      <div class="rel-art-bg" style="background:${rel.cover.bg}"></div>
      <div class="motif">${rel.cover.motif}</div>
      <div class="grain"></div>
      ${rel.art ? `<img class="rel-art-img" src="${rel.art}" alt="" loading="lazy" onload="this.classList.add('loaded')" onerror="this.remove()" />` : ""}</div>`;
  }
  function monthKey(d) { return d.slice(0, 7); }
  function monthLabel(k) {
    const [y, m] = k.split("-"); const M = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    return `${M[+m - 1]} ${y}`;
  }
  function visibleReleases() {
    return DATA.releases.filter(r => !state.dismissed.has(r.id))
      .filter(r => state.relTab === "artists" ? artistNames.has(r.artist) : !artistNames.has(r.artist))
      .filter(r => { const q = (state._relQ || "").toLowerCase(); return !q || r.artist.toLowerCase().includes(q) || r.title.toLowerCase().includes(q); });
  }

  function cardHTML(rel, idx) {
    const inCart = state.cart.has(rel.id), inQ = state.queue.has(rel.id);
    return `<div class="rel-card" data-id="${rel.id}" style="animation-delay:${(idx % 5) * 40}ms">
      ${artHTML(rel)}
      ${rel.isNew ? `<span class="rel-new" title="New this week"></span>` : ""}
      <span class="rel-src mono">${rel.src}</span>
      <div class="rel-acts">
        <button class="rel-act ${inCart ? "on" : ""}" data-act="cart" title="Add to cart">${IC.cart}</button>
        <button class="rel-act ${inQ ? "on" : ""}" data-act="queue" title="Queue">${IC.queue}</button>
        <button class="rel-act" data-act="dismiss" title="Dismiss">${IC.x}</button>
      </div>
      <div class="rel-strip">
        <div class="a">${esc(rel.artist)}</div>
        <div class="t">${esc(rel.title)}</div>
        <div class="d">${rel.date} · ${rel.type}</div>
      </div>
      <div class="rel-cap">
        <div class="a">${esc(rel.artist)}</div>
        <div class="t">${esc(rel.title)}</div>
      </div></div>`;
  }

  function skeletonHTML() {
    let cards = "";
    for (let i = 0; i < 10; i++) cards += `<div class="skel"><div class="skel-art shimmerbg"></div>
      <div class="skel-cap"><div class="skel-line shimmerbg"></div><div class="skel-line w60 shimmerbg"></div></div></div>`;
    return `<div class="rel-grid">${cards}</div>`;
  }

  function emptyHTML() {
    return `<div class="rel-empty">
      <div class="radar">
        <svg viewBox="0 0 180 180" fill="none">
          <circle cx="90" cy="90" r="78" stroke="var(--line-2)"/>
          <circle cx="90" cy="90" r="52" stroke="var(--line)"/>
          <circle cx="90" cy="90" r="26" stroke="var(--line)"/>
          <line x1="90" y1="90" x2="90" y2="12" stroke="var(--line-2)"/>
          <line x1="90" y1="90" x2="168" y2="90" stroke="var(--line-2)"/>
          <g class="sweep"><path d="M90 90 L90 12 A78 78 0 0 1 158 52 Z" fill="url(#rg)"/></g>
          <circle class="ping" cx="128" cy="58" r="2" fill="var(--accent)"/>
          <defs><radialGradient id="rg" cx="90" cy="90" r="78" gradientUnits="userSpaceOnUse">
            <stop offset="0" stop-color="var(--accent)" stop-opacity="0.35"/><stop offset="1" stop-color="var(--accent)" stop-opacity="0"/></radialGradient></defs>
        </svg>
      </div>
      <h2>All quiet.</h2>
      <p>Your artists have been quiet — nothing new yet. Hit sync to check for fresh releases.</p>
      <button class="btn btn-primary btn-lg" id="emptySync">Check for new music</button>
    </div>`;
  }

  function gridHTML() {
    const rels = visibleReleases();
    if (!rels.length) return emptyHTML();
    const groups = {};
    rels.forEach(r => { (groups[monthKey(r.date)] = groups[monthKey(r.date)] || []).push(r); });
    let i = 0, html = "";
    Object.keys(groups).sort().reverse().forEach(k => {
      html += `<div class="rel-group"><div class="rel-group-head"><h2>${monthLabel(k)}</h2><span class="ct mono">${groups[k].length}</span></div>
        <div class="rel-grid">${groups[k].map(r => cardHTML(r, i++)).join("")}</div></div>`;
    });
    return html;
  }

  BR.pages.releases = {
    render() {
      const newCt = DATA.releases.filter(r => r.isNew && !state.dismissed.has(r.id)).length;
      return `
        <div class="wrap">
          <div class="page-head">
            <div>
              <p class="eyebrow">Radar</p>
              <h1>New <i>releases</i></h1>
              <p><span class="count" id="relCount">0</span> tracked · <span style="color:var(--accent)">${newCt} new this week</span></p>
            </div>
          </div>
          <div class="rel-toolbar">
            <div class="pills" id="relTabs">
              <button class="pill ${state.relTab === "artists" ? "active" : ""}" data-t="artists">Artists</button>
              <button class="pill ${state.relTab === "labels" ? "active" : ""}" data-t="labels">Labels</button>
            </div>
            <div class="search"><span>${IC.search}</span><input class="input" id="relSearch" placeholder="Search releases  /" value="${esc(state._relQ || "")}" /></div>
          </div>
          <div id="relGrid">${state.relView === "loading" ? skeletonHTML() : gridHTML()}</div>
        </div>
        <button class="fab ${newCt && !state.seenNew ? "pulse" : ""}" id="relSyncBtn" title="Check for new music">
          <svg class="fab-arc" viewBox="0 0 64 64"><circle cx="32" cy="32" r="30" pathLength="100" stroke-dasharray="100" stroke-dashoffset="100" id="fabArc"/></svg>
          <span class="sync-ico" style="display:grid;place-items:center">${IC.sync}</span>
        </button>`;
    },
    init(node) {
      const total = DATA.releases.length;
      const cnt = $("#relCount", node); if (cnt) BR.countUp(cnt, total, { dur: 900 });
      if (state.relView !== "loading") animateCards(node);

      $$("#relTabs .pill", node).forEach(p => p.onclick = () => { state.relTab = p.dataset.t; rerenderGrid(); $$("#relTabs .pill", node).forEach(x => x.classList.toggle("active", x === p)); });
      const search = $("#relSearch", node);
      if (search) search.oninput = () => { state._relQ = search.value; rerenderGrid(); };

      bindGrid(node);
      const fab = $("#relSyncBtn", node);
      if (fab) fab.onclick = () => sync(node);
      const es = $("#emptySync", node); if (es) es.onclick = () => sync(node);
      this._node = node; this._focus = -1;
    },
    onKey(e) {
      const node = this._node; if (!node) return;
      const cards = $$(".rel-card", node); if (!cards.length) return;
      if (e.key === "j" || e.key === "k") {
        e.preventDefault();
        cards.forEach(c => c.classList.remove("kbfocus"));
        this._focus = e.key === "j" ? Math.min(cards.length - 1, this._focus + 1) : Math.max(0, this._focus - 1);
        const c = cards[this._focus]; c.classList.add("kbfocus"); c.scrollIntoView ? null : null;
        const top = c.getBoundingClientRect().top; if (top < 80 || top > window.innerHeight - 120) $("#main").scrollTop += top - 200;
      }
      if (e.key === "Enter" && this._focus >= 0) { const id = +cards[this._focus].dataset.id; openDetail(id); }
    },
  };

  function rerenderGrid() {
    const node = BR.pages.releases._node; const g = $("#relGrid", node);
    g.innerHTML = gridHTML(); animateCards(g); bindGrid(node);
    BR.renderRail();
  }
  function animateCards(scope) {
    if (BR.prefersReduced()) { $$(".rel-card", scope).forEach(c => c.classList.add("in")); return; }
    $$(".rel-card", scope).forEach(c => { requestAnimationFrame(() => c.classList.add("in")); });
  }
  function bindGrid(node) {
    $$(".rel-card", node).forEach(card => {
      const id = +card.dataset.id;
      card.onclick = (e) => { if (e.target.closest(".rel-act")) return; openDetail(id); };
      $$(".rel-act", card).forEach(b => b.onclick = (e) => { e.stopPropagation(); cardAct(b.dataset.act, id, b, card); });
    });
  }

  function cardAct(act, id, btn, card) {
    if (act === "cart") {
      toggleSet(state.cart, id); btn.classList.toggle("on", state.cart.has(id));
      morph(btn);
      if (state.cart.has(id)) { ensurePurchase(id); BR.toast("Added to cart", relName(id), "ok"); }
      BR.persist(); BR.renderRail();
    } else if (act === "queue") {
      toggleSet(state.queue, id); btn.classList.toggle("on", state.queue.has(id)); morph(btn);
      BR.toast(state.queue.has(id) ? "Queued" : "Removed from queue", relName(id));
      BR.persist();
    } else if (act === "dismiss") {
      state.dismissed.add(id); BR.persist();
      card.style.transition = "opacity .2s, transform .2s"; card.style.opacity = "0"; card.style.transform = "scale(0.94)";
      setTimeout(() => { rerenderGrid(); }, 200);
      BR.toast("Dismissed", relName(id));
    }
  }
  function morph(btn) { btn.style.transform = "scale(1.25)"; setTimeout(() => btn.style.transform = "", 160); }
  function toggleSet(s, id) { s.has(id) ? s.delete(id) : s.add(id); }
  function relName(id) { const r = DATA.releases.find(x => x.id === id); return r ? r.artist + " — " + r.title : ""; }
  function ensurePurchase(id) {
    if (state.purchase.find(p => p.id === "pl" + id)) return;
    const r = DATA.releases.find(x => x.id === id);
    state.purchase.unshift({ id: "pl" + id, artist: r.artist, title: r.title, cover: r.cover, lane: "buy" });
  }

  /* ── sync ──────────────────────────────────── */
  let syncing = false;
  function sync(node) {
    if (syncing) return; syncing = true;
    const fab = $("#relSyncBtn", node); fab.classList.add("syncing"); fab.classList.remove("pulse");
    state.relView = "loading"; $("#relGrid", node).innerHTML = skeletonHTML();
    const arc = $("#fabArc", node);
    const t0 = performance.now(), dur = 2200;
    (function tick(t) {
      const p = Math.min(1, (t - t0) / dur);
      if (arc) arc.style.strokeDashoffset = String(100 - p * 100);
      if (p < 1) requestAnimationFrame(tick);
      else finish();
    })(t0);
    function finish() {
      state.relView = "ready"; state.seenNew = true; BR.persist();
      $("#relGrid", node).innerHTML = gridHTML(); animateCards(node); bindGrid(node);
      fab.classList.remove("syncing");
      // checkmark pulse
      const ico = $(".sync-ico", fab); const prev = ico.innerHTML;
      ico.innerHTML = IC.check; fab.style.transform = "scale(1.12)";
      setTimeout(() => { fab.style.transform = ""; ico.innerHTML = prev; }, 900);
      const n = DATA.releases.filter(r => r.isNew).length;
      BR.toast("Sync complete", `${n} new release${n === 1 ? "" : "s"} on your radar`, "ok");
      syncing = false; BR.renderRail();
    }
  }

  /* ── detail sheet ──────────────────────────── */
  function openDetail(id) {
    const rel = DATA.releases.find(r => r.id === id); if (!rel) return;
    const inCart = state.cart.has(id);
    const links = [["bandcamp", "Bandcamp", IC.bandcamp], ["discogs", "Discogs", IC.discogs], ["beatport", "Beatport", IC.beatport]];
    BR.openSheet(`
      <div class="sheet-hero">
        ${artHTML(rel)}
        <div class="fade"></div>
        <button class="sheet-close" id="sheetClose">${IC.x}</button>
      </div>
      <div class="sheet-body">
        <div class="sheet-titleblock">
          <p class="eyebrow">${rel.label} · ${rel.type}</p>
          <h2>${esc(rel.title)}</h2>
          <div class="by">${esc(rel.artist)}</div>
        </div>
        <div class="sheet-meta">
          <span class="chip mono">${rel.date}</span>
          <span class="chip mono">${rel.genre}</span>
          <span class="chip mono">${rel.bpm} BPM</span>
          <span class="chip mono">${rel.tracks.length} tracks</span>
          ${rel.isNew ? `<span class="chip" style="color:var(--accent);border-color:var(--accent-line)"><span class="dot"></span>New</span>` : ""}
        </div>
        <div class="sheet-actions">
          <button class="btn btn-primary" id="sheetCart">${inCart ? IC.check : IC.cart}<span>${inCart ? "In cart" : "Add to cart"}</span></button>
          <button class="btn" id="sheetQueue">${IC.queue}<span>Queue</span></button>
        </div>
        <div class="tracklist">
          ${rel.tracks.map(t => `<div class="track">
            <span class="track-n">${String(t.n).padStart(2, "0")}</span>
            <span class="track-name">${esc(t.name)}</span>
            <span class="track-dur">${t.dur}</span>
            <button class="track-add" data-tn="${t.n}">${IC.plus}</button></div>`).join("")}
        </div>
        <div class="sheet-links">
          ${links.map(([k, name, ico]) => `<button class="sheet-link" data-link="${k}">${ico}<span>${name}</span></button>`).join("")}
        </div>
      </div>`);
    $("#sheetClose").onclick = BR.closeSheet;
    $("#scrim").onclick = BR.closeSheet;
    const cb = $("#sheetCart");
    cb.onclick = () => {
      toggleSet(state.cart, id); const on = state.cart.has(id);
      cb.innerHTML = `${on ? IC.check : IC.cart}<span>${on ? "In cart" : "Add to cart"}</span>`;
      cb.style.transform = "scale(1.04)"; setTimeout(() => cb.style.transform = "", 160);
      if (on) { ensurePurchase(id); BR.toast("Added to cart", relName(id), "ok"); }
      BR.persist(); BR.renderRail();
    };
    $("#sheetQueue").onclick = () => { toggleSet(state.queue, id); BR.toast(state.queue.has(id) ? "Queued" : "Removed", relName(id)); BR.persist(); };
    $$("#sheet .track-add").forEach(b => b.onclick = () => { b.classList.toggle("on"); b.innerHTML = b.classList.contains("on") ? IC.check : IC.plus; });
    $$("#sheet .sheet-link").forEach(b => b.onclick = () => BR.toast("Opening " + b.dataset.link, relName(id)));
  }
})();
