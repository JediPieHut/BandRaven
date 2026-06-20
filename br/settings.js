/* BandRaven — Settings */
(function () {
  const BR = window.BR, IC = BR.IC, state = BR.state, $ = BR.$, $$ = BR.$$, esc = BR.esc;

  const NAV = [
    ["profile", "Profile", IC.user],
    ["connections", "Connections", IC.link],
    ["security", "Security", IC.shield],
    ["library", "Library", IC.library],
    ["appearance", "Appearance", IC.eye],
    ["notifications", "Notifications", IC.bell],
    ["billing", "Billing", IC.card],
    ["danger", "Danger zone", IC.x],
  ];

  // Toggles — loaded from server preferences, merged with localStorage fallback
  var toggles = state._settings || (state._settings = {
    autosync: true, monthsBack: 3, weekly: false, email: true,
  });

  // Weekly digest config — nested under preferences.digest on the server.
  var digest = state._digest || (state._digest = {
    enabled: false, dayOfWeek: 1, hour: 8, email: "",
  });
  var DIGEST_DAYS = [[1, "Monday"], [2, "Tuesday"], [3, "Wednesday"], [4, "Thursday"], [5, "Friday"], [6, "Saturday"], [0, "Sunday"]];
  var DIGEST_HOURS = [[6, "6:00 am"], [8, "8:00 am"], [10, "10:00 am"]];

  var _status = null;
  var _sessions = null;
  var _billing = null;
  var _passkeys = null;
  var _bcEmail = null;
  var OWNER_EMAIL = "brookewhatnall@icloud.com";

  function isOwner() {
    return String((state.user && state.user.email) || "").toLowerCase() === OWNER_EMAIL;
  }

  function appleCard(status) {
    var configured = status && status.appleMusic;
    var connected = status && status.appleMusicConnected;
    if (connected) {
      return '<div class="conn-card">' +
        '<div class="conn-logo" style="background:var(--surface-3);color:var(--text)">' + IC.apple + '</div>' +
        '<div class="conn-meta"><div class="conn-name">Apple Music</div>' +
          '<div class="conn-sub">Catalog search · album embeds · 30s previews · playlist sync</div></div>' +
        '<span class="chip ok"><span class="dot"></span>Connected</span>' +
        '<button class="btn btn-sm btn-ghost" id="appleDisco" style="color:var(--err);margin-left:4px">Disconnect</button>' +
      '</div>';
    }
    if (configured) {
      return '<div class="conn-card">' +
        '<div class="conn-logo" style="background:var(--surface-3);color:var(--text-3)">' + IC.apple + '</div>' +
        '<div class="conn-meta"><div class="conn-name">Apple Music</div>' +
          '<div class="conn-sub">Connect your Apple Music account to enable playlist sync</div></div>' +
        '<button class="btn btn-sm btn-primary" id="appleConnect">Connect Apple Music</button>' +
      '</div>';
    }
    return '<div class="conn-card">' +
      '<div class="conn-logo" style="background:var(--surface-3);color:var(--text-4)">' + IC.apple + '</div>' +
      '<div class="conn-meta"><div class="conn-name">Apple Music</div>' +
        '<div class="conn-sub">Apple Music integration requires server-side MusicKit setup</div></div>' +
      '<span class="chip"><span class="dot" style="background:var(--text-4)"></span>Unavailable</span>' +
    '</div>';
  }

  function bandcampEmailCard() {
    if (!BR.isFeatureOwner || !BR.isFeatureOwner()) return "";
    var st = _bcEmail || {};
    var icon = IC.bandcamp || IC.link;
    if (st.connected) {
      var last = st.lastSyncedAt ? new Date(st.lastSyncedAt).toLocaleString() : "Never";
      var imports = Number(st.imports || 0);
      return '<div class="conn-card">' +
        '<div class="conn-logo" style="background:var(--accent-soft);color:var(--accent)">' + icon + '</div>' +
        '<div class="conn-meta"><div class="conn-name">Bandcamp email import</div>' +
          '<div class="conn-sub">' + esc(st.username || "") + ' · ' + imports + ' imported receipt' + (imports === 1 ? '' : 's') + ' · Last sync: ' + esc(last) + '</div>' +
          (st.lastError ? '<div class="conn-sub" style="color:var(--warn)">Last issue: ' + esc(st.lastError) + '</div>' : '') +
        '</div>' +
        '<div class="conn-actions">' +
          (st.autoSync ? '<span class="chip ok"><span class="dot"></span>Auto</span>' : '<span class="chip"><span class="dot" style="background:var(--text-4)"></span>Manual</span>') +
          '<button class="btn btn-sm btn-primary" id="bcEmailManage">Manage import</button>' +
        '</div>' +
      '</div>';
    }
    return '<div class="conn-card">' +
      '<div class="conn-logo" style="background:var(--accent-soft);color:var(--accent)">' + icon + '</div>' +
      '<div class="conn-meta"><div class="conn-name">Bandcamp email import</div>' +
        '<div class="conn-sub">Connect IMAP to find Bandcamp purchase emails and add discovered artists to your library</div></div>' +
      '<div class="conn-actions">' +
        '<span class="chip"><span class="dot" style="background:var(--text-4)"></span>Not connected</span>' +
        '<button class="btn btn-sm btn-primary" id="bcEmailManage">Set up import</button>' +
      '</div>' +
    '</div>';
  }

  function row(key, t, d, extra) {
    return '<div class="set-row">' +
      '<div class="set-row-meta"><div class="t">' + t + '</div><div class="d">' + d + '</div></div>' +
      (extra || '<div class="toggle ' + (toggles[key] ? "on" : "") + '" data-toggle="' + key + '" role="switch" aria-checked="' + (!!toggles[key]) + '"></div>') +
    '</div>';
  }

  function selOpts(opts, sel) {
    return opts.map(function(o) {
      return '<option value="' + o[0] + '"' + (o[0] === sel ? " selected" : "") + '>' + o[1] + '</option>';
    }).join("");
  }

  function digestBlock() {
    return '<div class="set-block" id="digestBlock" style="margin-top:24px"><h3>Weekly digest</h3>' +
      '<p class="desc">A weekly email summary of new releases from the artists and labels on your radar.</p>' +
      '<div class="set-row"><div class="set-row-meta"><div class="t">Enable weekly digest</div><div class="d">Get a round-up email of new releases</div></div>' +
        '<div class="toggle ' + (digest.enabled ? "on" : "") + '" id="digestEnabled" role="switch" aria-checked="' + (!!digest.enabled) + '"></div></div>' +
      '<div id="digestOptions" style="' + (digest.enabled ? "" : "display:none") + '">' +
        '<div class="set-row"><div class="set-row-meta"><div class="t">Send on</div><div class="d">Day and time (UTC)</div></div>' +
          '<div style="display:flex;gap:6px">' +
            '<select class="input" id="digestDay" style="width:auto">' + selOpts(DIGEST_DAYS, digest.dayOfWeek) + '</select>' +
            '<select class="input" id="digestHour" style="width:auto">' + selOpts(DIGEST_HOURS, digest.hour) + '</select>' +
          '</div></div>' +
        '<div class="set-row"><div class="set-row-meta"><div class="t">Sent to</div><div class="d">Your verified account email</div></div>' +
          '<input class="input" id="digestEmail" type="email" value="' + esc((state.user && state.user.email) || digest.email || "") + '" style="width:200px" readonly aria-readonly="true" /></div>' +
        '<div class="set-row" style="border-bottom:none;justify-content:flex-end">' +
          '<div style="display:flex;gap:8px">' +
            '<button class="btn btn-sm btn-primary" id="digestSave">Save</button>' +
            '<button class="btn btn-sm btn-ghost" id="digestTest">Send test now</button>' +
          '</div></div>' +
      '</div></div>';
  }

  function persistDigest() {
    state._digest = digest;
    BR.persistSettings();
    // Mirror the new authority back onto the legacy `weekly` flag for back-compat.
    toggles.weekly = digest.enabled;
    state._settings = toggles;
    window.API.savePreferences({ digest: digest, weekly: digest.enabled }).catch(function() {});
  }

  function bindAppearance(node) {
    $$(".accent-swatch", node).forEach(function(b) {
      b.onclick = function() {
        var val = b.dataset.accentVal;
        if (BR.setAccent) BR.setAccent(val);
        $$(".accent-swatch", node).forEach(function(x) { x.classList.toggle("active", x === b); });
      };
    });
  }

  function bindDigest(node) {
    var enabledToggle = node.querySelector("#digestEnabled");
    var options = node.querySelector("#digestOptions");
    if (enabledToggle) {
      enabledToggle.onclick = function() {
        digest.enabled = !digest.enabled;
        enabledToggle.classList.toggle("on", digest.enabled);
        enabledToggle.setAttribute("aria-checked", digest.enabled);
        if (options) options.style.display = digest.enabled ? "" : "none";
        persistDigest();
      };
    }
    var saveBtn = node.querySelector("#digestSave");
    if (saveBtn) {
      saveBtn.onclick = function() {
        var dayEl = node.querySelector("#digestDay");
        var hourEl = node.querySelector("#digestHour");
        var emailEl = node.querySelector("#digestEmail");
        digest.dayOfWeek = dayEl ? parseInt(dayEl.value, 10) : digest.dayOfWeek;
        digest.hour = hourEl ? parseInt(hourEl.value, 10) : digest.hour;
        digest.email = emailEl ? emailEl.value.trim() : digest.email;
        persistDigest();
        BR.toast("Saved", "Digest settings saved.", "ok");
      };
    }
    var testBtn = node.querySelector("#digestTest");
    if (testBtn) {
      testBtn.onclick = function() {
        if (testBtn.disabled) return;
        testBtn.disabled = true;
        var label = testBtn.textContent;
        testBtn.textContent = "Sending…";
        window.API.sendDigestTest().then(function(res) {
          if (res && res.ok && res.added > 0) {
            BR.toast("Test sent", "Test digest queued — check your inbox.", "ok");
          } else if (res && res.ok) {
            BR.toast("Nothing to send", "No releases in the last 7 days to include.", "ok");
          } else {
            BR.toast("Error", (res && res.error) || "Could not send test digest", "err");
          }
        }).catch(function() {
          BR.toast("Error", "Could not send test digest", "err");
        }).finally(function() {
          setTimeout(function() { testBtn.disabled = false; testBtn.textContent = label; }, 10000);
        });
      };
    }
  }

  function securitySection() {
    var _2fa = state._2fa || {};
    var pks = state._passkeys || [];
    var pkHtml = '';
    if (pks.length) {
      pkHtml = '<div style="margin-top:6px">' + pks.map(function(pk) {
        var d = pk.deviceName || 'Passkey';
        var t = pk.createdAt ? new Date(pk.createdAt).toLocaleDateString() : '';
        return '<div class="set-passkey" style="display:flex;align-items:center;gap:8px;font-size:12px;padding:4px 0;border-top:1px solid var(--line);">' +
          '<span style="flex:1;color:var(--text)">' + esc(d) + (t ? ' <span style="color:var(--text-4)">· ' + esc(t) + '</span>' : '') + '</span>' +
          '<button class="btn btn-sm btn-ghost pk-del" data-pkid="' + esc(pk.id) + '" style="color:var(--err)">Remove</button>' +
        '</div>';
      }).join('') + '</div>';
    } else {
      pkHtml = '<div style="font-size:12px;color:var(--text-4);margin-top:4px">None added yet. Passkeys let you sign in with Touch ID, Face ID, YubiKey, etc.</div>';
    }

    var twofaSetupSecret = _2fa.setupSecret || _2fa.secret;
    var twofaQr = _2fa.qr || null;

    return '<div class="set-block"><h3>Security</h3><p class="desc">Keep your radar locked down.</p>' +
      '<div class="set-row"><div class="set-row-meta"><div class="t">Password</div><div class="d">Change your account password</div></div>' +
        '<button class="btn btn-sm" id="changePassBtn">Change</button></div>' +
      '<div class="set-block-sub" id="changePassForm" style="display:none;padding:12px 0">' +
        '<div style="display:flex;flex-direction:column;gap:10px;max-width:320px">' +
          '<input class="input" id="cpCur" type="password" placeholder="Current password" />' +
          '<input class="input" id="cpNew" type="password" placeholder="New password (min 8 chars)" />' +
          '<button class="btn btn-sm btn-primary" id="cpSave">Update password</button>' +
        '</div>' +
      '</div>' +

      '<div class="set-row" style="align-items:flex-start"><div class="set-row-meta">' +
        '<div class="t">Two-factor auth</div>' +
        '<div class="d" id="twofaStatus">' + (_2fa.enabled ? 'Enabled via authenticator app' : 'Add an extra layer of security') + '</div>' +
        '<div id="twofaSetup" style="margin-top:12px;' + (_2fa.enabled ? "" : "display:none") + '">' +
          (twofaSetupSecret
            ? '<div style="margin-bottom:10px;font-size:12px;color:var(--text-2)">Set up with an authenticator app (e.g. 1Password, Google Auth, Authy). Scan the QR or enter the secret, then enter the 6-digit code.</div>' +
              (twofaQr ? '<div style="margin:8px 0"><img src="' + twofaQr + '" alt="2FA QR code" style="width:180px;height:180px;border:1px solid var(--line);border-radius:var(--r-sm)" /></div>' : '') +
              '<div style="margin-bottom:8px;font-family:var(--mono);font-size:11px;color:var(--text-3)">Secret: <span style="color:var(--text);user-select:all">' + esc(twofaSetupSecret) + '</span></div>' +
              '<div style="display:flex;gap:8px;align-items:center">' +
                '<input class="input" id="twofaCode" placeholder="6-digit code" maxlength="6" style="width:120px;text-align:center;font-size:18px;letter-spacing:.5em" />' +
                '<button class="btn btn-sm btn-primary" id="twofaVerify">Verify</button>' +
                '<button class="btn btn-sm btn-ghost" id="twofaCancel">Cancel</button>' +
              '</div>'
            : (_2fa.enabled
              ? '<button class="btn btn-sm btn-ghost" id="twofaDisable" style="color:var(--err);margin-top:4px">Disable 2FA</button>'
              : '<button class="btn btn-sm" id="twofaEnable" style="margin-top:4px">Enable 2FA</button>'
            )
          ) +
        '</div>' +
      '</div>' +
      (_2fa.enabled ? '<span class="chip ok"><span class="dot"></span>On</span>' : '<span class="chip"><span class="dot" style="background:var(--text-4)"></span>Off</span>') +
      '</div>' +

      '<div class="set-row" style="align-items:flex-start"><div class="set-row-meta">' +
        '<div class="t">Passkeys</div>' +
        '<div class="d">Passwordless sign-in with device biometrics or security key</div>' +
        '<div id="passkeysList" style="margin-top:6px">' + pkHtml + '</div>' +
      '</div>' +
        '<button class="btn btn-sm" id="addPasskeyBtn">Add passkey</button>' +
      '</div>' +

      '<div class="set-row" style="align-items:flex-start;border-bottom:none">' +
        '<div class="set-row-meta"><div class="t">Active sessions</div>' +
        '<div class="d" id="sessionsCount">Loading…</div>' +
        '<div id="sessionsList" style="margin-top:10px"><div style="font-size:12px;color:var(--text-4);padding:8px 0">Loading sessions…</div></div></div>' +
        '<button class="btn btn-sm btn-ghost" id="sessionsRefresh">Refresh</button>' +
      '</div>' +
    '</div>';
  }

  function billingSection() {
    var status = (_billing && _billing.status) || (state._profile && state._profile.subscriptionStatus) || "free";
    var appliedCode = (_billing && _billing.appliedCode) || (state._profile && state._profile.appliedDiscountCode) || null;
    var isBeta = status === "beta";
    var isPro = status === "pro";
    var isFree = !isBeta && !isPro;

    return '<div class="set-block"><h3>Billing</h3><p class="desc">Your subscription and access.</p>' +
      '<div class="conn-card">' +
        '<div class="conn-logo" style="background:var(--accent-soft);color:var(--accent)">' + IC.card + '</div>' +
        '<div class="conn-meta">' +
          '<div class="conn-name">' + (isBeta ? 'Beta Access — Free' : isPro ? 'BandRaven Pro' : 'Free tier') + '</div>' +
          '<div class="conn-sub">' + (isBeta ? 'Full access during the beta. Thank you for testing!' : isPro ? 'Pro is active — thanks for keeping a one-person project running' : 'Support BandRaven and unlock full access') + '</div>' +
        '</div>' +
        (isPro
          ? '<button class="btn btn-sm btn-ghost" id="manageSubBtn">Manage</button>'
          : '<span class="chip ' + (isBeta ? "ok" : "") + '"><span class="dot"></span>' + (isBeta ? 'Beta' : 'Free') + '</span>') +
      '</div>' +
      (appliedCode ? '<div style="margin-top:10px;font-size:12px;color:var(--text-3)">Applied code: <span class="mono" style="color:var(--text)">' + esc(appliedCode) + '</span></div>' : '') +
      (isFree
        ? '<div style="margin-top:20px">' +
            '<form id="settingsCheckoutForm" action="/me/billing/checkout?redirect=1" method="post" style="margin:0">' +
              '<div style="display:flex;gap:10px;flex-wrap:wrap;max-width:520px">' +
                '<button class="btn btn-primary" id="subscribeBtn" type="submit" name="plan" value="monthly" data-plan="monthly" style="flex:1;min-width:220px">Support monthly — $6</button>' +
                '<button class="btn" id="subscribeYearlyBtn" type="submit" name="plan" value="yearly" data-plan="yearly" style="flex:1;min-width:220px">Support yearly — $60</button>' +
              '</div>' +
              '<p class="mono" style="margin:8px 0 0;font-size:11px;color:var(--accent)">Yearly saves $12, about 17%.</p>' +
            '</form>' +
            '<p style="margin:12px 0 0;font-size:12px;color:var(--text-3);max-width:560px">Pro keeps your own library unlimited — and keeps one person able to maintain the matching, the sources, and the radar you check every week.</p>' +
            '<div style="margin-top:20px;padding-top:16px;border-top:1px solid var(--line)">' +
              '<div style="font-size:13px;font-weight:500;margin-bottom:8px">Have a discount code?</div>' +
              '<div style="display:flex;gap:8px;max-width:320px">' +
                '<input class="input" id="discountCodeInput" placeholder="Enter code" style="flex:1;text-transform:uppercase" />' +
                '<button class="btn btn-sm btn-primary" id="redeemCodeBtn">Apply</button>' +
              '</div>' +
              '<div class="auth-err" id="codeErr" style="margin-top:8px;font-size:12px"></div>' +
            '</div>' +
          '</div>'
        : (!appliedCode && isBeta
          ? '<div style="margin-top:16px;padding-top:16px;border-top:1px solid var(--line)">' +
              '<div style="font-size:13px;font-weight:500;margin-bottom:8px">Have a discount code?</div>' +
              '<div style="display:flex;gap:8px;max-width:320px">' +
                '<input class="input" id="discountCodeInput" placeholder="Enter code" style="flex:1;text-transform:uppercase" />' +
                '<button class="btn btn-sm btn-primary" id="redeemCodeBtn">Apply</button>' +
              '</div>' +
              '<div class="auth-err" id="codeErr" style="margin-top:8px;font-size:12px"></div>' +
            '</div>'
          : '')) +
    '</div>';
  }

  function downloadLibraryExport(artists, labels) {
    var lines = ["ARTISTS"];
    (artists || []).forEach(function(a) {
      var name = a && (a.name || a.artistName);
      if (name) lines.push(name);
    });
    lines.push("", "LABELS");
    (labels || []).forEach(function(l) {
      var name = l && (l.name || l.labelName);
      if (name) lines.push(name);
    });
    var blob = new Blob([lines.join("\n") + "\n"], { type: "text/plain;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var link = document.createElement("a");
    link.href = url;
    link.download = "bandraven-library.txt";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function() { URL.revokeObjectURL(url); }, 0);
  }

  function bindLibraryExport(node) {
    var btn = node.querySelector("#settingsLibraryExportBtn");
    if (!btn) return;
    btn.onclick = function() {
      btn.disabled = true;
      btn.textContent = "Exporting...";
      Promise.all([
        window.API.getArtists().catch(function() { return { artists: state.libArtists || [] }; }),
        window.API.getLabels().catch(function() { return { labels: state.libLabels || [] }; })
      ]).then(function(res) {
        var artists = res[0].artists || state.libArtists || [];
        var labels = res[1].labels || state.libLabels || [];
        downloadLibraryExport(artists, labels);
        BR.toast("Library exported", "Your artist and label list was downloaded.", "ok");
      }).catch(function() {
        BR.toast("Export failed", "Could not export your library data.", "err");
      }).finally(function() {
        btn.disabled = false;
        btn.innerHTML = (IC.download || "↓") + " Export library data";
      });
    };
  }

  const SECTIONS = {
    profile: function() {
      var prof = state._profile || {};
      var avatar = prof.avatarUrl || state._profileAvatar || "";
      return '<div class="set-block"><h3>Profile</h3><p class="desc">Your public identity.</p>' +
        '<div style="display:flex;align-items:center;gap:16px;margin-bottom:20px">' +
          '<div style="width:64px;height:64px;border-radius:99px;background:var(--surface-3);background-size:cover;background-position:center;flex-shrink:0;' + (avatar ? 'background-image:url(' + esc(avatar) + ')' : '') + '" id="profileAvatar"></div>' +
          '<div><label class="btn btn-sm" style="cursor:pointer">Upload photo<input type="file" id="avatarUpload" accept="image/*" style="display:none" /></label>' +
            '<div style="font-size:11px;color:var(--text-4);margin-top:4px">JPG or PNG, max 500KB</div>' +
          '</div>' +
        '</div>' +
        '<div style="display:flex;flex-direction:column;gap:12px;max-width:400px">' +
          '<div><label style="font-size:11px;color:var(--text-3);display:block;margin-bottom:4px">Username</label><input class="input" id="profUsername" value="' + esc(prof.username || "") + '" style="width:100%" /></div>' +
          '<div><label style="font-size:11px;color:var(--text-3);display:block;margin-bottom:4px">Display name</label><input class="input" id="profDisplayName" value="' + esc(prof.displayName || "") + '" style="width:100%" /></div>' +
          '<div><label style="font-size:11px;color:var(--text-3);display:block;margin-bottom:4px">Email</label><input class="input" id="profEmail" value="' + esc(prof.email || "") + '" style="width:100%" /></div>' +
          '<button class="btn btn-sm btn-primary" id="profSave" style="align-self:flex-start">Save profile</button>' +
        '</div>' +
      '</div>' +
      '<div class="set-block" style="margin-top:24px"><h3>Password</h3><p class="desc">Change your password.</p>' +
        '<div style="display:flex;flex-direction:column;gap:12px;max-width:400px">' +
          '<div><label style="font-size:11px;color:var(--text-3);display:block;margin-bottom:4px">Current password</label><input class="input" id="profCurPass" type="password" style="width:100%" /></div>' +
          '<div><label style="font-size:11px;color:var(--text-3);display:block;margin-bottom:4px">New password</label><input class="input" id="profNewPass" type="password" placeholder="At least 8 characters" style="width:100%" /></div>' +
          '<button class="btn btn-sm btn-primary" id="profPassSave" style="align-self:flex-start">Change password</button>' +
        '</div>' +
      '</div>';
    },
    connections: function() {
      return '<div class="set-block"><h3>Services</h3><p class="desc">Configure integrations for richer release data.</p>' +
        appleCard(_status) +
        bandcampEmailCard() +
      '</div>';
    },
    security: function() { return securitySection(); },
    library: function() {
      var mb = toggles.monthsBack || 3;
      return '<div class="set-block"><h3>Library &amp; sync</h3><p class="desc">How BandRaven scans and matches.</p>' +
        row("autosync", "Auto-sync", "Scan automatically when you open the app") +
        '<div class="set-row"><div class="set-row-meta">' +
          '<div class="t">Sync window</div>' +
          '<div class="d">Only find releases from the last</div>' +
        '</div>' +
        '<div style="display:flex;align-items:center;gap:6px">' +
          '<input class="input" id="monthsBack" type="number" min="1" max="12" value="' + mb + '" style="width:56px;text-align:center;padding:0 6px" />' +
          '<span style="font-size:12px;color:var(--text-3)">months</span>' +
          '<button class="btn btn-sm btn-primary" id="applyMonths" style="margin-left:8px">Apply</button>' +
        '</div></div>' +
        '<div class="set-row" style="border-bottom:none"><div class="set-row-meta">' +
          '<div class="t">Export library data</div>' +
          '<div class="d">Download your tracked artists and labels as a text file</div>' +
        '</div><button class="btn btn-sm btn-ghost" id="settingsLibraryExportBtn">' + (IC.download || "↓") + ' Export library data</button></div>' +
      '</div>';
    },
    appearance: function() {
      var cur = state.accent || "indigo";
      var swatches = [["indigo", "Indigo", "#5b6df5"], ["rose", "Rose", "#d75a73"], ["teal", "Teal", "#0d9488"], ["amber", "Amber", "#d97706"]];
      return '<div class="set-block"><h3>Appearance</h3><p class="desc">Pick the accent colour used across BandRaven.</p>' +
        '<div class="accent-swatches" id="accentSwatches">' +
        swatches.map(function(s) {
          return '<button type="button" class="accent-swatch' + (cur === s[0] ? " active" : "") + '" data-accent-val="' + s[0] + '" title="' + s[1] + '">' +
            '<span class="accent-dot" style="background:' + s[2] + '"></span>' +
            '<span class="accent-name">' + s[1] + '</span></button>';
        }).join("") +
        '</div></div>';
    },
    notifications: function() {
      return '<div class="set-block"><h3>Notifications</h3><p class="desc">Only what matters.</p>' +
        row("email", "Email", "Account emails &amp; release alerts") +
      '</div>' +
      digestBlock();
    },
    billing: function() { return billingSection(); },
    danger: function() {
      return '<div class="danger"><h3>Danger zone</h3><p class="desc">Irreversible. Type to confirm.</p>' +
        '<div class="set-row" style="border:none;padding-top:6px"><div class="set-row-meta"><div class="t">Wipe library</div><div class="d">Remove all artists, labels &amp; matches</div></div><button class="btn btn-sm btn-danger" data-danger="wipe">Wipe</button></div>' +
        '<div class="danger-confirm" data-confirm="wipe"><input class="input" placeholder="Type DELETE" /><button class="btn btn-sm btn-danger" data-do="wipe">Confirm wipe</button></div>' +
        '<div class="set-row" style="border:none"><div class="set-row-meta"><div class="t">Delete account</div><div class="d">Permanently close your BandRaven account</div></div><button class="btn btn-sm btn-danger" data-danger="account">Delete account</button></div>' +
        '<div class="danger-confirm" data-confirm="account"><input class="input" placeholder="Type DELETE" /><button class="btn btn-sm btn-danger" data-do="account">Delete forever</button></div>' +
      '</div>';
    },
  };

  function verifyBanner() {
    var user = state.user || {};
    if (user.emailVerified || user.emailVerified === undefined) return "";
    return '<div id="verifyBanner" style="background:var(--warn-bg);border:1px solid var(--warn-line);border-radius:var(--r-md);padding:10px 14px;margin-bottom:20px;display:flex;align-items:center;gap:12px;font-size:13px">' +
      '<span style="color:var(--warn);flex:1">Your email address hasn’t been verified. Check your inbox for the confirmation link.</span>' +
      '<button class="btn btn-sm" id="resendVerifyBtn">Resend</button>' +
    '</div>';
  }

  BR.pages.settings = {
    render: function() {
      const active = state._setTab || "profile";
      return '<div class="wrap">' +
        '<div class="page-head"><div><p class="eyebrow">Account</p><h1>Settings</h1></div><div class="admin-head-actions">' +
          (isOwner() ? '<button class="btn btn-sm btn-primary" id="adminPanelBtn">Admin</button>' : '') +
          '<button class="btn btn-sm btn-ghost" id="signOutBtn">' + (IC.logOut || IC.x) + ' Log out</button></div></div>' +
        verifyBanner() +
        '<div class="set-layout">' +
          '<nav class="set-nav">' + NAV.map(function(n) { return '<div class="set-nav-item ' + (n[0] === active ? "active" : "") + '" data-tab="' + n[0] + '">' + n[2] + '<span>' + n[1] + '</span></div>'; }).join("") + '</nav>' +
          '<div id="setContent">' + Object.keys(SECTIONS).map(function(k) { return '<div class="set-section ' + (k === active ? "active" : "") + '" data-sec="' + k + '">' + SECTIONS[k]() + '</div>'; }).join("") + '</div>' +
        '</div>' +
        '<div style="margin-top:40px;padding-top:20px;border-top:1px solid var(--line);font-size:12px;color:var(--text-4);display:flex;gap:16px;flex-wrap:wrap">' +
          '<a href="/privacy" target="_blank" rel="noopener" style="color:var(--text-4);text-decoration:none">Privacy Policy</a>' +
          '<a href="/terms" target="_blank" rel="noopener" style="color:var(--text-4);text-decoration:none">Terms of Service</a>' +
          '<a href="#" onclick="brOpenCookieSettings();return false;" style="color:var(--text-4);text-decoration:none">Cookie settings</a>' +
          '<span style="color:var(--text-4)">New Zealand</span>' +
        '</div>' +
      '</div>';
    },
    init: function(node) {
      $$(".set-nav-item", node).forEach(function(it) {
        it.onclick = function() {
          var id = it.dataset.tab; state._setTab = id;
          $$(".set-nav-item", node).forEach(function(x) { x.classList.toggle("active", x === it); });
          $$(".set-section", node).forEach(function(s) { s.classList.toggle("active", s.dataset.sec === id); });
        };
      });
      bindToggles(node);
      bindDanger(node);
      bindPasswordChange(node);
      bindLibraryExport(node);
      bindDigest(node);
      bindAppearance(node);

      // Load server-side preferences and merge into toggles
      window.API.getPreferences().then(function(prefs) {
        if (prefs && typeof prefs === "object") {
          Object.assign(toggles, prefs);
          state._settings = toggles;
          // Resolve weekly digest config — new preferences.digest, with the
          // legacy `weekly` flag as the fallback so existing opt-ins are kept.
          var acctEmail = (state.user && state.user.email) || "";
          if (prefs.digest && typeof prefs.digest === "object") {
            digest.enabled = !!prefs.digest.enabled;
            if (prefs.digest.dayOfWeek != null) digest.dayOfWeek = prefs.digest.dayOfWeek;
            if (prefs.digest.hour != null) digest.hour = prefs.digest.hour;
            digest.email = prefs.digest.email || acctEmail;
          } else {
            digest.enabled = !!prefs.weekly;
            digest.email = acctEmail;
          }
          // Snap an out-of-range hour to the nearest offered option so the
          // <select> reflects the stored value instead of silently defaulting
          // to the first option (and overwriting it on the next save).
          var allowedHours = DIGEST_HOURS.map(function(h) { return h[0]; });
          if (allowedHours.indexOf(digest.hour) === -1) {
            digest.hour = allowedHours.reduce(function(best, h) {
              return Math.abs(h - digest.hour) < Math.abs(best - digest.hour) ? h : best;
            }, allowedHours[0]);
          }
          state._digest = digest;
          BR.persist();
          // Refresh toggle states in DOM
          $$(".toggle[data-toggle]", node).forEach(function(t) {
            var k = t.dataset.toggle;
            t.classList.toggle("on", !!toggles[k]);
            t.setAttribute("aria-checked", !!toggles[k]);
          });
          // Update monthsBack input
          var mbInput = node.querySelector("#monthsBack");
          if (mbInput && toggles.monthsBack) mbInput.value = toggles.monthsBack;
          // Re-render the digest block with loaded values and rebind it.
          var nsec = node.querySelector('.set-section[data-sec="notifications"]');
          if (nsec) { nsec.innerHTML = SECTIONS.notifications(); bindToggles(node); bindDigest(node); }
        }
      }).catch(function() {});

      // Handle post-OAuth redirect from Apple Music
      var appleParams = new URLSearchParams(location.search);
      if (appleParams.get("apple") === "connected") {
        history.replaceState({}, "", "/");
        BR.toast("Apple Music connected", "Your account is now linked", "ok");
      }

      // Load service status
      window.API.getStatus().then(function(s) {
        _status = s;
        renderConnectionsSection(node);
      }).catch(function() {});

      window.API.getBandcampEmailImport().then(function(s) {
        _bcEmail = s;
        renderConnectionsSection(node);
      }).catch(function() {});

      // Load 2FA status
      window.API.get2FAStatus().then(function(s) {
        state._2fa = s;
        var sec = node.querySelector('.set-section[data-sec="security"]');
        if (sec) { sec.innerHTML = SECTIONS.security(); bindSecurity(node); }
      }).catch(function() {});

      // Load passkeys
      window.API.getPasskeys().then(function(p) {
        state._passkeys = p.passkeys || [];
        var sec = node.querySelector('.set-section[data-sec="security"]');
        if (sec) { sec.innerHTML = SECTIONS.security(); bindSecurity(node); }
      }).catch(function() {});

      // Load sessions
      loadSessions(node);

      // Load billing
      window.API.getBilling().then(function(b) {
        _billing = b;
        var sec = node.querySelector('.set-section[data-sec="billing"]');
        if (sec) { sec.innerHTML = billingSection(); bindBilling(node); }
      }).catch(function() {});

      // Load profile
      window.API.getProfile().then(function(p) {
        state._profile = p;
        var sec = node.querySelector('.set-section[data-sec="profile"]');
        if (sec) { sec.innerHTML = SECTIONS.profile(); bindProfile(node); }
      }).catch(function() {});

      bindAppleDisco(node);
      bindBandcampEmail(node);
      bindSecurity(node);
      bindBilling(node);
      bindProfile(node);
      bindLibraryExport(node);

      var resendBtn = node.querySelector("#resendVerifyBtn");
      if (resendBtn) resendBtn.onclick = function() {
        resendBtn.disabled = true; resendBtn.textContent = "Sending…";
        window.API.resendVerification().then(function() {
          BR.toast("Verification sent", "Check your inbox for the confirmation link.", "ok");
          resendBtn.textContent = "Sent";
        }).catch(function() {
          resendBtn.disabled = false; resendBtn.textContent = "Resend";
          BR.toast("Error", "Could not send verification email", "err");
        });
      };

      var signOutBtn = node.querySelector("#signOutBtn");
      if (signOutBtn) signOutBtn.onclick = function() {
        signOutBtn.disabled = true;
        signOutBtn.textContent = "Logging out...";
        window.API.logout().finally(function() { location.reload(); });
      };
      var adminPanelBtn = node.querySelector("#adminPanelBtn");
      if (adminPanelBtn) adminPanelBtn.onclick = function() { BR.goTo("admin"); };

      // Months-back input
      var mbInput = node.querySelector("#monthsBack");
      if (mbInput) mbInput.onchange = function() {
        var v = Math.max(1, Math.min(12, parseInt(mbInput.value, 10) || 3));
        mbInput.value = v;
        toggles.monthsBack = v;
        BR.persistSettings();
      };
      var applyBtn = node.querySelector("#applyMonths");
      if (applyBtn) applyBtn.onclick = function() {
        var v = Math.max(1, Math.min(12, parseInt((mbInput || {}).value, 10) || 3));
        if (mbInput) mbInput.value = v;
        toggles.monthsBack = v;
        savePrefs({ monthsBack: v });
        BR.persistSettings();
        BR.toast("Saved", "Sync window set to " + v + " months", "ok");
        BR.goTo("releases");
      };
    },
  };

  function savePrefs(patch) {
    Object.assign(toggles, patch);
    state._settings = toggles;
    BR.persistSettings();
    window.API.savePreferences(patch).catch(function() {});
  }

  function renderConnectionsSection(node) {
    var sec = node.querySelector('.set-section[data-sec="connections"]');
    if (!sec) return;
    sec.innerHTML = SECTIONS.connections();
    bindAppleDisco(node);
    bindBandcampEmail(node);
  }

  function bindToggles(node) {
    $$(".toggle[data-toggle]", node).forEach(function(t) {
      t.onclick = function() {
        var k = t.dataset.toggle;
        var newVal = !toggles[k];
        toggles[k] = newVal;
        t.classList.toggle("on", newVal);
        t.setAttribute("aria-checked", newVal);
        savePrefs({ [k]: newVal });
      };
    });
  }

  function bindAppleDisco(node) {
    var discoBtn = node.querySelector("#appleDisco");
    if (discoBtn) {
      discoBtn.onclick = function() {
        if (discoBtn.disabled) return;
        discoBtn.disabled = true; discoBtn.textContent = "Disconnecting…";
        window.API.disconnectApple().then(function() {
          if (_status) _status.appleMusicConnected = false;
          renderConnectionsSection(node);
          BR.toast("Disconnected", "Apple Music disconnected", "ok");
        }).catch(function() {
          discoBtn.disabled = false; discoBtn.textContent = "Disconnect";
          BR.toast("Error", "Could not disconnect", "err");
        });
      };
    }
    var connectBtn = node.querySelector("#appleConnect");
    if (connectBtn) {
      connectBtn.onclick = function() {
        if (connectBtn.disabled) return;
        connectBtn.disabled = true;
        connectBtn.textContent = "Connecting...";
        window.API.connectApple().then(function(res) {
          if (res && res.ok) {
            if (_status) _status.appleMusicConnected = true;
            renderConnectionsSection(node);
            BR.toast("Apple Music connected", "Your account is now linked", "ok");
            return;
          }
          connectBtn.disabled = false;
          connectBtn.textContent = "Connect Apple Music";
        }).catch(function() {
          connectBtn.disabled = false;
          connectBtn.textContent = "Connect Apple Music";
          BR.toast("Error", "Could not connect Apple Music", "err");
        });
      };
    }
  }

  function bindBandcampEmail(node) {
    var manageBtn = node.querySelector("#bcEmailManage");
    if (manageBtn) manageBtn.onclick = function() { BR.goTo("bandcamp-email"); };
  }

  function bindSecurity(node) {
    var _2fa = state._2fa || {};
    var enableBtn = node.querySelector("#twofaEnable");
    if (enableBtn && !_2fa.enabled) enableBtn.onclick = function() {
      window.API.setup2FA().then(function(res) {
        state._2fa = res;
        var sec = node.querySelector('.set-section[data-sec="security"]');
        if (sec) { sec.innerHTML = securitySection(); bindSecurity(node); }
      }).catch(function() { BR.toast("Error", "Could not set up 2FA", "err"); });
    };
    var verifyBtn = node.querySelector("#twofaVerify");
    if (verifyBtn) verifyBtn.onclick = function() {
      var code = (node.querySelector("#twofaCode") || {}).value || "";
      if (!code.match(/^\d{6}$/)) { BR.toast("Invalid code", "Enter a 6-digit code", "err"); return; }
      verifyBtn.disabled = true; verifyBtn.textContent = "Verifying…";
      window.API.verify2FA(code).then(function(res) {
        if (!res || !res.ok) {
          verifyBtn.disabled = false; verifyBtn.textContent = "Verify";
          BR.toast("Invalid code", (res && res.error) || "Check your authenticator app", "err");
          return;
        }
        state._2fa = res;
        var sec = node.querySelector('.set-section[data-sec="security"]');
        if (sec) { sec.innerHTML = securitySection(); bindSecurity(node); }
        BR.toast("2FA enabled", "Two-factor authentication is now active", "ok");
      }).catch(function() {
        verifyBtn.disabled = false; verifyBtn.textContent = "Verify";
        BR.toast("Invalid code", "Check your authenticator app", "err");
      });
    };
    var cancelBtn = node.querySelector("#twofaCancel");
    if (cancelBtn) cancelBtn.onclick = function() {
      delete (state._2fa || {}).setupSecret;
      var sec = node.querySelector('.set-section[data-sec="security"]');
      if (sec) { sec.innerHTML = securitySection(); bindSecurity(node); }
    };
    var disableBtn = node.querySelector("#twofaDisable");
    if (disableBtn) disableBtn.onclick = function() {
      if (!confirm("Disable two-factor authentication? This makes your account less secure.")) return;
      window.API.disable2FA().then(function() {
        state._2fa = { enabled: false };
        var sec = node.querySelector('.set-section[data-sec="security"]');
        if (sec) { sec.innerHTML = securitySection(); bindSecurity(node); }
        BR.toast("2FA disabled", "", "");
      }).catch(function() { BR.toast("Error", "Could not disable 2FA", "err"); });
    };
    loadSessions(node);
  }

  function arrayBufferToBase64Url(buf) {
    var bytes = new Uint8Array(buf);
    var str = '';
    for (var i = 0; i < bytes.byteLength; i++) str += String.fromCharCode(bytes[i]);
    return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function base64UrlToArrayBuffer(base64url) {
    if (!base64url) return new ArrayBuffer(0);
    var b64 = base64url.replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    var str = atob(b64);
    var buf = new ArrayBuffer(str.length);
    var view = new Uint8Array(buf);
    for (var i = 0; i < str.length; i++) view[i] = str.charCodeAt(i);
    return buf;
  }

  function prepareRegistrationOptions(opts) {
    var publicKey = Object.assign({}, opts);
    publicKey.challenge = base64UrlToArrayBuffer(publicKey.challenge);
    if (publicKey.user && typeof publicKey.user.id === 'string') {
      publicKey.user = Object.assign({}, publicKey.user, {
        id: base64UrlToArrayBuffer(publicKey.user.id)
      });
    }
    if (publicKey.excludeCredentials) {
      publicKey.excludeCredentials = publicKey.excludeCredentials.map(function(c) {
        return Object.assign({}, c, {
          id: base64UrlToArrayBuffer(c.id),
          type: c.type || 'public-key'
        });
      });
    }
    return publicKey;
  }

  function loadPasskeys(node) {
    window.API.getPasskeys().then(function(res) {
      state._passkeys = res.passkeys || [];
      var list = node.querySelector('#passkeysList');
      if (list) {
        // re-render just the list area without full section to avoid losing other state
        var pks = state._passkeys;
        var pkHtml = pks.length ? pks.map(function(pk) {
          var d = pk.deviceName || 'Passkey';
          var t = pk.createdAt ? new Date(pk.createdAt).toLocaleDateString() : '';
          return '<div class="set-passkey" style="display:flex;align-items:center;gap:8px;font-size:12px;padding:4px 0;border-top:1px solid var(--line);">' +
            '<span style="flex:1;color:var(--text)">' + esc(d) + (t ? ' <span style="color:var(--text-4)">· ' + esc(t) + '</span>' : '') + '</span>' +
            '<button class="btn btn-sm btn-ghost pk-del" data-pkid="' + esc(pk.id) + '" style="color:var(--err)">Remove</button>' +
          '</div>';
        }).join('') : '<div style="font-size:12px;color:var(--text-4);margin-top:4px">None added yet. Passkeys let you sign in with Touch ID, Face ID, YubiKey, etc.</div>';
        list.innerHTML = pkHtml;
        bindPasskeyDeletes(node);
      }
    }).catch(function() {});
  }

  function bindPasskeyDeletes(node) {
    var dels = node.querySelectorAll('.pk-del');
    dels.forEach(function(btn) {
      btn.onclick = function() {
        var id = btn.getAttribute('data-pkid');
        if (!id || !confirm('Remove this passkey? You will no longer be able to use it to sign in.')) return;
        btn.disabled = true;
        window.API.deletePasskey(id).then(function() {
          loadPasskeys(node);
          BR.toast('Passkey removed', '', 'ok');
        }).catch(function() {
          btn.disabled = false;
          BR.toast('Error', 'Could not remove passkey', 'err');
        });
      };
    });
  }

  function bindSecurity(node) {
    var _2fa = state._2fa || {};
    var enableBtn = node.querySelector("#twofaEnable");
    if (enableBtn && !_2fa.enabled) enableBtn.onclick = function() {
      window.API.setup2FA().then(function(res) {
        // normalize keys for the render logic (backend uses "secret", /status uses "setupSecret")
        state._2fa = { enabled: false, setupSecret: res.secret || res.setupSecret, qr: res.qr || null, uri: res.uri || null };
        var sec = node.querySelector('.set-section[data-sec="security"]');
        if (sec) { sec.innerHTML = securitySection(); bindSecurity(node); }
      }).catch(function() { BR.toast("Error", "Could not set up 2FA", "err"); });
    };
    var verifyBtn = node.querySelector("#twofaVerify");
    if (verifyBtn) verifyBtn.onclick = function() {
      var code = (node.querySelector("#twofaCode") || {}).value || "";
      if (!code.match(/^\d{6}$/)) { BR.toast("Invalid code", "Enter a 6-digit code", "err"); return; }
      verifyBtn.disabled = true; verifyBtn.textContent = "Verifying…";
      window.API.verify2FA(code).then(function(res) {
        if (!res || !res.ok) {
          verifyBtn.disabled = false; verifyBtn.textContent = "Verify";
          BR.toast("Invalid code", (res && res.error) || "Check your authenticator app", "err");
          return;
        }
        state._2fa = { enabled: true };
        var sec = node.querySelector('.set-section[data-sec="security"]');
        if (sec) { sec.innerHTML = securitySection(); bindSecurity(node); }
        BR.toast("2FA enabled", "Two-factor authentication is now active", "ok");
      }).catch(function() {
        verifyBtn.disabled = false; verifyBtn.textContent = "Verify";
        BR.toast("Invalid code", "Check your authenticator app", "err");
      });
    };
    var cancelBtn = node.querySelector("#twofaCancel");
    if (cancelBtn) cancelBtn.onclick = function() {
      delete (state._2fa || {}).setupSecret;
      delete (state._2fa || {}).secret;
      delete (state._2fa || {}).qr;
      var sec = node.querySelector('.set-section[data-sec="security"]');
      if (sec) { sec.innerHTML = securitySection(); bindSecurity(node); }
    };
    var disableBtn = node.querySelector("#twofaDisable");
    if (disableBtn) disableBtn.onclick = function() {
      if (!confirm("Disable two-factor authentication? This makes your account less secure.")) return;
      window.API.disable2FA().then(function() {
        state._2fa = { enabled: false };
        var sec = node.querySelector('.set-section[data-sec="security"]');
        if (sec) { sec.innerHTML = securitySection(); bindSecurity(node); }
        BR.toast("2FA disabled", "", "");
      }).catch(function() { BR.toast("Error", "Could not disable 2FA", "err"); });
    };

    // Passkeys
    var addPkBtn = node.querySelector("#addPasskeyBtn");
    if (addPkBtn) addPkBtn.onclick = function() {
      var name = prompt('Name this passkey (optional, e.g. "MacBook" or "iPhone"):', '') || '';
      addPkBtn.disabled = true; addPkBtn.textContent = 'Adding…';
      window.API.getPasskeyRegisterChallenge().then(function(opts) {
        if (!opts || !opts.challenge) throw new Error('bad challenge');
        return navigator.credentials.create({ publicKey: prepareRegistrationOptions(opts) });
      }).then(function(cred) {
        if (!cred) throw new Error('no credential');
        var payload = {
          id: cred.id,
          rawId: arrayBufferToBase64Url(cred.rawId),
          response: {
            clientDataJSON: arrayBufferToBase64Url(cred.response.clientDataJSON),
            attestationObject: arrayBufferToBase64Url(cred.response.attestationObject)
          },
          type: cred.type,
          clientExtensionResults: cred.getClientExtensionResults ? cred.getClientExtensionResults() : {},
          transports: (cred.response.getTransports ? cred.response.getTransports() : null)
        };
        return window.API.registerPasskey(payload, name);
      }).then(function(regRes) {
        if (!regRes || regRes.ok === false) throw new Error(regRes && regRes.error || 'register failed');
        BR.toast('Passkey added', regRes.deviceName || 'Passkey registered', 'ok');
        // refresh list
        loadPasskeys(node);
      }).catch(function(e) {
        console.error('passkey add failed', e);
        BR.toast('Passkey setup failed', (e && e.message) || 'Could not register passkey. Make sure your browser/device supports WebAuthn and you completed the prompt.', 'err');
      }).finally(function() {
        addPkBtn.disabled = false; addPkBtn.textContent = 'Add passkey';
      });
    };

    // initial bind deletes if list present
    bindPasskeyDeletes(node);

    loadSessions(node);
  }

  function bindPasswordChange(node) {
    var btn = node.querySelector("#changePassBtn");
    var form = node.querySelector("#changePassForm");
    if (btn && form) btn.onclick = function() { form.style.display = form.style.display === "none" ? "" : "none"; };
    var saveBtn = node.querySelector("#cpSave");
    if (saveBtn) saveBtn.onclick = function() {
      var cur = (node.querySelector("#cpCur") || {}).value || "";
      var newP = (node.querySelector("#cpNew") || {}).value || "";
      if (!cur || !newP) { BR.toast("Missing fields", "Fill in both fields", "err"); return; }
      if (newP.length < 8) { BR.toast("Too short", "Password must be at least 8 characters", "err"); return; }
      saveBtn.disabled = true; saveBtn.textContent = "Saving…";
      window.API.changePassword(cur, newP).then(function() {
        BR.toast("Password changed", "", "ok");
        if (form) form.style.display = "none";
        if (node.querySelector("#cpCur")) node.querySelector("#cpCur").value = "";
        if (node.querySelector("#cpNew")) node.querySelector("#cpNew").value = "";
        saveBtn.disabled = false; saveBtn.textContent = "Update password";
      }).catch(function() {
        BR.toast("Error", "Incorrect current password", "err");
        saveBtn.disabled = false; saveBtn.textContent = "Update password";
      });
    };
  }

  function loadSessions(node) {
    window.API.getSessions().then(function(res) {
      _sessions = res.sessions || [];
      var list = node.querySelector("#sessionsList");
      if (list) list.innerHTML = _sessions.length
        ? _sessions.map(renderSessionRow).join("")
        : '<div style="font-size:12px;color:var(--text-4);padding:8px 0">No other active sessions</div>';
      var cnt = node.querySelector("#sessionsCount");
      if (cnt) cnt.textContent = _sessions.length + ' device' + (_sessions.length === 1 ? '' : 's');
      bindSessionRevokes(node);
    }).catch(function() {});
  }

  function renderSessionRow(s) {
    var isCurrent = s.current;
    var icon = s.userAgent && s.userAgent.indexOf('Mobile') > -1 ? '📱' : s.userAgent && s.userAgent.indexOf('Windows') > -1 ? '💻' : '🖥';
    var time = s.createdAt ? ' · ' + new Date(s.createdAt).toLocaleDateString() : '';
    return '<div class="set-session">' +
      '<span style="font-size:14px">' + icon + '</span>' +
      '<div style="flex:1;font-size:12px;line-height:1.4">' +
        '<div style="color:var(--text)">' + esc(s.ip || 'Unknown') + (isCurrent ? ' <span style="color:var(--accent);font-size:11px">(this device)</span>' : '') + '</div>' +
        '<div style="color:var(--text-4);font-size:11px">' + esc(s.userAgent || 'Unknown browser') + time + '</div>' +
      '</div>' +
      (isCurrent ? '' : '<button class="btn btn-sm btn-ghost sess-revoke" data-sid="' + esc(s.id) + '" style="color:var(--err)">Revoke</button>') +
    '</div>';
  }

  function bindSessionRevokes(node) {
    $$(".sess-revoke", node).forEach(function(btn) {
      btn.onclick = function() {
        var sid = btn.dataset.sid; if (!sid) return;
        btn.disabled = true; btn.textContent = "Revoking…";
        window.API.revokeSession(sid).then(function() { loadSessions(node); })
          .catch(function() { btn.disabled = false; btn.textContent = "Revoke"; BR.toast("Error", "Could not revoke", "err"); });
      };
    });
    var refreshBtn = node.querySelector("#sessionsRefresh");
    if (refreshBtn) refreshBtn.onclick = function() { loadSessions(node); };
  }

  function bindBilling(node) {
    var subBtn = node.querySelector("#subscribeBtn");
    var checkoutForm = node.querySelector("#settingsCheckoutForm");
    if (checkoutForm) checkoutForm.onsubmit = function(e) {
      e.preventDefault();
      if (BR.startCheckout) BR.startCheckout(e.submitter || subBtn);
    };

    var portalBtn = node.querySelector("#manageSubBtn");
    if (portalBtn) portalBtn.onclick = function() {
      portalBtn.disabled = true; portalBtn.textContent = "Loading…";
      window.API.openPortal().then(function(res) {
        if (res.url) { window.location.href = res.url; }
        else { BR.toast("Error", res.error || "Could not open portal", "err"); portalBtn.disabled = false; portalBtn.textContent = "Manage"; }
      }).catch(function() { BR.toast("Error", "Could not open portal", "err"); portalBtn.disabled = false; portalBtn.textContent = "Manage"; });
    };

    var inp = node.querySelector("#discountCodeInput");
    var btn = node.querySelector("#redeemCodeBtn");
    var errEl = node.querySelector("#codeErr");
    if (!btn || !inp) return;
    btn.onclick = function() {
      var code = inp.value.trim().toUpperCase();
      if (!code) { if (errEl) { errEl.textContent = "Enter a code"; errEl.classList.add("show"); } return; }
      btn.disabled = true; btn.textContent = "Applying…";
      if (errEl) errEl.classList.remove("show");
      window.API.redeemCode(code).then(function(res) {
        if (res.ok) {
          _billing = { status: res.status, appliedCode: code };
          if (state._profile) { state._profile.subscriptionStatus = res.status; state._profile.appliedDiscountCode = code; }
          var sec = node.querySelector('.set-section[data-sec="billing"]');
          if (sec) { sec.innerHTML = billingSection(); bindBilling(node); }
          BR.toast("Code applied!", res.description || (res.percentOff >= 100 ? "Beta access activated — enjoy!" : res.percentOff + "% off applied"), "ok");
        } else {
          if (errEl) { errEl.textContent = res.error || "Invalid code"; errEl.classList.add("show"); }
          btn.disabled = false; btn.textContent = "Apply";
        }
      }).catch(function() {
        if (errEl) { errEl.textContent = "Something went wrong"; errEl.classList.add("show"); }
        btn.disabled = false; btn.textContent = "Apply";
      });
    };
    inp.onkeydown = function(e) { if (e.key === "Enter") btn.click(); };
  }

  function bindProfile(node) {
    var saveBtn = node.querySelector("#profSave");
    if (saveBtn) saveBtn.onclick = function() {
      var u = (node.querySelector("#profUsername") || {}).value || "";
      var d = (node.querySelector("#profDisplayName") || {}).value || "";
      var em = (node.querySelector("#profEmail") || {}).value || "";
      saveBtn.textContent = "Saving…"; saveBtn.disabled = true;
      window.API.updateProfile({ username: u, displayName: d, email: em }).then(function() {
        state._profile = Object.assign(state._profile || {}, { username: u, displayName: d, email: em });
        if (state.user) { state.user.displayName = d; state.user.email = em; state.user.username = u; }
        BR.renderRail();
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
      }).catch(function() { BR.toast("Error", "Incorrect current password", "err"); passBtn.textContent = "Change password"; passBtn.disabled = false; });
    };
    var avUpload = node.querySelector("#avatarUpload");
    if (avUpload) avUpload.onchange = function() {
      var f = avUpload.files && avUpload.files[0]; if (!f) return;
      if (f.size > 500 * 1024) {
        BR.toast("Image too large", "Please choose an image under 500 KB", "err");
        avUpload.value = "";
        return;
      }
      var r = new FileReader();
      r.onload = function() {
        window.API.uploadAvatar(r.result).then(function(res) {
          var url = res.avatarUrl || r.result;
          state._profileAvatar = url;
          if (state.user) state.user.avatarUrl = url;
          var av = node.querySelector("#profileAvatar");
          if (av) av.style.backgroundImage = "url(" + url + ")";
          BR.renderRail();
          BR.toast("Avatar updated", "", "ok");
        }).catch(function() { BR.toast("Error", "Could not save avatar", "err"); });
      };
      r.readAsDataURL(f);
    };
  }

  function bindDanger(node) {
    $$("[data-danger]", node).forEach(function(b) {
      b.onclick = function() {
        var c = node.querySelector('.danger-confirm[data-confirm="' + b.dataset.danger + '"]');
        if (!c) return;
        c.classList.toggle("show");
        if (c.classList.contains("show")) setTimeout(function() { c.querySelector("input").focus(); }, 60);
      };
    });
    $$("[data-do]", node).forEach(function(b) {
      b.onclick = function() {
        var c = b.closest(".danger-confirm"), val = c.querySelector("input").value.trim();
        if (val !== "DELETE") { c.querySelector("input").classList.add("error"); BR.toast("Type DELETE to confirm", "", "err"); return; }
        if (b.dataset.do === "wipe") {
          window.API.wipeLibrary().then(function() {
            state.libArtists.length = 0; state.libLabels.length = 0;
            BR.toast("Library wiped", "", "ok"); BR.renderRail();
          }).catch(function() { BR.toast("Wipe failed", "", "err"); });
        } else if (b.dataset.do === "account") {
          window.API.deleteAccount().then(function() {
            BR.toast("Account deleted", "Goodbye.", "ok");
            setTimeout(function() { window.API.logout().finally(function() { location.reload(); }); }, 1500);
          }).catch(function() { BR.toast("Error", "Could not delete account", "err"); });
        }
        c.classList.remove("show"); c.querySelector("input").value = "";
      };
    });
  }
})();
