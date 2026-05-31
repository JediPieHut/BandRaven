/* BandRaven — app core: boot · rail · router · toasts · sheet · keyboard */
window.BR = (function () {
  const IC = window.IC, DATA = window.DATA;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s).replace(/[&<>"']/g, m => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));

  /* ── persistent state ──────────────────────── */
  const LS = "br_state_v1";
  const saved = (() => { try { return JSON.parse(localStorage.getItem(LS) || "{}"); } catch { return {}; } })();
  const state = {
    route: "releases",
    cart: new Set(saved.cart || []),
    queue: new Set(saved.queue || []),
    dismissed: new Set(saved.dismissed || []),
    libArtists: DATA.artists.map(a => ({ ...a })),
    libLabels: DATA.labels.map(l => ({ ...l })),
    selected: new Set(),
    purchase: (saved.purchase ? saved.purchase : DATA.purchase.map(p => ({ ...p }))),
    accent: saved.accent || "indigo",
    seenNew: !!saved.seenNew,
    relTab: "artists",
    relView: "ready", // ready | loading | empty
    liveReleaseCount: 0,
    _settings: saved._settings || null,
  };
  function persist() {
    localStorage.setItem(LS, JSON.stringify({
      cart: [...state.cart], queue: [...state.queue], dismissed: [...state.dismissed],
      purchase: state.purchase, accent: state.accent, seenNew: state.seenNew,
      _settings: state._settings || null,
    }));
  }
  function persistSettings() {
    persist();
  }

  const pages = {}; // filled by page modules

  /* ── marks ─────────────────────────────────── */
  const vinylSVG = `
    <svg class="vinyl" viewBox="0 0 64 64" fill="none" aria-hidden="true">
      <g class="disc">
        <circle cx="32" cy="32" r="30" stroke="var(--accent-line)" stroke-width="1"/>
        <circle cx="32" cy="32" r="23" stroke="rgba(255,255,255,0.08)" stroke-width="1"/>
        <circle cx="32" cy="32" r="16" stroke="rgba(255,255,255,0.06)" stroke-width="1"/>
        <circle cx="32" cy="32" r="9" fill="var(--accent)"/>
        <circle cx="32" cy="32" r="2.4" fill="var(--bg)"/>
      </g>
      <g class="wave" stroke="var(--accent)" stroke-width="2" stroke-linecap="round">
        <path d="M50 24v16"/><path d="M55 28v8"/><path d="M45 20v24"/>
      </g>
    </svg>`;
  const ravenMark = `<span style="display:grid;place-items:center;width:100%;height:100%;color:var(--accent)">${IC.raven}</span>`;

  /* ── rail ──────────────────────────────────── */
  const NAV = [
    { id: "releases", label: "Releases", icon: IC.releases, count: () => state.liveReleaseCount || 0 },
    { id: "library", label: "Library", icon: IC.library, count: () => state.libArtists.length + state.libLabels.length },
    { id: "purchase", label: "Purchase", icon: IC.purchase, count: () => state.purchase.filter(p => p.lane === "buy").length },
    { id: "settings", label: "Settings", icon: IC.settings, count: () => null },
  ];
  function renderRail() {
    var mk = $("#railMark");
    if (mk) mk.innerHTML = vinylSVG;

    $("#railNav").innerHTML = NAV.map(n => {
      const c = n.count();
      return `<div class="rail-item ${state.route === n.id ? "active" : ""}" data-route="${n.id}">
        ${n.icon}<span class="rail-label">${n.label}</span>${c ? `<span class="rail-count">${c}</span>` : ""}</div>`;
    }).join("");
    $$("#railNav .rail-item").forEach(it => it.onclick = () => goTo(it.dataset.route));
    $("#railUser").onclick = () => goTo("settings");
    // mobile tabbar
    $("#tabbar").innerHTML = NAV.map(n =>
      `<a data-route="${n.id}" class="${state.route === n.id ? "active" : ""}">${n.icon}<span>${n.label}</span></a>`).join("");
    $$("#tabbar a").forEach(a => a.onclick = e => { e.preventDefault(); goTo(a.dataset.route); });
  }

  /* ── router ────────────────────────────────── */
  function goToArtist(artistId) {
    state._artistId = artistId;
    state._artist = null;
    goTo("artist");
  }

  function goTo(route) {
    if (!pages[route]) return;
    state.route = route;
    closeSheet();
    renderRail();
    const view = $("#view");
    view.innerHTML = "";
    const node = document.createElement("div");
    node.className = "view-enter";
    node.innerHTML = pages[route].render();
    view.appendChild(node);
    $("#main").scrollTop = 0;
    pages[route].init && pages[route].init(node);
  }

  /* ── toasts ────────────────────────────────── */
  function toast(title, msg, kind) {
    const t = document.createElement("div");
    t.className = "toast " + (kind || "");
    const ico = kind === "ok" ? IC.check : kind === "err" ? IC.x : IC.info;
    t.innerHTML = `<span class="toast-ico">${ico}</span><div class="toast-body">
      <div class="toast-title">${esc(title)}</div>${msg ? `<div class="toast-msg">${esc(msg)}</div>` : ""}</div>
      <span class="toast-prog"></span>`;
    $("#toasts").appendChild(t);
    let to = setTimeout(dismiss, 3000);
    function dismiss() { clearTimeout(to); t.classList.add("out"); setTimeout(() => t.remove(), 220); }
    t.onclick = dismiss;
  }

  /* ── detail sheet ──────────────────────────── */
  function openSheet(html) {
    const s = $("#sheet"); s.innerHTML = html; s.classList.add("show"); s.setAttribute("aria-hidden", "false");
    $("#scrim").classList.add("show");
  }
  function closeSheet() {
    $("#sheet").classList.remove("show"); $("#sheet").setAttribute("aria-hidden", "true");
    $("#scrim").classList.remove("show");
    player.openSheetId = null;
    player.onSheetClose();
  }

  /* ── persistent player dock ────────────────────────────────────────── */
  // The live player iframe must outlive the sheet (whose innerHTML is wiped on
  // every open), so it lives in a standalone fixed dock that is never destroyed.
  // Two visual modes: "expanded" (pinned as the open card's footer) and the
  // floating mini-bar shown when the card is collapsed. Playback persists across
  // both, site-wide, across route changes.
  var player = {
    cur: null,            // { id, kind:"embed"|"preview", artist, title, cover, track }
    audio: null,          // <Audio> for 30s previews (we control these)
    engaged: false,       // user interacted with the embed (likely playing) → keep mini on close
    playing: false,
    expanded: false,
    openSheetId: null,    // release id the detail sheet is currently open for

    els: function () {
      return {
        dock: $("#playerDock"), bar: $("#pdockBar"), art: $("#pdockArt"),
        title: $("#pdockTitle"), sub: $("#pdockSub"), embed: $("#pdockEmbed"),
        pp: $("#pdockPlay"), toggle: $("#pdockToggle"),
      };
    },

    showEmbed: function (rel, embedHTML) {
      var e = this.els(); if (!e.dock) return;
      var same = this.cur && this.cur.kind === "embed" && this.cur.id === rel.id && e.embed.querySelector("iframe");
      this._stopAudio();
      this.cur = {
        id: rel.id, kind: "embed",
        artist: rel.artistName || rel.artist_name || "",
        title: rel.title || "",
        cover: rel.coverUrl || rel.cover_url || null,
        track: "",
      };
      if (!same) {
        this.engaged = false; this.playing = false;
        this._clearRows();
        e.embed.innerHTML = embedHTML;
      }
      this.renderMeta();
      this.setPlaying(this.playing);
      this.show();
      this.setExpanded(true);
    },

    playPreview: function (rel, trackName, url) {
      var e = this.els(); if (!e.dock || !url) return;
      this._stopAudio();
      this._clearRows();
      e.embed.innerHTML = "";
      this.cur = {
        id: rel.id, kind: "preview",
        artist: rel.artistName || rel.artist_name || "",
        title: rel.title || "",
        cover: rel.coverUrl || rel.cover_url || null,
        track: trackName || "",
      };
      this.engaged = true;
      var self = this;
      this.audio = new Audio(url);
      this.audio.onended = function () { self.setPlaying(false); self._clearRows(); };
      this.audio.play().catch(function () {});
      this.renderMeta();
      this.setPlaying(true);
      this.show();
      this.setExpanded(this.openSheetId === rel.id);
    },

    togglePreview: function () {
      if (!this.audio) return;
      if (this.audio.paused) { this.audio.play().catch(function () {}); this.setPlaying(true); }
      else { this.audio.pause(); this.setPlaying(false); }
    },

    syncOpen: function (id) {
      if (this.cur && this.cur.id === id) { this.show(); this.setExpanded(true); }
    },

    reopen: function () { if (this.cur && BR.openReleaseDetail) BR.openReleaseDetail(this.cur.id); },

    onSheetClose: function () {
      if (this.cur && this.engaged) this.setExpanded(false);
      else this.hide();
    },

    setExpanded: function (on) {
      var e = this.els(); if (!e.dock) return;
      this.expanded = !!(on && this.cur);
      e.dock.classList.toggle("expanded", this.expanded);
      this.updateToggle();
      var body = document.querySelector("#sheet .sheet-body");
      var self = this;
      requestAnimationFrame(function () {
        if (self.expanded && body) body.style.paddingBottom = (e.dock.offsetHeight + 24) + "px";
        else if (body) body.style.paddingBottom = "";
      });
    },

    setPlaying: function (on) {
      var e = this.els(); if (!e.dock) return;
      this.playing = !!on;
      e.dock.classList.toggle("playing", this.playing);
      if (e.pp) e.pp.innerHTML = this.playing ? IC.pause : IC.playFill;
    },

    updateToggle: function () {
      var e = this.els(); if (!e.toggle) return;
      e.toggle.innerHTML = this.expanded ? IC.chevD : IC.chevU;
      e.toggle.title = this.expanded ? "Minimise player" : "Expand player";
    },

    renderMeta: function () {
      var e = this.els(), c = this.cur; if (!e.dock || !c) return;
      e.dock.classList.toggle("kind-embed", c.kind === "embed");
      e.dock.classList.toggle("kind-preview", c.kind === "preview");
      e.dock.classList.toggle("has-embed", c.kind === "embed");
      e.art.innerHTML = c.cover ? '<img src="' + esc(c.cover) + '" alt="" />' : vinylSVG;
      var primary = c.track || c.title || "";
      var secondary = c.track ? (c.artist + (c.title ? " · " + c.title : "")) : c.artist;
      e.title.textContent = primary;
      e.sub.textContent = secondary;
    },

    show: function () {
      var e = this.els(); if (!e.dock) return;
      e.dock.classList.add("show"); e.dock.setAttribute("aria-hidden", "false");
    },

    hide: function () {
      var e = this.els(); if (!e.dock) return;
      this._stopAudio();
      this._clearRows();
      e.embed.innerHTML = "";
      e.dock.classList.remove("show", "expanded", "playing", "has-embed", "kind-embed", "kind-preview");
      e.dock.setAttribute("aria-hidden", "true");
      var body = document.querySelector("#sheet .sheet-body");
      if (body) body.style.paddingBottom = "";
      this.cur = null; this.engaged = false; this.playing = false; this.expanded = false;
    },

    _stopAudio: function () { if (this.audio) { try { this.audio.pause(); } catch (x) {} this.audio = null; } },
    _clearRows: function () { $$(".track-playable.playing").forEach(function (r) { r.classList.remove("playing"); }); },
  };

  function initPlayer() {
    var dock = $("#playerDock"); if (!dock) return;
    dock.innerHTML =
      '<div class="pdock-bar" id="pdockBar">' +
        '<button class="pdock-art" id="pdockArt" title="Expand player"></button>' +
        '<div class="pdock-info" id="pdockInfo">' +
          '<div class="pdock-title" id="pdockTitle"></div>' +
          '<div class="pdock-sub" id="pdockSub"></div>' +
        '</div>' +
        '<span class="pdock-eq" aria-hidden="true"><i></i><i></i><i></i><i></i></span>' +
        '<button class="pdock-btn pdock-pp" id="pdockPlay" title="Play / pause">' + IC.playFill + '</button>' +
        '<button class="pdock-btn pdock-toggle" id="pdockToggle" title="Expand player">' + IC.chevU + '</button>' +
        '<button class="pdock-btn pdock-x" id="pdockClose" title="Close player">' + IC.x + '</button>' +
      '</div>' +
      '<div class="pdock-embed" id="pdockEmbed"></div>';
    $("#pdockClose").onclick = function (e) { e.stopPropagation(); player.hide(); };
    $("#pdockToggle").onclick = function (e) { e.stopPropagation(); player.expanded ? closeSheet() : player.reopen(); };
    $("#pdockPlay").onclick = function (e) { e.stopPropagation(); player.togglePreview(); };
    var expandIfMini = function () { if (!player.expanded) player.reopen(); };
    $("#pdockArt").onclick = expandIfMini;
    $("#pdockInfo").onclick = expandIfMini;
    // Heuristic for cross-origin embeds: a click that lands inside the iframe
    // steals focus from the parent window → treat as "user engaged the player".
    window.addEventListener("blur", function () {
      setTimeout(function () {
        var emb = $("#pdockEmbed");
        if (emb && document.activeElement && emb.contains(document.activeElement)) {
          player.engaged = true; player.setPlaying(true);
        }
      }, 0);
    });
  }

  
  /* ── persistent player dock ────────────────── */
  var player = {
    cur: null,
    audio: null,
    engaged: false,
    playing: false,
    expanded: false,
    openSheetId: null,

    els: function () {
      return {
        dock: $("#playerDock"), bar: $("#pdockBar"), art: $("#pdockArt"),
        title: $("#pdockTitle"), sub: $("#pdockSub"), embed: $("#pdockEmbed"),
        pp: $("#pdockPlay"), toggle: $("#pdockToggle"),
      };
    },

    showEmbed: function (rel, embedHTML) {
      var e = this.els(); if (!e.dock) return;
      var same = this.cur && this.cur.kind === "embed" && this.cur.id === rel.id && e.embed.querySelector("iframe");
      this._stopAudio();
      this.cur = {
        id: rel.id, kind: "embed",
        artist: rel.artistName || rel.artist_name || "",
        title: rel.title || "",
        cover: rel.coverUrl || rel.cover_url || null,
        track: "",
      };
      if (!same) {
        this.engaged = false; this.playing = false;
        this._clearRows();
        e.embed.innerHTML = embedHTML;
      }
      this.renderMeta();
      this.setPlaying(this.playing);
      this.show();
      this.setExpanded(true);
    },

    playPreview: function (rel, trackName, url) {
      var e = this.els(); if (!e.dock || !url) return;
      this._stopAudio();
      this._clearRows();
      e.embed.innerHTML = "";
      this.cur = {
        id: rel.id, kind: "preview",
        artist: rel.artistName || rel.artist_name || "",
        title: rel.title || "",
        cover: rel.coverUrl || rel.cover_url || null,
        track: trackName || "",
      };
      this.engaged = true;
      var self = this;
      this.audio = new Audio(url);
      this.audio.onended = function () { self.setPlaying(false); self._clearRows(); };
      this.audio.play().catch(function () {});
      this.renderMeta();
      this.setPlaying(true);
      this.show();
      this.setExpanded(this.openSheetId === rel.id);
    },

    togglePreview: function () {
      if (!this.audio) return;
      if (this.audio.paused) { this.audio.play().catch(function () {}); this.setPlaying(true); }
      else { this.audio.pause(); this.setPlaying(false); }
    },

    syncOpen: function (id) {
      if (this.cur && this.cur.id === id) { this.show(); this.setExpanded(true); }
    },

    reopen: function () { if (this.cur && BR.openReleaseDetail) BR.openReleaseDetail(this.cur.id); },

    onSheetClose: function () {
      if (this.cur && this.engaged) this.setExpanded(false);
      else this.hide();
    },

    setExpanded: function (on) {
      var e = this.els(); if (!e.dock) return;
      this.expanded = !!(on && this.cur);
      e.dock.classList.toggle("expanded", this.expanded);
      this.updateToggle();
      var body = document.querySelector("#sheet .sheet-body");
      var self = this;
      requestAnimationFrame(function () {
        if (self.expanded && body) body.style.paddingBottom = (e.dock.offsetHeight + 24) + "px";
        else if (body) body.style.paddingBottom = "";
      });
    },

    setPlaying: function (on) {
      var e = this.els(); if (!e.dock) return;
      this.playing = !!on;
      e.dock.classList.toggle("playing", this.playing);
      if (e.pp) e.pp.innerHTML = this.playing ? IC.pause : IC.playFill;
    },

    updateToggle: function () {
      var e = this.els(); if (!e.toggle) return;
      e.toggle.innerHTML = this.expanded ? IC.chevD : IC.chevU;
      e.toggle.title = this.expanded ? "Minimise player" : "Expand player";
    },

    renderMeta: function () {
      var e = this.els(), c = this.cur; if (!e.dock || !c) return;
      e.dock.classList.toggle("kind-embed", c.kind === "embed");
      e.dock.classList.toggle("kind-preview", c.kind === "preview");
      e.dock.classList.toggle("has-embed", c.kind === "embed");
      e.art.innerHTML = c.cover ? '<img src="' + esc(c.cover) + '" alt="" />' : vinylSVG;
      var primary = c.track || c.title || "";
      var secondary = c.track ? (c.artist + (c.title ? " · " + c.title : "")) : c.artist;
      e.title.textContent = primary;
      e.sub.textContent = secondary;
    },

    show: function () {
      var e = this.els(); if (!e.dock) return;
      e.dock.classList.add("show"); e.dock.setAttribute("aria-hidden", "false");
    },

    hide: function () {
      var e = this.els(); if (!e.dock) return;
      this._stopAudio();
      this._clearRows();
      e.embed.innerHTML = "";
      e.dock.classList.remove("show", "expanded", "playing", "has-embed", "kind-embed", "kind-preview");
      e.dock.setAttribute("aria-hidden", "true");
      var body = document.querySelector("#sheet .sheet-body");
      if (body) body.style.paddingBottom = "";
      this.cur = null; this.engaged = false; this.playing = false; this.expanded = false;
    },

    _stopAudio: function () { if (this.audio) { try { this.audio.pause(); } catch (x) {} this.audio = null; } },
    _clearRows: function () { $$(".track-playable.playing").forEach(function (r) { r.classList.remove("playing"); }); },
  };

  function initPlayer() {
    var dock = $("#playerDock"); if (!dock) return;
    dock.innerHTML =
      '<div class="pdock-bar" id="pdockBar">' +
        '<button class="pdock-art" id="pdockArt" title="Expand player"></button>' +
        '<div class="pdock-info" id="pdockInfo">' +
          '<div class="pdock-title" id="pdockTitle"></div>' +
          '<div class="pdock-sub" id="pdockSub"></div>' +
        '</div>' +
        '<span class="pdock-eq" aria-hidden="true"><i></i><i></i><i></i><i></i></span>' +
        '<button class="pdock-btn pdock-pp" id="pdockPlay" title="Play / pause">' + IC.playFill + '</button>' +
        '<button class="pdock-btn pdock-toggle" id="pdockToggle" title="Expand player">' + IC.chevU + '</button>' +
        '<button class="pdock-btn pdock-x" id="pdockClose" title="Close player">' + IC.x + '</button>' +
      '</div>' +
      '<div class="pdock-embed" id="pdockEmbed"></div>';
    $("#pdockClose").onclick = function (e) { e.stopPropagation(); player.hide(); };
    $("#pdockToggle").onclick = function (e) { e.stopPropagation(); player.expanded ? closeSheet() : player.reopen(); };
    $("#pdockPlay").onclick = function (e) { e.stopPropagation(); player.togglePreview(); };
    var expandIfMini = function () { if (!player.expanded) player.reopen(); };
    $("#pdockArt").onclick = expandIfMini;
    $("#pdockInfo").onclick = expandIfMini;
    window.addEventListener("blur", function () {
      setTimeout(function () {
        var emb = $("#pdockEmbed");
        if (emb && document.activeElement && emb.contains(document.activeElement)) {
          player.engaged = true; player.setPlaying(true);
        }
      }, 0);
    });
  }

  /* ── count-up numbers ──────────────────────── */
  function countUp(node, target, opts) {
    opts = opts || {}; const dur = opts.dur || 800; const t0 = performance.now();
    const pre = opts.pre || "", suf = opts.suf || "";
    if (prefersReduced()) { node.textContent = pre + target + suf; return; }
    function step(t) {
      const p = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - p, 3);
      node.textContent = pre + Math.round(e * target) + suf;
      if (p < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }
  const prefersReduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ── keyboard ──────────────────────────────── */
  function bindKeys() {
    document.addEventListener("keydown", (e) => {
      const tag = (e.target.tagName || "").toLowerCase();
      const typing = tag === "input" || tag === "textarea";
      if (e.key === "Escape") { closeSheet(); return; }
      if (typing) return;
      if (e.key === "/") { const s = $("#view .search input"); if (s) { e.preventDefault(); s.focus(); } }
      if (e.key === "g") { railPinToggle(); }
      // page-level hooks (e.g. j/k in releases)
      if (pages[state.route] && pages[state.route].onKey) pages[state.route].onKey(e);
    });
  }
  function railPinToggle() { $("#rail").classList.toggle("pinned"); }

  /* ── accent (Tweak) ────────────────────────── */
  function setAccent(v) {
    state.accent = v;
    if (v === "rose") document.documentElement.setAttribute("data-accent", "rose");
    else document.documentElement.removeAttribute("data-accent");
    persist();
  }

  /* ── enter the app ─────────────────────────── */
  function enterApp() {
    $("#authScreen").classList.add("hidden");
    $("#onbScreen").classList.add("hidden");
    $("#appStage").classList.remove("hidden");
    renderRail();
    goTo("releases");
  }

  function boot() {
    setAccent(state.accent);
    bindKeys();
    initPlayer();
    initPlayer();
    // Check for existing session — skip auth if logged in
    if (window.API) {
      window.API.me().then(function(res) {
        if (res.ok && res.data.user) {
          state.user = res.data.user;
          enterApp();
        } else {
          BR.showAuth();
        }
        initTweaks();
      }).catch(function() {
        BR.showAuth();
        initTweaks();
      });
    } else {
      BR.showAuth();
      initTweaks();
    }
  }

  /* ── tweaks (self-contained, host-aware) ──── */
  function initTweaks() {
    let on = false, panel = null;
    window.addEventListener("message", (e) => {
      const d = e.data || {};
      if (d.type === "omelette:tweaks-visibility") { on = !!d.visible; render(); }
    });
    // also allow ?tweaks=1
    if (new URLSearchParams(location.search).get("tweaks")) { on = true; }
    function render() {
      if (panel) { panel.remove(); panel = null; }
      if (!on) return;
      panel = document.createElement("div");
      panel.id = "brTweaks";
      panel.style.cssText = "position:fixed;right:16px;top:16px;z-index:300;width:230px;background:var(--surface-3);border:1px solid var(--line-2);border-radius:12px;padding:14px;box-shadow:0 20px 50px rgba(0,0,0,.55);font-family:var(--ui)";
      panel.innerHTML = `
        <div style="font-size:12px;font-weight:600;margin-bottom:10px;letter-spacing:-0.01em">Tweaks</div>
        <div style="font-size:10.5px;color:var(--text-3);font-family:var(--mono);letter-spacing:.08em;text-transform:uppercase;margin-bottom:6px">Accent</div>
        <div style="display:flex;gap:6px;margin-bottom:14px" id="twAccent">
          <button data-a="indigo" style="flex:1">Indigo</button>
          <button data-a="rose" style="flex:1">Rose</button>
        </div>
        <div style="font-size:10.5px;color:var(--text-3);font-family:var(--mono);letter-spacing:.08em;text-transform:uppercase;margin-bottom:6px">Density</div>
        <div style="display:flex;gap:6px;margin-bottom:14px" id="twDensity">
          <button data-d="comfortable" style="flex:1">Comfy</button>
          <button data-d="compact" style="flex:1">Compact</button>
        </div>
        <div style="font-size:10.5px;color:var(--text-3);font-family:var(--mono);letter-spacing:.08em;text-transform:uppercase;margin-bottom:6px">Replay</div>
        <div style="display:flex;flex-direction:column;gap:6px" id="twReplay">
          <button data-r="auth">Sign-in screen</button>
          <button data-r="onb">Onboarding</button>
          <button data-r="empty">Releases empty state</button>
        </div>`;
      document.body.appendChild(panel);
      $$("#brTweaks button").forEach(b => b.style.cssText = "height:30px;border-radius:6px;border:1px solid var(--line-2);background:var(--surface);color:var(--text-2);font-family:var(--ui);font-size:12px;cursor:pointer");
      $$("#twAccent button").forEach(b => { if (b.dataset.a === state.accent) markActive(b); b.onclick = () => { setAccent(b.dataset.a); $$("#twAccent button").forEach(x => unmark(x)); markActive(b); }; });
      $$("#twDensity button").forEach(b => { const cur = document.documentElement.getAttribute("data-density") || "comfortable"; if (b.dataset.d === cur) markActive(b); b.onclick = () => { document.documentElement.setAttribute("data-density", b.dataset.d); $$("#twDensity button").forEach(x => unmark(x)); markActive(b); }; });
      $("#twReplay").querySelectorAll("button").forEach(b => b.onclick = () => {
        if (b.dataset.r === "auth") BR.showAuth();
        else if (b.dataset.r === "onb") BR.showOnboarding();
        else { state.relView = "empty"; enterApp(); goTo("releases"); }
      });
    }
    function markActive(b) { b.style.background = "var(--accent)"; b.style.color = "#fff"; b.style.borderColor = "transparent"; }
    function unmark(b) { b.style.background = "var(--surface)"; b.style.color = "var(--text-2)"; b.style.borderColor = "var(--line-2)"; }
  }

  return {
    state, pages, NAV, boot, goTo, toast, openSheet, closeSheet, countUp, enterApp,
    persist, persistSettings, setAccent, prefersReduced, esc, $, $$, IC, DATA, vinylSVG, ravenMark, renderRail, player, goToArtist, player,
  };
})();
