import { appleArtistHistoryPage, fetchDiscogsEntityReleasePage, searchDiscogsLabels } from "./releaseSearch.js";
import { searchAppleArtists, searchDiscogsArtists } from "./artistMatch.js";
import { arr, rec, str, type ApiRecord } from "../utils/apiRecord.js";
import { canonicalProfile, type ProfileKind } from "../utils/profileLinks.js";
import { exactNameKey, musicBrainzIntelligence, type MusicBrainzIdentity } from "./musicbrainz.js";
import { CatalogueHttpError, createCatalogueLane, discogsCatalogue } from "./catalogueLane.js";

export const FOLLOW_PROVIDERS = ["discogs", "apple_music", "musicbrainz", "bandcamp"] as const;
export type FollowProvider = typeof FOLLOW_PROVIDERS[number];
export const HISTORY_SOURCES = ["discogs", "apple_music"] as const;
export const HISTORY_MAX_PAGE = 40;
const MBID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const STOREFRONT = /^[a-z]{2}$/i;
const NUMERIC_ID = /^[1-9][0-9]{0,14}$/;
const APPLE_COUNTRY = "de";

export function followIdentity(kind: ProfileKind, provider: FollowProvider, value: string) {
  if (!value || /[\s\p{Cc}\\]/u.test(value)) return null;
  if (provider === "discogs" || provider === "bandcamp") {
    const url = canonicalProfile(value, kind);
    if (!url) return null;
    if (provider === "discogs") {
      const id = url.split("/").at(-1)!;
      return url.startsWith(`https://www.discogs.com/${kind}/`) && NUMERIC_ID.test(id) ? { id, url } : null;
    }
    if (!url.endsWith(".bandcamp.com/") || !/^\/(?:music\/?)?$/.test(new URL(value).pathname)) return null;
    return { id: new URL(url).hostname, url };
  }
  if (!/^https:\/\/[a-z.]+\//i.test(value)) return null;
  try {
    const url = new URL(value);
    if (provider === "musicbrainz" && ["musicbrainz.org", "www.musicbrainz.org"].includes(url.hostname)) {
      const parts = url.pathname.replace(/\/$/, "").split("/");
      if (parts.length === 3 && parts[1] === kind && MBID.test(parts[2])) {
        const id = parts[2].toLowerCase();
        return { id, url: `https://musicbrainz.org/${kind}/${id}` };
      }
    }
    if (provider === "apple_music" && kind === "artist" && ["music.apple.com", "itunes.apple.com"].includes(url.hostname)) {
      const m = url.pathname.match(/^\/(?:([a-z]{2})\/)?artist\/(?:[^/]+\/)?(?:id)?([1-9][0-9]{0,14})\/?$/i);
      if (!m) return null;
      const storefront = (m[1] || APPLE_COUNTRY).toLowerCase();
      return { id: m[2], url: `https://music.apple.com/${storefront}/artist/${m[2]}`, storefront };
    }
  } catch { /* Invalid profile */ }
  return null;
}

type Candidate = { kind: ProfileKind; name: string; links: Record<string, string>; disambiguation?: string };

type ExactLane = { results: Candidate[]; truncated?: boolean };
type Options = {
  fetcher?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  mb?: Pick<typeof musicBrainzIntelligence, "searchExact" | "profile">;
};

/** Use one paced, coalescing queue per external catalogue for exact imports. */
export function createExactFollowSearch({ fetcher, now = Date.now,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), mb = musicBrainzIntelligence }: Options = {}) {
  const TTL = 20 * 60_000;
  function lane(spacing: number) {
    const cache = new Map<string, { value: ExactLane; expires: number }>();
    const pending = new Map<string, Promise<ExactLane>>();
    let tail = Promise.resolve(), nextStart = 0, cooldown = 0;
    return (url: string, headers: Record<string, string>, parse: (data: ApiRecord) => ExactLane): Promise<ExactLane> => {
      const cached = cache.get(url);
      if (cached && cached.expires > now()) return Promise.resolve(cached.value);
      const active = pending.get(url);
      if (active) return active;
      if (now() < cooldown || pending.size >= 8) return Promise.reject(Error("Catalogue busy"));
      const queued = now();
      const job = tail.then(async () => {
        if (now() < cooldown || Math.max(now(), nextStart) - queued > 12_000) throw Error("Catalogue busy");
        if (nextStart > now()) await sleep(nextStart - now());
        nextStart = now() + spacing;
        const res = await (fetcher ?? fetch)(url, { headers, redirect: "error", signal: AbortSignal.timeout(6000) });
        if (!res.ok) {
          if (res.status === 429 || res.status === 503) {
            const retry = res.headers.get("Retry-After")?.trim();
            const delay = retry && /^\d+$/.test(retry) ? Number(retry) * 1000 : retry ? Date.parse(retry) - now() : 0;
            cooldown = now() + Math.max(spacing, Number.isFinite(delay) && delay > 0 ? delay : 5000);
          }
          void res.body?.cancel().catch(() => undefined);
          throw Error("Catalogue unavailable");
        }
        const value = parse(rec(await res.json()));
        cache.delete(url);
        cache.set(url, { value, expires: now() + TTL });
        if (cache.size > 500) cache.delete(cache.keys().next().value!);
        return value;
      });
      pending.set(url, job);
      tail = job.then(() => undefined, () => undefined);
      void tail.then(() => pending.delete(url));
      return job;
    };
  }
  // Discogs allows 25/min without a token; the public iTunes API allows about 20/min.
  const discogs = lane(2500), apple = lane(3100);

  return async function searchExactFollowCandidates(kind: ProfileKind, query: string) {
    const q = exactNameKey(query);
    const headers: Record<string, string> = { "User-Agent": "BandRaven/2.0 (+https://bandraven.com)", Accept: "application/json" };
    if (process.env.DISCOGS_TOKEN) headers.Authorization = `Discogs token=${process.env.DISCOGS_TOKEN}`;
    const appleSearch = kind === "artist" ? apple(`https://itunes.apple.com/search?${new URLSearchParams({ term: q,
      country: APPLE_COUNTRY.toUpperCase(), media: "music", entity: "musicArtist", attribute: "artistTerm", limit: "100" })}`, {}, data => {
      if (!Array.isArray(data.results)) throw Error("Invalid iTunes response");
      return { results: arr(data.results).flatMap(row => {
        const name = str(row.artistName), id = String(row.artistId ?? "");
        return row.wrapperType === "artist" && exactNameKey(name) === q && NUMERIC_ID.test(id)
          ? [{ kind, name, links: { apple_music: `https://music.apple.com/${APPLE_COUNTRY}/artist/${id}` }, disambiguation: str(row.primaryGenreName) }] : [];
      }), truncated: data.results.length >= 100 };
    }) : Promise.resolve({ results: [] } as ExactLane);
    const [dc, am, m] = await Promise.allSettled([
      discogs(`https://api.discogs.com/database/search?${new URLSearchParams({ type: kind, q, per_page: "100" })}`, headers, data => {
        if (!Array.isArray(data.results)) throw Error("Invalid Discogs response");
        return { results: arr(data.results).flatMap(row => {
          const title = str(row.title), id = String(row.id ?? ""), name = title.replace(/ \(\d+\)$/, "");
          if (exactNameKey(title) !== q && exactNameKey(name) !== q || !NUMERIC_ID.test(id)) return [];
          return [{ kind, name: exactNameKey(title) === q ? title : name, links: { discogs: `https://www.discogs.com/${kind}/${id}` }, disambiguation: title !== name ? title : undefined }];
        }), truncated: Number(rec(data.pagination).pages) > 1 || data.results.length >= 100 && !data.pagination };
      }),
      appleSearch,
      mb.searchExact(kind, q),
    ]);
    const external = [dc, am].flatMap(result => result.status === "fulfilled" ? result.value.results : []);
    const discovery = m.status === "fulfilled" ? m.value.results : [];
    let unavailable = m.status === "rejected" || m.value.partial === true;
    // Indexed responses normally omit URL relationships. Retrieve them by ID
    // when they can connect MusicBrainz identities to another catalogue.
    const sameProfile = (a: Candidate, b: Candidate) => FOLLOW_PROVIDERS.some(p => {
      const id = followIdentity(kind, p, a.links[p])?.id;
      return id && followIdentity(kind, p, b.links[p])?.id === id;
    });
    const needsLinks = !unavailable && discovery.length <= 3 && external.some(row => !discovery.some(other => sameProfile(row, other)));
    const enriched = needsLinks ? await Promise.all(discovery.map(async row => {
      try {
        const { item, stale } = await mb.profile(kind, row.mbid);
        unavailable ||= stale;
        // Prefer the relationship lookup over potentially stale index links.
        return { ...row, links: item.links };
      } catch { unavailable = true; return row; }
    })) : discovery;
    return { results: [...external, ...enriched], sources: {
      discogs: dc.status === "fulfilled" ? "ok" : "unavailable",
      ...(kind === "artist" ? { appleMusic: am.status === "fulfilled" ? "ok" : "unavailable" } : {}),
      musicbrainz: unavailable ? "unavailable" : "ok",
    }, truncated: [dc, am, m].some(result => result.status === "fulfilled" && result.value.truncated) };
  };
}

