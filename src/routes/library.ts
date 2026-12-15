import { Hono } from "hono";
import { z } from "zod";
import { zValidator } from "@hono/zod-validator";
import crypto from "node:crypto";
import type { HonoVariables } from "../types.js";
import { db } from "../db/index.js";
import { watchlistArtists, releases, releaseCatalog, libraryLabels, purchaseItems } from "../db/schema.js";
import { eq, and, or, desc, inArray, gte, isNotNull, isNull, lt, getTableColumns, sql } from "drizzle-orm";
import type { InferSelectModel } from "drizzle-orm";

type WatchlistArtistRow = InferSelectModel<typeof watchlistArtists>;
type LibraryLabelRow = InferSelectModel<typeof libraryLabels>;
type ReleaseRow = InferSelectModel<typeof releases>;
import { getPlan, maxMonthsBack, releasesQueryLimit } from "../utils/plans.js";
import { searchAllReleases, resolveBandcampEmbed, findBandcampRelease, findAppleReleaseMatch, lookupItunesTracklist, fetchDiscogsReleaseArtwork, getAppleDevToken, withinWindow, DEFAULT_MONTHS_BACK, searchBandcampLabelReleases, searchBandcampBands, searchDiscogsLabels, resolveBandcampLabelIdentity, resolveBandcampUrlFromAlbumId, bandcampLabelRootHost, UA, type ReleaseResult } from "../services/releaseSearch.js";
import { matchArtist } from "../services/artistMatch.js";
import { type ApiRecord, str, rec } from "../utils/apiRecord.js";

const library = new Hono<{ Variables: HonoVariables }>();

// ── In-memory sync progress (auto-cleared 90s after completion) ──────────────
interface SyncProgress {
  phase: string;        // "idle" | "searching" | "processing" | "artwork" | "done"
  total: number;        // total artists
  done: number;         // artists processed so far
  current: string;      // currently processing artist
  sources: string;      // sources found per artist
  startedAt: number;    // Date.now() when sync began
  added: number;        // releases added so far
  artTotal: number;     // releases needing artwork
  artDone: number;      // artwork resolved so far
  labelTotal: number;   // total labels
  labelDone: number;    // labels processed so far
  labelCurrent: string; // currently processing label
}
const syncProgress = new Map<string, SyncProgress>();
const bulkReleaseSyncs = new Map<string, Promise<number>>();
const artistReleaseSyncs = new Map<string, Promise<void>>();

async function acquireArtistReleaseSync(userId: string, artistId: string): Promise<() => void> {
  const key = `${userId}:${artistId}`;
  const previous = artistReleaseSyncs.get(key);
  let release!: () => void;
  const next = new Promise<void>(resolve => { release = resolve; });
  artistReleaseSyncs.set(key, next);
  await previous;
  return () => {
    release();
    if (artistReleaseSyncs.get(key) === next) artistReleaseSyncs.delete(key);
  };
}
interface LabelSyncProgress {
  phase: "idle" | "searching" | "matching" | "saving" | "done" | "error";
  labelId: string;
  labelName: string;
  status: string;
  current: string;
  total: number;
  done: number;
  added: number;
  startedAt: number;
}
const labelSyncProgress = new Map<string, LabelSyncProgress>();

function setProgress(userId: string, patch: Partial<SyncProgress>) {
  const existing = syncProgress.get(userId) || {
    phase: "idle", total: 0, done: 0, current: "", sources: "",
    startedAt: Date.now(), added: 0, artTotal: 0, artDone: 0,
  };
  syncProgress.set(userId, { ...existing, ...patch } as SyncProgress);
}

function labelProgressKey(userId: string, labelId: string): string {
  return `${userId}:${labelId}`;
}

function setLabelProgress(userId: string, labelId: string, patch: Partial<LabelSyncProgress>) {
  const key = labelProgressKey(userId, labelId);
  const existing = labelSyncProgress.get(key) || {
    phase: "idle",
    labelId,
    labelName: "",
    status: "",
    current: "",
    total: 0,
    done: 0,
    added: 0,
    startedAt: Date.now(),
  };
  labelSyncProgress.set(key, { ...existing, ...patch, labelId } as LabelSyncProgress);
}

function normalizedName(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9\s]/g, "").replace(/\s+/g, " ").trim();
}

function compactNormalizedName(s: string): string {
  return normalizedName(s).replace(/\s+/g, "");
}

function purchaseItemPayload(row: typeof purchaseItems.$inferSelect, rel?: Partial<ReleaseRow> | null) {
  const links = (rel?.deepLinks as Record<string, string> | null) || {};
  return {
    id: row.id,
    releaseId: row.releaseId,
    artist: row.artistName,
    artistName: row.artistName,
    title: row.title,
    art: row.coverUrl || rel?.coverUrl || null,
    coverUrl: row.coverUrl || rel?.coverUrl || null,
    label: row.label || rel?.label || null,
    genre: row.genre || rel?.genre || null,
    releaseDate: row.releaseDate || rel?.releaseDate || null,
    releaseType: rel?.releaseType || null,
    source: rel?.source || null,
    bandcampUrl: row.bandcampUrl || links.bandcamp || null,
    discogsUrl: row.discogsUrl || links.discogs || null,
    beatportUrl: links.beatport || null,
    appleMusicUrl: links.apple_music || null,
    deepLinks: {
      ...links,
      ...(row.bandcampUrl ? { bandcamp: row.bandcampUrl } : {}),
      ...(row.discogsUrl ? { discogs: row.discogsUrl } : {}),
    },
    lane: "buy",
  };
}

function bestNamedMatch<T extends { name: string }>(name: string, items: T[]): T | null {
  const wanted = normalizedName(name);
  const wantedCompact = compactNormalizedName(name);
  if (!wanted) return null;
  return items.find(x => normalizedName(x.name) === wanted)
    || items.find(x => compactNormalizedName(x.name) === wantedCompact)
    || null;
}

function artistNameKeys(artist: Pick<WatchlistArtistRow, "name" | "matchedName">): Set<string> {
  return new Set([artist.name, artist.matchedName || ""].map(compactNormalizedName).filter(Boolean));
}

function bandcampReleaseFitsArtist(r: ReleaseResult, artist: Pick<WatchlistArtistRow, "name" | "matchedName">): boolean {
  if (r.source !== "bandcamp") return true;
  const allowed = artistNameKeys(artist);
  const labelKey = compactNormalizedName(r.label || "");
  if (labelKey && !allowed.has(labelKey)) return false;
  return true;
}


async function matchLabelIdentity(name: string): Promise<Record<string, unknown>> {
  const [bc, discogs] = await Promise.all([
    resolveBandcampLabelIdentity(name).catch(() => null),
    searchDiscogsLabels(name).catch(() => []),
  ]);

  const dc = bestNamedMatch(name, discogs);
  const links: Record<string, string> = {};
  if (bc?.url) {
    links.bandcamp = bc.url;
    links.bandcampUrl = bc.url;
  }
  if (bc?.id) links.bandcampArtistId = bc.id;
  if (dc?.url) links.discogs = dc.url;

  const primary = bc ? "bandcamp" : dc ? "discogs" : null;
  return {
    matchStatus: primary ? "matched" : "unmatched",
    matchedProvider: primary,
    matchedProviderId: primary === "bandcamp" ? bc?.id : primary === "discogs" ? dc?.id : null,
    matchedName: bc?.name || dc?.name || null,
    matchedArtwork: bc?.imageUrl || dc?.imageUrl || null,
    matchedLinks: Object.keys(links).length ? links : null,
  };
}

function ownedLabel(userId: string, labelId: string) {
  return and(eq(libraryLabels.id, labelId), eq(libraryLabels.userId, userId));
}

// undefined = automatic matching; null = explicitly cleared (or unusable).
function savedLabelBandcampHost(label: LibraryLabelRow): string | null | undefined {
  if (label.matchedLinks?.bandcampManual !== "true") return undefined;
  return bandcampLabelRootHost(label.matchedLinks.bandcamp ?? "");
}

async function reconcileLabelBandcampIdentity(label: LibraryLabelRow): Promise<LibraryLabelRow | undefined> {
  if (savedLabelBandcampHost(label) !== undefined) return label;
  const bc = await resolveBandcampLabelIdentity(label.name).catch(() => null);

  // A PATCH may have landed during the lookup. Lock only for the DB merge,
  // never during provider I/O, and use the fresh row for the scan as well.
  return db.transaction(async (tx) => {
    const owned = ownedLabel(label.userId, label.id);
    const [current] = await tx.select().from(libraryLabels).where(owned).limit(1).for("update");
    if (!current || !bc || savedLabelBandcampHost(current) !== undefined) return current;

    const links = { ...current.matchedLinks };
    if (bc.url) {
      links.bandcamp = bc.url;
      links.bandcampUrl = bc.url;
    }
    if (bc.id) links.bandcampArtistId = bc.id;

    const update: Partial<LibraryLabelRow> = {};
    if (current.matchStatus !== "matched") update.matchStatus = "matched";
    if (current.matchedProvider !== "bandcamp") update.matchedProvider = "bandcamp";
    if (bc.id && current.matchedProviderId !== bc.id) update.matchedProviderId = bc.id;
    if (bc.name && current.matchedName !== bc.name) update.matchedName = bc.name;
    if (bc.imageUrl && current.matchedArtwork !== bc.imageUrl) update.matchedArtwork = bc.imageUrl;
    if (JSON.stringify(current.matchedLinks || {}) !== JSON.stringify(links)) update.matchedLinks = links;

    if (Object.keys(update).length) await tx.update(libraryLabels).set(update).where(owned);
    return { ...current, ...update };
  });
}

