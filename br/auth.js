/* BandRaven — auth screen + onboarding wizard */
(function () {
  const BR = window.BR, IC = BR.IC, $ = BR.$, $$ = BR.$$;

  /* ══ AUTH ════════════════════════════════════ */
  BR.showAuth = function () {
    BR.closeSheet();
    $("#appStage").classList.add("hidden");
    $("#onbScreen").classList.add("hidden");
    const a = $("#authScreen");
    a.classList.remove("hidden");
    let mode = "login";
    function draw() {
      a.innerHTML = `
        <div class="auth-inner">
          <div class="auth-logo">
            <div class="auth-mark">${BR.vinylSVG}</div>
            <div class="auth-word"><b>band</b><i>Raven</i></div>
            <div class="auth-tag">Every release, matched and <span class="serif" style="color:var(--accent)">on rotation.</span></div>
          </div>
          <div class="auth-card" id="authCard">
            <div class="auth-tabs">
              <button class="auth-tab ${mode === "login" ? "active" : ""}" data-m="login">Sign in</button>
              <button class="auth-tab ${mode === "register" ? "active" : ""}" data-m="register">Create account</button>
            </div>
            <form id="authForm" novalidate>
              <div class="field"><input type="email" id="afEmail" placeholder=" " autocomplete="email" /><label for="afEmail">Email</label></div>
              <div class="field"><input type="password" id="afPass" placeholder=" " autocomplete="current-password" /><label for="afPass">Password</label></div>
              ${mode === "register" ? `<div class="field"><input type="password" id="afConfirm" placeholder=" " /><label for="afConfirm">Confirm password</label></div><div class="field"><input type="text" id="afInvite" placeholder=" " autocomplete="off" /><label for="afInvite">Invite code</label></div>` : ""}
              <div class="auth-err" id="authErr"></div>
              <button type="submit" class="btn btn-primary btn-lg shimmer" style="width:100%">${mode === "login" ? "Sign in" : "Create account"}</button>
            </form>
            <div class="auth-foot">
              ${mode === "login"
          ? `New to BandRaven? <button class="link" data-m="register" style="color:var(--accent)">Create an account</button>`
          : `Already have one? <button class="link" data-m="login" style="color:var(--accent)">Sign in</button>`}
            </div>
          </div>
          <div style="text-align:center;margin-top:20px">
            <button class="link" id="authDemo">Explore the demo ${IC.arrow}</button>
          </div>
        </div>`;
      $$("#authScreen [data-m]").forEach(b => b.onclick = () => { mode = b.dataset.m; draw(); });
      $("#authDemo").innerHTML = `Explore the demo <span style="display:inline-flex;width:13px;height:13px;vertical-align:-2px">${IC.arrow}</span>`;
      $("#authDemo").onclick = () => BR.enterApp();
      $("#authForm").onsubmit = submit;
    }
    function submit(e) {
      e.preventDefault();
      const email = $("#afEmail").value.trim(), pass = $("#afPass").value;
      const fEmail = $("#afEmail").closest(".field"), fPass = $("#afPass").closest(".field");
      [fEmail, fPass].forEach(f => f.classList.remove("error"));
      const err = $("#authErr");
      const btn = document.querySelector("#authSubmit");
      if (!email.includes("@") || pass.length < 4) {
        [fEmail, fPass].forEach(f => { f.classList.add("error", "flash"); setTimeout(() => f.classList.remove("flash"), 240); });
        err.textContent = "Wrong email or password"; err.classList.add("show");
        const card = $("#authCard"); card.classList.add("shake"); setTimeout(() => card.classList.remove("shake"), 440);
        return;
      }
      err.classList.remove("show");
      if (btn) { btn.disabled = true; btn.textContent = "\u2026"; }

      if (mode === "register") {
        var username = email.split("@")[0].replace(/[^a-z0-9]/gi, "").slice(0, 20).toLowerCase() || "user";
        var inviteEl = document.querySelector("#afInvite");
        var inviteCode = inviteEl ? inviteEl.value.trim() : "";
        window.API.register(email, username, pass, email.split("@")[0], inviteCode).then(function(res) {
          if (res.ok) { BR.state.user = res.data.user; BR.toast("Welcome", "", "ok"); BR.enterApp(); }
          else { showErr(err, res.data.error); }
          if (btn) { btn.disabled = false; btn.textContent = "Create account"; }
        }).catch(function() { showErr(err, "Connection error"); if (btn) { btn.disabled = false; btn.textContent = "Create account"; } });
      } else {
        window.API.login(email, pass).then(function(res) {
          if (res.ok) { BR.state.user = res.data.user; BR.toast("Signed in", "", "ok"); BR.enterApp(); }
          else { showErr(err, res.data.error); }
          if (btn) { btn.disabled = false; btn.textContent = "Sign in"; }
        }).catch(function() { showErr(err, "Connection error"); if (btn) { btn.disabled = false; btn.textContent = "Sign in"; } });
      }
    }
    function showErr(el, msg) {
      el.textContent = (msg || "Login failed").replace(/_/g, " ");
      el.classList.add("show");
      $("#authCard").classList.add("shake"); setTimeout(function() { $("#authCard").classList.remove("shake"); }, 440);
    }
    draw();
  };

  /* ══ ONBOARDING ══════════════════════════════ */
  BR.showOnboarding = function () {
    $("#authScreen").classList.add("hidden");
    $("#appStage").classList.add("hidden");
    const o = $("#onbScreen");
    o.classList.remove("hidden");
    const STEPS = ["Connect", "Follow", "Cadence", "Ready"];
    let step = 0;
    const data = { service: null, seeds: new Set(), cadence: "daily" };

    o.innerHTML = `
      <div class="onb-spine">
        <div class="auth-word"><b>band</b><i>Raven</i></div>
        <div class="spine-steps" id="spineSteps">
          <div class="spine-line"></div><div class="spine-fill" id="spineFill"></div>
          ${STEPS.map((s, i) => `<div class="spine-step ${i === 0 ? "active" : ""}" data-i="${i}">
            <div class="spine-dot">${IC.check}</div><div class="spine-label">${s}</div></div>`).join("")}
        </div>
        <div style="margin-top:auto"><button class="link" id="onbSkipAll">Skip setup ${arrowSpan()}</button></div>
      </div>
      <div class="onb-main"><div class="onb-stage" id="onbStage"></div></div>`;

    const stage = $("#onbStage");
    function arrowSpan() { return `<span style="display:inline-flex;width:13px;height:13px;vertical-align:-2px">${IC.arrow}</span>`; }
    function complete() {
      if (step === 0) return !!data.service;
      if (step === 1) return data.seeds.size > 0;
      return true;
    }
    function spine() {
      $$("#spineSteps .spine-step").forEach((el, i) => {
        el.classList.toggle("active", i === step);
        el.classList.toggle("done", i < step);
      });
      $("#spineFill").style.height = (step / (STEPS.length - 1) * 100) + "%";
    }
    const stepHTML = [
      () => `<div class="onb-step" data-s="0">
        <p class="eyebrow" style="margin-bottom:12px">Step 1 — Connect</p>
        <h2 class="onb-q">Where do you <i>listen?</i></h2>
        <p class="onb-sub">Connect a streaming service so we can match every Bandcamp release to your library.</p>
        <div class="svc-grid">
          ${svc("apple", "Apple Music", "Recommended", IC.apple)}
          ${svc("spotify", "Spotify", "Match & playlist", IC.spotify)}
          ${svc("bandcamp", "Bandcamp", "Purchase history", IC.bandcamp)}
          ${svc("discogs", "Discogs", "Collection sync", IC.discogs)}
        </div>
        <div class="onb-foot">
          <button class="btn btn-primary btn-lg" id="onbNext" disabled>Continue ${arrowSpan()}</button>
          <button class="link onb-skip" data-skip>I'll connect later</button>
        </div></div>`,
      () => `<div class="onb-step" data-s="1">
        <p class="eyebrow" style="margin-bottom:12px">Step 2 — Follow</p>
        <h2 class="onb-q">Who's on <i>rotation?</i></h2>
        <p class="onb-sub">Pick a few artists and labels to seed your radar. You can add more any time.</p>
        <div class="seed-chips">
          ${["Blackwater", "Nocturne Index", "Mute Cartel", "Vael", "Subtext Lab", "Kessler", "Halcyon Tapes", "Iridis", "Null Object", "Pylon Drift", "Verdigris", "Sequent"].map(n => `<button class="seed-chip" data-seed="${n}">${n}</button>`).join("")}
        </div>
        <div class="onb-foot">
          <button class="btn btn-primary btn-lg" id="onbNext" disabled>Continue ${arrowSpan()}</button>
          <button class="link onb-skip" data-skip>Skip — I'll add later</button>
        </div></div>`,
      () => `<div class="onb-step" data-s="2">
        <p class="eyebrow" style="margin-bottom:12px">Step 3 — Cadence</p>
        <h2 class="onb-q">How often should we <i>check?</i></h2>
        <p class="onb-sub">We scan your inbox for Bandcamp release notifications and surface what's new.</p>
        <div style="display:flex;flex-direction:column;gap:10px">
          ${cad("realtime", "Real-time", "The moment an email lands")}
          ${cad("daily", "Daily digest", "One sweep every morning")}
          ${cad("weekly", "Weekly", "Sunday round-up")}
        </div>
        <div class="onb-foot">
          <button class="btn btn-primary btn-lg" id="onbNext">Continue ${arrowSpan()}</button>
        </div></div>`,
      () => `<div class="onb-step" data-s="3" style="text-align:center">
        <div style="width:84px;height:84px;margin:0 auto 24px">${BR.vinylSVG}</div>
        <h2 class="onb-q" style="text-align:center">You're <i>set.</i></h2>
        <p class="onb-sub" style="text-align:center">${data.seeds.size || 6} artists on your radar${data.service ? `, matched via ${cap(data.service)}` : ""}. Let's find what dropped.</p>
        <div class="onb-foot" style="justify-content:center">
          <button class="btn btn-primary btn-lg shimmer" id="onbFinish">Open BandRaven ${arrowSpan()}</button>
        </div></div>`,
    ];
    function svc(id, name, sub, ico) {
      return `<div class="svc" data-svc="${id}">
        <div class="svc-ico" style="background:var(--surface-3);color:var(--text)">${ico}</div>
        <div><div class="svc-name">${name}</div><div class="svc-sub">${sub}</div></div>
        <span class="svc-check">${IC.check}</span></div>`;
    }
    function cad(id, t, d) {
      return `<div class="svc" data-cad="${id}">
        <div><div class="svc-name">${t}</div><div class="svc-sub">${d}</div></div>
        <span class="svc-check">${IC.check}</span></div>`;
    }
    function cap(s) { return s[0].toUpperCase() + s.slice(1); }

    function render(dir) {
      stage.innerHTML = stepHTML[step]();
      const stepEl = stage.querySelector(".onb-step");
      // wire
      stage.querySelectorAll("[data-svc]").forEach(el => el.onclick = () => {
        stage.querySelectorAll("[data-svc]").forEach(x => x.classList.remove("sel"));
        el.classList.add("sel"); data.service = el.dataset.svc; refreshNext();
      });
      stage.querySelectorAll("[data-seed]").forEach(el => el.onclick = () => {
        el.classList.toggle("sel"); el.classList.contains("sel") ? data.seeds.add(el.dataset.seed) : data.seeds.delete(el.dataset.seed); refreshNext();
      });
      stage.querySelectorAll("[data-cad]").forEach(el => {
        if (el.dataset.cad === data.cadence) el.classList.add("sel");
        el.onclick = () => { stage.querySelectorAll("[data-cad]").forEach(x => x.classList.remove("sel")); el.classList.add("sel"); data.cadence = el.dataset.cad; };
      });
      const next = stage.querySelector("#onbNext");
      if (next) next.onclick = () => go(1);
      stage.querySelectorAll("[data-skip]").forEach(b => b.onclick = () => go(1));
      const fin = stage.querySelector("#onbFinish");
      if (fin) fin.onclick = () => { BR.toast("You're all set", "Radar is live.", "ok"); BR.enterApp(); };
      refreshNext();
      requestAnimationFrame(() => stepEl.classList.add("in"));
      spine();
    }
    function refreshNext() { const n = stage.querySelector("#onbNext"); if (n) n.disabled = !complete(); }
    function go(delta) {
      const cur = stage.querySelector(".onb-step");
      if (delta > 0 && !complete()) return;
      if (cur) cur.classList.add("out-left");
      step = Math.max(0, Math.min(STEPS.length - 1, step + delta));
      setTimeout(() => render(delta), 160);
    }
    $("#onbSkipAll").innerHTML = `Skip setup ${arrowSpan()}`;
    $("#onbSkipAll").onclick = () => BR.enterApp();
    render(1);
  };
})();
