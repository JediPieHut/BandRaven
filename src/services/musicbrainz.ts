import { arr, num, rec, str, type ApiRecord } from "../utils/apiRecord.js";
import { canonicalProfile } from "../utils/profileLinks.js";
import { identityNameKey, matchReleaseSignals, type IdentityCredit, type IdentityKind, type ReleaseSignal } from "./releaseMatching.js";

const ORIGIN = "https://musicbrainz.org";
const UA = "BandRaven/2.0 (+https://bandraven.com)";
const SPACING_MS = 1100;
const MAX_QUEUE = 16;
const MAX_QUEUE_WAIT_MS = 12_000;
const MAX_BYTES = 4 * 1024 * 1024;
const CACHE_SIZE = 300;
const STALE_MS = 24 * 60 * 60_000;
const PAGE_SIZE = 100;
const MAX_PAGES = 2;

export const MUSICBRAINZ_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const idOf = (value: unknown) => typeof value === "string" && MUSICBRAINZ_ID.test(value) ? value.toLowerCase() : "";
const text = (value: unknown) => typeof value === "string" ? value.replace(/[\p{Cc}\s]+/gu, " ").trim().slice(0, 300) : "";

export class MusicBrainzError extends Error {
  constructor(public readonly status: 404 | 503) { super(`MusicBrainz: ${status}`); }
}

type ClientReply = { data: ApiRecord; stale: boolean };
type ClientOptions = { fetcher?: typeof fetch; now?: () => number; sleep?: (ms: number) => Promise<void> };

async function jsonBody(response: Response): Promise<ApiRecord> {
  if (!response.body || Number(response.headers.get("content-length")) > MAX_BYTES) {
    await response.body?.cancel().catch(() => undefined);
    throw new MusicBrainzError(503);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let body = "";
  let bytes = 0;
  let complete = false;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if ((bytes += value.byteLength) > MAX_BYTES) throw new MusicBrainzError(503);
      body += decoder.decode(value, { stream: true });
    }
    complete = true;
    const parsed: unknown = JSON.parse(body + decoder.decode());
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new MusicBrainzError(503);
    return rec(parsed);
  } finally {
    if (!complete) void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

/** One queue and cache per process. Fallback is cached MusicBrainz evidence, never a guessed identity. */
export function createMusicBrainzClient({ fetcher, now = Date.now, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) }: ClientOptions = {}) {
  const cache = new Map<string, { data: ApiRecord; at: number }>();
  const inFlight = new Map<string, Promise<ClientReply>>();
  let tail = Promise.resolve();
  let nextStart = 0;
  let blockedUntil = 0;

  function get(path: string, params: Record<string, string>, ttl: number, valid?: (data: ApiRecord) => boolean): Promise<ClientReply> {
    if (!/^(?:(?:artist|label|release|recording)(?:\/[a-f0-9-]+)?|url|release-group)$/.test(path)) return Promise.reject(new MusicBrainzError(503));
    const url = new URL(`${ORIGIN}/ws/2/${path}`);
    url.search = new URLSearchParams({ ...params, fmt: "json" }).toString();
    const key = url.href;
    const cached = cache.get(key);
    if (cached && now() - cached.at < ttl) return Promise.resolve({ data: cached.data, stale: false });
    const pending = inFlight.get(key);
    if (pending) return pending;
    const stale = () => {
      if (cached && now() - cached.at < STALE_MS) return { data: cached.data, stale: true };
      throw new MusicBrainzError(503);
    };
    if (now() < blockedUntil || inFlight.size >= MAX_QUEUE) return Promise.resolve().then(stale);
    const queuedAt = now();
    const job = tail.then(async () => {
      if (now() < blockedUntil || Math.max(now(), nextStart) - queuedAt > MAX_QUEUE_WAIT_MS) return stale();
      if (nextStart > now()) await sleep(nextStart - now());
      nextStart = now() + SPACING_MS;
      try {
        const response = await (fetcher ?? fetch)(key, {
          headers: { "User-Agent": UA, Accept: "application/json" },
          redirect: "error", signal: AbortSignal.timeout(4500),
        });
        if (!response.ok) {
          void response.body?.cancel().catch(() => undefined);
          if (response.status === 404) {
            cache.delete(key);
            throw new MusicBrainzError(404);
          }
          if (response.status === 429 || response.status === 503) {
            const header = response.headers.get("Retry-After")?.trim();
            const delay = header && /^\d+$/.test(header) ? Number(header) * 1000 : header ? Date.parse(header) - now() : 0;
            blockedUntil = now() + Math.max(SPACING_MS, Number.isFinite(delay) && delay > 0 ? delay : 5000);
          }
          return stale();
        }
        const data = await jsonBody(response);
        if (valid && !valid(data)) throw new MusicBrainzError(503);
        cache.delete(key);
        cache.set(key, { data, at: now() });
        if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!);
        return { data, stale: false };
      } catch (error) {
        if (error instanceof MusicBrainzError && error.status === 404) throw error;
        return stale();
      }
    });
    inFlight.set(key, job);
    tail = job.then(() => undefined, () => undefined);
    void tail.then(() => { inFlight.delete(key); });
    return job;
  }
  return { get };
}