/* ── POST /library/artists/ingest ─────────────── */
const ingestSchema = z.object({
  names: z.union([
    z.string().min(1).max(50000),
    z.array(z.string().max(50000)).min(1).max(5000)
      .refine(names => names.reduce((length, name) => length + name.length, 0) <= 50000, "Artist names exceed 50000 characters"),
  ]),
});

type ArtistIngestOutcome = { name: string } & (
  { status: "created" | "existing"; id: string } | { status: "invalid" | "limited" }
);

function artistStorageKey(s: string): string {
  return s.toLowerCase().normalize("NFC").replace(/[^\p{L}\p{M}\p{N}\s]/gu, "").replace(/\s+/g, " ").trim();
}

function artistStorageKeys(name: string, key: string): string[] {
  const legacy = normalizedName(name);
  return legacy && legacy !== key ? [key, legacy] : [key];
}

library.post("/library/artists/ingest", zValidator("json", ingestSchema), async (c) => {
  const userId = c.var.userId;
  const user = c.var.user;
  const plan = getPlan(user.subscriptionStatus || "free");
  const { names } = c.req.valid("json");
  const rawNames = typeof names === "string" ? names.split(/[\n,]+/).map(s => s.trim()).filter(Boolean) : names.map(s => s.trim());

  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`artists:${userId}`}))`);
    const currentRes = await tx.select({ count: sql<number>`count(*)`.as("count") })
      .from(watchlistArtists)
      .where(eq(watchlistArtists.userId, userId));
    const current = Number(currentRes[0]?.count || 0);

    let added = 0;
    let limitHit = false;
    const results: ArtistIngestOutcome[] = [];
    for (const name of rawNames) {
      const normalized = artistStorageKey(name);
      if (!/[\p{L}\p{N}]/u.test(normalized)) {
        results.push({ name, status: "invalid" });
        continue;
      }

      const candidates = await tx.select({ id: watchlistArtists.id, name: watchlistArtists.name, normalizedName: watchlistArtists.normalizedName })
        .from(watchlistArtists)
        .where(and(eq(watchlistArtists.userId, userId), inArray(watchlistArtists.normalizedName, artistStorageKeys(name, normalized))));
      const existing = candidates.find(row => row.normalizedName === normalized || artistStorageKey(row.name) === normalized);

      if (existing) {
        results.push({ name, status: "existing", id: existing.id });
        continue;
      }

      if (plan.maxArtists !== Infinity && (current + added) >= plan.maxArtists) {
        limitHit = true;
        results.push({ name, status: "limited" });
        continue;
      }

      const id = crypto.randomUUID();
      await tx.insert(watchlistArtists).values({
        id,
        userId,
        name,
        normalizedName: normalized,
      });
      results.push({ name, status: "created", id });
      added++;
    }
    return { added, limitHit, results };
  });

  if (result.limitHit) {
    return c.json({ ok: true, added: result.added, results: result.results, error: "artist_limit_reached", max: plan.maxArtists === Infinity ? null : plan.maxArtists }, 403);
  }
  return c.json({ ok: true, added: result.added, results: result.results });
});

/* ── GET /library/artists ────────────────────── */
library.get("/library/artists", async (c) => {
  const userId = c.var.userId;
  const result = await db.select().from(watchlistArtists)
    .where(eq(watchlistArtists.userId, userId))
    .orderBy(watchlistArtists.name);
  return c.json({ artists: result });
});

/* ── PATCH /library/artists/:id ──────────────── */
const updateArtistSchema = z.object({
  matchedLinks: z.record(z.string(), z.string()).optional(),
  bandcampUrl: z.string().max(2048).optional(),
  matchedName: z.string().max(256).optional(),
  name: z.string().max(256).optional(),
});

function artistLinkId(provider: string, value?: string): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
    if (provider === "apple_music" && url.hostname === "music.apple.com") {
      return url.pathname.match(/^\/(?:[a-z]{2}\/)?artist\/(?:[^/]+\/)?(\d+)\/?$/i)?.[1] ?? null;
    }
    if (provider === "discogs" && (url.hostname === "www.discogs.com" || url.hostname === "discogs.com")) {
      const id = url.pathname.match(/^\/(?:[a-z]{2}\/)?artist\/(\d+)(?:-[^/]+)?\/?$/i)?.[1];
      return id && Number.isSafeInteger(Number(id)) && Number(id) > 0 ? id : null;
    }
    if (provider === "bandcamp" && /^[a-z0-9-]+\.bandcamp\.com$/.test(url.hostname) && /^\/(?:music\/?)?$/.test(url.pathname)) {
      return url.hostname;
    }
  } catch { /* malformed URL */ }
  return null;
}

library.patch("/library/artists/:id", zValidator("json", updateArtistSchema), async (c) => {
  const userId = c.var.userId;
  const artistId = c.req.param("id");
  const { matchedLinks, bandcampUrl, matchedName, name } = c.req.valid("json");

  const owned = and(eq(watchlistArtists.id, artistId), eq(watchlistArtists.userId, userId));
  const error = await db.transaction(async (tx) => {
    if (name) await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`artists:${userId}`}))`);
    const [artist] = await tx.select().from(watchlistArtists).where(owned).limit(1).for("update");
    if (!artist) return { status: 404, message: "Artist not found" } as const;

    const update: Partial<WatchlistArtistRow> = {};
    const displayName = name?.trim();
    if (name && displayName !== artist.name) {
      const key = artistStorageKey(displayName || "");
      if (!/[\p{L}\p{N}]/u.test(key)) return { status: 400, message: "Invalid artist name" } as const;
      const conflicts = await tx.select({ id: watchlistArtists.id, name: watchlistArtists.name, normalizedName: watchlistArtists.normalizedName })
        .from(watchlistArtists)
        .where(and(eq(watchlistArtists.userId, userId), inArray(watchlistArtists.normalizedName, artistStorageKeys(displayName!, key))));
      if (conflicts.some(row => row.id !== artistId && (row.normalizedName === key || artistStorageKey(row.name) === key))) {
        return { status: 409, message: "Artist name already exists" } as const;
      }
      update.name = displayName;
      update.normalizedName = key;
    }

    const submitted = { ...matchedLinks, ...(bandcampUrl ? { bandcamp: bandcampUrl } : {}) };
    const prior = artist.matchedLinks || {};
    const changed = Object.fromEntries(Object.entries(submitted).filter(([key, value]) => prior[key] !== value));
    const links = { ...prior, ...changed };
    if (Object.keys(changed).length) update.matchedLinks = links;
    if (matchedName && matchedName !== artist.matchedName) update.matchedName = matchedName;

    const providers = ["apple_music", "discogs", "bandcamp"];
    const corrected = providers.flatMap(provider => {
      const id = artistLinkId(provider, changed[provider]);
      return id ? [{ provider, id }] : [];
    });
    const primary = corrected.find(x => x.provider === artist.matchedProvider) ?? corrected[0];
    if (primary) {
      // Editing one provider must not erase the other saved links.
      Object.assign(update, {
        matchStatus: "matched", lockedIdentity: true, ambiguousCandidates: null, matchConfidence: 100,
        matchedProvider: primary.provider, matchedProviderId: primary.id,
        matchedName: matchedName || displayName || artist.name, matchedArtwork: null, matchedGenre: null,
        discogsId: corrected.some(x => x.provider === "discogs") ? null : artist.discogsId,
      });
    } else if (Object.keys(update).length && (artist.matchStatus === "matching" || (update.name && !artist.lockedIdentity))) {
      Object.assign(update, { matchStatus: "unmatched", lastChecked: null, ambiguousCandidates: null });
    }
    if (Object.keys(update).length) await tx.update(watchlistArtists).set(update).where(owned);
    return null;
  });
  if (error) return c.json({ error: error.message }, error.status);
  return c.json({ ok: true });
});

/* ── DELETE /library/artists ─────────────────── */
const deleteSchema = z.object({ ids: z.array(z.string()).min(1).max(500) });

library.delete("/library/artists", zValidator("json", deleteSchema), async (c) => {
  const userId = c.var.userId;
  const { ids } = c.req.valid("json");
  await db.delete(watchlistArtists).where(and(eq(watchlistArtists.userId, userId), inArray(watchlistArtists.id, ids)));
  return c.json({ ok: true });
});

/* ── DELETE /library/artists/:id/releases ─────── */
library.delete("/library/artists/:id/releases", async (c) => {
  const userId = c.var.userId;
  const artistId = c.req.param("id");
  await db.delete(releases).where(and(eq(releases.artistId, artistId), eq(releases.userId, userId)));
  return c.json({ ok: true });
});


/* ── POST /library/artists/sync (match identities) ── */
const artistVersion = sql<string>`xmin::text`;