export const searchExactFollowCandidates = createExactFollowSearch();

/** Browsing can also show verified cross-links; keep fuzzy search bounded. */
export async function expandFollowProfiles(q: string, rows: MusicBrainzIdentity[], service = musicBrainzIntelligence) {
  const exact = rows.filter(row => exactNameKey(row.name) === exactNameKey(q));
  if (exact.length > 2) return rows;
  return Promise.all(rows.map(async row => {
    if (!exact.includes(row)) return row;
    try { return { ...row, links: (await service.profile(row.kind, row.mbid)).item.links }; }
    catch { return row; }
  }));
}

async function itunes(params: Record<string, string>, operation: "search" | "lookup") {
  const res = await fetch(`https://itunes.apple.com/${operation}?${new URLSearchParams(params)}`, {
    redirect: "error", signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error("iTunes catalogue unavailable");
  const data = await res.json() as ApiRecord;
  if (!Array.isArray(data.results)) throw new Error("Invalid iTunes response");
  return arr(data.results);
}

async function appleCandidates(q: string): Promise<Candidate[]> {
  const [licensed, publicResults] = await Promise.allSettled([
    searchAppleArtists(q, true),
    itunes({ term: q, country: APPLE_COUNTRY.toUpperCase(), entity: "musicArtist", limit: "15" }, "search"),
  ]);
  const publicCandidates: Candidate[] = publicResults.status === "fulfilled" ? publicResults.value.flatMap(row => {
      const id = String(row.artistId ?? ""), name = str(row.artistName);
      return NUMERIC_ID.test(id) && name ? [{ kind: "artist", name, links: { apple_music: `https://music.apple.com/${APPLE_COUNTRY}/artist/${id}` }, disambiguation: str(row.primaryGenreName) || undefined }] : [];
    }) : [];
  const licensedCandidates: Candidate[] = licensed.status === "fulfilled" ? licensed.value.map(r => ({
    kind: "artist", name: r.name, links: { apple_music: r.externalUrl }, disambiguation: r.genre || undefined,
  })) : [];
  if (publicResults.status === "rejected" && !licensedCandidates.length) throw publicResults.reason;
  const seen = new Set<string>();
  return [...publicCandidates, ...licensedCandidates].flatMap(candidate => {
    const identity = followIdentity("artist", "apple_music", candidate.links.apple_music);
    if (!identity || seen.has(identity.id)) return [];
    seen.add(identity.id);
    return [{ ...candidate, links: { apple_music: identity.url } }];
  });
}

export async function searchFollowCandidates(q: string, searchApple = appleCandidates) {
  const [artists, labels, apple] = await Promise.allSettled([
    searchDiscogsArtists(q, true), searchDiscogsLabels(q, true), searchApple(q),
  ]);
  const results: Candidate[] = [
    ...(artists.status === "fulfilled" ? artists.value.map(r => ({ kind: "artist" as const, name: r.name, links: { discogs: r.externalUrl } })) : []),
    ...(labels.status === "fulfilled" ? labels.value.map(r => ({ kind: "label" as const, name: r.name, links: { discogs: r.url } })) : []),
    ...(apple.status === "fulfilled" ? apple.value : []),
  ];
  const key = (s: string) => s.normalize("NFC").toLowerCase();
  results.sort((a, b) => Number(key(b.name) === key(q)) - Number(key(a.name) === key(q)));
  return { results, sources: {
    discogsArtist: artists.status === "fulfilled" ? "ok" : "unavailable",
    discogsLabel: labels.status === "fulfilled" ? "ok" : "unavailable",
    appleMusic: apple.status === "fulfilled" ? "ok" : "unavailable",
  } };
}

type HistoryRow = { title: string; artist: string; label?: string; date: string; url: string; type?: string;
  upcoming?: boolean; coverUrl?: string; appleMusicUrl?: string; discogs?: { type: "release" | "master"; id: string } };

function artwork(value: unknown, source: typeof HISTORY_SOURCES[number]) {
  // Discogs pictures, unlike catalogue metadata, are Restricted Data.
  if (source === "discogs" && process.env.BANDRAVEN_HISTORY_DISCOGS_ARTWORK !== "1") return undefined;
  const raw = str(value);
  try {
    const url = new URL(raw);
    const allowed = source === "discogs" ? url.hostname === "i.discogs.com" : url.hostname.endsWith(".mzstatic.com");
    return allowed && url.protocol === "https:" && !url.username && !url.password && !url.port ? url.href : undefined;
  } catch { return undefined; }
}

// Match joint billing as a set, never as a substring or an artist-name search hit.
const creditKey = (name: string) => name.normalize("NFC").trim().replace(/\s+/gu, " ").toLowerCase();
const appleCredits = (name: string) => name.split(/\s+&\s+|,\s+/u).map(creditKey).filter(Boolean);
const typography = (value: string) => creditKey(value.replace(/[‘’]/gu, "'").replace(/[‐‑–]/gu, "-"));
const versionKey = (title: string, apple = false) => typography(apple ? title.replace(/\s+-\s+(?:Single|EP)$/iu, "") : title)
  .replace(/\s*-\s*/gu, "-");
const trackKey = (title: string) => typography(title.replace(/\s+\(Original Mix\)$/iu, ""));
const playbackApple = createCatalogueLane(3000);
async function playbackItunes(operation: "search" | "lookup", params: Record<string, string>) {
  return arr((await playbackApple(`https://itunes.apple.com/${operation}?${new URLSearchParams(params)}`, {},
    data => Array.isArray(data.results))).results);
}

export async function discogsHistoryPlayback(type: "release" | "master", id: string,
  saved?: { title: string; artistName: string | null; releaseDate: string | null }) {
  const notFound = { status: "not_found" } as const;
  if (!NUMERIC_ID.test(id) || (type !== "release" && type !== "master")) return notFound;
  try {
    const edition = await discogsCatalogue(`${type}s/${id}`, data => String(data.id) === id);
    const artists = arr(edition.artists).map(artist => str(artist.name).replace(/ \(\d+\)$/u, ""));
    const discogsTracks = arr(edition.tracklist).filter(track => track.type_ === "track").map(track => trackKey(str(track.title))).sort();
    const trackCount = discogsTracks.length;
    const released = str(edition.released);
    const savedDate = saved?.releaseDate || "";
    const reportedYear = String(edition.year ?? "");
    const title = str(edition.title), year = /^[1-9]\d{3}$/.test(reportedYear) ? reportedYear :
      (released || savedDate).slice(0, 4);
    if (!title || !/^[1-9]\d{3}$/.test(year) || !artists.length || artists.some(name => !name) ||
        !trackCount || trackCount > 100 || discogsTracks.some(name => !name)) return notFound;
    const expected = artists.map(creditKey).sort();
    const exactDay = /^\d{4}-\d{2}-\d{2}$/.test(released) && !released.endsWith("-00") ? released :
      /^\d{4}-\d{2}-\d{2}$/.test(savedDate) ? savedDate : "";
    const fullCredit = (name: string) => appleCredits(name).sort().join("\u0000");
    if (saved && (versionKey(saved.title) !== versionKey(title) || fullCredit(saved.artistName || "") !== expected.join("\u0000") ||
      (savedDate && !exactDay.startsWith(savedDate) && !released.startsWith(savedDate) && savedDate !== year))) return notFound;
    // Keep parenthetical mix/version names and explicitly compare the full credit and track count.
    const term = `${artists.join(" ")} ${title}`.replace(/[\[\]()-]+/gu, " ").replace(/\s+/gu, " ").trim().slice(0, 256);
    const request = saved ? playbackItunes : (operation: "search" | "lookup", params: Record<string, string>) => itunes(params, operation);
    const results = await request("search", { term, country: APPLE_COUNTRY.toUpperCase(),
      media: "music", entity: "album", limit: "25" });
    if (results.length >= 25) return notFound;
    const matches = new Map<string, ApiRecord>();
    for (const row of results) {
      const appleId = String(row.collectionId ?? ""), credits = appleCredits(str(row.artistName)).sort();
      if (row.wrapperType === "collection" && row.collectionType === "Album" && NUMERIC_ID.test(appleId) &&
          versionKey(str(row.collectionName), true) === versionKey(title) && str(row.releaseDate).slice(0, 4) === year &&
          (!exactDay || str(row.releaseDate).slice(0, 10) === exactDay) &&
          row.trackCount === trackCount && credits.length === expected.length && credits.every((value, i) => value === expected[i])) {
        matches.set(appleId, row);
      }
    }
    if (matches.size !== 1) return notFound;
    const [appleId, row] = [...matches][0]!;
    const appleTracks = (await request("lookup", { id: appleId, country: APPLE_COUNTRY.toUpperCase(), entity: "song", limit: "101" }))
      .filter(track => track.wrapperType === "track" && track.kind === "song" && String(track.collectionId) === appleId)
      .map(track => trackKey(str(track.trackName))).sort();
    if (appleTracks.length !== trackCount || !discogsTracks.every((name, i) => name === appleTracks[i])) return notFound;
    return { status: "matched", title: str(row.collectionName), artist: str(row.artistName),
      appleMusicUrl: `https://music.apple.com/${APPLE_COUNTRY}/album/${appleId}` } as const;
  } catch (error) {
    return error instanceof CatalogueHttpError && error.status === 404 ? notFound : { status: "unavailable" } as const;
  }
}

// Release dates can have day, month or year precision. Compare the whole reported
// range to the past year, but never invent a day for display or treat it as exact.
function dateRange(date: string): [string, string] | null {
  if (!/^\d{4}(?:-\d{2}(?:-\d{2})?)?$/.test(date)) return null;
  const [y, m, d] = date.split("-").map(Number);
  if (y < 1000 || (m !== undefined && (m < 1 || m > 12))) return null;
  const last = m === undefined ? 31 : new Date(Date.UTC(y, m, 0)).getUTCDate();
  if (d !== undefined) return d >= 1 && d <= last ? [date, date] : null;
  return m === undefined ? [`${date}-01-01`, `${date}-12-31`] : [`${date}-01`, `${date}-${last}`];
}

function pastYear(now: Date) {
  const day = now.toISOString().slice(0, 10);
  const year = now.getUTCFullYear() - 1;
  const last = new Date(Date.UTC(year, now.getUTCMonth() + 1, 0)).getUTCDate();
  return { until: day, since: `${year}${day.slice(4, 8)}${String(Math.min(last, now.getUTCDate())).padStart(2, "0")}` };
}

export async function historyPage(input: {
  kind: ProfileKind; name: string; links: Partial<Record<FollowProvider, string>>; source: typeof HISTORY_SOURCES[number]; page: number;
  range?: "year" | "all";
}, now = new Date()) {
  const { kind, name, links, source, page } = input;
  const window = pastYear(now);
  const empty = { ...window, releases: [] as HistoryRow[], nextPage: null, incomplete: true };
  const identity = followIdentity(kind, source, links[source] || "");
  if (!identity) return { ...empty, status: "unlinked" };
  try {
    let rows: HistoryRow[], hasNext: boolean, truncated = false;
    if (source === "discogs") {
      const data = await fetchDiscogsEntityReleasePage(kind, Number(identity.id), page);
      hasNext = data.hasNext;
      rows = data.releases.flatMap(r => {
        if (kind === "artist" && str(r.role).toLowerCase() !== "main") return [];
        const id = String(r.id ?? "");
        const title = str(r.title);
        if (!NUMERIC_ID.test(id) || !title) return [];
        const entity = str(r.type) === "master" ? "master" : "release";
        const year = /^\d{4}$/.test(String(r.year)) ? String(r.year) : "";
        const rawDate = str(r.released).replace(/-00(?:-00)?$/, "");
        return [{ title, artist: str(r.artist) || (kind === "artist" ? name : ""),
          label: kind === "label" ? name : str(r.label), date: dateRange(rawDate) ? rawDate : year,
          url: `https://www.discogs.com/${entity}/${id}`, discogs: { type: entity, id },
          coverUrl: artwork(r.thumb || r.cover_image, "discogs"),
          type: Array.isArray(r.format) ? r.format.map(v => str(v)).join(", ") : str(r.format) }];
      });
    } else {
      const storefront = identity.storefront && STOREFRONT.test(identity.storefront) ? identity.storefront : APPLE_COUNTRY;
      const data = await appleArtistHistoryPage(identity.id, name, storefront, (page - 1) * 25).catch(error => {
        if (page !== 1) throw error;
        return null;
      });
      if (data) {
        hasNext = data.hasNext;
        rows = data.releases.map(r => ({ title: r.title, artist: r.artistName, label: r.label || undefined,
          date: r.releaseDate, url: r.deepLinks.apple_music || "", appleMusicUrl: str(r.amEmbedUrl),
          coverUrl: artwork(r.coverUrl, "apple_music"), type: r.releaseType }));
      } else {
        // The public lookup is one capped batch, not a continuation of the licensed feed.
        if (page !== 1) return { ...empty, status: "unavailable" };
        const data = await itunes({ id: identity.id, country: storefront.toUpperCase(), entity: "album", limit: "200" }, "lookup");
        const profile = data.find(r => String(r.artistId) === identity.id && r.wrapperType === "artist");
        if (!profile) return { ...empty, status: "unavailable" };
        const profileName = creditKey(str(profile.artistName));
        truncated = data.length >= 200;
        rows = data.flatMap(r => {
          const credits = appleCredits(str(r.artistName)), albumId = String(r.collectionId ?? "");
          if (r.wrapperType !== "collection" || !str(r.collectionName) || !(String(r.artistId) === identity.id ||
              (profileName && credits.length > 1 && credits.includes(profileName)))) return [];
          const appleMusicUrl = NUMERIC_ID.test(albumId) ? `https://music.apple.com/${storefront}/album/${albumId}` : undefined;
          // Public iTunes artwork is promotional content with separate badge terms.
          // The official embed can display it under its own controls.
          return [{ title: str(r.collectionName), artist: str(r.artistName, name), date: str(r.releaseDate).slice(0, 10),
            url: appleMusicUrl || "", appleMusicUrl }];
        });
        hasNext = false;
      }
    }
    let missingDates = false;
    const releases = rows.filter(r => {
      const range = dateRange(r.date);
      if (!range) { missingDates = true; r.date = ""; return input.range === "all"; }
      if (range[0] > window.until) r.upcoming = true;
      return input.range === "all" || range[1] >= window.since;
    }).sort((a, b) => b.date.localeCompare(a.date));
    const nextPage = hasNext && page < HISTORY_MAX_PAGE ? page + 1 : null;
    const partial = truncated || (hasNext && !nextPage);
    const approximate = missingDates || releases.some(r => r.date.length !== 10);
    return { ...window, status: "ok", releases, nextPage, partial, approximate, incomplete: partial || approximate };
  } catch {
    return { ...empty, status: "unavailable" };
  }
}
