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
  register: function(email, username, password, displayName, inviteCode) {
    return fetch("/auth/register", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: email, username: username, password: password, displayName: displayName, inviteCode: inviteCode || undefined })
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
    var mb = (window.BR.state._settings && window.BR.state._settings.monthsBack) || 3;
    return fetch("/library/releases/sync", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ months: mb })
    }).then(function(r) { return r.json(); });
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
  searchArtists: function(name) {
    return fetch("/library/artists/search?name=" + encodeURIComponent(name), { credentials: "same-origin" })
      .then(function(r) { return r.json(); });
  },
  searchBandcampArtist: function(name) {
    return fetch("/library/artists/bandcamp-search?name=" + encodeURIComponent(name), { credentials: "same-origin" })
      .then(function(r) { return r.json(); });
  },
  deleteArtistReleases: function(artistId) {
    return fetch("/library/artists/" + encodeURIComponent(artistId) + "/releases", { method: "DELETE", credentials: "same-origin" })
      .then(function(r) { return r.json(); });
  },
  getArtist: function(artistId) {
    return fetch('/library/artists/' + encodeURIComponent(artistId), { credentials: 'same-origin' })
      .then(function(r) { return r.json(); });
  },
  syncArtist: function(artistId, months) {
    return fetch('/library/artists/' + encodeURIComponent(artistId) + '/sync?months=' + (months||12), { method: 'POST', credentials: 'same-origin' })
      .then(function(r) { return r.json(); });
  },
  getArtistReleases: function(artistId) {
    return fetch('/library/artists/' + encodeURIComponent(artistId) + '/releases', { credentials: 'same-origin' })
      .then(function(r) { return r.json(); });
  },
  wipeLibrary: function() {
    return fetch("/me/data", { method: "DELETE", credentials: "same-origin" })
      .then(function(r) { return r.json(); });
  },
  /* ── labels ────────────────────────────────── */
  ingestLabels: function(names) {
    return fetch("/library/labels/ingest", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ names: Array.isArray(names) ? names.join("\n") : names })
    }).then(function(r) { return r.json(); });
  },
  getLabels: function() {
    return fetch("/library/labels", { credentials: "same-origin" })
      .then(function(r) { return r.json(); });
  },
  deleteLabels: function(ids) {
    return fetch("/library/labels", {
      method: "DELETE", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: ids })
    }).then(function(r) { return r.json(); });
  },
  syncLabel: function(labelId, months) {
    return fetch('/library/labels/' + encodeURIComponent(labelId) + '/sync?months=' + (months||12), { method: 'POST', credentials: 'same-origin' })
      .then(function(r) { return r.json(); });
  },
  getLabelReleases: function(labelId) {
    return fetch('/library/labels/' + encodeURIComponent(labelId) + '/releases', { credentials: 'same-origin' })
      .then(function(r) { return r.json(); });
  },
  disconnectApple: function() {
    return fetch("/me/apple/disconnect", { method: "POST", credentials: "same-origin" })
      .then(function(r) { return r.json(); });
  },
  deleteAccount: function() {
    return fetch("/me", { method: "DELETE", credentials: "same-origin" })
      .then(function(r) { return r.json(); });
  },
  getPreferences: function() {
    return fetch("/me/preferences", { credentials: "same-origin" }).then(function(r) { return r.json(); });
  },
  savePreferences: function(prefs) {
    return fetch("/me/preferences", {
      method: "PATCH", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(prefs)
    }).then(function(r) { return r.json(); });
  },
  getBilling: function() {
    return fetch("/me/billing", { credentials: "same-origin" }).then(function(r) { return r.json(); });
  },
  startCheckout: function() {
    return fetch("/me/billing/checkout", { method: "POST", credentials: "same-origin" })
      .then(function(r) { return r.json(); });
  },
  openPortal: function() {
    return fetch("/me/billing/portal", { method: "POST", credentials: "same-origin" })
      .then(function(r) { return r.json(); });
  },
  redeemCode: function(code) {
    return fetch("/me/billing/redeem", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: code })
    }).then(function(r) { return r.json(); });
  },
  forgotPassword: function(email) {
    return fetch("/auth/forgot-password", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: email })
    }).then(function(r) { return r.json(); });
  },
  resetPassword: function(token, newPassword) {
    return fetch("/auth/reset-password", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: token, newPassword: newPassword })
    }).then(function(r) { return r.json(); });
  },
  get2FAStatus: function() {
    return fetch("/me/2fa", { credentials: "same-origin" }).then(function(r) { return r.json(); });
  },
  setup2FA: function() {
    return fetch("/me/2fa/setup", { method: "POST", credentials: "same-origin" }).then(function(r) { return r.json(); });
  },
  verify2FA: function(code) {
    return fetch("/me/2fa/verify", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: code })
    }).then(function(r) { return r.json(); });
  },
  disable2FA: function() {
    return fetch("/me/2fa/disable", { method: "POST", credentials: "same-origin" }).then(function(r) { return r.json(); });
  },
  getSessions: function() {
    return fetch("/me/sessions", { credentials: "same-origin" }).then(function(r) { return r.json(); });
  },
  revokeSession: function(sid) {
    return fetch("/me/sessions/" + encodeURIComponent(sid), { method: "DELETE", credentials: "same-origin" })
      .then(function(r) { return r.json(); });
  },
  getProfile: function() {
    return fetch("/me/profile", { credentials: "same-origin" }).then(function(r) { return r.json(); });
  },
  updateProfile: function(fields) {
    return fetch("/me/profile", {
      method: "PATCH", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(fields)
    }).then(function(r) { return r.json(); });
  },
  changePassword: function(current, newPassword) {
    return fetch("/me/profile/password", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ current: current, newPassword: newPassword })
    }).then(function(r) { return r.json(); });
  },
  uploadAvatar: function(dataUrl) {
    return fetch("/me/profile/avatar", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ avatar: dataUrl })
    }).then(function(r) { return r.json(); });
  },
};