function artistMatchEligible() {
  return and(eq(watchlistArtists.lockedIdentity, false), or(
    inArray(watchlistArtists.matchStatus, ["unmatched", "not_found", "ambiguous"]),
    and(eq(watchlistArtists.matchStatus, "matching"), or(
      isNull(watchlistArtists.lastChecked),
      lt(watchlistArtists.lastChecked, sql`now() - interval '5 minutes'`),
    )),
  ));
}

library.post("/library/artists/sync", async (c) => {
  const userId = c.var.userId;
  const artists = await db.select({ ...getTableColumns(watchlistArtists), version: artistVersion }).from(watchlistArtists)
    .where(and(eq(watchlistArtists.userId, userId), artistMatchEligible()));

  if (!artists.length) return c.json({ ok: true, total: 0, matched: 0, ambiguous: 0 });

  // Respond immediately, process in background
  const total = artists.length;
  processArtistMatching(userId, artists).catch(e => { console.error("[artistSync] background error:", e); });
  return c.json({ ok: true, total });
});

async function processArtistMatching(userId: string, artists: (WatchlistArtistRow & { version: string })[]) {
  for (const artist of artists) {
    const owned = and(eq(watchlistArtists.userId, userId), eq(watchlistArtists.id, artist.id));
    try {
      // Use the existing last_checked column as a lease timestamp. A row
      // version prevents a delayed worker from claiming or finishing newer work.
      const [claim] = await db.update(watchlistArtists)
        .set({ matchStatus: "matching", lastChecked: sql`now()` })
        .where(and(owned, artistMatchEligible(), eq(artistVersion, artist.version)))
        .returning({ version: artistVersion });
      if (!claim) continue;
      const stillClaimed = and(owned, eq(watchlistArtists.matchStatus, "matching"), eq(artistVersion, claim.version));

      try {
        const result = await matchArtist(artist.name);
        const match = result.match;
        await db.update(watchlistArtists).set(match ? {
          matchStatus: "matched",
          matchedProvider: match.provider,
          matchedProviderId: match.providerId,
          matchedName: match.name,
          matchedArtwork: match.artworkUrl,
          matchedGenre: match.genre,
          matchedLinks: { ...artist.matchedLinks, ...match.links },
          matchConfidence: Math.round(match.confidence * 100),
          lockedIdentity: true,
          ambiguousCandidates: null,
        } : {
          matchStatus: result.status,
          ambiguousCandidates: result.candidates ?? null,
        }).where(stillClaimed);
      } catch (error) {
        // If the DB is still unavailable, the next sync can reclaim this row after the lease expires.
        await db.update(watchlistArtists).set({ matchStatus: "unmatched", lastChecked: null }).where(stillClaimed);
        throw error;
      }
    } catch (e) {
      console.warn("[artistSync] error for:", artist.name, e);
    }
    await new Promise(r => setTimeout(r, 200));
  }
}

/* ── POST /library/artists/:id/resolve ──────── */
const resolveSchema = z.object({ candidateIndex: z.number().int().min(0) });

library.post("/library/artists/:id/resolve", zValidator("json", resolveSchema), async (c) => {
  const userId = c.var.userId;
  const artistId = c.req.param("id");
  const { candidateIndex } = c.req.valid("json");

  const owned = and(eq(watchlistArtists.id, artistId), eq(watchlistArtists.userId, userId));
  const resolved = await db.transaction(async (tx) => {
    const [artist] = await tx.select().from(watchlistArtists).where(owned).limit(1).for("update");
    const chosen = artist?.ambiguousCandidates?.[candidateIndex] as {
      provider: string; providerId: string; name: string;
      artworkUrl: string | null; genre: string | null; externalUrl: string;
    } | undefined;
    if (!chosen) return false;
    await tx.update(watchlistArtists).set({
      matchStatus: "matched",
      matchedProvider: chosen.provider,
      matchedProviderId: chosen.providerId,
      matchedName: chosen.name,
      matchedArtwork: chosen.artworkUrl,
      matchedGenre: chosen.genre,
      matchedLinks: { [chosen.provider]: chosen.externalUrl },
      discogsId: null,
      matchConfidence: 100,
      lockedIdentity: true,
      ambiguousCandidates: null,
    }).where(owned);
    return true;
  });
  if (!resolved) {
    return c.json({ error: "Artist not found or invalid candidate" }, 404);
  }

  return c.json({ ok: true });
});


