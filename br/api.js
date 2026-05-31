/* BandRaven — API layer for Hono+Drizzle backend */
window.API = {
  me: function () {
    return fetch("/me", { credentials: "same-origin" })
      .then(function(r) { return r.json().then(function(data) { return { ok: r.ok, status: r.status, data: data }; }); });
  },
  getStatus: function() {
    return fetch("/status", { credentials: "same-origin" }).then(function(r) { return r.json(); });
  },
  login: function(emailOrUsername, password) {
    return fetch("/auth/login", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ emailOrUsername: emailOrUsername, password: password })
    }).then(function(r) { return r.json().then(function(data) { return { ok: r.ok, status: r.status, data: data }; }); });
  },
  register: function(email, username, password, displayName) {
    return fetch("/auth/register", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: email, username: username, password: password, displayName: displayName })
    }).then(function(r) { return r.json().then(function(data) { return { ok: r.ok, status: r.status, data: data }; }); });
  },
  logout: function() {
    return fetch("/auth/logout", { method: "POST", credentials: "same-origin" });
  },
  ingestArtists: function(names) {
    return fetch("/library/artists/ingest", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ names: Array.isArray(names) ? names.join("\n") : names })
    }).then(function(r) { return r.json(); });
  },
  getArtists: function() {
    return fetch("/library/artists", { credentials: "same-origin" })
      .then(function(r) { return r.json(); });
  },
  updateArtist: function(artistId, fields) {
    return fetch("/library/artists/" + encodeURIComponent(artistId), {
      method: "PATCH", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(fields)
    }).then(function(r) { return r.json(); });
  },
  deleteArtists: function(ids) {
    return fetch("/library/artists", {
      method: "DELETE", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: ids })
    }).then(function(r) { return r.json(); });
  },
  /* ── releases ───────────────────────────────── */
  getReleases: function() {
    var mb = (window.BR.state._settings && window.BR.state._settings.monthsBack) || 3;
    return fetch("/library/releases?limit=200&months=" + mb, { credentials: "same-origin" })
      .then(function(r) { return r.json(); });
  },
  startReleaseSync: function() {
    return fetch("/library/releases/sync", { method: "POST", credentials: "same-origin" })
      .then(function(r) { return r.json(); });
  },
  getSyncProgress: function() {
    return fetch("/library/releases/sync/progress", { credentials: "same-origin" })
      .then(function(r) { return r.json(); });
  },
  resolveArtwork: function() {
    return fetch("/library/releases/artwork", { method: "POST", credentials: "same-origin" })
      .then(function(r) { return r.json(); });
  },
  /* ── releases detail ─────────────────────────── */
  getRelease: function(id) {
    return fetch("/library/releases/" + encodeURIComponent(id), { credentials: "same-origin" })
      .then(function(r) { return r.json(); });
  },
  dismissRelease: function(id) {
    return fetch("/library/releases/" + encodeURIComponent(id), {
      method: "PATCH", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dismissed: true })
    }).then(function(r) { return r.json(); });
  },
  /* ── artist matching ────────────────────────── */
  syncArtists: function() {
    return fetch("/library/artists/sync", { method: "POST", credentials: "same-origin" })
      .then(function(r) { return r.json(); });
  },
  resolveArtist: function(artistId, candidateIndex) {
    return fetch("/library/artists/" + encodeURIComponent(artistId) + "/resolve", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ candidateIndex: candidateIndex })
    }).then(function(r) { return r.json(); });
  },
  wipeLibrary: function() {
    return fetch("/me/data", { method: "DELETE", credentials: "same-origin" })
      .then(function(r) { return r.json(); });
  },
};
