/* BandRaven — API layer for Hono+Drizzle backend */
async function readIngestResult(response) {
  const data = await response.json().catch(() => null);
  if (response.ok && data?.ok === true && !data.error && Number.isInteger(data.added) && data.added >= 0) return data;
  return { ok: false, status: response.status, added: data?.added || 0,
    error: typeof data?.error === "string" && data.error || "ingest_failed" };
}
async function postLibraryLink(path, body) {
  const res = await fetch(path, {
    method: "POST", credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || data.error) {
    throw new Error(typeof data?.error === "string" && data.error || "");
  }
  return data;
}
async function readCatalogue(path, params, key, optional = false, timeout = 21000) {
  const res = await fetch(path + "?" + new URLSearchParams(params), {
    credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(timeout),
  });
  if (optional && (res.status === 404 || res.status === 405)) return null;
  if (!res.ok) throw new Error("Catalogue request failed");
  if (optional && !res.headers.get("content-type")?.includes("application/json")) return null;
  const data = await res.json();
  if (key && !Array.isArray(data?.[key])) throw new Error("Invalid catalogue response");
  return data;
}
window.API = {
  me: function () {
    return fetch("/me", { credentials: "same-origin" })
      .then(function(r) { return r.json().then(function(data) { return { ok: r.ok, status: r.status, data: data }; }); });
  },
  getStatus: function() {
    return fetch("/status", { credentials: "same-origin" }).then(function(r) { return r.json(); });
  },
  login: function(emailOrUsername, password, code) {
    var body = { emailOrUsername: emailOrUsername, password: password };
    if (code) body.code = code;
    return fetch("/auth/login", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    }).then(function(r) { return r.json().then(function(data) { return { ok: r.ok, status: r.status, data: data }; }); });
  },
  register: function(email, username, password, displayName) {
    return fetch("/auth/register", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: email, username: username, password: password, displayName: displayName })
    }).then(function(r) { return r.json().then(function(data) { return { ok: r.ok, status: r.status, data: data }; }); });
  },
  /* ── Apple Music playlists ───────────────────── */
  getApplePlaylists: function() {
    return fetch("/me/apple/playlists", { credentials: "same-origin" })
      .then(function(r) { return r.json().then(function(data) { return Object.assign({ ok: r.ok, status: r.status }, data); }); });
  },
  syncWeeklyPlaylist: function() {
    return fetch("/me/apple/playlists/weekly-sync", { method: "POST", credentials: "same-origin" })
      .then(function(r) { return r.json().then(function(data) { return Object.assign({ ok: r.ok, status: r.status }, data); }); });
  },
  syncCustomPlaylist: function(releaseIds) {
    return fetch("/me/apple/playlists/custom-sync", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ releaseIds: releaseIds })
    }).then(function(r) { return r.json().then(function(data) { return Object.assign({ ok: r.ok, status: r.status }, data); }); });
  },
  importFromApplePlaylist: function(playlistId) {
    return fetch("/me/apple/playlists/purchase-import", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ playlistId: playlistId })
    }).then(function(r) { return r.json().then(function(data) { return Object.assign({ ok: r.ok, status: r.status }, data); }); });
  },
  resendVerification: function() {
    return fetch("/auth/resend-verification", { method: "POST", credentials: "same-origin" })
      .then(function(r) { return r.json().then(function(data) { return Object.assign({ ok: r.ok }, data); }); });
  },
  forgotPassword: function(email) {
    return fetch("/auth/forgot-password", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: email })
    }).then(function(r) { return r.json().then(function(data) { return Object.assign({ ok: r.ok, status: r.status }, data); }); });
  },
  resetPassword: function(token, newPassword) {
    return fetch("/auth/reset-password", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: token, newPassword: newPassword })
    }).then(function(r) { return r.json().then(function(data) { return Object.assign({ ok: r.ok, status: r.status }, data); }); });
  },
  logout: function() {
    return fetch("/auth/logout", { method: "POST", credentials: "same-origin" });
  },
  resolveLibraryLink: function(url) {
    return postLibraryLink("/library/resolve-link", { url });
  },
  importLibraryLink: function(url, name, kind) {
    return postLibraryLink("/library/import-link", { url, name, kind });
  },
  searchFollowCandidates: function(q, kind) {
    return readCatalogue("/library/follow/search", kind ? { q, kind } : { q }, "results", false, kind ? 30000 : 21000);
  },
  searchDiscoveryCandidates: function(q) {
    return readCatalogue("/intelligence/search", { q, profiles: '1' }, "results", true);
  },
  enrichDiscogsFollow: async function(kind, id) {
    const res = await fetch('/library/follow/enrich?' + new URLSearchParams({ kind, id }), {
      credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(24000),
    });
    if (!res.ok) throw new Error('Profile lookup failed');
    return res.json();
  },
  followEntity: function(body) { return postLibraryLink("/library/follow", body); },
  getEntityHistory: function(kind, name, source, link, page) {
    return readCatalogue("/library/history", { kind, name, source, link, page, range: 'all' }, "releases");
  },
  getHistoryPlayback: function(type, id) {
    return readCatalogue("/library/history/playback", { type, id }, null);
  },
  getDiscoveryHistory: function(kind, mbid, range, page) {
    return readCatalogue("/intelligence/history", { kind, mbid, range, page }, "releases", true);
  },
  ingestArtists: function(names) {
    return fetch("/library/artists/ingest", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ names })
    }).then(readIngestResult);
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
  getReleases: function(cursor, months = window.BR.state._settings?.monthsBack || 3) {
    var query = new URLSearchParams({ limit: 200, months: months });
    if (cursor) query.set('cursor', cursor);
    return fetch("/library/releases?" + query, { credentials: "same-origin" })
      .then(function(r) { return r.json(); });
  },
  getPreviousReleaseWindow: function(months) {
    return fetch("/library/releases/previous?" + new URLSearchParams({ months: months }), { credentials: "same-origin" })
      .then(function(r) { if (!r.ok) throw new Error('Previous release dates unavailable'); return r.json(); });
  },
  loadPreviousReleaseWindow: function(range, months) {
    return fetch("/library/releases/previous?" + new URLSearchParams({ months: months }), {
      method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ since: range.since, until: range.until })
    }).then(async function(r) {
      var result = await r.json();
      if (r.ok) return result;
      throw Object.assign(new Error('Previous releases unavailable'), { status: r.status, next: result?.next });
    });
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
  getArtistReleases: function(id) {
    return fetch("/library/artists/" + encodeURIComponent(id) + "/releases", { credentials: "same-origin" })
      .then(function(r) {
        if (!r.ok) throw new Error("Artist releases unavailable");
        return r.json();
      });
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
  syncArtist: function(artistId, months) {
    var query = "?months=" + encodeURIComponent(months || 12);
    return fetch("/library/artists/" + encodeURIComponent(artistId) + "/sync" + query, { method: "POST", credentials: "same-origin" })
      .then(function(r) { return r.json(); });
  },
  resolveArtist: function(artistId, candidateIndex, candidate) {
    return fetch("/library/artists/" + encodeURIComponent(artistId) + "/resolve", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ candidateIndex, provider: candidate.provider, providerId: candidate.providerId })
    }).then(function(r) { return r.json(); });
  },
  searchArtists: function(name, options) {
    return fetch("/library/artists/search?name=" + encodeURIComponent(name), { credentials: "same-origin", signal: options?.signal })
      .then(function(r) { return r.json(); });
  },
  deleteArtistReleases: function(artistId) {
    return fetch("/library/artists/" + encodeURIComponent(artistId) + "/releases", { method: "DELETE", credentials: "same-origin" })
      .then(function(r) { return r.json(); });
  },
  /* ── labels ──────────────────────────────────── */
  getLabels: function() {
    return fetch("/library/labels", { credentials: "same-origin" })
      .then(function(r) { return r.json(); });
  },
  updateLabel: async function(id, matchedLinks) {
    const response = await fetch('/library/labels/' + encodeURIComponent(id), {
      method: 'PATCH', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ matchedLinks })
    });
    if (!response.ok) return { ok: false, status: response.status };
    return response.json();
  },
  ingestLabels: function(names, options) {
    return fetch("/library/labels/ingest", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ names: Array.isArray(names) && !options?.literal ? names.join("\n") : names })
    }).then(readIngestResult);
  },
  syncLabel: function(id, months, count) {
    var query = "?months=" + encodeURIComponent(months || 12);
    if (count) query += "&count=" + encodeURIComponent(count);
    return fetch("/library/labels/" + encodeURIComponent(id) + "/sync" + query, {
      method: "POST", credentials: "same-origin"
    }).then(async function(r) {
      const data = await r.json();
      if (!r.ok || data.error) throw Object.assign(new Error(data.error || 'Couldn’t sync this label.'), { status: r.status });
      return data;
    });
  },
  getLabelSyncProgress: function(id) {
    return fetch("/library/labels/" + encodeURIComponent(id) + "/sync/progress", { credentials: "same-origin" })
      .then(function(r) { return r.json(); });
  },
  getLabelReleases: function(id) {
    return fetch("/library/labels/" + encodeURIComponent(id) + "/releases", { credentials: "same-origin" })
      .then(function(r) { return r.json(); });
  },
  deleteLabels: function(ids) {
    return fetch("/library/labels", {
      method: "DELETE", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: ids })
    }).then(function(r) { return r.json(); });
  },
  getPurchaseItems: function() {
    return fetch("/library/purchase", { credentials: "same-origin" })
      .then(function(r) { return r.json().then(function(data) { return Object.assign({ ok: r.ok, statusCode: r.status }, data); }); });
  },
  addPurchaseItem: function(item) {
    return fetch("/library/purchase", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(item)
    }).then(function(r) { return r.json().then(function(data) { return Object.assign({ ok: r.ok, statusCode: r.status }, data); }); });
  },
  deletePurchaseItem: function(id) {
    return fetch("/library/purchase/" + encodeURIComponent(id), { method: "DELETE", credentials: "same-origin" })
      .then(function(r) { return r.json().then(function(data) { return Object.assign({ ok: r.ok, statusCode: r.status }, data); }); });
  },
  wipeLibrary: function() {
    return fetch("/me/data", { method: "DELETE", credentials: "same-origin" })
      .then(function(r) { return r.json(); });
  },
  disconnectApple: function() {
    return fetch("/me/apple/disconnect", { method: "POST", credentials: "same-origin" })
      .then(function(r) { return r.json(); });
  },
  getBandcampEmailImport: function() {
    return fetch("/me/email-import/bandcamp", { credentials: "same-origin" })
      .then(function(r) { return r.json().then(function(data) { return Object.assign({ ok: r.ok, statusCode: r.status }, data); }); });
  },
  connectBandcampEmail: function(fields) {
    return fetch("/me/email-import/bandcamp/connect", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(fields)
    }).then(function(r) { return r.json().then(function(data) { return Object.assign({ ok: r.ok, statusCode: r.status }, data); }); });
  },
  syncBandcampEmail: function(fields) {
    return fetch("/me/email-import/bandcamp/sync", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(fields || {})
    }).then(function(r) { return r.json().then(function(data) { return Object.assign({ ok: r.ok, statusCode: r.status }, data); }); });
  },
  disconnectBandcampEmail: function() {
    return fetch("/me/email-import/bandcamp", { method: "DELETE", credentials: "same-origin" })
      .then(function(r) { return r.json().then(function(data) { return Object.assign({ ok: r.ok, statusCode: r.status }, data); }); });
  },
  getAppleDeveloperToken: function() {
    return fetch("/me/apple/developer-token", { credentials: "same-origin" })
      .then(function(r) { return r.json().then(function(data) { return Object.assign({ ok: r.ok, status: r.status }, data); }); });
  },
  saveAppleMusicUserToken: function(token) {
    return fetch("/me/apple/music-user-token", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ musicUserToken: token })
    }).then(function(r) { return r.json().then(function(data) { return Object.assign({ ok: r.ok, status: r.status }, data); }); });
  },
  loadMusicKit: function() {
    if (window.MusicKit) return Promise.resolve(window.MusicKit);
    if (window.__brMusicKitLoading) return window.__brMusicKitLoading;
    window.__brMusicKitLoading = new Promise(function(resolve, reject) {
      var s = document.createElement("script");
      s.src = "https://js-cdn.music.apple.com/musickit/v3/musickit.js";
      s.async = true;
      s.onload = function() { resolve(window.MusicKit); };
      s.onerror = function() { reject(new Error("MusicKit failed to load")); };
      document.head.appendChild(s);
    });
    return window.__brMusicKitLoading;
  },
  connectApple: function() {
    var self = this;
    return fetch("/status", { credentials: "same-origin" }).then(function(r) { return r.json(); }).then(function(status) {
      if (!status.appleMusic) {
        if (window.BR && window.BR.toast) window.BR.toast("Apple Music unavailable", "Server-side MusicKit is not configured.", "err");
        return { ok: false, error: "not_configured" };
      }
      return self.getAppleDeveloperToken();
    }).then(function(res) {
      if (!res || res.error) return res || { ok: false };
      return self.loadMusicKit().then(function(MusicKit) {
        return new Promise(function(resolve) {
          if (MusicKit.getInstance) return resolve(MusicKit);
          document.addEventListener("musickitloaded", function() { resolve(window.MusicKit); }, { once: true });
          setTimeout(function() { resolve(window.MusicKit); }, 500);
        }).then(function(MK) {
          if (!MK) throw new Error("MusicKit unavailable");
          MK.configure({
            developerToken: res.developerToken,
            app: res.app || { name: "BandRaven", build: "1.0.0" },
          });
          var music = MK.getInstance();
          return music.authorize().then(function(userToken) {
            return self.saveAppleMusicUserToken(userToken || music.musicUserToken);
          });
        });
      });
    }).catch(function(err) {
      if (window.BR && window.BR.toast) window.BR.toast("Apple Music failed", err && err.message ? err.message : "Could not connect Apple Music", "err");
      return { ok: false, error: "connect_failed" };
    });
  },
  get2FAStatus: function() {
    return fetch("/me/2fa", { credentials: "same-origin" }).then(function(r) { return r.json(); });
  },
  setup2FA: function() {
    return fetch("/me/2fa/setup", { method: "POST", credentials: "same-origin" })
      .then(function(r) { return r.json().then(function(data) { return Object.assign({ ok: r.ok, statusCode: r.status }, data); }); });
  },
  verify2FA: function(code) {
    return fetch("/me/2fa/verify", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: code })
    }).then(function(r) { return r.json().then(function(data) { return Object.assign({ ok: r.ok, statusCode: r.status }, data); }); });
  },
  disable2FA: function() {
    return fetch("/me/2fa/disable", { method: "POST", credentials: "same-origin" })
      .then(function(r) { return r.json().then(function(data) { return Object.assign({ ok: r.ok, statusCode: r.status }, data); }); });
  },
  getPasskeys: function() {
    return fetch("/me/passkeys", { credentials: "same-origin" }).then(function(r) { return r.json(); });
  },
  getPasskeyRegisterChallenge: function() {
    return fetch("/me/passkeys/register-challenge", { credentials: "same-origin" }).then(function(r) { return r.json(); });
  },
  registerPasskey: function(credential, deviceName) {
    return fetch("/me/passkeys/register", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ credential: credential, deviceName: deviceName || null })
    }).then(function(r) { return r.json(); });
  },
  deletePasskey: function(id) {
    return fetch("/me/passkeys/" + encodeURIComponent(id), { method: "DELETE", credentials: "same-origin" })
      .then(function(r) { return r.json(); });
  },
  getPasskeyAuthOptions: function(emailOrUsername) {
    return fetch("/auth/passkey/auth-options", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ emailOrUsername: emailOrUsername || null })
    }).then(function(r) { return r.json(); });
  },
  verifyPasskey: function(credential, challenge) {
    return fetch("/auth/passkey/verify", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ credential: credential, challenge: challenge })
    }).then(function(r) { return r.json().then(function(data) { return { ok: r.ok, status: r.status, data: data }; }); });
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
  sendDigestTest: function() {
    return fetch("/me/digest/test", {
      method: "POST", credentials: "same-origin"
    }).then(function(r) { return r.json(); });
  },
  getBilling: function() {
    return fetch("/me/billing", { credentials: "same-origin" }).then(function(r) { return r.json(); });
  },
  redeemCode: function(code) {
    return fetch("/me/billing/redeem", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: code })
    }).then(function(r) { return r.json().then(function(data) { return Object.assign({ ok: r.ok, statusCode: r.status }, data); }); });
  },
  startCheckout: function(plan) {
    return fetch("/me/billing/checkout", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ plan: plan || "monthly" })
    })
      .then(function(r) {
        return r.json().then(function(data) {
          return Object.assign({ ok: r.ok, statusCode: r.status }, data);
        }).catch(function() {
          return { ok: r.ok, statusCode: r.status, error: r.ok ? "" : "Could not start checkout" };
        });
      });
  },
  openPortal: function() {
    return fetch("/me/billing/portal", { method: "POST", credentials: "same-origin" })
      .then(function(r) { return r.json(); });
  },
  deleteAccount: function() {
    return fetch("/me", { method: "DELETE", credentials: "same-origin" })
      .then(function(r) { return r.json(); });
  },
  /* ── admin ─────────────────────────────────── */
  adminOverview: function() {
    return fetch("/admin/overview", { credentials: "same-origin" })
      .then(function(r) { return r.json().then(function(data) { return Object.assign({ ok: r.ok, status: r.status }, data); }); });
  },
  adminDiagnostics: function() {
    return fetch("/admin/diagnostics", { credentials: "same-origin" })
      .then(function(r) { return r.json().then(function(data) { return Object.assign({ ok: r.ok, status: r.status }, data); }); });
  },
  adminUsers: function(q, limit) {
    var params = new URLSearchParams();
    if (q) params.set("q", q);
    if (limit) params.set("limit", limit);
    return fetch("/admin/users?" + params.toString(), { credentials: "same-origin" })
      .then(function(r) { return r.json().then(function(data) { return Object.assign({ ok: r.ok, status: r.status }, data); }); });
  },
  adminUserDetail: function(id) {
    return fetch("/admin/users/" + encodeURIComponent(id), { credentials: "same-origin" })
      .then(function(r) { return r.json().then(function(data) { return Object.assign({ ok: r.ok, status: r.status }, data); }); });
  },
  adminUpdateUser: function(id, patch) {
    return fetch("/admin/users/" + encodeURIComponent(id), {
      method: "PATCH", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch)
    }).then(function(r) { return r.json().then(function(data) { return Object.assign({ ok: r.ok, status: r.status }, data); }); });
  },
  adminRevokeSessions: function(id) {
    return fetch("/admin/users/" + encodeURIComponent(id) + "/revoke-sessions", { method: "POST", credentials: "same-origin" })
      .then(function(r) { return r.json().then(function(data) { return Object.assign({ ok: r.ok, status: r.status }, data); }); });
  },
  adminWipeLibrary: function(id) {
    return fetch("/admin/users/" + encodeURIComponent(id) + "/wipe-library", { method: "POST", credentials: "same-origin" })
      .then(function(r) { return r.json().then(function(data) { return Object.assign({ ok: r.ok, status: r.status }, data); }); });
  },
  adminDeleteUser: function(id) {
    return fetch("/admin/users/" + encodeURIComponent(id), { method: "DELETE", credentials: "same-origin" })
      .then(function(r) { return r.json().then(function(data) { return Object.assign({ ok: r.ok, status: r.status }, data); }); });
  },
};