/* ── GET /library/artists/search?name=X ──────── */
library.get("/library/artists/search", async (c) => {
  const name = c.req.query("name") || "";
  if (!name) return c.json({ results: [] });

  // Apple Music API (requires credentials) — richest data including artwork
  const token = await getAppleDevToken();
  if (token) {
    const storefronts = (process.env.APPLE_MUSIC_SEARCH_STOREFRONTS || "us,gb,de,nz,au").split(",").map(s => s.trim());
    for (const sf of storefronts) {
      try {
        const res = await fetch(
          `https://api.music.apple.com/v1/catalog/${sf}/search?term=${encodeURIComponent(name)}&types=artists&limit=6`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        if (!res.ok) continue;
        const data = await res.json() as { results?: { artists?: { data?: ApiRecord[] } } };
        const artists = data.results?.artists?.data || [];
        if (artists.length > 0) {
          return c.json({
            results: artists.map((a) => {
              const attrs = rec(a.attributes);
              const artwork = rec(attrs.artwork);
              const artUrl = str(artwork.url);
              const genreNames = attrs.genreNames;
              const genre = Array.isArray(genreNames) ? str(genreNames[0]) : "";
              return {
                id: String(a.id || ""),
                name: str(attrs.name, "Unknown"),
                genre,
                artworkUrl: artUrl ? artUrl.replace("{w}", "200").replace("{h}", "200") : null,
                url: str(attrs.url) || `https://music.apple.com/${sf}/artist/${a.id}`,
              };
            }),
          });
        }
      } catch { continue; }
    }
  }

  // Fallback: iTunes Search API — free, no credentials, returns name + genre + Apple Music URL
  try {
    const res = await fetch(
      `https://itunes.apple.com/search?term=${encodeURIComponent(name)}&entity=musicArtist&limit=6&media=music`,
      { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(8000) }
    );
    if (res.ok) {
      const data = await res.json() as { results?: ApiRecord[] };
      const artists = (data.results || []).filter((r) => r.wrapperType === "artist");
      if (artists.length > 0) {
        return c.json({
          results: artists.map((a) => ({
            id: str(a.artistId),
            name: str(a.artistName, "Unknown"),
            genre: str(a.primaryGenreName),
            artworkUrl: null,
            url: str(a.artistLinkUrl) || `https://music.apple.com/us/artist/${a.artistId}`,
          })),
        });
      }
    }
  } catch { /* non-fatal */ }

  return c.json({ results: [] });
});

/* ── GET /library/artists/bandcamp-search?name=X ── */
library.get("/library/artists/bandcamp-search", async (c) => {
  const name = c.req.query("name") || "";
  if (!name) return c.json({ results: [] });
  try {
    const results = await searchBandcampBands(name);
    return c.json({ results });
  } catch {
    return c.json({ results: [] });
  }
});

/* ── GET /library/artists/:id ───────────────── */
library.get("/library/artists/:id", async (c) => {
  const userId = c.var.userId;
  const artistId = c.req.param("id");
  const [artist] = await db.select().from(watchlistArtists)
    .where(and(eq(watchlistArtists.id, artistId), eq(watchlistArtists.userId, userId)))
    .limit(1);
  if (!artist) return c.json({ error: "Not found" }, 404);
  return c.json({
    id: artist.id, name: artist.name,
    matchStatus: artist.matchStatus, matchedProvider: artist.matchedProvider,
    matchedName: artist.matchedName, matchedArtwork: artist.matchedArtwork,
    matchedGenre: artist.matchedGenre, matchedLinks: artist.matchedLinks,
  });
});

/* ── GET /library/artists/:id/releases ────────── */
library.get("/library/artists/:id/releases", async (c) => {
  const userId = c.var.userId;
  const artistId = c.req.param("id");
  const rows = await db.select().from(releases)
    .where(and(eq(releases.userId, userId), eq(releases.artistId, artistId), eq(releases.dismissed, false)))
    .orderBy(desc(releases.releaseDate))
    .limit(200);
  return c.json({ releases: rows });
});


/* ── POST /library/artists/:id/sync ───────────── */
library.post("/library/artists/:id/sync", async (c) => {
  const userId = c.var.userId;
  const artistId = c.req.param("id");
  const rawMonths = c.req.query("months") || "12";
  const monthsBack = clampMonths(rawMonths, maxMonthsBack(c.var.user.subscriptionStatus || "free"));
  const release = await acquireArtistReleaseSync(userId, artistId);
  try {
    const [artist] = await db.select().from(watchlistArtists)
      .where(and(eq(watchlistArtists.id, artistId), eq(watchlistArtists.userId, userId)))
      .limit(1);
    if (!artist) return c.json({ error: "Not found" }, 404);
    return c.json({ ok: true, added: await syncArtistReleases(userId, artist, monthsBack) });
  } finally {
    release();
  }
});

function artistReleaseIdentity(userId: string, artist: WatchlistArtistRow) {
  const disconnected = (globalThis as typeof globalThis & { _appleDisconnected?: Set<string> })._appleDisconnected;
  const links = artist.matchedLinks;
  const appleArtistId = disconnected?.has(userId) ? null : artistLinkId("apple_music", links?.apple_music)
    ?? (artist.matchedProvider === "apple_music" ? artist.matchedProviderId : null);
  const discogsArtistId = Number(artistLinkId("discogs", links?.discogs)
    ?? (artist.matchedProvider === "discogs" ? artist.matchedProviderId : null) ?? artist.discogsId) || null;
  return { appleArtistId, discogsArtistId, bandcampArtistHost: artistLinkId("bandcamp", links?.bandcamp) };
}

// Discogs appends a numeric suffix to distinguish artists with the same name.
// Keep the provider ID, but don't send that suffix to the other catalogues.
export function artistLookupName(artist: Pick<WatchlistArtistRow, "name" | "matchedName" | "matchedProvider">) {
  if (artist.matchedProvider === "discogs" && artist.matchedName && / \(\d+\)$/.test(artist.matchedName)) {
    return artist.name;
  }
  return artist.matchedName || artist.name;
}

async function syncArtistReleases(userId: string, artist: WatchlistArtistRow, monthsBack: number) {
  const identity = artistReleaseIdentity(userId, artist);
  const results = (await searchAllReleases(artistLookupName(artist), { ...identity, monthsBack }))
    .filter(r => bandcampReleaseFitsArtist(r, artist));
  let addedCount = 0;

  const existing = await db.select({ title: releases.title })
    .from(releases)
    .where(and(eq(releases.userId, userId), eq(releases.artistId, artist.id)));
  const existingKeys = new Set(existing.map(e => normTitle(e.title)));

  for (const r of results) {
    const key = normTitle(r.title);
    if (existingKeys.has(key)) continue;
    const links = r.deepLinks as Record<string, string>;
    let coverUrl = r.coverUrl;
    // Resolve Bandcamp album page for cover art, album ID, and credited artist
    if (links.bandcamp) {
      try {
        const embed = await resolveBandcampEmbed(links.bandcamp);
        if (!coverUrl && embed.coverArt) coverUrl = embed.coverArt;
        if (embed.albumId && !links.bc_album_id) links.bc_album_id = embed.albumId;
        if (embed.artistName && r.artistName === artist.name) {
          r.artistName = embed.artistName;
        }
      } catch { /* non-fatal */ }
    }
    // Backfill Bandcamp embed link if not already present
    if (!links.bandcamp) {
      try {
        const found = await findBandcampRelease(r.artistName, r.title);
        if (found) { links.bandcamp = found.url; links.bc_album_id = found.albumId; }
      } catch { /* non-fatal */ }
    }
    await db.insert(releases).values({
      id: crypto.randomUUID(), userId, artistId: artist.id,
      artistName: r.artistName, title: r.title,
      releaseDate: r.releaseDate || null, releaseType: r.releaseType,
      source: r.source, coverUrl, label: r.label, genre: r.genre,
      deepLinks: links, tracks: r.tracks, amEmbedUrl: r.amEmbedUrl,
    });
    existingKeys.add(key);
    addedCount++;
  }
  return addedCount;
}


/* ── GET /library/releases ──────────────────── */
library.get("/library/releases", async (c) => {
  const userId = c.var.userId;
  const user = c.var.user;
  const max = releasesQueryLimit(user.subscriptionStatus || "free");
  // Honor the user's sync window (Settings › Library › Sync Window), capped by plan.
  const cutoffStr = cutoffString(clampMonths(c.req.query("months"), maxMonthsBack(user.subscriptionStatus || "free")));
  const result = await db.select().from(releases)
    .where(and(
      eq(releases.userId, userId),
      eq(releases.dismissed, false),
      isNotNull(releases.artistId),
      gte(releases.releaseDate, cutoffStr)
    ))
    .orderBy(desc(releases.releaseDate))
    .limit(max);
  return c.json({ releases: result });
});

/* ── Purchase list ──────────────────────────── */
const purchaseItemSchema = z.object({
  releaseId: z.string().min(1).optional(),
  artist: z.string().min(1).max(500).optional(),
  artistName: z.string().min(1).max(500).optional(),
  title: z.string().min(1).max(500),
  coverUrl: z.string().max(2000).nullable().optional(),
  art: z.string().max(2000).nullable().optional(),
  label: z.string().max(500).nullable().optional(),
  genre: z.string().max(250).nullable().optional(),
  releaseDate: z.string().max(64).nullable().optional(),
  bandcampUrl: z.string().max(2000).nullable().optional(),
  discogsUrl: z.string().max(2000).nullable().optional(),
});

library.get("/library/purchase", async (c) => {
  const userId = c.var.userId;
  const items = await db.select().from(purchaseItems)
    .where(eq(purchaseItems.userId, userId))
    .orderBy(desc(purchaseItems.createdAt));
  const releaseIds = items
    .map((item) => item.releaseId)
    .filter((id): id is string => Boolean(id));
  const releaseRows = releaseIds.length
    ? await db.select({
        id: releases.id,
        coverUrl: releases.coverUrl,
        label: releases.label,
        genre: releases.genre,
        releaseDate: releases.releaseDate,
        releaseType: releases.releaseType,
        source: releases.source,
        deepLinks: releases.deepLinks,
      }).from(releases)
        .where(and(eq(releases.userId, userId), inArray(releases.id, releaseIds)))
    : [];
  const releasesById = new Map(releaseRows.map((row) => [row.id, row]));
  return c.json({ items: items.map((item) => purchaseItemPayload(item, item.releaseId ? releasesById.get(item.releaseId) : null)) });
});

library.post("/library/purchase", zValidator("json", purchaseItemSchema), async (c) => {
  const userId = c.var.userId;
  const user = c.var.user;
  const plan = getPlan(user.subscriptionStatus || "free");
  const body = c.req.valid("json");
  const artistName = (body.artistName || body.artist || "").trim();
  const title = body.title.trim();
  const artistNormalized = normalizedName(artistName);
  const titleNormalized = normalizedName(title);
  if (!artistNormalized || !titleNormalized) return c.json({ error: "Invalid purchase item" }, 400);

  try {
    const item = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`purchase:${userId}`}))`);

      const existingWhere = body.releaseId
        ? or(
            eq(purchaseItems.releaseId, body.releaseId),
            and(eq(purchaseItems.artistNormalized, artistNormalized), eq(purchaseItems.titleNormalized, titleNormalized))
          )
        : and(eq(purchaseItems.artistNormalized, artistNormalized), eq(purchaseItems.titleNormalized, titleNormalized));

      const [existing] = await tx.select().from(purchaseItems)
        .where(and(eq(purchaseItems.userId, userId), existingWhere))
        .limit(1);
      if (existing) return existing;

      const currentRes = await tx.select({ count: sql<number>`count(*)`.as("count") })
        .from(purchaseItems)
        .where(eq(purchaseItems.userId, userId));
      const current = Number(currentRes[0]?.count || 0);
      if (plan.maxPurchaseItems !== Infinity && current >= plan.maxPurchaseItems) {
        throw new Error("purchase_limit_reached");
      }

      const [created] = await tx.insert(purchaseItems).values({
        id: crypto.randomUUID(),
        userId,
        releaseId: body.releaseId || null,
        artistName,
        title,
        artistNormalized,
        titleNormalized,
        coverUrl: body.coverUrl || body.art || null,
        label: body.label || null,
        genre: body.genre || null,
        releaseDate: body.releaseDate || null,
        bandcampUrl: body.bandcampUrl || null,
        discogsUrl: body.discogsUrl || null,
      }).returning();
      return created;
    });
    return c.json({ ok: true, item: purchaseItemPayload(item) });
  } catch (err) {
    if (err instanceof Error && err.message === "purchase_limit_reached") {
      return c.json({
        ok: false,
        error: "free_limit_reached",
        kind: "purchase",
        max: plan.maxPurchaseItems === Infinity ? null : plan.maxPurchaseItems,
      }, 403);
    }
    throw err;
  }
});

library.delete("/library/purchase/:id", async (c) => {
  const userId = c.var.userId;
  const id = c.req.param("id");
  await db.delete(purchaseItems)
    .where(and(eq(purchaseItems.userId, userId), eq(purchaseItems.id, id)));
  return c.json({ ok: true });
});

/* ── GET /library/releases/:id (rich detail, lazy-resolves tracks + embed) ── */
library.get("/library/releases/:id", async (c) => {
  const userId = c.var.userId;
  const releaseId = c.req.param("id");

  const [rel] = await db.select().from(releases)
    .where(and(eq(releases.id, releaseId), eq(releases.userId, userId)))
    .limit(1);

  if (!rel) return c.json({ error: "Not found" }, 404);

  const links = { ...(rel.deepLinks as Record<string, string> || {}) };
  let tracks = rel.tracks || [];
  let updated = false;

  // Bandcamp-first: if this release has no Bandcamp link yet, hunt for it.
  // Cap at 3 s so the sheet doesn't hang waiting for a slow/blocked API.
  if (!links.bandcamp && rel.artistName && rel.title) {
    try {
      const timeout = new Promise<null>(r => setTimeout(() => { r(null); }, 3000));
      const found = await Promise.race([findBandcampRelease(rel.artistName, rel.title), timeout]);
      if (found) {
        links.bandcamp = found.url;
        links.bc_album_id = found.albumId;
        await db.update(releases).set({ deepLinks: links }).where(eq(releases.id, releaseId));
        updated = true;
      }
    } catch { /* non-fatal */ }
  }

  // Lazily resolve Bandcamp album ID from page if missing
  if (links.bandcamp && !links.bc_album_id) {
    try {
      const { albumId, coverArt } = await resolveBandcampEmbed(links.bandcamp);
      if (albumId) {
        links.bc_album_id = albumId;
        const upd: Record<string, unknown> = { deepLinks: links };
        if (coverArt && !rel.coverUrl) upd.coverUrl = coverArt;
        await db.update(releases).set(upd).where(eq(releases.id, releaseId));
        updated = true;
      }
    } catch { /* non-fatal */ }
  }

  // Re-verify Bandcamp URL from album ID (runs once, fixes old entries where the
  // label subdomain was stored instead of the artist's own subdomain).
  if (links.bc_album_id && !links.bc_url_ok && rel.artistName && rel.title) {
    try {
      const canonical = await resolveBandcampUrlFromAlbumId(links.bc_album_id, rel.artistName, rel.title);
      if (canonical) {
        links.bandcamp = canonical;
        links.bc_url_ok = "1";
        await db.update(releases).set({ deepLinks: links }).where(eq(releases.id, releaseId));
        updated = true;
      }
    } catch { /* non-fatal */ }
  }

  // Lazily resolve iTunes tracklist for Apple Music releases
  if (rel.amEmbedUrl && (!tracks || tracks.length === 0)) {
    const catalogId = rel.amEmbedUrl.match(/\/album\/(?:[^/]+\/)?(\d+)/)?.[1];
    if (catalogId) {
      try {
        const resolved = await lookupItunesTracklist(catalogId);
        if (resolved.length > 0) {
          tracks = resolved;
          await db.update(releases).set({ tracks: resolved }).where(eq(releases.id, releaseId));
          updated = true;
        }
      } catch { /* non-fatal */ }
    }
  }

  return c.json({ release: { ...rel, deepLinks: links, tracks } });
});

/* ── PATCH /library/releases/:id ────────────── */
library.patch("/library/releases/:id", async (c) => {
  const userId = c.var.userId;
  const releaseId = c.req.param("id");
  const body = await c.req.json().catch(() => ({}));
  if (body.dismissed === true) {
    await db.update(releases).set({ dismissed: true }).where(and(eq(releases.id, releaseId), eq(releases.userId, userId)));
  }
  return c.json({ ok: true });
});

/* ── POST /library/releases/artwork — backfill missing cover art ── */
library.post("/library/releases/artwork", async (c) => {
  const userId = c.var.userId;
  const missing = await db.select({ id: releases.id, deepLinks: releases.deepLinks, source: releases.source, coverUrl: releases.coverUrl })
    .from(releases)
    .where(and(eq(releases.userId, userId), eq(releases.dismissed, false)));
  const noArt = missing.filter(r => !r.coverUrl);

  // Run in background — respond immediately
  resolveArtworkBatch(userId, noArt).catch(e => { console.error("[artwork] error:", e); });
  return c.json({ ok: true, total: noArt.length });
});

async function resolveArtworkBatch(userId: string, rows: Array<{ id: string; deepLinks: Record<string, string> | null; source: string | null }>) {
  for (const row of rows) {
    try {
      const links = (row.deepLinks as Record<string, string>) || {};
      let coverUrl: string | null = null;

      if (links.bandcamp) {
        const { coverArt, albumId } = await resolveBandcampEmbed(links.bandcamp);
        if (coverArt) coverUrl = coverArt;
        if (albumId && !links.bc_album_id) {
          await db.update(releases)
            .set({ deepLinks: { ...links, bc_album_id: albumId } })
            .where(eq(releases.id, row.id));
        }
      } else if (links.discogs) {
        const art = await fetchDiscogsReleaseArtwork(links.discogs);
        if (art) coverUrl = art;
      }

      if (coverUrl) {
        await db.update(releases).set({ coverUrl }).where(eq(releases.id, row.id));
      }
    } catch { /* non-fatal per-row */ }
    await new Promise(r => setTimeout(r, 400));
  }
  console.log(`[artwork] resolved artwork for up to ${rows.length} releases`);
}

/* ── GET /library/releases/sync/progress ────── */
library.get("/library/releases/sync/progress", (c) => {
  const userId = c.var.userId;
  return c.json(syncProgress.get(userId) || { phase: "idle" });
});

/* ── POST /library/releases/sync ────────────── */
library.post("/library/releases/sync", async (c) => {
  const userId = c.var.userId;

  const body = await c.req.json().catch(() => ({})) as Record<string, unknown>;
  const rawMonths = body?.months ?? c.req.query("months");
  const monthsBack = clampMonths(rawMonths, maxMonthsBack(c.var.user.subscriptionStatus || "free"));

  const started = bulkReleaseSyncs.get(userId) ?? startBulkReleaseSync(userId, monthsBack);
  return c.json({ ok: true, total: await started, added: 0 });
});

function startBulkReleaseSync(userId: string, monthsBack: number): Promise<number> {
  const started = (async () => {
    const artists = await db.select({ id: watchlistArtists.id }).from(watchlistArtists)
      .where(eq(watchlistArtists.userId, userId));
    const labels = await db.select().from(libraryLabels).where(eq(libraryLabels.userId, userId));
    return { artists, labels };
  })();
  const total = started.then(({ artists, labels }) => artists.length + labels.length);
  bulkReleaseSyncs.set(userId, total);
  void started.then(async ({ artists, labels }) => {
    if (!artists.length && !labels.length) return;
    syncProgress.set(userId, {
      phase: "searching", total: artists.length + labels.length, done: 0, current: "", sources: "",
      startedAt: Date.now(), added: 0, artTotal: 0, artDone: 0,
      labelTotal: labels.length, labelDone: 0, labelCurrent: "",
    });
    const outcomes = await Promise.allSettled([
      processReleases(userId, artists, monthsBack),
      processLabelSync(userId, labels, monthsBack),
    ]);
    for (const outcome of outcomes) {
      if (outcome.status === "rejected") console.error("[sync] worker error:", outcome.reason);
    }
    setProgress(userId, { phase: "done", current: "", sources: "", labelCurrent: "" });
    const completed = syncProgress.get(userId);
    setTimeout(() => {
      if (syncProgress.get(userId) === completed) syncProgress.delete(userId);
    }, 90_000).unref();
  }).catch(() => { /* Snapshot errors are returned through the request. */ })
    .finally(() => bulkReleaseSyncs.delete(userId));
  return total;
}

/** Sync all labels in the background, updating shared progress. */
async function processLabelSync(userId: string, labels: LibraryLabelRow[], monthsBack: number) {
  for (let i = 0; i < labels.length; i++) {
    const snapshot = labels[i];
    try {
      setProgress(userId, { labelDone: i, labelCurrent: snapshot.name });
      const [current] = await db.select().from(libraryLabels).where(ownedLabel(userId, snapshot.id)).limit(1);
      const label = current && await reconcileLabelBandcampIdentity(current);
      if (!label) continue;
      const bandcampHost = savedLabelBandcampHost(label);
      const results = await searchBandcampLabelReleases(label.name, monthsBack, { bandcampHost });
      // Insert new releases
      const existing = await db.select({
        id: releases.id,
        title: releases.title,
        deepLinks: releases.deepLinks,
        coverUrl: releases.coverUrl,
        amEmbedUrl: releases.amEmbedUrl,
        source: releases.source,
        genre: releases.genre,
      })
        .from(releases)
        .where(and(eq(releases.userId, userId), eq(releases.label, label.name)));
      const existingKeys = new Set(existing.map(e => normTitle(e.title)));
      let addedCount = 0;
      for (const r of results) {
        const key = normTitle(r.title);
        const links = r.deepLinks as Record<string, string>;
        if (bandcampHost === undefined && links.bandcamp && r.artistName === label.name) {
          try {
            const embed = await resolveBandcampEmbed(links.bandcamp);
            if (embed.artistName && embed.artistName !== label.name) r.artistName = embed.artistName;
            if (embed.albumId && !links.bc_album_id) links.bc_album_id = embed.albumId;
          } catch { /* non-fatal */ }
        }
        await enrichLabelReleaseWithApple(r, label.name);
        if (existingKeys.has(key)) {
          const stored = existing.find(e => normTitle(e.title) === key);
          if (stored) {
            const update = labelReleaseUpdateFromResult(stored, r);
            if (update) await db.update(releases).set(update).where(eq(releases.id, stored.id));
          }
          continue;
        }
        await db.insert(releases).values({
          id: crypto.randomUUID(), userId,
          artistName: r.artistName, title: r.title,
          releaseDate: r.releaseDate || null, releaseType: r.releaseType,
          source: r.source, coverUrl: r.coverUrl,
          label: label.name, genre: r.genre,
          deepLinks: links,
          tracks: r.tracks, amEmbedUrl: r.amEmbedUrl,
        });
        existingKeys.add(key);
        addedCount++;
      }
      // Atomically bump the added count
      const cur = syncProgress.get(userId);
      if (cur) setProgress(userId, { added: (cur.added || 0) + addedCount });
    } catch { /* non-fatal per-label */ }
    // Rate-limit between labels
    await new Promise(r => setTimeout(r, 500));
  }
  setProgress(userId, { labelDone: labels.length, labelCurrent: "" });
}

/** Parse + clamp a months value to 1–maxMonths (plan-enforced server-side). */
function clampMonths(raw: unknown, maxMonths = 12): number {
  const n = parseInt(String(raw ?? ""), 10);
  if (!Number.isFinite(n) || n < 1) return Math.min(DEFAULT_MONTHS_BACK, maxMonths);
  return Math.min(maxMonths, n);
}

/** Start-of-day cutoff date string (YYYY-MM-DD) `monthsBack` months ago. */
function cutoffString(monthsBack: number): string {
  const d = new Date();
  d.setMonth(d.getMonth() - monthsBack);
  d.setHours(0, 0, 0, 0);
  return d.toISOString().slice(0, 10);
}


function normCatalog(s: string): string {
  return s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]/g, "");
}

async function searchCatalogReleases(artistName: string, cutoffStr: string): Promise<{ results: ReleaseResult[]; freshestAt: Date | null }> {
  const artistNorm = normCatalog(artistName);
  const rows = await db.select().from(releaseCatalog)
    .where(and(
      eq(releaseCatalog.artistNormalized, artistNorm),
      gte(releaseCatalog.releaseDate, cutoffStr)
    ))
    .limit(50);
  let freshestAt: Date | null = null;
  for (const r of rows) {
    if (r.updatedAt && (!freshestAt || r.updatedAt > freshestAt)) freshestAt = r.updatedAt;
  }
  const results = rows.map(r => ({
    artistName: r.artistName,
    title: r.title,
    releaseDate: r.releaseDate || "",
    releaseType: r.releaseType || "Album",
    source: r.source || "catalog",
    coverUrl: r.coverUrl || null,
    label: r.label || null,
    genre: r.genre || null,
    deepLinks: (r.deepLinks || {}) as Record<string, string>,
    tracks: (r.tracks || []) as Array<{ n: number; name: string; dur?: string; previewUrl?: string }>,
    amEmbedUrl: r.amEmbedUrl || null,
  }));
  return { results, freshestAt };
}

/** How long shared catalog rows may stand in for a live provider search. */
const CATALOG_FRESH_MS = 24 * 3600 * 1000;

async function saveToCatalog(results: ReleaseResult[]) {
  for (const r of results) {
    const artistNorm = normCatalog(r.artistName);
    const titleNorm = normCatalog(r.title);
    try {
      // Upsert: on conflict (artist_normalized, title_normalized) update links + cover
      await db.insert(releaseCatalog).values({
        id: crypto.randomUUID(),
        artistName: r.artistName,
        artistNormalized: artistNorm,
        title: r.title,
        titleNormalized: titleNorm,
        releaseDate: r.releaseDate || null,
        releaseType: r.releaseType,
        source: r.source,
        coverUrl: r.coverUrl,
        label: r.label,
        genre: r.genre,
        deepLinks: r.deepLinks,
        tracks: r.tracks,
        amEmbedUrl: r.amEmbedUrl,
      }).onConflictDoUpdate({
        target: [releaseCatalog.artistNormalized, releaseCatalog.titleNormalized],
        set: {
          deepLinks: r.deepLinks,
          coverUrl: r.coverUrl,
          amEmbedUrl: r.amEmbedUrl,
          releaseDate: r.releaseDate || undefined,
          updatedAt: new Date(),
        },
      });
    } catch { /* non-fatal per-row */ }
  }
}

function normTitle(s: string): string {
  return s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]/g, "");
}

function normalizeReleaseUrl(url: string): string {
  return url.toLowerCase().split("?")[0]?.replace(/\/$/, "") || "";
}

function releaseDedupeKey(row: Pick<ReleaseRow, "artistName" | "title" | "releaseDate" | "deepLinks">): string {
  const links = (row.deepLinks as Record<string, string>) || {};
  if (links.bc_album_id) return `bc:${links.bc_album_id}`;
  if (links.bandcamp) return `bcurl:${normalizeReleaseUrl(links.bandcamp)}`;
  const artist = normalizedName(row.artistName || "");
  const title = normTitle(row.title || "");
  const date = (row.releaseDate || "").slice(0, 10);
  if (artist && title) return `name:${artist}:${title}:${date}`;
  return `title:${title}:${date}`;
}

function releaseMergeScore(row: ReleaseRow): number {
  const links = (row.deepLinks as Record<string, string>) || {};
  return (links.bandcamp ? 8 : 0)
    + (links.bc_album_id ? 3 : 0)
    + (row.artistId ? 4 : 0)
    + (row.coverUrl ? 2 : 0)
    + (Array.isArray(row.tracks) && row.tracks.length > 0 ? 1 : 0)
    + (links.apple_music ? 1 : 0);
}

function mergeReleaseRows(a: ReleaseRow, b: ReleaseRow, labelName?: string): ReleaseRow {
  const base = releaseMergeScore(b) > releaseMergeScore(a) ? b : a;
  const other = base === a ? b : a;
  const baseLinks = (base.deepLinks as Record<string, string>) || {};
  const otherLinks = (other.deepLinks as Record<string, string>) || {};
  const links = { ...otherLinks, ...baseLinks };
  return {
    ...base,
    artistId: base.artistId || other.artistId,
    artistName: base.artistName || other.artistName,
    title: base.title || other.title,
    releaseDate: base.releaseDate || other.releaseDate,
    releaseType: base.releaseType || other.releaseType,
    source: links.bandcamp ? "bandcamp" : base.source || other.source,
    coverUrl: base.coverUrl || other.coverUrl,
    label: labelName || base.label || other.label,
    genre: base.genre || other.genre,
    deepLinks: links,
    tracks: (Array.isArray(base.tracks) && base.tracks.length > 0) ? base.tracks : other.tracks,
    amEmbedUrl: base.amEmbedUrl || other.amEmbedUrl,
    isNew: Boolean(base.isNew || other.isNew),
  };
}

function dedupeReleaseRows(rows: ReleaseRow[], labelName?: string): ReleaseRow[] {
  const byKey = new Map<string, ReleaseRow>();
  for (const row of rows) {
    const key = releaseDedupeKey(row);
    const existing = byKey.get(key);
    byKey.set(key, existing ? mergeReleaseRows(existing, row, labelName) : { ...row, label: labelName || row.label });
  }
  return Array.from(byKey.values()).sort((a, b) => {
    const ad = a.releaseDate || "";
    const bd = b.releaseDate || "";
    return ad < bd ? 1 : ad > bd ? -1 : 0;
  });
}

async function enrichLabelReleaseWithApple(r: ReleaseResult, labelName: string): Promise<ReleaseResult> {
  const links = (r.deepLinks as Record<string, string>) || {};
  if (links.apple_music) return r;

  const apple = await findAppleReleaseMatch(r.artistName, r.title, {
    labelName,
    releaseDate: r.releaseDate,
  }).catch(() => null);
  if (!apple) return r;

  const appleLinks = (apple.deepLinks as Record<string, string>) || {};
  r.deepLinks = { ...links, ...appleLinks };
  r.amEmbedUrl = r.amEmbedUrl || apple.amEmbedUrl;
  r.coverUrl = r.coverUrl || apple.coverUrl;
  r.genre = r.genre || apple.genre;
  r.releaseDate = r.releaseDate || apple.releaseDate;
  r.releaseType = r.releaseType || apple.releaseType;
  if (!links.bandcamp) r.source = apple.source;
  return r;
}

function labelReleaseUpdateFromResult(
  stored: {
    id: string;
    deepLinks: Record<string, string> | null;
    coverUrl: string | null;
    amEmbedUrl: string | null;
    source: string | null;
    genre?: string | null;
  },
  r: ReleaseResult
): Record<string, unknown> | null {
  const storedLinks = (stored.deepLinks as Record<string, string>) || {};
  const incomingLinks = (r.deepLinks as Record<string, string>) || {};
  const mergedLinks = { ...storedLinks, ...incomingLinks };
  const update: Record<string, unknown> = {};

  if (JSON.stringify(mergedLinks) !== JSON.stringify(storedLinks)) update.deepLinks = mergedLinks;
  if (!stored.amEmbedUrl && r.amEmbedUrl) update.amEmbedUrl = r.amEmbedUrl;
  if (!stored.coverUrl && r.coverUrl) update.coverUrl = r.coverUrl;
  if (!stored.genre && r.genre) update.genre = r.genre;
  if (mergedLinks.bandcamp && stored.source !== "bandcamp") update.source = "bandcamp";
  else if (!mergedLinks.bandcamp && incomingLinks.apple_music && stored.source !== "apple_music") update.source = "apple_music";

  return Object.keys(update).length ? update : null;
}

async function processReleases(userId: string, artists: { id: string }[], monthsBack: number) {
  let addedCount = 0;
  const cutoffStr = cutoffString(monthsBack);

  for (let i = 0; i < artists.length; i++) {
    const artistId = artists[i].id;
    const release = await acquireArtistReleaseSync(userId, artistId);
    try {
      const [artist] = await db.select().from(watchlistArtists)
        .where(and(eq(watchlistArtists.id, artistId), eq(watchlistArtists.userId, userId))).limit(1);
      if (!artist) continue;
      const identity = artistReleaseIdentity(userId, artist);

      // Build source label for progress display
      const srcParts: string[] = [];
      if (identity.appleArtistId) srcParts.push("Apple Music");
      srcParts.push("Discogs");
      srcParts.push("Bandcamp");
      setProgress(userId, { done: i, current: artist.name, sources: srcParts.join(" · ") });

      // Catalog-first: reuse the shared cache only while it's fresh. A stale
      // hit set silently hides anything released after the last live search —
      // for a release radar, that's worse than a slower sync.
      let results: ReleaseResult[];
      // The shared catalog is keyed only by name, not provider identity.
      const catalog = artist.lockedIdentity || Object.values(identity).some(Boolean)
        ? { results: [], freshestAt: null }
        : await searchCatalogReleases(artist.name, cutoffStr);
      const catalogFresh = catalog.results.length > 0
        && catalog.freshestAt !== null
        && Date.now() - catalog.freshestAt.getTime() < CATALOG_FRESH_MS;
      if (catalogFresh) {
        results = catalog.results;
        setProgress(userId, { done: i, current: artist.name, sources: "Catalog · " + catalog.results.length + " releases" });
      } else {
        results = await searchAllReleases(artistLookupName(artist), { ...identity, monthsBack });
        // Populate the catalog so other users benefit
        if (results.length > 0) saveToCatalog(results).catch(() => {});
        // Live search abstained or the provider was down — stale catalog rows
        // are still real matches, so fall back rather than show nothing.
        else if (catalog.results.length > 0) results = catalog.results;
      }

      // Final guard: only keep releases with a real date inside the window.
      // Protects against stale catalog rows, undated hits, and anything older
      // than the user's sync window slipping in regardless of source.
      results = results.filter(r => withinWindow(r, cutoffStr));
      results = results.filter(r => bandcampReleaseFitsArtist(r, artist));

      // Load existing titles for this artist to dedup in-memory (normalized)
      const existing = await db.select({
        id: releases.id,
        title: releases.title,
        deepLinks: releases.deepLinks,
        source: releases.source,
        coverUrl: releases.coverUrl,
      })
        .from(releases)
        .where(and(eq(releases.userId, userId), eq(releases.artistId, artist.id)));
      const existingKeys = new Set(existing.map(e => normTitle(e.title)));

      for (const r of results) {
        const key = normTitle(r.title);
        if (existingKeys.has(key)) {
          // Merge any new deep links into the existing release row, and
          // backfill the Bandcamp link for releases synced before this feature.
          const stored = existing.find(e => normTitle(e.title) === key);
          if (stored) {
            const storedLinks = (stored.deepLinks as Record<string, string>) || {};
            let merged = { ...storedLinks, ...(r.deepLinks as Record<string, string> || {}) };
            if (!merged.bandcamp) {
              try {
                const found = await findBandcampRelease(r.artistName, r.title);
                if (found) { merged.bandcamp = found.url; merged.bc_album_id = found.albumId; }
              } catch { /* non-fatal */ }
            }
            if (Object.keys(merged).length > 0) {
              const update: Record<string, unknown> = { deepLinks: merged };
              if (merged.bandcamp) {
                update.source = "bandcamp";
                if (!merged.bc_album_id || !stored.coverUrl) {
                  try {
                    const embed = await resolveBandcampEmbed(merged.bandcamp);
                    if (embed.albumId && !merged.bc_album_id) merged = { ...merged, bc_album_id: embed.albumId };
                    if (embed.coverArt && !stored.coverUrl) update.coverUrl = embed.coverArt;
                    update.deepLinks = merged;
                  } catch { /* non-fatal */ }
                }
              }
              await db.update(releases).set(update).where(eq(releases.id, stored.id));
            }
          }
          continue;
        }

        // Resolve artwork before inserting — Discogs artist endpoint has no thumbs,
        // Bandcamp search returns no artwork; we need to fetch each individually.
        let coverUrl = r.coverUrl;
        const links = r.deepLinks as Record<string, string>;

        // Bandcamp-first: find the Bandcamp link + album id before inserting so
        // the expanded card can use Bandcamp's embedded player from first open.
        if (!links.bandcamp) {
          try {
            const found = await findBandcampRelease(r.artistName, r.title);
            if (found) {
              links.bandcamp = found.url;
              links.bc_album_id = found.albumId;
            }
          } catch { /* non-fatal */ }
        }

        // Resolve Bandcamp album page for cover art, album ID, and credited artist
        if (links.bandcamp) {
          try {
            const embed = await resolveBandcampEmbed(links.bandcamp);
            if (!coverUrl && embed.coverArt) coverUrl = embed.coverArt;
            if (embed.albumId && !links.bc_album_id) links.bc_album_id = embed.albumId;
            if (embed.artistName && r.artistName === artist.name) {
              r.artistName = embed.artistName;
            }
          } catch { /* non-fatal */ }
        } else if (!coverUrl && links.discogs) {
          try {
            const art = await fetchDiscogsReleaseArtwork(links.discogs);
            if (art) coverUrl = art;
          } catch { /* non-fatal */ }
        }

        await db.insert(releases).values({
          id: crypto.randomUUID(),
          userId,
          artistId: artist.id,
          artistName: r.artistName,
          title: r.title,
          releaseDate: r.releaseDate || null,
          releaseType: r.releaseType,
          source: r.source,
          coverUrl,
          label: r.label,
          genre: r.genre,
          deepLinks: links,
          tracks: r.tracks,
          amEmbedUrl: r.amEmbedUrl,
          isNew: true,
        });
        existingKeys.add(key);
        addedCount++;
        // Update added count live so frontend can show "X found" as releases come in
        setProgress(userId, { added: (syncProgress.get(userId)?.added || 0) + 1 });
      }
    } catch (e) {
      console.warn("[sync] error for artist:", artistId, e);
    } finally {
      release();
      setProgress(userId, { done: i + 1 });
    }
    await new Promise(r => setTimeout(r, 300));
  }

  setProgress(userId, { done: artists.length, current: "", sources: "" });
  console.log(`[sync] User ${userId}: added ${addedCount} releases from ${artists.length} artists`);
}

/* ════════════════════════════════════════════════════════════════
   LABELS
   ════════════════════════════════════════════════════════════════ */

/* ── POST /library/labels/ingest ─────────────── */
const ingestLabelSchema = z.object({ names: z.string().min(1).max(50000) });

library.post("/library/labels/ingest", zValidator("json", ingestLabelSchema), async (c) => {
  const userId = c.var.userId;
  const user = c.var.user;
  const plan = getPlan(user.subscriptionStatus || "free");
  const { names } = c.req.valid("json");
  const rawNames = names.split(/[\n,]+/).map((s: string) => s.trim()).filter(Boolean);

  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`labels:${userId}`}))`);
    const currentRes = await tx.select({ count: sql<number>`count(*)`.as("count") })
      .from(libraryLabels)
      .where(eq(libraryLabels.userId, userId));
    const current = Number(currentRes[0]?.count || 0);

    let added = 0;
    let limitHit = false;
    for (const name of rawNames) {
      const normalized = normalizedName(name);
      if (!normalized) continue;
      const [existing] = await tx.select({ id: libraryLabels.id })
        .from(libraryLabels)
        .where(and(eq(libraryLabels.userId, userId), eq(libraryLabels.normalizedName, normalized)))
        .limit(1);
      if (existing) continue;

      if (plan.maxLabels !== Infinity && (current + added) >= plan.maxLabels) {
        limitHit = true;
        break;
      }

      const match = await matchLabelIdentity(name);
      await tx.insert(libraryLabels).values({
        id: crypto.randomUUID(), userId, name, normalizedName: normalized,
        matchStatus: String(match.matchStatus ?? "unmatched"),
        matchedProvider: match.matchedProvider != null ? String(match.matchedProvider) : null,
        matchedProviderId: match.matchedProviderId != null ? String(match.matchedProviderId) : null,
        matchedName: match.matchedName != null ? String(match.matchedName) : null,
        matchedArtwork: match.matchedArtwork != null ? String(match.matchedArtwork) : null,
        matchedLinks: (match.matchedLinks as Record<string, string> | null) ?? null,
      });
      added++;
    }
    return { added, limitHit };
  });

  if (result.limitHit) {
    return c.json({ ok: true, added: result.added, error: "label_limit_reached", max: plan.maxLabels === Infinity ? null : plan.maxLabels }, 403);
  }
  return c.json({ ok: true, added: result.added });
});

