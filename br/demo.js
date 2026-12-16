/* BandRaven — opt-in, browser-local fictional catalogue. The shell owns the API swap. */
(function (window) {
  'use strict';
  if (new URLSearchParams(window.location.search).get('demo') !== '1') return;

  const KEY = 'bandraven:demo:v1';
  const SOURCE = 'Demo catalogue';
  const norm = (value) => typeof value === 'string'
    ? value.normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' ')
    : '';
  const copy = (value) => JSON.parse(JSON.stringify(value));
  function freezeTree(value) {
    if (value && typeof value === 'object') Object.values(value).forEach(freezeTree);
    return Object.freeze(value);
  }

  // Original miniature record sleeves: five motifs, each with a separate palette
  // and a little catalogue imprint. SVG is image-only, with no external references.
  const motifs = [
    `<circle cx="78" cy="66" r="37" fill="B"/><path d="M10 118 91 20l15 12-81 98zm26 8 81-98 8 7-81 98z" fill="A"/><circle cx="78" cy="66" r="13" fill="C"/><path d="M16 53h112M16 80h112" stroke="C" stroke-width=".5"/>`,
    `<path d="M18 18h108v108H18zM38 38h68v68H38zM56 56h32v32H56z" fill="B" fill-rule="evenodd"/><path d="M18 126 72 18l54 108zm25-16h58L72 52z" fill="A" fill-rule="evenodd"/><circle cx="72" cy="91" r="5" fill="C"/>`,
    `<path d="M13 68h36V20h22v48h26V40h34v42H97v38H71V82H49v29H13z" fill="B"/><path d="M13 84h17V51h20v48h21V33h26v29h34" fill="none" stroke="A" stroke-width="5"/><path d="M13 71h118M71 17v106" fill="none" stroke="C" stroke-width=".6"/>`,
    `<path d="M72 12 132 72 72 132 12 72zm0 22L34 72l38 38 38-38z" fill="B" fill-rule="evenodd"/><path d="M72 22 122 72 72 122z" fill="A"/><path d="M62 50 84 72 62 94 40 72z" fill="C"/><path d="m12 72 60-13 60 13-60 13z" fill="none" stroke="G"/>`,
    `<path d="M25 25h94v94H25z" fill="B" transform="rotate(12 72 72)"/><path d="M36 36h72v72H36z" fill="G" transform="rotate(-15 72 72)"/><path d="M18 108 108 18h18L36 108zm10 17 97-97v12l-85 85z" fill="A"/><circle cx="72" cy="72" r="10" fill="C"/>`,
  ];
  const sleeves = [
    [0, '#112326', '#e4f99e', '#225a51', '#ffeabe'], [1, '#231a3a', '#f695a3', '#5b3e80', '#ffeccc'],
    [2, '#1b243d', '#a8d7ff', '#494c9f', '#f3e7ff'], [3, '#272022', '#fcb957', '#973f37', '#ffedca'],
    [4, '#19283e', '#ff84c3', '#64549a', '#fde2ed'], [0, '#452319', '#ffb572', '#b65330', '#f7eba4'],
    [1, '#152936', '#7fe1d1', '#326b87', '#e8fcbd'], [2, '#262522', '#efd574', '#8d7141', '#fff1be'],
    [3, '#212940', '#b6baff', '#425acb', '#ede4ff'], [4, '#262f23', '#c4e888', '#54694a', '#f1f5d0'],
    [0, '#392039', '#efbad1', '#8f4e62', '#fff0d6'], [2, '#372225', '#ff9273', '#805a9b', '#fdf0dc'],
    [3, '#202d2a', '#b9c9ae', '#4b706a', '#eeeed9'],
  ];
  function sleeve(index, imprint) {
    const [motif, bg, ink, mid, light] = sleeves[index];
    const palette = { G: bg, A: ink, B: mid, C: light };
    const graphic = motifs[motif].replace(/"([ABCG])"/g, (_, key) => `"${palette[key]}"`);
    return 'data:image/svg+xml,' + encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 144 144"><path fill="${bg}" d="M0 0h144v144H0z"/>` +
      `<path d="M7 17V7h10m110 0h10v10m0 110v10h-10m-110 0H7v-10" fill="none" stroke="${ink}" stroke-width=".7"/>` +
      graphic + `<text x="12" y="137" fill="${light}" font-family="monospace" font-size="6" letter-spacing="1">${imprint}</text></svg>`)
      // Library and artist avatars use unquoted CSS url().
      .replace(/[()]/g, (char) => char === '(' ? '%28' : '%29');
  }

  const artistSpecs = [
    ['mira', 'Mira Static', 'Dub Techno', 0], ['plateau', 'Glass Plateau', 'Deep House', 1],
    ['orbit', 'Soft Orbit', 'Electro', 2], ['cant', 'Cant Index', 'Leftfield', 3],
    ['relay', 'Night Relay', 'Breakbeat', 4], ['satin', 'Satin Current', 'Ambient', 10],
  ];
  const labelSpecs = [
    ['fold', 'Fold Meridian', 'Dub Techno', 6], ['raster', 'Quiet Raster', 'Leftfield', 8],
    ['yard', 'Signal Yard', 'Breakbeat', 11],
  ];
  function identity(kind, [slug, name, genre, design]) {
    const id = `demo-${kind}-${slug}`;
    return {
      id, name, normalizedName: norm(name), genre, matchStatus: 'matched', matchedName: name,
      matchedProvider: 'demo', matchedProviderId: id, matchedArtwork: sleeve(design, 'BR / ' + slug.toUpperCase()),
      matchedLinks: {}, syncEnabled: true, ambiguousCandidates: null,
    };
  }
  const artists = artistSpecs.map((s) => identity('artist', s));
  const labels = labelSpecs.map((s) => identity('label', s));
  const artistFor = new Map(artists.map((a) => [a.id, a]));
  const labelFor = new Map(labels.map((l) => [l.id, l]));
  const releaseSpecs = [
    ['FM-042', 0, 0, 'Pressure Lines', 'EP', 2, [['Pressure Lines', '6:24', 1], ['Small Hours', '6:02'], ['Pressure Lines (Dub)', '7:13']]],
    ['QR-019', 1, 1, 'Rooms Without Walls', 'Album', 5, [['Basin', '5:18', 2], ['Blue Geometry', '6:42'], ['There, Nearly', '4:57'], ['Unlit Stair', '5:38']]],
    ['QR-018', 2, 1, 'Pilot Tone', 'Single', 9, [['Pilot Tone', '5:12', 3], ['Reverse Beacon', '5:48']]],
    ['FM-041', 3, 0, 'Stairwell Radio', 'EP', 13, [['Stairwell Radio', '5:57', 4], ['No Landing', '6:14'], ['Ground Floor', '4:56']]],
    ['SY-010', 4, 2, 'Service Entrance', 'EP', 17, [['Service Entrance', '5:49'], ['Hand Signal', '5:11'], ['Bad Alignment', '6:05']]],
    ['FM-040', 1, 0, 'Unmarked Levels', 'Remix', 23, [['Unmarked Levels (Mira Static Rework)', '6:37']]],
    ['FM-039', 0, 0, 'Tidal Switch', 'Album', 38, [['Tidal Switch', '7:12'], ['Mix Minus', '6:20'], ['Damp Concrete', '5:22']]],
    ['SY-009', 2, 2, 'Chalk Circuit', 'Single', 53, [['Chalk Circuit', '4:56'], ['Table Test', '5:18']]],
    ['QR-016', 3, 1, 'Crossing Pattern: Collected Mixes', 'Compilation', 69, [['Crossing Pattern', '5:07'], ['Half Step', '6:41']]],
    ['SY-008', 4, 2, 'Split Feeder', 'Single', 79, [['Split Feeder', '6:03']]],
    ['QR-014', 5, 1, 'Antenna Garden', 'Album', 114, [['Antenna Garden', '7:14'], ['Thread Count', '5:40']]],
    ['FM-034', 0, 0, 'Blackwater Index', 'EP', 198, [['Blackwater Index', '6:01'], ['Outflow', '7:03']]],
    ['QR-012', 1, 1, 'Trace Memory', 'EP', 141, [['Trace Memory', '6:32'], ['Spare Channel', '5:44']]],
  ];
  function daysAgo(days) {
    const day = new Date();
    day.setUTCDate(day.getUTCDate() - days);
    return day.toISOString().slice(0, 10);
  }
  const releases = releaseSpecs.map(([code, ai, li, title, releaseType, age, tracks], design) => ({
    id: 'demo-release-' + code.toLowerCase(), artistId: artists[ai].id, artistName: artists[ai].name,
    label: labels[li].name, labelId: labels[li].id, title, releaseType, releaseDate: daysAgo(age),
    genre: artists[ai].genre, coverUrl: sleeve(design, code + ' / 33'), source: SOURCE,
    deepLinks: {}, dismissed: false, isNew: age <= 14, amEmbedUrl: null,
    tracks: tracks.map(([name, dur, audition], index) => ({
      n: index + 1, name, dur, previewUrl: audition ? `/br/demo-audio/${audition}.mp3` : null,
    })),
  }));
  const releaseFor = new Map(releases.map((r) => [r.id, r]));
  // Five tracks, four matching releases (one release appears twice in the playlist).
  const sampleTracks = [releases[0], releases[0], releases[1], releases[2], releases[3]];
  const samplePlaylist = { id: 'demo-playlist-after-hours', name: 'After Hours — Demo Playlist', trackCount: sampleTracks.length };
  const seed = {
    artists: artists.slice(0, 4).map((a) => a.id), labels: labels.slice(0, 2).map((l) => l.id),
    purchase: [releases[2].id], dismissed: [], clearedArtists: [], organisation: [],
  };
  const catalogue = freezeTree({
    artists, labels, releases, samplePlaylist,
    hints: { artist: 'Night Relay', label: 'Signal Yard' },
    seededFollowIds: { artists: seed.artists, labels: seed.labels },
  });

  const stateKinds = { artists: artistFor, labels: labelFor, purchase: releaseFor, dismissed: releaseFor, clearedArtists: artistFor };
  let storageAvailable = true;
  function readState() {
    let raw;
    try { raw = window.localStorage.getItem(KEY); }
    catch (_) { storageAvailable = false; }
    if (raw != null) {
      try {
        const parsed = JSON.parse(raw);
        const keys = Object.keys(stateKinds);
        if (parsed && keys.every((key) => Array.isArray(parsed[key]))) {
          const restored = Object.fromEntries(keys.map((key) => [key, [...new Set(parsed[key].filter((id) => stateKinds[key].has(id)))]]));
          restored.organisation = (Array.isArray(parsed.organisation) ? parsed.organisation : []).filter((item) =>
            item && (item.kind === 'artist' || item.kind === 'label') && restored[item.kind + 's'].includes(item.id) &&
            typeof item.starred === 'boolean' && Array.isArray(item.tags) && item.tags.length <= 20 &&
            item.tags.every(tag => typeof tag === 'string' && tag.length > 0 && tag.length <= 40));
          if (typeof parsed.previousSince === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.previousSince) &&
              Number.isFinite(Date.parse(parsed.previousSince)) && new Date(parsed.previousSince).toISOString().slice(0, 10) === parsed.previousSince) {
            restored.previousSince = parsed.previousSince;
          }
          return restored;
        }
      } catch (_) { /* Invalid demo data: use seeds and repair on the next write. */ }
    }
    return copy(seed);
  }
  let state = readState();
  let progress = { phase: 'idle' };
  const labelProgress = new Map();
  function persist() {
    if (!storageAvailable) return;
    try { window.localStorage.setItem(KEY, JSON.stringify(state)); }
    catch (_) { storageAvailable = false; }
  }
  function reset() {
    state = copy(seed);
    progress = { phase: 'idle' };
    labelProgress.clear();
    try {
      window.localStorage.removeItem(KEY);
      storageAvailable = true;
      return { ok: true, persisted: true };
    } catch (_) {
      storageAvailable = false;
      return { ok: false, persisted: false, error: 'storage_unavailable' };
    }
  }

  function search(list, query) {
    const q = norm(query);
    return { results: q ? list.filter((row) => row.normalizedName.includes(q)).map((row) => ({
      id: row.id, name: row.name, genre: row.genre, artworkUrl: row.matchedArtwork, url: '',
    })) : [] };
  }
  function ingest(kind, input, options) {
    const raw = typeof input === 'string' ? input : Array.isArray(input) ? input.filter((s) => typeof s === 'string').join('\n') : '';
    const seen = new Set();
    const unmatched = [];
    let added = 0;
    for (const entry of options?.literal && Array.isArray(input) ? input.filter(s => typeof s === 'string') : raw.split(/[\n,]+/)) {
      const normalized = norm(entry);
      if (!normalized || seen.has(normalized)) continue;
      seen.add(normalized);
      const row = [...stateKinds[kind].values()].find((r) => r.normalizedName === normalized);
      if (!row) unmatched.push(entry.trim());
      else if (!state[kind].includes(row.id)) { state[kind].push(row.id); added++; }
    }
    if (added) persist();
    if (!seen.size || (unmatched.length && unmatched.length === seen.size)) {
      return { ok: false, added: 0, error: 'no_match', unmatched };
    }
    return unmatched.length ? { ok: true, added, unmatched } : { ok: true, added };
  }
  function remove(kind, ids) {
    if (!Array.isArray(ids)) return { ok: false, error: 'invalid_ids' };
    state[kind] = state[kind].filter((id) => !ids.includes(id));
    state.organisation = state.organisation.filter((item) => item.kind + 's' !== kind || !ids.includes(item.id));
    if (kind === 'artists') state.clearedArtists = state.clearedArtists.filter((id) => !ids.includes(id));
    if (kind === 'labels') ids.forEach((id) => labelProgress.delete(id));
    persist();
    return { ok: true };
  }
  function followed(kind) {
    return state[kind].map((id) => stateKinds[kind].get(id)).sort((a, b) => a.name.localeCompare(b.name));
  }
  function artistVisible(release) {
    return state.artists.includes(release.artistId) && !state.clearedArtists.includes(release.artistId);
  }
  function releaseRow(release) {
    return { ...release, artistId: artistVisible(release) ? release.artistId : null, dismissed: state.dismissed.includes(release.id) };
  }
  function listing(predicate) {
    return { releases: releases.filter((r) => !state.dismissed.includes(r.id) && predicate(r))
      .sort((a, b) => b.releaseDate.localeCompare(a.releaseDate)).map(releaseRow) };
  }
  function monthsBefore(cutoff, months) {
    // Clamp month-end dates rather than spilling into the following month.
    const day = cutoff.getUTCDate();
    cutoff.setUTCDate(1);
    cutoff.setUTCMonth(cutoff.getUTCMonth() - months);
    const monthEnd = new Date(Date.UTC(cutoff.getUTCFullYear(), cutoff.getUTCMonth() + 1, 0)).getUTCDate();
    cutoff.setUTCDate(Math.min(day, monthEnd));
    return cutoff.toISOString().slice(0, 10);
  }
  function monthsCutoff() {
    const requested = Number.parseInt(window.BR?.state?._settings?.monthsBack, 10);
    return monthsBefore(new Date(), requested > 0 ? Math.min(requested, 120) : 3);
  }
  function feedCutoff() {
    const current = monthsCutoff();
    return state.previousSince && state.previousSince < current ? state.previousSince : current;
  }
  function previousWindow() {
    const boundary = new Date(feedCutoff());
    const since = monthsBefore(new Date(boundary), 3);
    boundary.setUTCDate(boundary.getUTCDate() - 1);
    return { since, until: boundary.toISOString().slice(0, 10) };
  }
  function syncArtist(id) {
    if (!state.artists.includes(id)) return { error: 'Not found' };
    const cleared = state.clearedArtists.includes(id);
    if (cleared) {
      state.clearedArtists = state.clearedArtists.filter((saved) => saved !== id);
      persist();
    }
    return { ok: true, added: cleared ? listing((r) => r.artistId === id && r.releaseDate >= monthsCutoff()).releases.length : 0 };
  }
  function syncLabel(id) {
    if (!state.labels.includes(id)) return { error: 'Not found' };
    const total = listing((r) => r.labelId === id).releases.length;
    labelProgress.set(id, { phase: 'done', total, done: total, current: '', added: 0 });
    return { ok: true, added: 0 };
  }
  function item(release) {
    return {
      id: 'demo-buy-' + release.id, releaseId: release.id, artist: release.artistName, artistName: release.artistName,
      title: release.title, art: release.coverUrl, coverUrl: release.coverUrl, label: release.label, genre: release.genre,
      releaseDate: release.releaseDate, releaseType: release.releaseType, source: release.source, lane: 'buy',
      deepLinks: {}, bandcampUrl: null, discogsUrl: null, beatportUrl: null, appleMusicUrl: null,
    };
  }
  function addItem(payload) {
    const release = payload?.releaseId
      ? releaseFor.get(payload.releaseId)
      : releases.find((r) => norm(r.artistName) === norm(payload?.artistName || payload?.artist) && norm(r.title) === norm(payload?.title));
    if (!release) return { ok: false, statusCode: 404, error: 'no_match' };
    if (!state.purchase.includes(release.id)) { state.purchase.unshift(release.id); persist(); }
    return { ok: true, statusCode: 200, item: item(release) };
  }

  const methods = {
    // App boot only: this is a fixed display identity, not authentication or an account.
    me: () => ({ ok: true, status: 200, data: { user: {
      id: 'demo-local', username: 'demo', displayName: 'Demo Listener', emailVerified: true,
      canAccessAdmin: false, canImportBandcampEmail: false,
    } } }),
    getArtists: () => ({ artists: followed('artists') }),
    getLabels: () => ({ labels: followed('labels') }),
    getDemoHistory(kind, id, name) {
      const byId = kind === 'artist' ? artistFor : kind === 'label' ? labelFor : null;
      if (!byId) return null;
      const entity = id ? byId.get(id) : [...byId.values()].find(item => norm(item.name) === norm(name));
      if (!entity) return null;
      return { name: entity.name, releases: releases.filter(r => (kind === 'artist' ? r.artistId : r.labelId) === entity.id)
        .map(r => {
          const track = r.tracks.find(track => track.previewUrl);
          return { id: r.id, title: r.title, artist: r.artistName, label: r.label, date: r.releaseDate, type: r.releaseType,
            coverUrl: r.coverUrl, previewTitle: track?.name, previewUrl: track?.previewUrl };
        }) };
    },
    getOrganisation: () => ({ items: state.organisation }),
    saveOrganisation({ items, starred, tags }) {
      const { kind, id } = items[0] || {};
      if (items.length !== 1 || !['artist', 'label'].includes(kind) || !state[kind + 's'].includes(id)) return { error: 'not_followed' };
      const belongs = item => item.kind === kind && item.id === id;
      const old = state.organisation.find(belongs);
      const change = { kind, id, starred: starred ?? old?.starred ?? false, tags: tags ?? old?.tags ?? [] };
      state.organisation = state.organisation.filter(item => !belongs(item));
      if (change.starred || change.tags.length) state.organisation.push(change);
      persist();
      return { items: [change] };
    },
    searchArtists: (name) => search(artists, name),
    searchLabels: (name) => search(labels, name),
    ingestArtists: (names, options) => ingest('artists', names, options),
    ingestLabels: (names, options) => ingest('labels', names, options),
    deleteArtists: (ids) => remove('artists', ids),
    deleteLabels: (ids) => remove('labels', ids),
    deleteArtistReleases(id) {
      if (state.artists.includes(id) && !state.clearedArtists.includes(id)) { state.clearedArtists.push(id); persist(); }
      return { ok: true };
    },
    getReleases() {
      const cutoff = feedCutoff();
      return listing((r) => artistVisible(r) && r.releaseDate >= cutoff);
    },
    getPreviousReleaseWindow: previousWindow,
    loadPreviousReleaseWindow(requested) {
      const range = previousWindow();
      if (requested.since !== range.since || requested.until !== range.until) {
        throw Object.assign(new Error('The previous release dates changed'), { status: 409, next: range });
      }
      state.previousSince = range.since;
      persist();
      const added = listing(r => artistVisible(r) && r.releaseDate >= range.since && r.releaseDate <= range.until).releases.length;
      return { ...range, added, partial: false, next: previousWindow() };
    },
    // The real client returns all followed artists here; artist.js filters by ID.
    getArtistReleases: () => listing(artistVisible),
    getLabelReleases(id) {
      if (!state.labels.includes(id)) return { error: 'Not found' };
      return { ...listing((r) => r.labelId === id), label: labelFor.get(id) };
    },
    getRelease(id) {
      const release = releaseFor.get(id);
      return release ? { release: releaseRow(release) } : { error: 'Not found' };
    },
    dismissRelease(id) {
      if (releaseFor.has(id) && !state.dismissed.includes(id)) { state.dismissed.push(id); persist(); }
      return { ok: true };
    },
    syncArtists: () => ({ ok: true, total: 0, matched: 0, ambiguous: 0 }),
    syncArtist, syncLabel,
    getLabelSyncProgress: (id) => labelProgress.get(id) || { phase: 'idle' },
    startReleaseSync() {
      const total = state.artists.length + state.labels.length;
      const added = state.clearedArtists.slice().reduce((sum, id) => sum + (syncArtist(id).added || 0), 0);
      progress = { phase: 'done', total, done: total, current: '', sources: '', added,
        labelTotal: state.labels.length, labelDone: state.labels.length, labelCurrent: '' };
      return { ok: true, total, added };
    },
    getSyncProgress: () => progress,
    resolveArtwork: () => ({ ok: true, total: 0 }),
    getPurchaseItems: () => ({ ok: true, statusCode: 200, items: state.purchase.map((id) => item(releaseFor.get(id))) }),
    addPurchaseItem: addItem,
    deletePurchaseItem(id) {
      state.purchase = state.purchase.filter((saved) => 'demo-buy-' + saved !== id);
      persist();
      return { ok: true, statusCode: 200 };
    },
    // Match-only, just like the live import. The shell decides which matches to save.
    importFromApplePlaylist(id) {
      if (id !== samplePlaylist.id) return { ok: false, status: 404, error: 'no_match' };
      const matches = [...new Set(sampleTracks)].map(({ id, artistName, title, coverUrl, label, releaseDate, deepLinks }) =>
        ({ id, artistName, title, coverUrl, label, releaseDate, deepLinks }));
      return { ok: true, status: 200, matches, total: samplePlaylist.trackCount };
    },
  };
  const api = new Proxy(Object.freeze(Object.assign(Object.create(null), Object.fromEntries(
    Object.entries(methods).map(([name, method]) => [name, async (...args) => copy(method(...args))]),
  ))), {
    get(target, name) {
      if (Object.hasOwn(target, name)) return target[name];
      // Do not turn the client into a thenable, or intercept symbol protocols.
      if (typeof name !== 'string' || name === 'then') return undefined;
      return async () => { throw Object.assign(new Error(`API method not available in demo: ${name}`), { code: 'demo_unsupported' }); };
    },
  });
  window.BRDemo = Object.freeze({ api, catalogue, reset, get storageAvailable() { return storageAvailable; } });
})(window);
