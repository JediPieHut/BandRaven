/* BandRaven — Events page: nearby shows for followed artists */
(function () {
  var BR = window.BR, IC = BR.IC, state = BR.state, esc = BR.esc, $$ = BR.$$;

  var feed = [];
  var areas = [];
  var prefs = null;
  var loading = true;
  var error = "";
  var savedOnly = false;
  var days = 180;

  function fmtDate(value) {
    if (!value) return "";
    var d = new Date(value);
    if (isNaN(d.getTime())) return "";
    return d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }) +
      " · " + d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  }

  function reason(ev) {
    var names = (ev.matches || []).map(function(m) { return m.name || m.matchedName; }).filter(Boolean);
    if (!names.length) return "Matched to your library";
    if (names.length === 1) return "You follow " + names[0];
    if (names.length === 2) return "You follow " + names[0] + " and " + names[1];
    return "You follow " + names.slice(0, -1).join(", ") + ", and " + names[names.length - 1];
  }

  function areaDatalist() {
    return '<datalist id="eventAreaList">' + areas.map(function(a) {
      return '<option value="' + esc(a.name) + '"></option>';
    }).join("") + '</datalist>';
  }

  function areaPanel() {
    var home = (prefs && (prefs.homeAreaName || "")) || "";
    return '<div class="events-pref card">' +
      '<div class="events-pref-main">' +
        '<div class="eyebrow">Preferred area</div>' +
        '<div class="events-pref-title">Tune the live radar around your home city.</div>' +
      '</div>' +
      '<div class="events-pref-form">' +
        '<input class="input" id="eventHomeArea" list="eventAreaList" placeholder="City or area" value="' + esc(home) + '" />' +
        '<button class="btn btn-primary" id="eventAreaSave">' + IC.check + ' Save</button>' +
      '</div>' +
      areaDatalist() +
    '</div>';
  }

  function skeleton() {
    var rows = "";
    for (var i = 0; i < 6; i++) {
      rows += '<div class="event-row event-skel">' +
        '<div class="event-datebox shimmerbg"></div>' +
        '<div class="event-row-main"><div class="event-skel-line shimmerbg"></div><div class="event-skel-line short shimmerbg"></div></div>' +
      '</div>';
    }
    return '<div class="events-list">' + rows + '</div>';
  }

  function emptyState() {
    return '<div class="events-empty">' +
      '<div class="events-empty-mark">' + (IC.events || "") + '</div>' +
      '<h2>No matching events yet.</h2>' +
      '<p>When upcoming events include artists you follow, they will appear here with the match reason front and center.</p>' +
      '<button class="btn btn-primary" id="eventsRefresh">' + IC.sync + ' Refresh</button>' +
    '</div>';
  }

  function eventRow(ev) {
    var d = new Date(ev.startsAt);
    var day = isNaN(d.getTime()) ? "" : d.toLocaleDateString(undefined, { day: "2-digit" });
    var mon = isNaN(d.getTime()) ? "" : d.toLocaleDateString(undefined, { month: "short" });
    var matches = (ev.matches || []).map(function(m) {
      return '<span class="chip ok"><span class="dot"></span>' + esc(m.name || m.matchedName) + '</span>';
    }).join("");
    var loc = [ev.venueName, ev.areaName].filter(Boolean).join(" · ");
    return '<article class="event-row" data-event-id="' + esc(ev.id) + '">' +
      '<div class="event-datebox"><span>' + esc(mon) + '</span><b>' + esc(day) + '</b></div>' +
      '<div class="event-row-main">' +
        '<div class="event-row-top"><h2>' + esc(ev.title) + '</h2>' +
          '<div class="event-row-actions">' +
            '<button class="btn btn-sm btn-icon event-save ' + (ev.saved ? "on" : "") + '" title="' + (ev.saved ? "Unsave" : "Save") + '">' + IC.check + '</button>' +
            '<button class="btn btn-sm btn-icon event-hide" title="Hide">' + IC.x + '</button>' +
          '</div></div>' +
        '<div class="event-meta mono">' + esc(fmtDate(ev.startsAt)) + (loc ? ' · ' + esc(loc) : '') + '</div>' +
        '<div class="event-reason">' + esc(reason(ev)) + '</div>' +
        '<div class="event-matchline">' + matches + '</div>' +
      '</div>' +
      '<button class="event-open" title="Open details">' + IC.chevR + '</button>' +
    '</article>';
  }

  function listHTML() {
    if (loading) return skeleton();
    if (error) {
      return '<div class="events-empty"><div class="events-empty-mark">' + IC.info + '</div><h2>Events could not load.</h2><p>' + esc(error) + '</p><button class="btn btn-primary" id="eventsRefresh">' + IC.sync + ' Try again</button></div>';
    }
    if (!feed.length) return emptyState();
    return '<div class="events-list">' + feed.map(eventRow).join("") + '</div>';
  }

  function openDetail(ev) {
    var matches = (ev.matches || []).map(function(m) { return esc(m.name || m.matchedName); }).join(", ");
    var lineup = (ev.lineup || []).slice(0, 40).map(function(n) { return '<span class="chip">' + esc(n) + '</span>'; }).join("");
    var links = "";
    if (ev.ticketUrl) links += '<a class="sheet-link" href="' + esc(ev.ticketUrl) + '" target="_blank" rel="noopener">' + IC.ext + ' Tickets</a>';
    if (ev.eventUrl) links += '<a class="sheet-link" href="' + esc(ev.eventUrl) + '" target="_blank" rel="noopener">' + IC.ext + ' Event link</a>';
    BR.openSheet('<div class="sheet-head"><h2>' + esc(ev.title) + '</h2><button class="sheet-close" onclick="BR.closeSheet()">' + IC.x + '</button></div>' +
      '<div class="sheet-body event-sheet">' +
        (ev.imageUrl ? '<img class="event-sheet-img" src="' + esc(ev.imageUrl) + '" alt="" />' : '') +
        '<div class="sheet-meta"><span class="chip ok"><span class="dot"></span>' + esc(matches || "Library match") + '</span></div>' +
        '<div class="event-sheet-kv"><span>Date</span><b>' + esc(fmtDate(ev.startsAt)) + '</b></div>' +
        '<div class="event-sheet-kv"><span>Place</span><b>' + esc([ev.venueName, ev.areaName].filter(Boolean).join(" · ") || "Venue TBA") + '</b></div>' +
        '<p class="event-sheet-reason">' + esc(reason(ev)) + '</p>' +
        (lineup ? '<div class="event-sheet-lineup"><div class="eyebrow">Lineup</div><div>' + lineup + '</div></div>' : '') +
        (links ? '<div class="sheet-links">' + links + '</div>' : '') +
      '</div>');
  }

  function renderInto(node) {
    var content = node.querySelector("#eventsContent");
    if (content) content.innerHTML = listHTML();
    bindRows(node);
  }

  function load(node) {
    loading = true;
    error = "";
    renderInto(node);
    Promise.all([
      window.API.getEventAreas(),
      window.API.getEventFeed({ days: days, saved: savedOnly }),
    ]).then(function(res) {
      areas = res[0].areas || [];
      feed = res[1].events || [];
      prefs = res[1].preferences || prefs;
      loading = false;
      var pref = node.querySelector("#eventsPrefMount");
      if (pref) pref.innerHTML = areaPanel();
      renderInto(node);
      bindPrefs(node);
    }).catch(function(err) {
      loading = false;
      error = (err && err.message) || "The event feed is unavailable right now.";
      renderInto(node);
    });
  }

  function bindPrefs(node) {
    var btn = node.querySelector("#eventAreaSave");
    var input = node.querySelector("#eventHomeArea");
    if (!btn || !input) return;
    btn.onclick = function() {
      var value = input.value.trim();
      btn.disabled = true;
      btn.textContent = "Saving...";
      window.API.saveEventPreferences({ homeAreaName: value || null }).then(function(res) {
        prefs = res.preferences || prefs;
        BR.toast("Events area saved", value || "Showing all matched areas", "ok");
        btn.disabled = false;
        btn.innerHTML = IC.check + " Save";
        load(node);
      }).catch(function() {
        btn.disabled = false;
        btn.innerHTML = IC.check + " Save";
        BR.toast("Error", "Could not save event area", "err");
      });
    };
  }

  function bindRows(node) {
    var refresh = node.querySelector("#eventsRefresh");
    if (refresh) refresh.onclick = function() { load(node); };
    $$(".event-row", node).forEach(function(row) {
      var ev = feed.find(function(x) { return x.id === row.dataset.eventId; });
      if (!ev) return;
      row.onclick = function(e) {
        if (e.target.closest("button")) return;
        openDetail(ev);
      };
      var open = row.querySelector(".event-open");
      if (open) open.onclick = function(e) { e.stopPropagation(); openDetail(ev); };
      var save = row.querySelector(".event-save");
      if (save) save.onclick = function(e) {
        e.stopPropagation();
        var next = !ev.saved;
        save.disabled = true;
        window.API.setEventAction(ev.id, { saved: next }).then(function() {
          ev.saved = next;
          save.disabled = false;
          save.classList.toggle("on", next);
          BR.toast(next ? "Event saved" : "Event unsaved", ev.title, "ok");
        }).catch(function() {
          save.disabled = false;
          BR.toast("Error", "Could not update event", "err");
        });
      };
      var hide = row.querySelector(".event-hide");
      if (hide) hide.onclick = function(e) {
        e.stopPropagation();
        hide.disabled = true;
        window.API.setEventAction(ev.id, { hidden: true }).then(function() {
          feed = feed.filter(function(x) { return x.id !== ev.id; });
          renderInto(node);
          BR.toast("Event hidden", ev.title, "");
        }).catch(function() {
          hide.disabled = false;
          BR.toast("Error", "Could not hide event", "err");
        });
      };
    });
  }

  BR.pages.events = {
    render: function() {
      return '<div class="wrap events-wrap">' +
        '<div class="page-head events-head"><div><p class="eyebrow">Live radar</p><h1>Events</h1><p>Upcoming shows involving artists you follow.</p></div>' +
          '<div class="page-head-actions">' +
            '<div class="pills events-filter"><button class="pill ' + (!savedOnly ? "active" : "") + '" data-filter="all">All</button><button class="pill ' + (savedOnly ? "active" : "") + '" data-filter="saved">Saved</button></div>' +
            '<button class="btn btn-sm" id="eventsReload">' + IC.sync + ' Refresh</button>' +
          '</div></div>' +
        '<div id="eventsPrefMount">' + areaPanel() + '</div>' +
        '<div id="eventsContent">' + listHTML() + '</div>' +
      '</div>';
    },
    init: function(node) {
      bindPrefs(node);
      $$(".events-filter .pill", node).forEach(function(p) {
        p.onclick = function() {
          savedOnly = p.dataset.filter === "saved";
          $$(".events-filter .pill", node).forEach(function(x) { x.classList.toggle("active", x === p); });
          load(node);
        };
      });
      var reload = node.querySelector("#eventsReload");
      if (reload) reload.onclick = function() { load(node); };
      load(node);
    },
  };
})();