/* ── GET /library/labels ─────────────────────── */
library.get("/library/labels", async (c) => {
  const userId = c.var.userId;
  const result = await db.select().from(libraryLabels)
    .where(eq(libraryLabels.userId, userId))
    .orderBy(libraryLabels.name);
  return c.json({ labels: result });
});

/* ── PATCH /library/labels/:id ─────────────────── */
function isDiscogsLabelUrl(value: string): boolean {
  if (/[\s\p{Cc}]/u.test(value)) return false;
  const id = /^https:\/\/(?:www\.)?discogs\.com\/(?:[a-z]{2}\/)?label\/(\d+)(?:-[^/?#\\]+)?\/?$/i.exec(value)?.[1];
  return !!id && Number.isSafeInteger(Number(id)) && Number(id) > 0;
}

const updateLabelSchema = z.object({
  matchedLinks: z.object({
    discogs: z.string().max(2048).refine(v => v === "" || isDiscogsLabelUrl(v), "Invalid Discogs label URL").optional(),
    bandcamp: z.string().max(2048).refine(v => v === "" || !!bandcampLabelRootHost(v), "Invalid Bandcamp root URL").optional(),
  }).strict(),
}).strict();

library.patch("/library/labels/:id", async (c) => {
  const parsed = updateLabelSchema.safeParse(await c.req.json().catch(() => undefined));
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message || "Invalid label links" }, 400);

  const { discogs, bandcamp } = parsed.data.matchedLinks;
  const owned = ownedLabel(c.var.userId, c.req.param("id"));
  const found = await db.transaction(async (tx) => {
    const [label] = await tx.select().from(libraryLabels).where(owned).limit(1).for("update");
    if (!label) return false;
    const prior = label.matchedLinks || {};
    const links = { ...prior };
    if (discogs === "") delete links.discogs;
    else if (discogs !== undefined) links.discogs = discogs;
    if (bandcamp !== undefined) {
      links.bandcampManual = "true";
      // These are aliases/IDs for the old Bandcamp identity, not other providers.
      delete links.bandcampUrl;
      delete links.bandcampArtistId;
      if (bandcamp === "") delete links.bandcamp;
      else links.bandcamp = bandcamp;
    }
    if (JSON.stringify(prior) !== JSON.stringify(links)) {
      const provider = links.bandcamp || links.bandcampUrl ? 'bandcamp' : links.discogs ? 'discogs' : null;
      const providerId = provider === 'bandcamp' ? links.bandcampArtistId ?? null
        : links.discogs?.match(/\/label\/(\d+)/i)?.[1] ?? null;
      const retain = provider && provider === label.matchedProvider && prior[provider] === links[provider];
      await tx.update(libraryLabels).set({
        matchedLinks: links, matchStatus: provider ? 'matched' : 'unmatched',
        matchedProvider: provider, matchedProviderId: providerId,
        matchedName: retain ? label.matchedName : null,
        matchedArtwork: retain ? label.matchedArtwork : null,
      }).where(owned);
    }
    return true;
  });
  if (!found) return c.json({ error: "Label not found" }, 404);
  return c.json({ ok: true });
});