type Client = ReturnType<typeof createMusicBrainzClient>;
type Links = Record<string, string>;
export type MusicBrainzIdentity = { name: string; kind: IdentityKind; mbid: string; disambiguation: string; links: Links };
export const exactNameKey = (name: string) => name.trim().replace(/\s+/gu, " ").normalize("NFC").toLowerCase();
const quoteQuery = (q: string) => `"${q.replace(/["\\]/g, "\\$&")}"`;
type Relationship = { type: string; direction: string; kind: string; name: string; mbid: string | null; url: string | null };
type TrackCredit = { mbid: string; title: string; artists: IdentityCredit[] };
type HistoryRow = { title: string; artist: string; date: string; url: string; label: string | null; mbid: string; upcoming: boolean; credit: 'artist' | 'track' | 'label'; trackCredits: TrackCredit[]; releaseGroupMbid: string | null; releaseType: string; labelMbids: string[]; barcode?: string; catalogNumber?: string; format?: string };

function webUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2000) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.port ? url.href : null;
  } catch { return null; }
}

function profileLinks(kind: IdentityKind, id: string, relations: ApiRecord[]): Links {
  const links: Links = { musicbrainz: `${ORIGIN}/${kind}/${id}` };
  const candidates = new Map<string, Set<string>>();
  for (const relation of relations) {
    const url = webUrl(rec(relation.url).resource);
    if (!url) continue;
    const parsed = new URL(url);
    const host = parsed.hostname;
    const discogs = /^(?:www\.)?discogs\.com$/.test(host) && canonicalProfile(url, kind);
    const bandcamp = /^[a-z0-9-]+\.bandcamp\.com$/.test(host) && /^\/(?:music\/?)?$/.test(parsed.pathname) && canonicalProfile(url, kind);
    const apple = kind === "artist" && ["music.apple.com", "itunes.apple.com"].includes(host)
      ? /^\/(?:([a-z]{2})\/)?artist\/(?:[^/]+\/)?(?:id)?([1-9][0-9]{0,14})\/?$/i.exec(parsed.pathname) : null;
    const key = discogs ? "discogs" : bandcamp ? "bandcamp"
      : apple ? "apple_music"
      : kind === "artist" && host === "open.spotify.com" && /^\/artist\/[\da-z]+\/?$/i.test(parsed.pathname) ? "spotify"
      : relation.type === "official homepage" ? "website" : "";
    if (!key) continue;
    const values = candidates.get(key) ?? new Set<string>();
    if (apple && [...values].some(value => value.endsWith(`/artist/${apple[2]}`))) continue;
    values.add(discogs || bandcamp || (apple ? `https://music.apple.com/${(apple[1] || "de").toLowerCase()}/artist/${apple[2]}` : url));
    candidates.set(key, values);
  }
  for (const [key, values] of candidates) if (values.size === 1) links[key] = [...values][0];
  return links;
}

function identity(kind: IdentityKind, data: ApiRecord): MusicBrainzIdentity | null {
  const mbid = idOf(data.id);
  const name = text(data.name);
  return mbid && name ? { kind, mbid, name, disambiguation: text(data.disambiguation), links: profileLinks(kind, mbid, arr(data.relations)) } : null;
}

