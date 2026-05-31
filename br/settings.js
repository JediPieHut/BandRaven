/* BandRaven — Settings */
(function () {
  const BR = window.BR, IC = BR.IC, state = BR.state, $ = BR.$, $$ = BR.$$, esc = BR.esc;

  const NAV = [
    ["connections", "Connections", IC.link],
    ["security", "Security", IC.shield],
    ["library", "Library", IC.library],
    ["notifications", "Notifications", IC.bell],
    ["billing", "Billing", IC.card],
    ["profile", "Profile", IC.user],
    ["danger", "Danger zone", IC.x],
  ];

  const toggles = state._settings || (state._settings = {
    autosync: true, monthsBack: 3, weekly: false, push: true, email: true,
  });

  var _status = null; // cached server status
  var _sessions = null; // cached sessions list

  function appleCard(active) {
    if (active) {
      return '<div class="conn-card">' +
        '<div class="conn-logo" style="background:var(--surface-3);color:var(--text)">' + IC.apple + '</div>' +
        '<div class="conn-meta">' +
          '<div class="conn-name">Apple Music</div>' +
          '<div class="conn-sub">Catalog search &middot; album embeds &middot; 30s previews</div>' +
        '</div>' +
        '<button class="btn btn-sm btn-ghost" id="appleDisco" style="color:var(--err)">Disconnect</button>' +
      '</div>';
    }
    return '<div class="conn-card">' +
      '<div class="conn-logo" style="background:var(--surface-3);color:var(--text-4)">' + IC.apple + '</div>' +
      '<div class="conn-meta">' +
        '<div class="conn-name">Apple Music</div>' +
        '<div class="conn-sub">Add credentials to <span class="mono" style="font-size:11px">.env</span> to enable catalog search and embedded players</div>' +
      '</div>' +
      '<span class="chip"><span class="dot" style="background:var(--text-4)"></span>Not configured</span>' +
    '</div>' +
    '<div style="margin-top:12px;padding:14px 16px;background:var(--surface-2);border:1px solid var(--line);border-radius:var(--r-sm);font-size:12px;color:var(--text-3);line-height:1.7">' +
      'Add to your <span class="mono" style="font-size:11px">.env</span>:<br>' +
      '<span class="mono" style="color:var(--text-2);font-size:11px">APPLE_TEAM_ID=&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;<br>APPLE_KEY_ID=&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;<br>APPLE_PRIVATE_KEY=&nbsp;</span><br>' +
      'Generate a <strong>MusicKit key</strong> in your Apple Developer account under Certificates, IDs &amp; Profiles.' +
    '</div>';
  }

  function row(key, t, d) {
    return '<div class="set-row"><div class="set-row-meta"><div class="t">' + t + '</div><div class="d">' + d + '</div></div>' +
      '<div class="toggle ' + (toggles[key] ? "on" : "") + '" data-toggle="' + key + '" role="switch" aria-checked="' + (!!toggles[key]) + '"></div></div>';
  }

  function securitySection() {
    var _2fa = state._2fa || {};
    var has2FA = _2fa.enabled;
    return '<div class="set-block"><h3>Security</h3><p class="desc">Keep your radar locked down.</p>' +
      '<div class="set-row"><div class="set-row-meta"><div class="t">Password</div><div class="d">Last changed &mdash;</div></div><button class="btn btn-sm">Change</button></div>' +

      // Two-factor auth
      '<div class="set-row" style="align-items:flex-start"><div class="set-row-meta">' +
        '<div class="t">Two-factor auth</div>' +
        '<div class="d" id="twofaStatus">' + (has2FA ? 'Enabled via authenticator app' : 'Add an extra layer of security') + '</div>' +
        '<div id="twofaSetup" style="margin-top:12px;' + (has2FA ? "" : "display:none") + '">' +
          (_2fa.setupSecret
            ? '<div style="margin-bottom:10px;font-size:12px;color:var(--text-2)">Set up with an authenticator app. Enter the 6-digit code to verify.</div>' +
              '<div style="margin-bottom:8px;font-family:var(--mono);font-size:11px;color:var(--text-3)">Secret: <span id="twofaSecret" style="color:var(--text);user-select:all">' + esc(_2fa.setupSecret) + '</span></div>' +
              '<div style="display:flex;gap:8px;align-items:center">' +
                '<input class="input" id="twofaCode" placeholder="6-digit code" maxlength="6" style="width:120px;text-align:center;font-size:18px;letter-spacing:.5em" />' +
                '<button class="btn btn-sm btn-primary" id="twofaVerify">Verify</button>' +
                '<button class="btn btn-sm btn-ghost" id="twofaCancel">Cancel</button>' +
              '</div>'
            : (has2FA
              ? '<button class="btn btn-sm btn-ghost" id="twofaDisable" style="color:var(--err);margin-top:4px">Disable 2FA</button>'
              : '<button class="btn btn-sm" id="twofaEnable" style="margin-top:4px">Enable 2FA</button>'
            )
          ) +
        '</div>' +
      '</div>' +
      (has2FA ? '<span class="chip ok"><span class="dot"></span>On</span>' : '<span class="chip"><span class="dot" style="background:var(--text-4)"></span>Off</span>') +
      '</div>' +

      // Active sessions
      '<div class="set-row" style="align-items:flex-start;border-bottom:none">' +
        '<div class="set-row-meta"><div class="t">Active sessions</div>' +
        '<div class="d" id="sessionsCount">Loading…</div>' +
        '<div id="sessionsList" style="margin-top:10px">' +
          '<div style="font-size:12px;color:var(--text-4);padding:8px 0">Loading sessions…</div>' +
        '</div></div>' +
        '<button class="btn btn-sm btn-ghost" id="sessionsRefresh">Refresh</button>' +
      '</div>' +
    '</div>';
  }

  function renderSessionRow(s) {
    var isCurrent = s.current;
    var deviceIcon = s.userAgent && s.userAgent.indexOf('Mobile') > -1 ? '<span style="font-size:14px">📱</span>'
      : s.userAgent && s.userAgent.indexOf('Windows') > -1 ? '<span style="font-size:14px">💻</span>'
      : '<span style="font-size:14px">🖥</span>';
    var time = s.createdAt ? ' · ' + new Date(s.createdAt).toLocaleDateString() : '';
    return '<div class="set-session">' +
      deviceIcon +
      '<div style="flex:1;font-size:12px;line-height:1.4">' +
        '<div style="color:var(--text)">' + esc(s.ip || 'Unknown') + (isCurrent ? ' <span style="color:var(--accent);font-size:11px">(current)</span>' : '') + '</div>' +
        '<div style="color:var(--text-4);font-size:11px">' + esc(s.userAgent || 'Unknown browser') + time + '</div>' +
      '</div>' +
      (isCurrent ? '' : '<button class="btn btn-sm btn-ghost sess-revoke" data-sid="' + esc(s.id) + '" style="color:var(--err)">Revoke</button>') +
    '</div>';
  }

  const SECTIONS = {
    connections: function() {
      return '<div class="set-block"><h3>Services</h3><p class="desc">Configure integrations for richer release data.</p>' +
        appleCard(_status ? _status.appleMusic : null) +
      '</div>';
    },
    security: function() { return securitySection(); },
    library: function() {
      var mb = toggles.monthsBack || 3;
      return '<div class="set-block"><h3>Library &amp; sync</h3><p class="desc">How BandRaven scans and matches.</p>' +
        row("autosync", "Auto-sync", "Scan your inbox automatically") +
        '<div class="set-row"><div class="set-row-meta">' +
          '<div class="t">Sync window</div>' +
          '<div class="d">Only find releases from the last</div>' +
        '</div>' +
        '<div style="display:flex;align-items:center;gap:6px">' +
          '<input class="input" id="monthsBack" type="number" min="1" max="12" value="' + mb + '" style="width:56px;text-align:center;padding:0 6px" />' +
          '<span style="font-size:12px;color:var(--text-3)">months</span>' +
          '<button class="btn btn-sm btn-primary" id="applyMonths" style="margin-left:8px">Apply</button>' +
        '</div>' +
        '</div>' +
        row("weekly", "Weekly digest", "Sunday round-up email") +
      '</div>';
    },
    notifications: function() {
      return '<div class="set-block"><h3>Notifications</h3><p class="desc">Only what matters.</p>' +
        row("push", "Push", "New release alerts on this device") +
        row("email", "Email", "Digest &amp; receipts") +
      '</div>';
    },
    billing: function() {
      return '<div class="set-block"><h3>Billing</h3><p class="desc">You\'re on BandRaven Pro.</p>' +
        '<div class="conn-card"><div class="conn-logo" style="background:var(--accent-soft);color:var(--accent)">' + IC.card + '</div>' +
          '<div class="conn-meta"><div class="conn-name">Pro · $6/mo</div><div class="conn-sub">Renews June 30, 2026 · Visa ···· 4242</div></div>' +
          '<button class="btn btn-sm btn-ghost">Manage</button></div>' +
      '</div>';
    },
    profile: function() {
      var prof = state._profile || {};
      var avatar = prof.avatarUrl || state._profileAvatar || "";
      return '<div class="set-block"><h3>Profile</h3><p class="desc">Your public identity.</p>' +
        '<div style="display:flex;align-items:center;gap:16px;margin-bottom:20px">' +
          '<div style="width:64px;height:64px;border-radius:99px;background:var(--surface-3);background-size:cover;background-position:center;flex-shrink:0;' + (avatar ? 'background-image:url(' + esc(avatar) + ')' : '') + '" id="profileAvatar"></div>' +
          '<div>' +
            '<label class="btn btn-sm" style="cursor:pointer">Upload photo<input type="file" id="avatarUpload" accept="image/*" style="display:none" /></label>' +
            '<div style="font-size:11px;color:var(--text-4);margin-top:4px">JPG or PNG, max 500KB</div>' +
          '</div>' +
        '</div>' +
        '<div style="display:flex;flex-direction:column;gap:12px;max-width:400px">' +
          '<div><label style="font-size:11px;color:var(--text-3);display:block;margin-bottom:4px">Username</label><input class="input" id="profUsername" value="' + esc(prof.username || "") + '" placeholder="Your username" style="width:100%" /></div>' +
          '<div><label style="font-size:11px;color:var(--text-3);display:block;margin-bottom:4px">Display name</label><input class="input" id="profDisplayName" value="' + esc(prof.displayName || "") + '" placeholder="How others see you" style="width:100%" /></div>' +
          '<div><label style="font-size:11px;color:var(--text-3);display:block;margin-bottom:4px">Email</label><input class="input" id="profEmail" value="' + esc(prof.email || "") + '" placeholder="you@example.com" style="width:100%" /></div>' +
          '<button class="btn btn-sm btn-primary" id="profSave" style="align-self:flex-start">Save profile</button>' +
        '</div>' +
      '</div>' +
      '<div class="set-block" style="margin-top:24px"><h3>Password</h3><p class="desc">Change your password.</p>' +
        '<div style="display:flex;flex-direction:column;gap:12px;max-width:400px">' +
          '<div><label style="font-size:11px;color:var(--text-3);display:block;margin-bottom:4px">Current password</label><input class="input" id="profCurPass" type="password" placeholder="Enter current password" style="width:100%" /></div>' +
          '<div><label style="font-size:11px;color:var(--text-3);display:block;margin-bottom:4px">New password</label><input class="input" id="profNewPass" type="password" placeholder="At least 8 characters" style="width:100%" /></div>' +
          '<button class="btn btn-sm btn-primary" id="profPassSave" style="align-self:flex-start">Change password</button>' +
        '</div>' +
      '</div>';
    },
    danger: function() {
      return '<div class="danger"><h3>Danger zone</h3><p class="desc">Irreversible. Type to confirm.</p>' +
        '<div class="set-row" style="border:none;padding-top:6px"><div class="set-row-meta"><div class="t">Wipe library</div><div class="d">Remove all artists, labels &amp; matches</div></div><button class="btn btn-sm btn-danger" data-danger="wipe">Wipe</button></div>' +
        '<div class="danger-confirm" data-confirm="wipe"><input class="input" placeholder="Type DELETE" /><button class="btn btn-sm btn-danger" data-do="wipe">Confirm wipe</button></div>' +
        '<div class="set-row" style="border:none"><div class="set-row-meta"><div class="t">Delete account</div><div class="d">Permanently close BandRaven</div></div><button class="btn btn-sm btn-danger" data-danger="account">Delete account</button></div>' +
        '<div class="danger-confirm" data-confirm="account"><input class="input" placeholder="Type DELETE" /><button class="btn btn-sm btn-danger" data-do="account">Delete forever</button></div>' +
      '</div>';
    },
  };

  BR.pages.settings = {
    render: function() {
      const active = state._setTab || "connections";
      return '<div class="wrap">' +
        '<div class="page-head"><div><p class="eyebrow">Account</p><h1>Settings</h1></div></div>' +
        '<div class="set-layout">' +
          '<nav class="set-nav">' + NAV.map(function(_a) { var id = _a[0], label = _a[1], ico = _a[2]; return '<div class="set-nav-item ' + (id === active ? "active" : "") + '" data-tab="' + id + '">' + ico + '<span>' + label + '</span></div>'; }).join("") + '</nav>' +
          '<div id="setContent">' + Object.keys(SECTIONS).map(function(k) { return '<div class="set-section ' + (k === active ? "active" : "") + '" data-sec="' + k + '">' + SECTIONS[k]() + '</div>'; }).join("") + '</div>' +
        '</div>' +
      '</div>';
    },
    init: function(node) {
      $$(".set-nav-item", node).forEach(function(it) { it.onclick = function() {
        var id = it.dataset.tab; state._setTab = id;
        $$(".set-nav-item", node).forEach(function(x) { x.classList.toggle("active", x === it); });
        $$(".set-section", node).forEach(function(s) { s.classList.toggle("active", s.dataset.sec === id); });
      }; });
      bindToggles(node); bindDanger(node);

      // Load real service status and refresh connections section
      window.API.getStatus().then(function(s) {
        _status = s;
        var sec = node.querySelector('.set-section[data-sec="connections"]');
        if (sec) sec.innerHTML = SECTIONS.connections();
        bindAppleDisco(node);
      }).catch(function() {});

      // Load 2FA status
      window.API.get2FAStatus().then(function(s) {
        state._2fa = s;
        var sec = node.querySelector('.set-section[data-sec="security"]');
        if (sec) sec.innerHTML = securitySection();
        bind2FA(node);
      }).catch(function() {});

      // Load sessions
      loadSessions(node);


      // Profile section — load data
      window.API.getProfile().then(function(p) {
        state._profile = p;
        var sec = node.querySelector('.set-section[data-sec="profile"]');
        if (sec) sec.innerHTML = SECTIONS.profile();
        bindProfile(node);
      }).catch(function() {});

      // Profile section — save profile
      function bindProfile(node) {
        var saveBtn = node.querySelector("#profSave");
        if (saveBtn) saveBtn.onclick = function() {
          var username = (node.querySelector("#profUsername") || {}).value || "";
          var displayName = (node.querySelector("#profDisplayName") || {}).value || "";
          var email = (node.querySelector("#profEmail") || {}).value || "";
          saveBtn.textContent = "Saving…"; saveBtn.disabled = true;
          window.API.updateProfile({ username: username, displayName: displayName, email: email }).then(function() {
            state._profile = { username: username, displayName: displayName, email: email };
            BR.toast("Profile saved", "", "ok");
            saveBtn.textContent = "Save profile"; saveBtn.disabled = false;
          }).catch(function() { BR.toast("Error", "Could not save profile", "err"); saveBtn.textContent = "Save profile"; saveBtn.disabled = false; });
        };
        var passBtn = node.querySelector("#profPassSave");
        if (passBtn) passBtn.onclick = function() {
          var cur = (node.querySelector("#profCurPass") || {}).value || "";
          var newP = (node.querySelector("#profNewPass") || {}).value || "";
          if (!cur || !newP) { BR.toast("Missing fields", "Fill in both password fields", "err"); return; }
          if (newP.length < 8) { BR.toast("Too short", "Password must be at least 8 characters", "err"); return; }
          passBtn.textContent = "Changing…"; passBtn.disabled = true;
          window.API.changePassword(cur, newP).then(function() {
            BR.toast("Password changed", "", "ok");
            passBtn.textContent = "Change password"; passBtn.disabled = false;
            if (node.querySelector("#profCurPass")) node.querySelector("#profCurPass").value = "";
            if (node.querySelector("#profNewPass")) node.querySelector("#profNewPass").value = "";
          }).catch(function(e) { BR.toast("Error", "Incorrect current password or server error", "err"); passBtn.textContent = "Change password"; passBtn.disabled = false; });
        };
        var avUpload = node.querySelector("#avatarUpload");
        if (avUpload) avUpload.onchange = function() {
          var f = avUpload.files && avUpload.files[0]; if (!f) return;
          var r = new FileReader();
          r.onload = function() {
            var dataUrl = r.result;
            window.API.uploadAvatar(dataUrl).then(function(res) {
              state._profileAvatar = res.avatarUrl || dataUrl;
              var av = node.querySelector("#profileAvatar");
              if (av) av.style.backgroundImage = "url(" + (res.avatarUrl || dataUrl) + ")";
              BR.toast("Avatar updated", "", "ok");
            }).catch(function() { BR.toast("Error", "Image too large or invalid", "err"); });
          };
          r.readAsDataURL(f);
        };
      }

      // Months-back input binding
      var mbInput = node.querySelector("#monthsBack");
      if (mbInput) mbInput.onchange = function() {
        var v = parseInt(mbInput.value, 10);
        if (v < 1) v = 1; if (v > 12) v = 12;
        mbInput.value = v;
        toggles.monthsBack = v;
        BR.persistSettings();
      };
      var applyBtn = node.querySelector("#applyMonths");
      if (applyBtn) applyBtn.onclick = function() {
        var v = parseInt((mbInput || {}).value, 10);
        if (v < 1) v = 1; if (v > 12) v = 12;
        if (mbInput) mbInput.value = v;
        toggles.monthsBack = v;
        BR.persistSettings();
        BR.toast("Saved", "Sync window set to " + v + " months. Run a sync to apply.", "ok");
        // Navigate to releases so the grid picks up the new setting
        BR.goTo("releases");
      };

      bindAppleDisco(node);
      bind2FA(node);
    },
  };

  function bindAppleDisco(node) {
    var btn = node.querySelector("#appleDisco");
    if (!btn) return;
    btn.onclick = function() {
      if (btn.disabled) return;
      btn.disabled = true;
      btn.textContent = "Disconnecting…";
      window.API.disconnectApple().then(function() {
        _status.appleMusic = false;
        var sec = node.querySelector('.set-section[data-sec="connections"]');
        if (sec) sec.innerHTML = SECTIONS.connections();
        bindAppleDisco(node);
        BR.toast("Disconnected", "Apple Music disconnected. Restart to re-enable.", "ok");
      }).catch(function() {
        btn.disabled = false;
        btn.textContent = "Disconnect";
        BR.toast("Error", "Could not disconnect", "err");
      });
    };
  }

  function bind2FA(node) {
    var _2fa = state._2fa || {};

    var enableBtn = node.querySelector("#twofaEnable");
    if (enableBtn && !_2fa.enabled) enableBtn.onclick = function() {
      window.API.setup2FA().then(function(res) {
        state._2fa = res;
        var sec = node.querySelector('.set-section[data-sec="security"]');
        if (sec) sec.innerHTML = securitySection();
        bind2FA(node);
      }).catch(function() { BR.toast("Error", "Could not set up 2FA", "err"); });
    };

    var verifyBtn = node.querySelector("#twofaVerify");
    if (verifyBtn) verifyBtn.onclick = function() {
      var code = (node.querySelector("#twofaCode") || {}).value || "";
      if (!code.match(/^\d{6}$/)) { BR.toast("Invalid code", "Enter a 6-digit code", "err"); return; }
      verifyBtn.disabled = true; verifyBtn.textContent = "Verifying…";
      window.API.verify2FA(code).then(function(res) {
        state._2fa = res;
        var sec = node.querySelector('.set-section[data-sec="security"]');
        if (sec) sec.innerHTML = securitySection();
        bind2FA(node);
        BR.toast("2FA enabled", "Two-factor authentication is now active", "ok");
      }).catch(function(err) {
        verifyBtn.disabled = false; verifyBtn.textContent = "Verify";
        BR.toast("Invalid code", "Check your authenticator app and try again", "err");
      });
    };

    var cancelBtn = node.querySelector("#twofaCancel");
    if (cancelBtn) cancelBtn.onclick = function() {
      delete state._2fa.setupSecret;
      delete state._2fa.setupURI;
      var sec = node.querySelector('.set-section[data-sec="security"]');
      if (sec) sec.innerHTML = securitySection();
      bind2FA(node);
    };

    var disableBtn = node.querySelector("#twofaDisable");
    if (disableBtn) disableBtn.onclick = function() {
      if (!confirm("Disable two-factor authentication? This makes your account less secure.")) return;
      window.API.disable2FA().then(function() {
        state._2fa = { enabled: false };
        var sec = node.querySelector('.set-section[data-sec="security"]');
        if (sec) sec.innerHTML = securitySection();
        bind2FA(node);
        BR.toast("2FA disabled", "Two-factor authentication is now off", "");
      }).catch(function() { BR.toast("Error", "Could not disable 2FA", "err"); });
    };
  }

  function loadSessions(node) {
    window.API.getSessions().then(function(res) {
      _sessions = res.sessions || [];
      var list = node.querySelector("#sessionsList");
      if (list) list.innerHTML = _sessions.length
        ? _sessions.map(renderSessionRow).join("")
        : '<div style="font-size:12px;color:var(--text-4);padding:8px 0">No active sessions</div>';
      var cnt = node.querySelector("#sessionsCount");
      if (cnt) cnt.textContent = _sessions.length + ' device' + (_sessions.length === 1 ? '' : 's');
      bindSessionRevokes(node);
    }).catch(function() {
      var list = node.querySelector("#sessionsList");
      if (list) list.innerHTML = '<div style="font-size:12px;color:var(--text-4);padding:8px 0">Could not load sessions</div>';
    });
  }

  function bindSessionRevokes(node) {
    $$(".sess-revoke", node).forEach(function(btn) {
      btn.onclick = function() {
        var sid = btn.dataset.sid;
        if (!sid) return;
        btn.disabled = true; btn.textContent = "Revoking…";
        window.API.revokeSession(sid).then(function() {
          loadSessions(node);
        }).catch(function() {
          btn.disabled = false; btn.textContent = "Revoke";
          BR.toast("Error", "Could not revoke session", "err");
        });
      };
    });
    var refreshBtn = node.querySelector("#sessionsRefresh");
    if (refreshBtn) refreshBtn.onclick = function() { loadSessions(node); };
  }

  function bindToggles(node) {
    $$(".toggle", node).forEach(function(t) { t.onclick = function() {
      var k = t.dataset.toggle; toggles[k] = !toggles[k];
      t.classList.toggle("on", toggles[k]); t.setAttribute("aria-checked", toggles[k]);
      if (k === "customcss" && toggles[k]) BR.toast("Custom CSS enabled", "Theme away.", "ok");
    }; });
  }

  function bindDanger(node) {
    $$("[data-danger]", node).forEach(function(b) { b.onclick = function() {
      var c = node.querySelector('.danger-confirm[data-confirm="' + b.dataset.danger + '"]');
      c.classList.toggle("show"); if (c.classList.contains("show")) setTimeout(function() { c.querySelector("input").focus(); }, 60);
    }; });
    $$("[data-do]", node).forEach(function(b) { b.onclick = function() {
      var c = b.closest(".danger-confirm"), val = c.querySelector("input").value.trim();
      if (val !== "DELETE") { c.querySelector("input").classList.add("error"); BR.toast("Type DELETE to confirm", "", "err"); return; }
      if (b.dataset.do === "wipe") {
        window.API.wipeLibrary().then(function() {
          state.libArtists.length = 0; state.libLabels.length = 0;
          BR.toast("Clean slate.", "Library wiped.", "ok"); BR.renderRail();
        }).catch(function() { BR.toast("Wipe failed", "", "err"); });
      }
      else { BR.toast("Account scheduled for deletion", "You can undo within 30 days.", "ok"); }
      c.classList.remove("show"); c.querySelector("input").value = "";
    }; });
  }
})();
