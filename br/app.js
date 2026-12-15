/* BandRaven — app core: boot · rail · router · toasts · sheet · keyboard */
window.BR = (function () {
  const IC = window.IC, DATA = window.DATA;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s).replace(/[&<>"']/g, m => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));

  /* ── persistent state ──────────────────────── */
  const demo = window.BRDemo;
  const LS = demo ? "bandraven:demo:ui" : "br_state_v1";
  const saved = (() => { try { return JSON.parse(localStorage.getItem(LS) || "{}"); } catch { return {}; } })();
  const state = {
    route: "releases",
    cart: new Set(saved.cart || []),
    queue: new Set(saved.queue || []),
    dismissed: new Set(saved.dismissed || []),
    // Library + purchase data always come from the API for the signed-in user.
    // Start empty so a brand-new account never flashes mock/demo content.
    libArtists: [],
    libLabels: [],
    selected: new Set(),
    purchase: [],
    accent: saved.accent || "indigo",
    seenNew: !!saved.seenNew,
    onboarded: !!saved.onboarded,
    relTab: "artists",
    relView: "ready", // ready | loading | empty
    liveReleaseCount: 0,
    _settings: saved._settings || null,
  };
  function persist() {
    try { localStorage.setItem(LS, JSON.stringify({
      cart: [...state.cart], queue: [...state.queue], dismissed: [...state.dismissed],
      purchase: state.purchase, accent: state.accent, seenNew: state.seenNew,
      onboarded: state.onboarded,
      _settings: state._settings || null,
    })); } catch { /* Storage may be disabled in a private window. */ }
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
  function isFeatureOwner() {
    return state.user?.canImportBandcampEmail === true;
  }
  function canAccessAdmin() {
    return state.user?.canAccessAdmin === true;
  }
  const BASE_NAV = [
    { id: "releases", label: "Releases", icon: IC.releases, count: () => state.liveReleaseCount || 0 },
    { id: "library", label: "Library", icon: IC.library, count: () => state.libArtists.length + state.libLabels.length },
    { id: "bandcamp-email", label: "Bandcamp", icon: IC.bandcamp || IC.link, count: () => null, ownerOnly: true },
    { id: "purchase", label: "Purchase", icon: IC.purchase, count: () => state.purchase.filter(p => p.lane === "buy").length },
    { id: "apple-sync", label: "Playlists", icon: IC.apple, count: () => null },
    { id: "settings", label: "Settings", icon: IC.settings, count: () => null },
  ];
  function getNavItems() {
    return BASE_NAV.filter(n => demo ? !n.ownerOnly && n.id !== "settings" : !n.ownerOnly || isFeatureOwner());
  }
  function renderRail() {
    var mk = $("#railMark");
    if (mk) mk.innerHTML = vinylSVG;

    $("#railNav").innerHTML = getNavItems().map(n => {
      const c = n.count ? n.count() : null;
      const cls = `rail-item ${state.route === n.id ? "active" : ""}`;
      const labelHtml = `<span class="rail-label">${n.label}</span>`;
      return `<button type="button" class="${cls}" aria-label="${n.label}" data-route="${n.id}">
        ${n.icon}${labelHtml}${c ? `<span class="rail-count">${c}</span>` : ""}</button>`;
    }).join("");
    $$("#railNav .rail-item").forEach(it => it.onclick = () => goTo(it.dataset.route));

    // Update logged-in user display
    var ru = $("#railUser");
    if (ru) {
      var u = state.user || {};
      var name = u.displayName || u.username || "";
      var email = u.email || "";
      var initials = name ? name.split(/\s+/).map(function(w) { return w[0]; }).join("").slice(0, 2).toUpperCase() : "?";
      var avatar = u.avatarUrl || (state._profileAvatar) || null;
      var avEl = ru.querySelector(".rail-avatar");
      var nameEl = ru.querySelector(".rail-user-name");
      var mailEl = ru.querySelector(".rail-user-mail");
      if (avEl) {
        if (avatar) {
          avEl.style.backgroundImage = "url(" + esc(avatar) + ")";
          avEl.style.backgroundSize = "cover";
          avEl.style.backgroundPosition = "center";
          avEl.textContent = "";
        } else {
          avEl.style.backgroundImage = "";
          avEl.textContent = initials;
        }
      }
      if (nameEl) nameEl.textContent = name;
      if (mailEl) mailEl.textContent = email;
      ru.onclick = () => goTo("settings");
    }

    // mobile tabbar
    $("#tabbar").innerHTML = getNavItems().map(n =>
      `<a href="#${n.id}" data-route="${n.id}" class="${state.route === n.id ? "active" : ""}">${n.icon}<span>${n.label}</span></a>`).join("");
    $$("#tabbar a").forEach(a => a.onclick = e => { e.preventDefault(); goTo(a.dataset.route); });
  }

  /* ── router ────────────────────────────────── */
  function goTo(route) {
    if (!pages[route] || (demo && route !== "artist" && !getNavItems().some(n => n.id === route))) return;
    if (demo) {
      const hash = route === "artist" ? "#detail/" + encodeURIComponent(state._artist.id) : "#" + route;
      if (location.hash !== hash) history.pushState({}, "", hash);
    }
    if (route === "bandcamp-email" && !isFeatureOwner()) {
      toast("Unavailable", "Bandcamp email import is not available yet.", "err");
      route = "releases";
    }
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
  function toast(title, msg, kind, action) {
    const t = document.createElement("div");
    t.className = "toast " + (kind || "");
    const ico = kind === "ok" ? IC.check : kind === "err" ? IC.x : IC.info;
    t.innerHTML = `<span class="toast-ico">${ico}</span><div class="toast-body">
      <div class="toast-title">${esc(title)}</div>${msg ? `<div class="toast-msg">${esc(msg)}</div>` : ""}${action && action.label ? `<button class="toast-action" type="button">${esc(action.label)}</button>` : ""}</div>
      <span class="toast-prog"></span>`;
    $("#toasts").appendChild(t);
    const ttl = action && action.label ? 7000 : 3000;
    t.style.setProperty("--toast-duration", ttl + "ms");
    let to = setTimeout(dismiss, ttl);
    function dismiss() { clearTimeout(to); t.classList.add("out"); setTimeout(() => t.remove(), 220); }
    const actionBtn = t.querySelector(".toast-action");
    if (actionBtn) actionBtn.onclick = function(e) {
      e.stopPropagation();
      dismiss();
      if (action && typeof action.onClick === "function") action.onClick();
    };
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
    // Re-show mini player dock that was visually hidden while the sheet was open.
    var pd = document.getElementById("playerDock");
    if (pd) pd.classList.remove("sheet-hidden");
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
      this.startAudio();
      this.renderMeta();
      this.setPlaying(true);
      this.show();
      this.setExpanded(false);
    },

    startAudio: function () {
      const current = this.audio;
      current.play().catch(error => {
        if (this.audio !== current || error.name === "AbortError") return;
        this.setPlaying(false);
        this._clearRows();
        toast("Preview unavailable", "Try another track or check your connection.", "err");
      });
    },
    togglePreview: function () {
      if (!this.audio) return;
      // A failed media element can still report paused=false. Reload it on retry.
      if (this.audio.error) this.audio.load();
      if (this.audio.paused) { this.startAudio(); this.setPlaying(true); }
      else { this.audio.pause(); this.setPlaying(false); }
    },

    syncOpen: function (id) {
      if (this.cur && this.cur.id === id) { this.show(); this.setExpanded(this.cur.kind === "embed"); }
    },

    reopen: function () { if (this.cur && BR.openReleaseDetail) BR.openReleaseDetail(this.cur.id); },

    onSheetClose: function () {
      // Keep mini-bar visible when engaged, but don't try to expand (player is inline in sheet)
      if (this.cur && this.engaged) this.setExpanded(false);
      else this.hide();
      // Always hide dock expanded state since player is inline in sheet
      this.setExpanded(false);
    },

    setExpanded: function (on) {
      var e = this.els(); if (!e.dock) return;
      this.expanded = !!(on && this.cur);
      e.dock.classList.toggle("expanded", this.expanded);
      // Reserve space in the open release sheet so its (short, tracklist-free) content
      // clears the bottom-pinned dock player. See .dock-expanded .sheet-footer in CSS.
      document.body.classList.toggle("dock-expanded", this.expanded);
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
      e.dock.classList.remove("sheet-hidden");
      e.dock.classList.add("show"); e.dock.setAttribute("aria-hidden", "false");
    },

    hide: function () {
      var e = this.els(); if (!e.dock) return;
      this._stopAudio();
      this._clearRows();
      e.embed.innerHTML = "";
      e.dock.classList.remove("show", "expanded", "playing", "has-embed", "kind-embed", "kind-preview");
      document.body.classList.remove("dock-expanded");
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
  var SHORTCUTS = [
    { keys: ["/"], desc: "Focus search" },
    { keys: ["j"], desc: "Next release" },
    { keys: ["k"], desc: "Previous release" },
    { keys: ["Space"], desc: "Open focused release" },
    { keys: ["b"], desc: "Add focused release to buy list" },
    { keys: ["p"], desc: "Add focused release to playlist queue" },
    { keys: ["g", "r"], desc: "Go to Releases" },
    { keys: ["g", "l"], desc: "Go to Library" },
    { keys: ["g", "p"], desc: "Go to Purchase" },
    { keys: ["g", "s"], desc: "Go to Settings" },
    { keys: ["\\"], desc: "Pin / unpin the sidebar" },
    { keys: ["?"], desc: "Show keyboard shortcuts" },
    { keys: ["Esc"], desc: "Close sheet or dialog" },
  ];

  function kbFocus(dir) {
    var cards = $$(".rel-card");
    if (!cards.length) return;
    // Derive the current position from the actually-focused card, not a stored
    // index — the grid re-renders on filter/sort/search and would otherwise
    // leave the index pointing at an arbitrary card.
    var cur = -1;
    for (var i = 0; i < cards.length; i++) {
      if (cards[i].classList.contains("rel-card--focused")) { cur = i; break; }
    }
    cards.forEach(function(c) { c.classList.remove("rel-card--focused"); });
    var next = cur === -1 ? (dir > 0 ? 0 : cards.length - 1) : (cur + dir + cards.length) % cards.length;
    var card = cards[next];
    card.classList.add("rel-card--focused");
    card.scrollIntoView({ block: "nearest" });
  }

  function kbModalOpen() { var m = $("#kbShortcutsModal"); return m && !m.hidden; }
  function openKbModal() {
    var m = $("#kbShortcutsModal"); if (!m) return;
    var body = m.querySelector(".kb-modal-body");
    if (body) body.innerHTML = SHORTCUTS.filter(s => !demo || s.desc !== "Go to Settings").map(function(s) {
      var keys = s.keys.map(function(k) { return '<kbd class="kb-key">' + esc(k) + '</kbd>'; }).join(s.keys.length > 1 ? ' <span class="kb-then">then</span> ' : '');
      return '<div class="kb-row-keys">' + keys + '</div><div class="kb-desc">' + esc(s.desc) + '</div>';
    }).join("");
    m.hidden = false;
  }
  function closeKbModal() { var m = $("#kbShortcutsModal"); if (m) m.hidden = true; }

  var _gPrefix = false, _gTimer = null;
  function bindKeys() {
    document.addEventListener("keydown", (e) => {
      const tag = (e.target.tagName || "").toLowerCase();
      const typing = tag === "input" || tag === "textarea" || tag === "select" || e.target.isContentEditable;
      if (e.key === "Escape") {
        if (kbModalOpen()) { closeKbModal(); return; }
        closeSheet();
        return;
      }
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;

      // gmail-style "g then x" navigation sequences.
      if (_gPrefix) {
        _gPrefix = false; clearTimeout(_gTimer);
        var nav = { r: "releases", l: "library", p: "purchase", s: "settings" };
        if (nav[e.key]) { e.preventDefault(); goTo(nav[e.key]); return; }
      }
      if (e.key === "g") { _gPrefix = true; _gTimer = setTimeout(function() { _gPrefix = false; }, 600); return; }

      if (e.key === "/") { const s = $("#view .search input"); if (s) { e.preventDefault(); s.focus(); } return; }
      if (e.key === "?") { e.preventDefault(); openKbModal(); return; }
      if (e.key === "\\") { railPinToggle(); return; }
      if (e.key === "j") { e.preventDefault(); kbFocus(1); return; }
      if (e.key === "k") { e.preventDefault(); kbFocus(-1); return; }
      if (e.key === " " || e.key === "b" || e.key === "p") {
        var card = $(".rel-card--focused");
        if (card) {
          if (e.key === " ") { e.preventDefault(); card.click(); return; }
          if (e.key === "b") { var bb = card.querySelector(".rel-buy"); if (bb) { e.preventDefault(); bb.click(); return; } }
          if (e.key === "p") { var pq = card.querySelector(".rel-queue"); if (pq) { e.preventDefault(); pq.click(); return; } }
        }
      }
      // page-level hooks
      if (pages[state.route] && pages[state.route].onKey) pages[state.route].onKey(e);
    });

    // Modal close affordances (backdrop + ✕).
    var modal = $("#kbShortcutsModal");
    if (modal) {
      modal.addEventListener("click", function(e) {
        if (e.target === modal || e.target.closest(".kb-modal-close")) closeKbModal();
      });
    }
    var helpBtn = $("#kbHelpBtn");
    if (helpBtn) helpBtn.onclick = openKbModal;
  }
  function railPinToggle() { $("#rail").classList.toggle("pinned"); }

  /* ── accent (Tweak) ────────────────────────── */
  var ACCENTS = ["indigo", "rose", "teal", "amber"];
  function setAccent(v) {
    if (ACCENTS.indexOf(v) === -1) v = "indigo";
    state.accent = v;
    // Indigo is the :root default (no attribute); every other accent is a
    // [data-accent="…"] block in core.css.
    if (v === "indigo") document.documentElement.removeAttribute("data-accent");
    else document.documentElement.setAttribute("data-accent", v);
    persist();
  }

  /* ── enter the app ─────────────────────────── */
  function enterApp() {
    $("#authScreen").classList.add("hidden");
    $("#onbScreen").classList.add("hidden");
    $("#appStage").classList.remove("hidden");
    renderRail();
    loadPurchaseList();
    loadLibraryCounts();
    if (demo) {
      const bar = $("#demoBar");
      bar.hidden = false;
      document.body.classList.add("demo-mode");
      const storageNote = () => {
        if (!demo.storageAvailable) $("#demoStorage").textContent = "Temporary · Changes won’t be saved";
      };
      storageNote();
      document.addEventListener("click", () => setTimeout(storageNote, 0));
      $("#demoReset").onclick = () => {
        if (!confirm("Reset your demo library, playlist and purchase list?")) return;
        demo.reset();
        try {
          [LS, "br_rel_sort", "br_rel_types", "br_rel_srcs", "br_rel_preview"].forEach(k => localStorage.removeItem(k === LS ? k : "bandraven:demo:" + k));
        } catch { /* The in-memory demo resets on reload. */ }
        history.replaceState({}, "", "/app.html?demo=1");
        location.reload();
      };
      const restore = () => {
        const detail = location.hash.startsWith("#detail/");
        if (detail) {
          const matches = item => "#detail/" + encodeURIComponent(item.id) === location.hash;
          const artist = demo.catalogue.artists.find(matches);
          const label = demo.catalogue.labels.find(matches);
          if (artist || label) {
            state._artist = artist || { ...label, libraryKind: "label" };
            state._artistId = state._artist.id;
            return goTo("artist");
          }
        }
        const route = getNavItems().find(n => "#" + n.id === location.hash)?.id || (detail ? "library" : "releases");
        if (location.hash !== "#" + route) history.replaceState({}, "", "#" + route);
        goTo(route);
      };
      window.addEventListener("popstate", restore);
      restore();
      return;
    }
    maybeAutoSync();
    goTo("releases");
    // Older login responses may only have a partial user. Use the authenticated
    // session projection, not the email or a legacy isAdmin field, to fill gaps.
    const user = state.user;
    if (user && (typeof user.canAccessAdmin !== "boolean" || typeof user.canImportBandcampEmail !== "boolean")) {
      window.API.me().then(function(res) {
        const session = res.ok && res.data.user;
        if (state.user !== user || !session || (user.id && user.id !== session.id)) return;
        state.user = session;
        renderRail();
        if (state.route === "settings") goTo("settings");
        maybeAutoSyncBandcampEmail();
        maybeOpenAdminRedirect();
      }).catch(function() {});
    }
    maybeOpenAdminRedirect();
  }

  function maybeOpenAdminRedirect() {
    const params = new URLSearchParams(location.search);
    if (params.get("admin") !== "1" || !canAccessAdmin()) return;
    history.replaceState({}, "", "/app.html");
    goTo("admin");
  }

  // When enabled, scan for new releases on app
  // entry, throttled to at most once every 12 hours so we don't hammer the
  // upstream music APIs on every page load.
  function maybeAutoSync() {
    if (!window.API || !window.API.startReleaseSync || !state.user) return;
    maybeAutoSyncBandcampEmail();
    Promise.all([window.API.getBilling(), window.API.getPreferences()]).then(function([billing, prefs]) {
      if (!billing?.plan?.autoSync) return;
      if (prefs && prefs.autosync === false) return; // user turned it off
      var KEY = "br_autosync_at";
      var last = parseInt(localStorage.getItem(KEY) || "0", 10) || 0;
      var now = Date.now();
      if (now - last < 12 * 3600 * 1000) return;
      localStorage.setItem(KEY, String(now));
      window.API.startReleaseSync().catch(function() {});
    }).catch(function() {});
  }

  function maybeAutoSyncBandcampEmail() {
    if (!isFeatureOwner() || !window.API.getBandcampEmailImport || !window.API.syncBandcampEmail) return;
    window.API.getBandcampEmailImport().then(function(status) {
      if (!status || !status.connected || !status.autoSync) return;
      var KEY = "br_bandcamp_email_autosync_at";
      var last = parseInt(localStorage.getItem(KEY) || "0", 10) || 0;
      var now = Date.now();
      if (now - last < 12 * 3600 * 1000) return;
      localStorage.setItem(KEY, String(now));
      window.API.syncBandcampEmail({ maxMessages: 50, sinceDays: 30 }).then(function(res) {
        if (res && res.ok && res.addedArtists && window.API.getArtists) {
          window.API.getArtists().then(function(a) {
            if (Array.isArray(a.artists)) {
              state.libArtists = a.artists;
              renderRail();
            }
          }).catch(function() {});
        }
      }).catch(function() {});
    }).catch(function() {});
  }

  // Preload artist/label lists on entry so the rail counts are correct from the
  // first paint (the Library page re-fetches with full mapping when opened).
  function loadLibraryCounts() {
    if (!window.API || !window.API.getArtists || !state.user) return;
    Promise.all([
      window.API.getArtists().catch(function() { return {}; }),
      window.API.getLabels().catch(function() { return {}; }),
    ]).then(function(res) {
      if (Array.isArray(res[0].artists)) state.libArtists = res[0].artists;
      if (Array.isArray(res[1].labels)) state.libLabels = res[1].labels;
      renderRail();
    }).catch(function() {});
  }

  function loadPurchaseList() {
    if (!window.API || !window.API.getPurchaseItems || !state.user) return Promise.resolve(null);
    return window.API.getPurchaseItems().then(function(res) {
      if (res && res.ok && Array.isArray(res.items)) {
        state.purchase = res.items;
        persist();
        renderRail();
        if (state.route === "purchase") goTo("purchase");
      }
      return res;
    }).catch(function() { return null; });
  }

  function initInstallBanner() {
    var banner = document.getElementById("installBanner");
    if (!banner) return;
    var textEl = banner.querySelector(".install-banner-text");
    var installBtn = document.getElementById("installBtn");
    var dismissBtn = document.getElementById("installDismiss");
    var DISMISS_KEY = "br_install_dismissed";
    var SESSION_KEY = "br_sessions";

    function dismissed() { try { return localStorage.getItem(DISMISS_KEY) === "1"; } catch (e) { return false; } }
    function setDismissed() { try { localStorage.setItem(DISMISS_KEY, "1"); } catch (e) {} }
    function sessionCount() {
      var n = 0;
      try { n = parseInt(localStorage.getItem(SESSION_KEY) || "0", 10) || 0; } catch (e) {}
      return n;
    }
    // Count this page load as a session.
    var count = sessionCount() + 1;
    try { localStorage.setItem(SESSION_KEY, String(count)); } catch (e) {}

    // Already installed (standalone display) or previously dismissed — never show.
    var standalone = (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || window.navigator.standalone === true;
    if (standalone || dismissed()) return;

    function show(text, showInstall) {
      if (textEl) textEl.textContent = text;
      if (installBtn) installBtn.style.display = showInstall ? "" : "none";
      banner.hidden = false;
      banner.classList.add("show");
    }
    function hide() { banner.hidden = true; banner.classList.remove("show"); }
    if (dismissBtn) dismissBtn.onclick = function() { setDismissed(); hide(); };

    // iOS Safari never fires beforeinstallprompt — show a manual hint instead.
    var isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && window.navigator.standalone === false;
    if (isIOS) {
      if (count >= 2) show("To install: tap Share → Add to Home Screen", false);
      return;
    }

    // Chromium: capture the deferred prompt and surface our own banner.
    var deferredPrompt = null;
    window.addEventListener("beforeinstallprompt", function(e) {
      e.preventDefault();
      deferredPrompt = e;
      if (count >= 2 && !dismissed()) show("Add BandRaven to your home screen", true);
    });
    if (installBtn) {
      installBtn.onclick = function() {
        if (!deferredPrompt) return;
        deferredPrompt.prompt();
        deferredPrompt.userChoice.finally(function() { deferredPrompt = null; setDismissed(); hide(); });
      };
    }
    window.addEventListener("appinstalled", function() { setDismissed(); hide(); });
  }

  function boot() {
    setAccent(state.accent);
    bindKeys();
    initPlayer();
    if (!demo) initInstallBanner();
    // Check for existing session — skip auth if logged in
    if (window.API) {
      window.API.me().then(function(res) {
        if (res.ok && res.data.user) {
          state.user = res.data.user;
          enterApp();
          if (demo) return;
          // Handle email verification redirects
          var params = new URLSearchParams(location.search);
          if (params.get("verify") === "ok") {
            history.replaceState({}, "", "/app.html");
            state.user.emailVerified = true;
            BR.toast("Email verified", "Your email address has been confirmed.", "ok");
          } else if (params.get("verify") === "invalid") {
            history.replaceState({}, "", "/app.html");
            BR.toast("Invalid link", "That verification link has already been used or has expired.", "err");
          }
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
        <div style="display:flex;gap:6px;margin-bottom:14px;flex-wrap:wrap" id="twAccent">
          <button data-a="indigo" style="flex:1">Indigo</button>
          <button data-a="rose" style="flex:1">Rose</button>
          <button data-a="teal" style="flex:1">Teal</button>
          <button data-a="amber" style="flex:1">Amber</button>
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
    state, pages, NAV: BASE_NAV, getNavItems: getNavItems, boot, goTo, toast, openSheet, closeSheet, countUp, enterApp,
    persist, persistSettings, setAccent, prefersReduced, esc, $, $$, IC, DATA, vinylSVG, ravenMark, renderRail, player,
    loadPurchaseList: loadPurchaseList,
    isFeatureOwner: isFeatureOwner, canAccessAdmin: canAccessAdmin,
  };
})();