/* BandRaven — Settings */
(function () {
  const BR = window.BR, IC = BR.IC, state = BR.state, $ = BR.$, $$ = BR.$$, esc = BR.esc;

  const NAV = [
    ["connections", "Connections", IC.link],
    ["security", "Security", IC.shield],
    ["library", "Library", IC.library],
    ["notifications", "Notifications", IC.bell],
    ["billing", "Billing", IC.card],
  ];

  const toggles = state._settings || (state._settings = {
    autosync: true, newonly: true, weekly: false, push: true, email: true, customcss: false, explicit: false,
  });

  var _status = null; // cached server status

  function appleCard(active) {
    if (active) {
      return `<div class="conn-card">
        <div class="conn-logo" style="background:var(--surface-3);color:var(--text)">${IC.apple}</div>
        <div class="conn-meta">
          <div class="conn-name">Apple Music</div>
          <div class="conn-sub">Catalog search &middot; album embeds &middot; 30s previews</div>
        </div>
        <span class="chip ok"><span class="dot"></span>Active</span>
      </div>`;
    }
    return `<div class="conn-card">
      <div class="conn-logo" style="background:var(--surface-3);color:var(--text-4)">${IC.apple}</div>
      <div class="conn-meta">
        <div class="conn-name">Apple Music</div>
        <div class="conn-sub">Add credentials to <span class="mono" style="font-size:11px">.env</span> to enable catalog search and embedded players</div>
      </div>
      <span class="chip"><span class="dot" style="background:var(--text-4)"></span>Not configured</span>
    </div>
    <div style="margin-top:12px;padding:14px 16px;background:var(--surface-2);border:1px solid var(--line);border-radius:var(--r-sm);font-size:12px;color:var(--text-3);line-height:1.7">
      Add to your <span class="mono" style="font-size:11px">.env</span>:<br>
      <span class="mono" style="color:var(--text-2);font-size:11px">APPLE_TEAM_ID=&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;<br>APPLE_KEY_ID=&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;<br>APPLE_PRIVATE_KEY=&nbsp;</span><br>
      Generate a <strong>MusicKit key</strong> in your Apple Developer account under Certificates, IDs &amp; Profiles.
    </div>`;
  }
  function row(key, t, d) {
    return `<div class="set-row"><div class="set-row-meta"><div class="t">${t}</div><div class="d">${d}</div></div>
      <div class="toggle ${toggles[key] ? "on" : ""}" data-toggle="${key}" role="switch" aria-checked="${!!toggles[key]}"></div></div>`;
  }

  const SECTIONS = {
    connections: () => `<div class="set-block"><h3>Services</h3><p class="desc">Configure integrations for richer release data.</p>
      ${appleCard(_status ? _status.appleMusic : null)}
      <div class="set-row" style="margin-top:20px;border-top:1px solid var(--line);padding-top:16px;border-bottom:none">
        <div class="set-row-meta">
          <div class="t">Discogs</div>
          <div class="d">Used automatically via public API &mdash; no account needed. Add a personal token to <span class="mono" style="font-size:11px">.env</span> as <span class="mono" style="font-size:11px">DISCOGS_TOKEN</span> for higher rate limits.</div>
        </div>
        <span class="chip"><span class="dot" style="background:var(--ok)"></span>Auto</span>
      </div>
      <div class="set-row" style="border-bottom:none">
        <div class="set-row-meta">
          <div class="t">Bandcamp</div>
          <div class="d">Searched via public API &mdash; no account required.</div>
        </div>
        <span class="chip"><span class="dot" style="background:var(--ok)"></span>Auto</span>
      </div>
    </div>`,
    security: () => `<div class="set-block"><h3>Security</h3><p class="desc">Keep your radar locked down.</p>
      <div class="set-row"><div class="set-row-meta"><div class="t">Password</div><div class="d">Last changed 3 months ago</div></div><button class="btn btn-sm">Change</button></div>
      <div class="set-row"><div class="set-row-meta"><div class="t">Two-factor auth</div><div class="d">Authenticator app</div></div><span class="chip ok"><span class="dot"></span>On</span></div>
      <div class="set-row"><div class="set-row-meta"><div class="t">Active sessions</div><div class="d">2 devices</div></div><button class="btn btn-sm btn-ghost">Manage</button></div></div>
      <div class="danger"><h3>Danger zone</h3><p class="desc">Irreversible. Type to confirm.</p>
        <div class="set-row" style="border:none;padding-top:6px"><div class="set-row-meta"><div class="t">Wipe library</div><div class="d">Remove all artists, labels &amp; matches</div></div><button class="btn btn-sm btn-danger" data-danger="wipe">Wipe</button></div>
        <div class="danger-confirm" data-confirm="wipe"><input class="input" placeholder="Type DELETE" /><button class="btn btn-sm btn-danger" data-do="wipe">Confirm wipe</button></div>
        <div class="set-row" style="border:none"><div class="set-row-meta"><div class="t">Delete account</div><div class="d">Permanently close BandRaven</div></div><button class="btn btn-sm btn-danger" data-danger="account">Delete account</button></div>
        <div class="danger-confirm" data-confirm="account"><input class="input" placeholder="Type DELETE" /><button class="btn btn-sm btn-danger" data-do="account">Delete forever</button></div>
      </div>`,
    library: () => `<div class="set-block"><h3>Library &amp; sync</h3><p class="desc">How BandRaven scans and matches.</p>
      ${row("autosync", "Auto-sync", "Scan your inbox automatically")}
      ${row("newonly", "New releases only", "Skip back-catalogue emails")}
      ${row("weekly", "Weekly digest", "Sunday round-up email")}
      ${row("explicit", "Hide explicit", "Filter explicit-tagged tracks")}</div>`,
    notifications: () => `<div class="set-block"><h3>Notifications</h3><p class="desc">Only what matters.</p>
      ${row("push", "Push", "New release alerts on this device")}
      ${row("email", "Email", "Digest &amp; receipts")}</div>`,
    billing: () => `<div class="set-block"><h3>Billing</h3><p class="desc">You're on BandRaven Pro.</p>
      <div class="conn-card"><div class="conn-logo" style="background:var(--accent-soft);color:var(--accent)">${IC.card}</div>
        <div class="conn-meta"><div class="conn-name">Pro · $6/mo</div><div class="conn-sub">Renews June 30, 2026 · Visa ···· 4242</div></div>
        <button class="btn btn-sm btn-ghost">Manage</button></div>
      ${row("customcss", "Custom CSS", "Pro — theme the app yourself")}</div>`,
  };

  BR.pages.settings = {
    render() {
      const active = state._setTab || "connections";
      return `<div class="wrap">
        <div class="page-head"><div><p class="eyebrow">Account</p><h1>Settings</h1></div></div>
        <div class="set-layout">
          <nav class="set-nav">${NAV.map(([id, label, ico]) => `<div class="set-nav-item ${id === active ? "active" : ""}" data-tab="${id}">${ico}<span>${label}</span></div>`).join("")}</nav>
          <div id="setContent">${Object.keys(SECTIONS).map(k => `<div class="set-section ${k === active ? "active" : ""}" data-sec="${k}">${SECTIONS[k]()}</div>`).join("")}</div>
        </div>
      </div>`;
    },
    init(node) {
      $$(".set-nav-item", node).forEach(it => it.onclick = () => {
        const id = it.dataset.tab; state._setTab = id;
        $$(".set-nav-item", node).forEach(x => x.classList.toggle("active", x === it));
        $$(".set-section", node).forEach(s => s.classList.toggle("active", s.dataset.sec === id));
      });
      bindToggles(node); bindDanger(node);

      // Load real service status and refresh connections section
      window.API.getStatus().then(function(s) {
        _status = s;
        var sec = node.querySelector('.set-section[data-sec="connections"]');
        if (sec) sec.innerHTML = SECTIONS.connections();
      }).catch(function() {});
    },
  };

  function bindToggles(node) {
    $$(".toggle", node).forEach(t => t.onclick = () => {
      const k = t.dataset.toggle; toggles[k] = !toggles[k];
      t.classList.toggle("on", toggles[k]); t.setAttribute("aria-checked", toggles[k]);
      if (k === "customcss" && toggles[k]) BR.toast("Custom CSS enabled", "Theme away.", "ok");
    });
  }
  function bindDanger(node) {
    $$("[data-danger]", node).forEach(b => b.onclick = () => {
      const c = node.querySelector(`.danger-confirm[data-confirm="${b.dataset.danger}"]`);
      c.classList.toggle("show"); if (c.classList.contains("show")) setTimeout(() => c.querySelector("input").focus(), 60);
    });
    $$("[data-do]", node).forEach(b => b.onclick = () => {
      const c = b.closest(".danger-confirm"), val = c.querySelector("input").value.trim();
      if (val !== "DELETE") { c.querySelector("input").classList.add("error"); BR.toast("Type DELETE to confirm", "", "err"); return; }
      if (b.dataset.do === "wipe") {
        window.API.wipeLibrary().then(function() {
          state.libArtists.length = 0; state.libLabels.length = 0;
          BR.toast("Clean slate.", "Library wiped.", "ok"); BR.renderRail();
        }).catch(function() { BR.toast("Wipe failed", "", "err"); });
      }
      else { BR.toast("Account scheduled for deletion", "You can undo within 30 days.", "ok"); }
      c.classList.remove("show"); c.querySelector("input").value = "";
    });
  }
})();
