/* BandRaven — owner-only admin panel */
(function () {
  var BR = window.BR, IC = BR.IC, state = BR.state, esc = BR.esc, $ = BR.$, $$ = BR.$$;
  var overview = null;
  var diagnostics = null;
  var users = [];
  var activeQuery = "";

  function isOwner() {
    return BR.canAccessAdmin();
  }

  function accountLabel(user) {
    return user.display_name || user.username || user.id || "this account";
  }

  function fmtDate(v) {
    if (!v) return "";
    try { return new Date(v).toLocaleString(); } catch (_) { return String(v); }
  }

  function n(v) {
    var num = Number(v || 0);
    return Number.isFinite(num) ? num.toLocaleString() : "0";
  }

  function planChip(status) {
    var s = status || "free";
    var cls = s === "pro" || s === "beta" ? "ok" : "";
    return '<span class="chip mono ' + cls + '">' + esc(s) + '</span>';
  }

  function renderStat(label, value, sub) {
    return '<div class="admin-stat">' +
      '<div class="admin-stat-value">' + esc(value) + '</div>' +
      '<div class="admin-stat-label">' + esc(label) + '</div>' +
      (sub ? '<div class="admin-stat-sub">' + esc(sub) + '</div>' : '') +
    '</div>';
  }

  function renderOverview() {
    if (!overview) return '<div class="admin-loading">Loading admin data...</div>';
    var t = overview.totals || {};
    var plans = overview.plans || [];
    var signups = overview.signups || [];
    return '<section class="admin-band">' +
      '<div class="admin-stats">' +
        renderStat("Users", n(t.users), "total accounts") +
        renderStat("Active Sessions", n(t.active_sessions), "currently valid") +
        renderStat("Releases", n(t.releases), "tracked rows") +
        renderStat("Library Items", n(Number(t.artists || 0) + Number(t.labels || 0)), n(t.artists) + " artists / " + n(t.labels) + " labels") +
        renderStat("Apple Music", n(t.apple_connected), "connected users") +
      '</div>' +
      '<div class="admin-sheets">' +
        '<div class="admin-sheet"><div class="admin-sheet-head"><span class="eyebrow">Plans</span></div>' +
          '<div class="admin-minirows">' + (plans.length ? plans.map(function(p) {
            return '<div><span>' + esc(p.status || "free") + '</span><b>' + n(p.count) + '</b></div>';
          }).join("") : '<div><span>No data</span><b>0</b></div>') + '</div></div>' +
        '<div class="admin-sheet"><div class="admin-sheet-head"><span class="eyebrow">Signups</span></div>' +
          '<div class="admin-minirows">' + (signups.length ? signups.slice(0, 10).map(function(d) {
            return '<div><span>' + esc(d.day) + '</span><b>' + n(d.count) + '</b></div>';
          }).join("") : '<div><span>Last 30 days</span><b>0</b></div>') + '</div></div>' +
      '</div>' +
    '</section>';
  }

  function renderServiceChip(label, ok) {
    return '<span class="chip mono ' + (ok ? 'ok' : 'err') + '"><span class="dot"></span>' + esc(label) + '</span>';
  }

  function renderDiagnostics() {
    if (!diagnostics) return '<section class="admin-diagnostics admin-loading">Loading launch diagnostics...</section>';
    var cfg = diagnostics.config || {};
    var services = cfg.services || {};
    var warnings = cfg.warnings || [];
    var errors = cfg.errors || [];
    var matching = diagnostics.matching || {};
    var db = diagnostics.checks && diagnostics.checks.database;
    var serviceRows = [
      ["Database", db && db.ok],
      ["CORS", services.cors],
      ["Email", services.email],
      ["Stripe", services.stripe],
      ["Apple", services.appleMusic],
      ["Discogs", services.discogs],
    ];
    var matchingRows = [
      ["Lookups", matching.totalLookups],
      ["Matched", matching.matchedCount],
      ["Abstained", matching.abstainedCount],
      ["Dual source", matching.dualSourceCount],
      ["Bandcamp only", matching.bandcampOnlyCount],
      ["Apple only", matching.appleOnlyCount],
      ["Discogs only", matching.discogsOnlyCount],
    ];
    return '<section class="admin-diagnostics">' +
      '<div class="admin-diagnostics-head">' +
        '<div><p class="eyebrow">Launch Diagnostics</p><h2>' + (diagnostics.ok ? 'Ready' : 'Needs attention') + '</h2>' +
          '<p>Generated ' + esc(fmtDate(diagnostics.generatedAt)) + ' · ' + esc(diagnostics.environment || "") + '</p></div>' +
        '<span class="chip mono ' + (diagnostics.ok ? 'ok' : 'err') + '"><span class="dot"></span>' + (diagnostics.ok ? 'Ready' : 'Blocked') + '</span>' +
      '</div>' +
      '<div class="admin-diagnostic-services">' + serviceRows.map(function(row) {
        return renderServiceChip(row[0], !!row[1]);
      }).join("") + '</div>' +
      '<div class="admin-diagnostic-grid">' +
        '<div class="admin-sheet"><div class="admin-sheet-head"><span class="eyebrow">Matching Counters</span></div>' +
          '<div class="admin-minirows">' + matchingRows.map(function(row) {
            return '<div><span>' + esc(row[0]) + '</span><b>' + n(row[1]) + '</b></div>';
          }).join("") + '</div></div>' +
        '<div class="admin-sheet"><div class="admin-sheet-head"><span class="eyebrow">Warnings</span></div>' +
          '<div class="admin-diagnostic-notes">' +
            (errors.length ? errors.map(function(msg) { return '<div class="admin-note err">' + esc(msg) + '</div>'; }).join("") : '') +
            (warnings.length ? warnings.map(function(msg) { return '<div class="admin-note warn">' + esc(msg) + '</div>'; }).join("") : '') +
            (!errors.length && !warnings.length ? '<div class="admin-note ok">No launch readiness warnings.</div>' : '') +
          '</div></div>' +
      '</div>' +
    '</section>';
  }

  function renderUsersTable() {
    if (!users.length) return '<div class="admin-empty">No matching accounts.</div>';
    return '<div class="admin-table-wrap"><table class="admin-table">' +
      '<thead><tr><th>Account</th><th>Plan</th><th>Library</th><th>Sessions</th><th>Apple</th><th>Created</th><th></th></tr></thead>' +
      '<tbody>' + users.map(function(u) {
        return '<tr data-user-id="' + esc(u.id) + '">' +
          '<td><div class="admin-user-main"><b>' + esc(accountLabel(u)) + '</b><small>' + esc(u.username || u.id || "") + '</small></div></td>' +
          '<td>' + planChip(u.subscription_status) + (u.applied_discount_code ? '<div class="admin-code mono">' + esc(u.applied_discount_code) + '</div>' : '') + '</td>' +
          '<td><span class="mono">' + n(u.artists) + '</span> artists<br><span class="mono">' + n(u.labels) + '</span> labels<br><span class="mono">' + n(u.releases) + '</span> releases</td>' +
          '<td class="mono">' + n(u.active_sessions) + '</td>' +
          '<td>' + (u.apple_connected ? '<span class="chip ok"><span class="dot"></span>Connected</span>' : '<span class="chip"><span class="dot"></span>Off</span>') + '</td>' +
          '<td>' + esc(fmtDate(u.created_at)) + '</td>' +
          '<td><button class="btn btn-sm admin-open-user" data-user-id="' + esc(u.id) + '">Open</button></td>' +
        '</tr>';
      }).join("") + '</tbody></table></div>';
  }

  function renderShell() {
    if (!isOwner()) {
      return '<div class="wrap"><div class="page-head"><div><p class="eyebrow">Admin</p><h1>Forbidden</h1></div></div><div class="admin-empty">This panel is owner-only.</div></div>';
    }
    return '<div class="wrap admin-wrap">' +
      '<div class="page-head admin-head"><div><p class="eyebrow">Owner Console</p><h1>Admin</h1></div>' +
        '<div class="admin-head-actions">' +
          '<a class="btn btn-sm" id="adminCsv" href="/admin/users?format=csv" target="_blank">' + (IC.download || IC.ext || "") + ' Export CSV</a>' +
          '<button class="btn btn-sm btn-primary" id="adminRefresh">' + (IC.sync || "") + ' Refresh</button>' +
        '</div></div>' +
      '<div id="adminOverview">' + renderOverview() + '</div>' +
      '<div id="adminDiagnostics">' + renderDiagnostics() + '</div>' +
      (BR.launchWaitlist?.renderOwner() || "") +
      '<section class="admin-users">' +
        '<div class="admin-section-head"><div><p class="eyebrow">Accounts</p><h2>Users</h2></div>' +
          '<div class="admin-search"><span>' + (IC.search || "") + '</span><input class="input" id="adminSearch" placeholder="Search name, username or ID…" value="' + esc(activeQuery) + '" /></div></div>' +
        '<div id="adminUsersTable">' + renderUsersTable() + '</div>' +
      '</section>' +
    '</div>';
  }

  function bind(node) {
    var refresh = node.querySelector("#adminRefresh");
    if (refresh) refresh.onclick = function() { load(node, true); };
    var csv = node.querySelector("#adminCsv");
    if (csv) csv.href = "/admin/users?format=csv" + (activeQuery ? "&q=" + encodeURIComponent(activeQuery) : "");

    var search = node.querySelector("#adminSearch");
    if (search) {
      var timer = null;
      search.oninput = function() {
        clearTimeout(timer);
        timer = setTimeout(function() {
          activeQuery = search.value.trim();
          loadUsers(node);
        }, 220);
      };
    }

    $$(".admin-open-user", node).forEach(function(btn) {
      btn.onclick = function() { openUser(btn.dataset.userId); };
    });
  }

  function paint(node) {
    node.innerHTML = renderShell();
    bind(node);
    BR.launchWaitlist?.bindOwner(node);
  }

  function load(node, noisy) {
    if (!isOwner()) { paint(node); return; }
    Promise.all([
      window.API.adminOverview(),
      window.API.adminDiagnostics(),
      window.API.adminUsers(activeQuery, 100),
    ]).then(function(res) {
      if (!res[0].ok || res[1].status === 403 || !res[2].ok) throw new Error("Forbidden");
      overview = res[0];
      diagnostics = res[1];
      users = res[2].users || [];
      paint(node);
      if (noisy) BR.toast("Admin refreshed", "", "ok");
    }).catch(function() {
      BR.toast("Admin unavailable", "Could not load owner console", "err");
    });
  }

  function loadUsers(node) {
    window.API.adminUsers(activeQuery, 100).then(function(res) {
      if (!res.ok) throw new Error("Forbidden");
      users = res.users || [];
      var tbl = node.querySelector("#adminUsersTable");
      if (tbl) tbl.innerHTML = renderUsersTable();
      var csv = node.querySelector("#adminCsv");
      if (csv) csv.href = "/admin/users?format=csv" + (activeQuery ? "&q=" + encodeURIComponent(activeQuery) : "");
      bind(node);
    }).catch(function() { BR.toast("Search failed", "", "err"); });
  }

  function openUser(id) {
    if (!id) return;
    window.API.adminUserDetail(id).then(function(res) {
      if (!res.ok) throw new Error("Could not load user");
      var u = res.user || {};
      var sessions = res.sessions || [];
      var releases = res.recentReleases || [];
      BR.openSheet(
        '<div class="admin-detail">' +
          '<button class="sheet-close" id="sheetClose">' + IC.x + '</button>' +
          '<div class="admin-detail-head"><p class="eyebrow">Account</p><h2>' + esc(accountLabel(u)) + '</h2><p>' + esc(u.username || u.id || "") + '</p></div>' +
          '<div class="admin-detail-grid">' +
            renderStat("Artists", n(u.artists), "") +
            renderStat("Labels", n(u.labels), "") +
            renderStat("Releases", n(u.releases), "") +
          '</div>' +
          '<div class="admin-controls">' +
            '<div class="admin-plan-row">' +
              '<label><span>Plan override</span>' +
                '<select class="input" id="adminPlan">' +
                  '<option value="free">free</option>' +
                  '<option value="beta">beta</option>' +
                  '<option value="pro">pro — no billing required</option>' +
                '</select>' +
              '</label>' +
              '<label class="admin-check"><input type="checkbox" id="adminIsAdmin" /> <span>Legacy admin flag (does not grant access)</span></label>' +
            '</div>' +
            '<div class="admin-control-row">' +
              '<button class="btn btn-sm btn-primary" id="adminSaveUser">Save changes</button>' +
              '<button class="btn btn-sm" id="adminRevokeSessions">Revoke sessions</button>' +
            '</div>' +
            '<div class="admin-danger-row">' +
              '<button class="btn btn-sm btn-danger" id="adminWipeLibrary">Wipe library</button>' +
              '<button class="btn btn-sm btn-danger" id="adminDeleteUser">Delete account</button>' +
            '</div>' +
          '</div>' +
          '<div class="admin-detail-section"><p class="eyebrow">Sessions</p>' +
            (sessions.length ? sessions.map(function(s) {
              return '<div class="admin-detail-row"><b>' + esc(s.ip || "Unknown IP") + '</b><span>' + esc(fmtDate(s.created_at)) + '</span><small>' + esc(s.user_agent || "") + '</small></div>';
            }).join("") : '<div class="admin-empty compact">No sessions.</div>') +
          '</div>' +
          '<div class="admin-detail-section"><p class="eyebrow">Recent Releases</p>' +
            (releases.length ? releases.map(function(r) {
              return '<div class="admin-detail-row"><b>' + esc(r.artist_name || "") + ' - ' + esc(r.title || "") + '</b><span>' + esc(r.source || "") + (r.release_date ? ' / ' + esc(r.release_date) : '') + '</span><small>' + esc(r.label || "") + '</small></div>';
            }).join("") : '<div class="admin-empty compact">No releases.</div>') +
          '</div>' +
        '</div>'
      );
      $("#sheetClose").onclick = BR.closeSheet;
      $("#scrim").onclick = BR.closeSheet;
      var plan = $("#adminPlan"); if (plan) plan.value = u.subscription_status || "free";
      var adm = $("#adminIsAdmin"); if (adm) adm.checked = !!u.is_admin;
      var save = $("#adminSaveUser");
      if (save) save.onclick = function() {
        save.disabled = true; save.textContent = "Saving...";
        window.API.adminUpdateUser(id, { subscriptionStatus: plan.value, isAdmin: !!adm.checked }).then(function(r) {
          if (!r.ok) throw new Error("Save failed");
          BR.toast("Account updated", accountLabel(u), "ok");
          BR.closeSheet();
          var view = $("#view > .view-enter");
          if (view) load(view);
        }).catch(function() { save.disabled = false; save.textContent = "Save"; BR.toast("Save failed", "", "err"); });
      };
      var revoke = $("#adminRevokeSessions");
      if (revoke) revoke.onclick = function() {
        if (!confirm("Revoke this user's other active sessions?")) return;
        window.API.adminRevokeSessions(id).then(function(r) {
          if (!r.ok) throw new Error("Revoke failed");
          BR.toast("Sessions revoked", "", "ok");
          BR.closeSheet();
        }).catch(function() { BR.toast("Revoke failed", "", "err"); });
      };
      var wipe = $("#adminWipeLibrary");
      if (wipe) wipe.onclick = function() {
        if (!confirm("Wipe this user's artists, labels, and releases?")) return;
        window.API.adminWipeLibrary(id).then(function(r) {
          if (!r.ok) throw new Error(r.error || "Wipe failed");
          BR.toast("Library wiped", accountLabel(u), "ok");
          BR.closeSheet();
          var view = $("#view > .view-enter");
          if (view) load(view);
        }).catch(function() { BR.toast("Wipe failed", "The server refused or failed the request", "err"); });
      };
      var del = $("#adminDeleteUser");
      if (del) del.onclick = function() {
        if (!confirm("Permanently delete " + (u.username || u.id || "this account") + "?\n\nThis removes the account, all their library data, and all sessions. This cannot be undone.")) return;
        del.disabled = true; del.textContent = "Deleting…";
        window.API.adminDeleteUser(id).then(function(r) {
          if (!r.ok) throw new Error(r.error || "Delete failed");
          BR.toast("Account deleted", accountLabel(u), "ok");
          BR.closeSheet();
          users = users.filter(function(usr) { return usr.id !== id; });
          var view = $("#view > .view-enter");
          if (view) load(view);
        }).catch(function(e) {
          del.disabled = false; del.textContent = "Delete account";
          BR.toast("Delete failed", e && e.message ? e.message : "Server refused the request", "err");
        });
      };
    }).catch(function() {
      BR.toast("Account unavailable", "", "err");
    });
  }

  BR.pages.admin = {
    render: renderShell,
    init: function(node) { bind(node); load(node); },
  };
})();