function relationshipRows(rows: ApiRecord[]): Relationship[] {
  const unique = new Map<string, Relationship>();
  for (const row of rows) {
    const kind = text(row["target-type"]);
    if (!["artist", "label", "release", "release-group", "recording", "url"].includes(kind)) continue;
    const target = rec(row[kind]);
    const mbid = kind === "url" ? null : idOf(target.id);
    const url = kind === "url" ? webUrl(target.resource) : mbid ? `${ORIGIN}/${kind}/${mbid}` : null;
    const name = text(target.name ?? target.title) || (kind === "url" && url ? new URL(url).hostname : "");
    const type = text(row.type);
    const direction = text(row.direction);
    if (!url || !name || !type) continue;
    unique.set(JSON.stringify([kind, type, direction, url]), { type, direction, kind, name, mbid: mbid || null, url });
  }
  return [...unique.values()];
}

function credit(node: ApiRecord, creditedName?: string): IdentityCredit | null {
  const name = text(node.name) || creditedName || "";
  const id = idOf(node.id);
  return name ? { name, ...(id ? { ids: { musicbrainz: id } } : {}) } : null;
}

function artistCredits(data: ApiRecord): IdentityCredit[] {
  return arr(data["artist-credit"]).flatMap(row => credit(rec(row.artist), text(row.name)) ?? []);
}

function creditedName(data: ApiRecord): string {
  return arr(data["artist-credit"]).map(row => (text(row.name) || text(rec(row.artist).name)) + (typeof row.joinphrase === "string" ? row.joinphrase.slice(0, 40) : "")).join("").trim();
}

function labelCredits(data: ApiRecord): IdentityCredit[] {
  return arr(data["label-info"]).flatMap(row => credit(rec(row.label)) ?? [])
    .filter(label => !/^\[?(?:no label|unknown|none)\]?$/i.test(label.name));
}

function cutoffAt(date: Date): string {
  const y = date.getUTCFullYear() - 1;
  const m = date.getUTCMonth();
  const d = Math.min(date.getUTCDate(), new Date(Date.UTC(y, m + 1, 0)).getUTCDate());
  return new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
}

function inHistory(value: unknown, cutoff: string): string {
  const date = str(value);
  if (!/^\d{4}(?:-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?)?$/.test(date)) return "";
  if (date.length === 10 && (!Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date)) return "";
  const latest = date.length === 4 ? `${date}-12-31` : date.length === 7 ? `${date}-31` : date;
  return latest >= cutoff ? date : "";
}

