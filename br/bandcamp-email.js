/* BandRaven — Bandcamp email import */
(function () {
  const BR = window.BR, IC = BR.IC, state = BR.state, esc = BR.esc;

  var status = null;
  var lastResult = null;

  var PROVIDERS = {
    gmail: {
      label: "Gmail / Google Workspace",
      host: "imap.gmail.com",
      port: 993,
      secure: true,
      helpUrl: "https://myaccount.google.com/apppasswords",
      hint: "Use your full Gmail address and a Google app password.",
    },
    icloud: {
      label: "iCloud Mail",
      host: "imap.mail.me.com",
      port: 993,
      secure: true,
      helpUrl: "https://support.apple.com/en-us/102654",
      hint: "Use your iCloud email and an Apple app-specific password.",
    },
    outlook: {
      label: "Outlook / Hotmail",
      host: "outlook.office365.com",
      port: 993,
      secure: true,
      helpUrl: "https://support.microsoft.com/en-gb/office/pop-imap-and-smtp-settings-for-outlook-com-d088b986-291d-42b8-9564-9c414e2aa040",
      hint: "Enable IMAP in Outlook.com settings, then use an app password if your account requires one.",
    },
    yahoo: {
      label: "Yahoo Mail",
      host: "imap.mail.yahoo.com",
      port: 993,
      secure: true,
      helpUrl: "https://help.yahoo.com/kb/new-yahoo-mail/imap-smtp-settings-article-sln4075.html",
      hint: "Use your full Yahoo address and generate an app password if prompted.",
    },
    custom: {
      label: "Custom IMAP",
      host: "",
      port: 993,
      secure: true,
      helpUrl: "",
      hint: "Enter the IMAP settings from your email provider.",
    },
  };

  function renderStatusCard() {
    var st = status || {};
    if (!st.connected) {
      return '<div class="bc-page-status">' +
        '<div class="bc-page-logo">' + (IC.bandcamp || IC.link) + '</div>' +
        '<div class="bc-page-status-main">' +
          '<div class="bc-page-status-title">No email account connected</div>' +
          '<div class="bc-page-status-copy">Connect an IMAP mailbox and BandRaven will scan Bandcamp receipts for artist names.</div>' +
        '</div>' +
        '<span class="chip"><span class="dot"></span>Manual setup</span>' +
      '</div>';
    }

    var last = st.lastSyncedAt ? new Date(st.lastSyncedAt).toLocaleString() : "Never";
    var imports = Number(st.imports || 0);
    return '<div class="bc-page-status">' +
      '<div class="bc-page-logo">' + (IC.bandcamp || IC.link) + '</div>' +
      '<div class="bc-page-status-main">' +
        '<div class="bc-page-status-title">' + esc(st.username || st.host || "Connected mailbox") + '</div>' +
        '<div class="bc-page-status-copy">' + imports + ' imported receipt' + (imports === 1 ? '' : 's') + ' · Last sync: ' + esc(last) + '</div>' +
        (st.lastError ? '<div class="bc-page-status-warn">Last issue: ' + esc(st.lastError) + '</div>' : '') +
      '</div>' +
      '<div class="bc-page-status-actions">' +
        (st.autoSync ? '<span class="chip ok"><span class="dot"></span>Auto-sync</span>' : '<span class="chip"><span class="dot"></span>Manual</span>') +
        '<button class="btn btn-sm btn-primary" id="bcPageSync">' + (IC.sync || "") + ' Import now</button>' +
        '<button class="btn btn-sm btn-ghost" id="bcPageDisconnect">Disconnect</button>' +
      '</div>' +
    '</div>';
  }

  function renderResult() {
    if (!lastResult) return "";
    return '<div class="bc-result-grid">' +
      stat("Scanned", lastResult.scanned || 0) +
      stat("Bandcamp hits", lastResult.found || 0) +
      stat("Receipts saved", lastResult.imported || 0) +
      stat("Artists added", lastResult.addedArtists || 0) +
    '</div>' +
    (lastResult.limitHit ? '<div class="bc-page-note warn">Artist limit reached before every discovered artist could be added.</div>' : '');
  }

  function stat(label, value) {
    return '<div class="bc-result-stat"><span>' + esc(label) + '</span><strong>' + esc(value) + '</strong></div>';
  }

  function renderForm() {
    var st = status || {};
    var provider = selectedProvider(st);
    var preset = PROVIDERS[provider] || PROVIDERS.custom;
    var help = preset.helpUrl
      ? '<a class="bc-help-link" id="bcPageHelpLink" href="' + esc(preset.helpUrl) + '" target="_blank" rel="noopener">Get app password</a>'
      : '<a class="bc-help-link muted" id="bcPageHelpLink">Use your provider settings</a>';
    return '<div class="bc-import-panel">' +
      '<div class="bc-panel-head">' +
        '<div><p class="eyebrow">Mailbox</p><h2>' + (st.connected ? 'Update connection' : 'Connect email') + '</h2></div>' +
        '<p>Pick your provider, paste an app password, and BandRaven will test the mailbox before saving anything.</p>' +
      '</div>' +
      '<div class="bc-email-grid">' +
        providerField(provider) +
        field("bcPageUser", "Email address", st.username || "", "you@example.com", "email") +
        field("bcPagePass", st.connected ? "New app password" : "App password", "", "", "password", "", help) +
        '<div class="bc-provider-hint wide" id="bcProviderHint">' + esc(preset.hint) + '</div>' +
        '<div class="bc-server-row wide">' +
          field("bcPageHost", "IMAP host", st.host || preset.host, "imap.example.com", "text") +
          field("bcPagePort", "Port", st.port || preset.port, "", "number") +
        '</div>' +
        field("bcPageMailbox", "Mailbox", st.mailbox || "INBOX", "", "text", "wide") +
      '</div>' +
      '<div class="bc-email-checks">' +
        '<label><input id="bcPageSecure" type="checkbox" ' + (st.secure === false ? '' : 'checked') + ' /> TLS</label>' +
        '<label><input id="bcPageAuto" type="checkbox" ' + (st.autoSync ? 'checked' : '') + ' /> Auto-sync when opening BandRaven</label>' +
      '</div>' +
      '<div class="bc-email-actions">' +
        '<button class="btn btn-primary" id="bcPageConnect">' + (st.connected ? 'Update & test' : 'Connect & test') + '</button>' +
        '<div class="bc-email-result" id="bcPageMessage"></div>' +
      '</div>' +
    '</div>';
  }

  function field(id, label, value, placeholder, type, extraClass, extraHtml) {
    return '<div class="bc-email-field ' + (extraClass || '') + '">' +
      '<div class="bc-field-head"><label for="' + id + '">' + esc(label) + '</label>' + (extraHtml || "") + '</div>' +
      '<input class="input" id="' + id + '" type="' + (type || "text") + '" value="' + esc(value == null ? "" : value) + '" placeholder="' + esc(placeholder || "") + '" />' +
    '</div>';
  }

  function providerField(value) {
    return '<div class="bc-email-field wide">' +
      '<label for="bcPageProvider">Email provider</label>' +
      '<select class="input" id="bcPageProvider">' +
        Object.keys(PROVIDERS).map(function(key) {
          return '<option value="' + esc(key) + '"' + (key === value ? ' selected' : '') + '>' + esc(PROVIDERS[key].label) + '</option>';
        }).join("") +
      '</select>' +
    '</div>';
  }

  function selectedProvider(st) {
    var p = String((st && st.provider) || "").toLowerCase();
    if (p && p !== "custom" && PROVIDERS[p]) return p;
    var host = String((st && st.host) || "").toLowerCase();
    var matched = Object.keys(PROVIDERS).find(function(key) {
      return key !== "custom" && PROVIDERS[key].host === host;
    });
    if (matched) return matched;
    return st && st.connected ? "custom" : "gmail";
  }

  function renderPage() {
    if (BR.isFeatureOwner && !BR.isFeatureOwner()) {
      return '<div class="wrap"><div class="empty"><h2>Not available yet</h2><p>Bandcamp email import is in private testing.</p><button class="btn btn-primary" onclick="BR.goTo(\'releases\')">Back to releases</button></div></div>';
    }
    return '<div class="wrap bc-import-page">' +
      '<div class="page-head">' +
        '<div><p class="eyebrow">Bandcamp</p><h1>Email <i>import</i></h1></div>' +
        '<button class="btn btn-sm btn-ghost" id="bcPageRefresh">' + (IC.sync || "") + ' Refresh</button>' +
      '</div>' +
      '<div class="bc-page-grid">' +
        '<div>' +
          renderStatusCard() +
          '<div class="bc-page-note">BandRaven reads matching Bandcamp receipt messages, extracts artist names, and adds new artists through the same library limits and duplicate checks as manual imports.</div>' +
          renderResult() +
        '</div>' +
        renderForm() +
      '</div>' +
    '</div>';
  }

  function refresh(node) {
    return window.API.getBandcampEmailImport().then(function(res) {
      status = res || { connected: false };
      if (node) rerender(node);
      return status;
    }).catch(function() {
      status = { connected: false };
      if (node) rerender(node);
    });
  }

  function rerender(node) {
    node.innerHTML = renderPage();
    bind(node);
  }

  function bind(node) {
    var refreshBtn = node.querySelector("#bcPageRefresh");
    if (refreshBtn) refreshBtn.onclick = function() {
      refreshBtn.disabled = true;
      refreshBtn.textContent = "Refreshing...";
      refresh(node).finally(function() {
        refreshBtn.disabled = false;
      });
    };

    var connectBtn = node.querySelector("#bcPageConnect");
    if (connectBtn) connectBtn.onclick = function() { connect(node, connectBtn); };

    var providerSelect = node.querySelector("#bcPageProvider");
    if (providerSelect) providerSelect.onchange = function() { applyProvider(node, providerSelect.value); };

    var syncBtn = node.querySelector("#bcPageSync");
    if (syncBtn) syncBtn.onclick = function() { sync(node, syncBtn); };

    var disconnectBtn = node.querySelector("#bcPageDisconnect");
    if (disconnectBtn) disconnectBtn.onclick = function() { disconnect(node, disconnectBtn); };
  }

  function connect(node, btn) {
    var msg = node.querySelector("#bcPageMessage");
    var password = value(node, "#bcPagePass");
    if (!value(node, "#bcPageHost") || !value(node, "#bcPageUser") || !password) {
      if (msg) msg.textContent = "Host, username, and app password are required.";
      return;
    }
    btn.disabled = true;
    btn.textContent = "Testing...";
    if (msg) msg.textContent = "Opening IMAP mailbox...";
    window.API.connectBandcampEmail({
      host: value(node, "#bcPageHost"),
      port: Math.max(1, Math.min(65535, parseInt(value(node, "#bcPagePort") || "993", 10) || 993)),
      provider: value(node, "#bcPageProvider") || "custom",
      secure: checked(node, "#bcPageSecure"),
      username: value(node, "#bcPageUser"),
      password: password,
      mailbox: value(node, "#bcPageMailbox") || "INBOX",
      autoSync: checked(node, "#bcPageAuto"),
    }).then(function(res) {
      if (!res || !res.ok) {
        if (msg) msg.textContent = (res && (res.message || res.error)) || "Could not connect.";
        btn.disabled = false;
        btn.textContent = status && status.connected ? "Update & test" : "Connect & test";
        return;
      }
      status = res;
      lastResult = null;
      rerender(node);
      BR.toast("Bandcamp email connected", "Run an import to add artists from receipts.", "ok");
    }).catch(function() {
      if (msg) msg.textContent = "Could not connect to that IMAP mailbox.";
      btn.disabled = false;
      btn.textContent = status && status.connected ? "Update & test" : "Connect & test";
    });
  }

  function applyProvider(node, provider) {
    var preset = PROVIDERS[provider] || PROVIDERS.custom;
    var host = node.querySelector("#bcPageHost");
    var port = node.querySelector("#bcPagePort");
    var secure = node.querySelector("#bcPageSecure");
    var hint = node.querySelector("#bcProviderHint");
    var help = node.querySelector("#bcPageHelpLink");
    if (host && preset.host) host.value = preset.host;
    if (port) port.value = preset.port || 993;
    if (secure) secure.checked = preset.secure !== false;
    if (hint) hint.textContent = preset.hint || "";
    if (help) {
      if (preset.helpUrl) {
        help.textContent = "Get app password";
        help.setAttribute("href", preset.helpUrl);
        help.setAttribute("target", "_blank");
        help.setAttribute("rel", "noopener");
        help.classList.remove("muted");
      } else {
        help.textContent = "Use your provider settings";
        help.removeAttribute("href");
        help.removeAttribute("target");
        help.removeAttribute("rel");
        help.classList.add("muted");
      }
    }
  }

  function sync(node, btn) {
    btn.disabled = true;
    btn.textContent = "Importing...";
    window.API.syncBandcampEmail({ maxMessages: 200 }).then(function(res) {
      if (!res || !res.ok) {
        BR.toast("Import failed", (res && (res.message || res.error)) || "Could not scan Bandcamp email.", "err");
        btn.disabled = false;
        btn.textContent = "Import now";
        return;
      }
      lastResult = res;
      status = Object.assign({}, status || {}, {
        connected: true,
        lastSyncedAt: new Date().toISOString(),
        lastError: res.limitHit ? "artist_limit_reached" : null,
        imports: Number((status && status.imports) || 0) + Number(res.imported || 0),
      });
      window.API.getArtists().then(function(a) {
        if (Array.isArray(a.artists)) {
          state.libArtists = a.artists;
          BR.renderRail();
        }
      }).catch(function() {});
      rerender(node);
      BR.toast("Bandcamp import complete", "Added " + (res.addedArtists || 0) + " artists from " + (res.scanned || 0) + " scanned emails.", res.limitHit ? "err" : "ok");
    }).catch(function() {
      btn.disabled = false;
      btn.textContent = "Import now";
      BR.toast("Import failed", "Could not scan Bandcamp email.", "err");
    });
  }

  function disconnect(node, btn) {
    if (!confirm("Disconnect Bandcamp email import? Stored IMAP credentials and import history will be removed.")) return;
    btn.disabled = true;
    btn.textContent = "Disconnecting...";
    window.API.disconnectBandcampEmail().then(function() {
      status = { connected: false, imports: 0 };
      lastResult = null;
      rerender(node);
      BR.toast("Bandcamp email disconnected", "", "ok");
    }).catch(function() {
      btn.disabled = false;
      btn.textContent = "Disconnect";
      BR.toast("Error", "Could not disconnect Bandcamp email.", "err");
    });
  }

  function value(node, sel) {
    var el = node.querySelector(sel);
    return el && el.value ? el.value.trim() : "";
  }

  function checked(node, sel) {
    var el = node.querySelector(sel);
    return !!(el && el.checked);
  }

  BR.pages["bandcamp-email"] = {
    render: function() {
      return renderPage();
    },
    init: function(node) {
      if (BR.isFeatureOwner && !BR.isFeatureOwner()) return;
      bind(node);
      refresh(node);
    },
  };
})();