/* ── DELETE /library/labels ──────────────────── */
const deleteLabelSchema = z.object({ ids: z.array(z.string()).min(1).max(500) });
library.delete("/library/labels", zValidator("json", deleteLabelSchema), async (c) => {
  const userId = c.var.userId;
  const { ids } = c.req.valid("json");
  await db.delete(libraryLabels).where(and(eq(libraryLabels.userId, userId), inArray(libraryLabels.id, ids)));
  return c.json({ ok: true });
});

/* ── GET /library/labels/:id/sync/progress ───── */
library.get("/library/labels/:id/sync/progress", (c) => {
  const userId = c.var.userId;
  const labelId = c.req.param("id");
  return c.json(labelSyncProgress.get(labelProgressKey(userId, labelId)) || { phase: "idle" });
});

/* ── POST /library/labels/:id/sync ────────────── */
library.post("/library/labels/:id/sync", async (c) => {
  const userId = c.var.userId;
  const labelId = c.req.param("id");
  const [current] = await db.select().from(libraryLabels)
    .where(ownedLabel(userId, labelId))
    .limit(1);
  const label = current && await reconcileLabelBandcampIdentity(current);
  if (!label) return c.json({ error: "Not found" }, 404);
  const bandcampHost = savedLabelBandcampHost(label);
  setLabelProgress(userId, labelId, {
    phase: "searching",
    labelName: label.name,
    status: "Starting label fetch",
    current: label.name,
    total: 0,
    done: 0,
    added: 0,
    startedAt: Date.now(),
  });
  const rawMonths = c.req.query("months") || "12";
  // Allow up to 120 months (10 years) for Pro label deep-dives — standard artist
  // sync stays capped at 12, and free accounts stay inside their plan window.
  const planMax = maxMonthsBack(c.var.user.subscriptionStatus || "free");
  const deepMax = planMax >= 12 ? 120 : planMax;
  const parsedMonths = parseInt(String(rawMonths), 10);
  const monthsBack = Number.isFinite(parsedMonths) && parsedMonths >= 1 ? Math.min(parsedMonths, deepMax) : Math.min(12, deepMax);
  const rawCount = c.req.query("count");
  const parsedCount = parseInt(String(rawCount ?? ""), 10);
  const targetCount = Number.isFinite(parsedCount) && parsedCount >= 1 ? Math.min(parsedCount, 50) : null;

  setLabelProgress(userId, labelId, {
    phase: "searching",
    status: targetCount !== null ? `Searching Bandcamp for the next ${targetCount}` : "Searching Bandcamp catalog",
    current: label.name,
  });
  const results = await searchBandcampLabelReleases(label.name, monthsBack, { allTime: targetCount !== null, bandcampHost });
  let addedCount = 0;
  const progressTotal = results.length;
  setLabelProgress(userId, labelId, {
    phase: "matching",
    status: "Checking existing releases",
    total: progressTotal,
    done: 0,
    current: results[0] ? `${results[0].artistName} - ${results[0].title}` : label.name,
  });
  const existing = await db.select({
    id: releases.id,
    title: releases.title,
    deepLinks: releases.deepLinks,
    coverUrl: releases.coverUrl,
    amEmbedUrl: releases.amEmbedUrl,
    source: releases.source,
    genre: releases.genre,
  })
    .from(releases)
    .where(and(eq(releases.userId, userId), eq(releases.label, label.name)));
  const existingKeys = new Set(existing.map(e => normTitle(e.title)));
  let processedCount = 0;
  for (const r of results) {
    const key = normTitle(r.title);
    const links = r.deepLinks as Record<string, string>;
    const currentName = `${r.artistName} - ${r.title}`;
    setLabelProgress(userId, labelId, {
      phase: "matching",
      status: "Matching Apple Music and Bandcamp",
      current: currentName,
      done: Math.min(processedCount, progressTotal),
      added: addedCount,
    });
    // Resolve credited artist name from Bandcamp album page
    if (bandcampHost === undefined && links.bandcamp && r.artistName === label.name) {
      try {
        const embed = await resolveBandcampEmbed(links.bandcamp);
        if (embed.artistName && embed.artistName !== label.name) {
          r.artistName = embed.artistName;
        }
        if (embed.albumId && !links.bc_album_id) links.bc_album_id = embed.albumId;
      } catch { /* non-fatal */ }
    }
    await enrichLabelReleaseWithApple(r, label.name);
    if (existingKeys.has(key)) {
      const stored = existing.find(e => normTitle(e.title) === key);
      if (stored) {
        setLabelProgress(userId, labelId, {
          phase: "saving",
          status: "Updating existing release",
          current: currentName,
        });
        const update = labelReleaseUpdateFromResult(stored, r);
        if (update) await db.update(releases).set(update).where(eq(releases.id, stored.id));
      }
      processedCount++;
      setLabelProgress(userId, labelId, { done: Math.min(processedCount, progressTotal), added: addedCount });
      continue;
    }
    setLabelProgress(userId, labelId, {
      phase: "saving",
      status: "Saving new release",
      current: currentName,
    });
    await db.insert(releases).values({
      id: crypto.randomUUID(), userId,
      artistName: r.artistName, title: r.title,
      releaseDate: r.releaseDate || null, releaseType: r.releaseType,
      source: r.source, coverUrl: r.coverUrl,
      label: label.name, genre: r.genre,
      deepLinks: links,
      tracks: r.tracks, amEmbedUrl: r.amEmbedUrl,
    });
    existingKeys.add(key);
    addedCount++;
    processedCount++;
    setLabelProgress(userId, labelId, { done: Math.min(processedCount, progressTotal), added: addedCount });
    if (targetCount !== null && addedCount >= targetCount) break;
  }
  setLabelProgress(userId, labelId, {
    phase: "done",
    status: "Fetch complete",
    current: "",
    total: progressTotal,
    done: progressTotal,
    added: addedCount,
  });
  setTimeout(() => labelSyncProgress.delete(labelProgressKey(userId, labelId)), 90_000);
  return c.json({ ok: true, added: addedCount });
});

/* ── GET /library/labels/:id/releases ─────────── */
library.get("/library/labels/:id/releases", async (c) => {
  const userId = c.var.userId;
  const labelId = c.req.param("id");
  const [label] = await db.select().from(libraryLabels)
    .where(and(eq(libraryLabels.id, labelId), eq(libraryLabels.userId, userId)))
    .limit(1);
  if (!label) return c.json({ error: "Not found" }, 404);
  const rows = await db.select().from(releases)
    .where(and(eq(releases.userId, userId), eq(releases.label, label.name), eq(releases.dismissed, false)))
    .orderBy(desc(releases.releaseDate))
    .limit(200);
  return c.json({ releases: dedupeReleaseRows(rows, label.name), label: label });
});

export { library as libraryRoutes };
