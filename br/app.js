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
    var np = state.nowPlaying;
    if (np && np.id) {
      var thumbHTML = np.coverUrl
        ? '<img src="' + esc(np.coverUrl) + '" alt="" style="width:24px;height:24px;border-radius:3px;object-fit:cover" />'
        : vinylSVG;
      var brand = $("#railBrand");
      if (brand) brand.innerHTML =
        '<span class="rail-mark rail-np-mark" id="railMark">' + thumbHTML + '</span>' +
        '<span class="rail-word rail-np-word" id="railWord" style="opacity:1;transform:none;overflow:hidden;text-overflow:ellipsis">' +
          '<b>' + esc(np.artist || "") + '</b> <i>' + esc(np.title || "") + '</i>' +
        '</span>';
      var mark = $("#railMark");
      if (mark) mark.onclick = function(e) { e.stopPropagation(); if (BR.openReleaseDetail) BR.openReleaseDetail(np.id); };
    } else {
      var brand = $("#railBrand");
      if (brand) brand.innerHTML =
        '<span class="rail-mark" id="railMark"></span>' +
        '<span class="rail-word"><b>band</b><i>Raven</i></span>';
      $("#railMark").innerHTML = vinylSVG;
    }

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
  }
    state.nowPlaying = null;
    renderRail();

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
    persist, persistSettings, setAccent, prefersReduced, esc, $, $$, IC, DATA, vinylSVG, ravenMark, renderRail,
  };
})();