export function createMusicBrainzIntelligence(client: Client, now = () => new Date()) {
  async function search(q: string): Promise<{ results: MusicBrainzIdentity[]; partial?: true; truncated?: true }> {
    const kinds = ["artist", "label"] as const;
    const lanes = await Promise.allSettled(kinds.map(kind => client.get(kind, {
      query: `${kind}:${quoteQuery(q)} OR alias:${quoteQuery(q)}`, limit: "10",
    }, 20 * 60_000, data => Array.isArray(data[`${kind}s`]))));
    if (lanes.every(lane => lane.status === "rejected")) throw new MusicBrainzError(503);
    const rows = lanes.flatMap((lane, i) => lane.status === "fulfilled" ? arr(lane.value.data[`${kinds[i]}s`]).flatMap(data => {
      const row = identity(kinds[i], data);
      return row ? [{ row, score: num(data.score), exact: identityNameKey(row.name) === identityNameKey(q) }] : [];
    }) : []);
    rows.sort((a, b) => Number(b.exact) - Number(a.exact) || b.score - a.score);
    const seen = new Set<string>();
    const results = rows.map(x => x.row).filter(row => {
      const key = `${row.kind}:${row.mbid}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const partial = lanes.some(lane => lane.status === "rejected" || lane.value.stale);
    const truncated = lanes.some((lane, i) => lane.status === "fulfilled" &&
      num(lane.value.data.count) > arr(lane.value.data[`${kinds[i]}s`]).length);
    return { results, ...(partial ? { partial: true } : {}), ...(truncated ? { truncated: true } : {}) };
  }

  async function searchExact(kind: IdentityKind, name: string) {
    const key = exactNameKey(name);
    const { data, stale } = await client.get(kind, {
      query: `${kind}:${quoteQuery(key)}`, limit: String(PAGE_SIZE),
    }, 20 * 60_000, data => Array.isArray(data[`${kind}s`]));
    const rows = arr(data[`${kind}s`]);
    const results = [...new Map(rows.flatMap(row => {
      const item = identity(kind, row);
      return item && exactNameKey(item.name) === key ? [[item.mbid, item] as const] : [];
    })).values()];
    const truncated = num(data.count) > rows.length || rows.length >= PAGE_SIZE && data.count == null;
    return { results, ...(stale ? { partial: true } : {}), ...(truncated ? { truncated: true } : {}) };
  }

  async function profile(kind: IdentityKind, mbid: string) {
    if (!idOf(mbid)) throw new MusicBrainzError(404);
    const { data, stale } = await client.get(`${kind}/${mbid}`, { inc: "url-rels" }, 20 * 60_000,
      data => idOf(data.id) === mbid && Boolean(text(data.name)));
    const item = identity(kind, data);
    if (item?.mbid !== mbid) throw new MusicBrainzError(503);
    return { item, stale, urlRelations: arr(data.relations) };
  }

  async function discogsProfileIds(kind: IdentityKind, resource: string) {
    if (canonicalProfile(resource, kind) !== resource || !resource.startsWith(`https://www.discogs.com/${kind}/`)) throw new MusicBrainzError(404);
    const { data, stale } = await client.get("url", { resource, inc: `${kind}-rels` }, 20 * 60_000,
      data => data.resource === resource && Array.isArray(data.relations));
    const ids = [...new Set(arr(data.relations).flatMap(row => {
      const id = idOf(rec(row[kind]).id);
      return id && row["target-type"] === kind && row.type === "discogs" && !row.ended ? [id] : [];
    }))];
    return { ids, stale };
  }

  async function soloArtistReleaseGroups(mbid: string) {
    if (!idOf(mbid)) throw new MusicBrainzError(404);
    const { data, stale } = await client.get("release-group", { artist: mbid, inc: "artist-credits", limit: String(PAGE_SIZE) },
      20 * 60_000, data => Array.isArray(data["release-groups"]));
    return { stale, releases: arr(data["release-groups"]).flatMap(row => {
      const credits = arr(row["artist-credit"]);
      if (credits.length !== 1 || idOf(rec(credits[0].artist).id) !== mbid) return [];
      if (Array.isArray(row["secondary-types"]) && row["secondary-types"].includes("Compilation")) return [];
      return [{ title: text(row.title), date: text(row["first-release-date"]) }];
    }) };
  }

  async function indexed(type: "release" | "recording", query: string, cutoff: string, providerPage?: number) {
    const rows: ApiRecord[] = [];
    let partial = false, hasNext = false;
    const first = providerPage === undefined ? 0 : providerPage - 1;
    const end = providerPage === undefined ? MAX_PAGES : first + 1;
    for (let page = first; page < end; page++) {
      try {
        const offset = page * PAGE_SIZE;
        const reply = await client.get(type, { query: cutoff ? `${query} AND date:[${cutoff} TO *]` : query,
          limit: String(PAGE_SIZE), offset: String(offset) }, 30 * 60_000);
        const list = reply.data[`${type}s`];
        if (!Array.isArray(list)) throw new MusicBrainzError(503);
        rows.push(...arr(list));
        partial ||= reply.stale;
        hasNext = num(reply.data.count, offset + list.length) > offset + list.length && list.length > 0;
        if (!hasNext) break;
        if (providerPage === undefined && page === end - 1) partial = true;
      } catch (error) {
        if (page === first) throw error;
        partial = true;
        break;
      }
    }
    return { rows, partial, hasNext };
  }

  async function history(kind: IdentityKind, mbid: string, archive?: { all: true; page: number }) {
    const date = now();
    const today = date.toISOString().slice(0, 10);
    const cutoff = archive ? "" : cutoffAt(date);
    const detail = await client.get(`${kind}/${mbid}`, {
      inc: "aliases+url-rels+artist-rels+label-rels+release-rels+release-group-rels+recording-rels",
    }, 60 * 60_000);
    const target = identity(kind, detail.data);
    if (!target || target.mbid !== mbid) throw new MusicBrainzError(503);
    const aliases = [...new Set(arr(detail.data.aliases).map(alias => text(alias.name)).filter(Boolean))];
    const relationships = relationshipRows(arr(detail.data.relations));
    const [main, tracks] = await Promise.allSettled([
      indexed("release", `${kind === "artist" ? "arid" : "laid"}:${mbid}`, cutoff, archive?.page),
      kind === "artist" ? indexed("recording", `arid:${mbid}`, cutoff, archive?.page) : Promise.resolve({ rows: [], partial: false, hasNext: false }),
    ]);
    if (main.status === "rejected" && (kind === "label" || tracks.status === "rejected")) throw new MusicBrainzError(503);
    let partial = detail.stale || main.status === "rejected" || main.value.partial || tracks.status === "rejected" || tracks.value.partial;
    const observations = new Map<string, { data: ApiRecord; tracks: Map<string, TrackCredit> }>();
    function add(data: ApiRecord, track?: TrackCredit) {
      const id = idOf(data.id);
      if (!id) return;
      let hit = observations.get(id);
      if (!hit) observations.set(id, hit = { data, tracks: new Map() });
      else for (const [key, value] of Object.entries(data)) {
        if (!hit.data[key]) hit.data = { ...hit.data, [key]: value };
      }
      if (track) hit.tracks.set(track.mbid, track);
    }
    if (main.status === "fulfilled") main.value.rows.forEach(data => add(data));
    if (tracks.status === "fulfilled") for (const data of tracks.value.rows) {
      const track = { mbid: idOf(data.id), title: text(data.title), artists: artistCredits(data) };
      if (!track.mbid || !track.title || !track.artists.some(a => a.ids?.musicbrainz === mbid)) continue;
      arr(data.releases).forEach(release => add(release, track));
    }
    // Recording search sometimes returns bare editions. Resolve a bounded batch through the release index.
    const thinIds = [...observations].filter(([, hit]) => hit.tracks.size && (!hit.data.date || !hit.data["artist-credit"] || !hit.data["label-info"]))
      .map(([id]) => id);
    if (thinIds.length) {
      const requested = thinIds.slice(0, 30);
      const wanted = new Set(requested);
      partial ||= thinIds.length > wanted.size;
      try {
        const batch = await indexed("release", `reid:(${requested.join(" OR ")})`, cutoff);
        partial ||= batch.partial;
        for (const row of batch.rows) if (wanted.has(idOf(row.id))) add(row);
      } catch { partial = true; }
    }
    const signals = [...observations].flatMap(([id, hit]) => {
      const releaseDate = inHistory(hit.data.date, cutoff);
      const title = text(hit.data.title);
      const artists = artistCredits(hit.data);
      if ((!releaseDate && !archive) || !title) {
        if (!hit.data.date || !title) partial = true;
        return [];
      }
      return [{ id, source: "musicbrainz", title, date: releaseDate, artists, trackArtists: [...hit.tracks.values()].flatMap(t => t.artists), labels: labelCredits(hit.data), hit }] satisfies Array<ReleaseSignal & { hit: typeof hit }>;
    });
    const confirmed = matchReleaseSignals({ kind, name: target.name, aliases, ids: { musicbrainz: mbid } }, signals)
      .filter(match => match.reason.endsWith("-id"));
    const releases = confirmed.map<HistoryRow>(({ signal }) => ({
      mbid: signal.id, title: signal.title, artist: creditedName(signal.hit.data) || "", date: signal.date,
      url: `${ORIGIN}/release/${signal.id}`, label: signal.labels[0]?.name ?? null,
      credit: kind === 'label' ? 'label' : signal.artists.some(a => a.ids?.musicbrainz === mbid) ? 'artist' : 'track',
      upcoming: (signal.date.length === 10 ? signal.date : signal.date.length === 7 ? `${signal.date}-01` : `${signal.date}-01-01`) > today,
      trackCredits: [...signal.hit.tracks.values()], releaseGroupMbid: idOf(rec(signal.hit.data["release-group"]).id) || null,
      releaseType: text(rec(signal.hit.data["release-group"])["primary-type"]) || "Release",
      labelMbids: [...new Set(signal.labels.flatMap(label => label.ids?.musicbrainz ?? []))],
      barcode: text(signal.hit.data.barcode) || undefined,
      catalogNumber: signal.labels.length === 1 ? text(rec(arr(signal.hit.data["label-info"])[0])["catalog-number"]) || undefined : undefined,
      format: arr(signal.hit.data.media).map(m => text(m.format)).filter(Boolean).join(" + ") || undefined,
    })).sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title) || a.mbid.localeCompare(b.mbid));
    const labels = new Map<string, { mbid: string; name: string; url: string; releaseCount: number }>();
    for (const { signal } of confirmed) {
      for (const id of new Set(signal.labels.flatMap(label => label.ids?.musicbrainz ?? []))) {
        const existing = labels.get(id);
        if (existing) existing.releaseCount++;
        else labels.set(id, { mbid: id, name: signal.labels.find(label => label.ids?.musicbrainz === id)!.name, url: `${ORIGIN}/label/${id}`, releaseCount: 1 });
      }
    }
    for (const relation of relationships) {
      if (relation.kind !== "label" || !relation.mbid || !relation.url || labels.has(relation.mbid)) continue;
      labels.set(relation.mbid, { mbid: relation.mbid, name: relation.name, url: relation.url, releaseCount: 0 });
    }
    const hasNext = archive && [main, tracks].some(lane => lane.status === "fulfilled" && lane.value.hasNext);
    const nextPage = hasNext && archive.page < 40 ? archive.page + 1 : null;
    partial ||= Boolean(hasNext && !nextPage);
    return { ...target, aliases, relationships, releases, labels: [...labels.values()].sort((a, b) => b.releaseCount - a.releaseCount || a.name.localeCompare(b.name)), partial,
      ...(archive ? { nextPage, incomplete: releases.some(row => row.date.length < 10) } : {}) };
  }

  async function previousReleasePage(kind: IdentityKind, mbid: string, since: string, until: string, page: number) {
    const offset = (page - 1) * PAGE_SIZE;
    const reply = await client.get("release", {
      query: `${kind === "artist" ? "arid" : "laid"}:${mbid} AND date:[${since} TO ${until}]`,
      limit: String(PAGE_SIZE), offset: String(offset),
    }, 30 * 60_000, data => Array.isArray(data.releases) && Number.isSafeInteger(data.count) && Number(data.count) >= 0);
    const count = Number(reply.data.count);
    const rows = arr(reply.data.releases);
    if (reply.stale || rows.length < Math.min(PAGE_SIZE, Math.max(0, count - offset))) throw new MusicBrainzError(503);
    const releases = rows.flatMap(data => {
      const id = idOf(data.id), title = text(data.title), artist = creditedName(data), date = text(data.date);
      const labels = labelCredits(data);
      const credits = kind === "artist" ? artistCredits(data) : labels;
      if (!id || !title || !artist || !credits.some(credit => credit.ids?.musicbrainz === mbid)) return [];
      return [{ id, title, artist, date, label: labels[0]?.name || null,
        groupId: idOf(rec(data["release-group"]).id),
        labelIds: [...new Set(labels.flatMap(credit => credit.ids?.musicbrainz || []))],
        releaseType: text(rec(data["release-group"])["primary-type"]) || "Release",
        barcode: text(data.barcode), catalogNumber: labels.length === 1 ? text(rec(arr(data["label-info"])[0])["catalog-number"]) : "",
        format: arr(data.media).map(m => text(m.format)).filter(Boolean).join(" + ") }];
    });
    return { releases, hasNext: offset + rows.length < count };
  }

  return { search, searchExact, profile, history, discogsProfileIds, soloArtistReleaseGroups, previousReleasePage };
}

export const musicBrainzIntelligence = createMusicBrainzIntelligence(createMusicBrainzClient());
