import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { zValidator } from "@hono/zod-validator";
import crypto from "node:crypto";
import type { HonoVariables } from "../types.js";
import { db } from "../db/index.js";
import { watchlistArtists, releases, releaseCatalog, libraryLabels, purchaseItems, releaseBackfill, releaseBackfillJobs, releaseBackfillMembership, users } from "../db/schema.js";
import { and, eq, desc, sql, gte, inArray, isNotNull, isNull, lt, lte, or, getTableColumns } from "drizzle-orm";
import type { InferSelectModel } from "drizzle-orm";

type WatchlistArtistRow = InferSelectModel<typeof watchlistArtists>;
type LibraryLabelRow = InferSelectModel<typeof libraryLabels>;
type ReleaseRow = InferSelectModel<typeof releases>;
import { getPlan, maxMonthsBack, releasesQueryLimit } from "../utils/plans.js";
import { searchAllReleases, searchMusicBrainzReleases, toReleaseSignal, lookupItunesTracklist, fetchDiscogsReleaseArtwork, getAppleDevToken, withinSyncWindow, DEFAULT_MONTHS_BACK, bandcampLabelRootHost, UA, exactReleaseDate, type ReleaseResult } from "../services/releaseSearch.js";
import { dedupeReleaseSignals } from "../services/releaseMatching.js";
import { mergeReleaseObservations, searchDiscogsLabelReleases, withinWindow } from "../services/releaseSearch.js";
import { appleAlbumIdentity, officialBandcampEmbed, resolveReleaseMedia, storedReleaseCover } from "../services/releaseMedia.js";
import { matchArtist } from "../services/artistMatch.js";
import { type ApiRecord, str, rec } from "../utils/apiRecord.js";
import { canonicalProfile } from "../utils/profileLinks.js";
import { checkRate } from "../utils/rateLimit.js";
import { enrichDiscogsFollow } from "../services/followEnrichment.js";
import { followIdentity, FOLLOW_PROVIDERS, HISTORY_SOURCES, HISTORY_MAX_PAGE, historyPage, discogsHistoryPlayback, searchExactFollowCandidates, searchFollowCandidates, type FollowProvider } from "../services/entityHistory.js";
import { addDays, subtractMonths, previousWindow, followingOlderWindow, windowFromUntil, PreviousBudget, PreviousBudgetExceeded, permanentPreviousFailure, readPreviousPage, type PreviousWindow, type PreviousCursor, type PreviousTarget } from "../services/previousReleases.js";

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
  issues: SyncIssue[];
}
type SyncIssue = { kind: 'artist' | 'label'; id: string; name: string; message: string; edit?: true };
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

function reportSyncIssue(userId: string, issue: SyncIssue) {
  const issues = syncProgress.get(userId)?.issues ?? [];
  setProgress(userId, { issues: [...issues, issue] });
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


function ownedLabel(userId: string, labelId: string) {
  return and(eq(libraryLabels.id, labelId), eq(libraryLabels.userId, userId));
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

type ImportKind = "artist" | "label";
type ImportProvider = "discogs" | "bandcamp";
type ImportRow = WatchlistArtistRow | LibraryLabelRow;

// Match the complete display name, not a fuzzy search key or a legacy
// normalized_name that may have dropped punctuation and non-ASCII letters.
function exactImportName(name: string): string {
  return name.trim().replace(/\s+/gu, " ").toLowerCase().normalize("NFC");
}

function importProfile(url: string, kind: ImportKind): string | null {
  const profile = canonicalProfile(url, kind);
  // The resolver can reduce a Bandcamp release to a storefront. Only accept
  // profile paths here: a release's storefront need not be the credited artist.
  if (profile?.endsWith(".bandcamp.com/") && !/^\/(?:music\/?)?$/.test(new URL(url.trim()).pathname)) return null;
  return profile;
}

function importProviderSlot(row: ImportRow, kind: ImportKind, provider: ImportProvider) {
  const links = row.matchedLinks;
  const saved = [links?.[provider], provider === "bandcamp" ? links?.bandcampUrl : undefined]
    .filter((url): url is string => !!url);
  if (saved.length) return { saved, identities: saved.map(url => importProfile(url, kind)) };

  // Only fall back to identity metadata when there is no explicit link.
  // Legacy Bandcamp numeric IDs cannot be equated to a subdomain offline.
  const primaryId = row.matchedProvider === provider ? row.matchedProviderId : null;
  const legacyId = provider === "discogs" && "discogsId" in row ? row.discogsId : null;
  const identities = provider === "discogs"
    ? [...new Set([primaryId, legacyId && String(legacyId)].filter(Boolean))].map(id => canonicalProfile(`https://www.discogs.com/${kind}/${id}`, kind))
    : primaryId || links?.bandcampArtistId
      ? [primaryId && /^[a-z0-9-]+\.bandcamp\.com$/i.test(primaryId) ? canonicalProfile(`https://${primaryId}/`, kind) : null]
      : [];
  return { saved, identities };
}

const importLinkSchema = z.object({
  url: z.string().min(1).max(2048),
  name: z.string().trim().min(1).max(256).refine(name => !name.includes("\0")),
  kind: z.enum(["artist", "label"]),
}).strict();

const entityKind = z.enum(["artist", "label"]);
const entityName = z.string().trim().min(1).max(256).refine(name => !/[\p{Cc}]/u.test(name) && /[\p{L}\p{N}]/u.test(name));
const entityLinks = z.object({
  discogs: z.string().trim().max(2048).optional(),
  apple_music: z.string().trim().max(2048).optional(),
  musicbrainz: z.string().trim().max(2048).optional(),
  bandcamp: z.string().trim().max(2048).optional(),
}).strict();

library.get("/library/follow/search", zValidator("query", z.object({ q: entityName, kind: entityKind.optional() })), async c => {
  const { q, kind } = c.req.valid("query");
  // Exact imports have a bounded credit count and their own upstream queues.
  const scope = kind ? "follow-search-exact" : "follow-search";
  if (!checkRate(`${scope}:${c.var.userId}`, kind ? 240 : 30, 60_000)) {
    c.header("Retry-After", "60");
    return c.json({ error: "Too many searches. Try again in a minute." }, 429);
  }
  c.header("Cache-Control", "no-store");
  return c.json(kind ? await searchExactFollowCandidates(kind, q) : await searchFollowCandidates(q));
});

library.get("/library/follow/enrich", zValidator("query", z.object({ kind: entityKind, id: z.string().regex(/^[1-9][0-9]{0,14}$/) }).strict()), async c => {
  if (!checkRate(`follow-enrich:${c.var.userId}`, 20, 60_000)) {
    c.header("Retry-After", "60");
    return c.json({ error: "Too many profile lookups. Try again in a minute." }, 429);
  }
  const { kind, id } = c.req.valid("query");
  c.header("Cache-Control", "no-store");
  return c.json(await enrichDiscogsFollow(kind, id));
});

library.get("/library/history", zValidator("query", z.object({
  kind: entityKind, name: entityName, source: z.enum(HISTORY_SOURCES), link: z.string().max(2048),
  page: z.coerce.number().int().min(1).max(HISTORY_MAX_PAGE).default(1),
  range: z.enum(["year", "all"]).default("year"),
})), async c => {
  if (!checkRate(`entity-history:${c.var.userId}`, 60, 60_000)) return c.json({ error: "Too many requests. Try again in a minute." }, 429);
  const { kind, name, source, link, page, range } = c.req.valid("query");
  c.header("Cache-Control", "no-store");
  return c.json(await historyPage({ kind, name, source, page, range, links: { [source]: link } }));
});

library.get("/library/history/playback", zValidator("query", z.object({
  type: z.enum(["master", "release"]), id: z.string().regex(/^[1-9][0-9]{0,14}$/),
})), async c => {
  if (!checkRate(`entity-history-playback:${c.var.userId}`, 8, 60_000)) return c.json({ error: "Too many requests. Try again in a minute." }, 429);
  const { type, id } = c.req.valid("query");
  c.header("Cache-Control", "no-store");
  return c.json(await discogsHistoryPlayback(type, id));
});

library.post("/library/follow", bodyLimit({ maxSize: 12288 }), zValidator("json", z.object({
  kind: entityKind, name: entityName, links: entityLinks,
}).strict()), async c => {
  const { kind, name, links: submitted } = c.req.valid("json");
  const links: Record<string, string> = {};
  const ids = new Map<FollowProvider, string>();
  const providers = { apple_music: "Apple Music", musicbrainz: "MusicBrainz", discogs: "Discogs", bandcamp: "Bandcamp" };
  for (const provider of FOLLOW_PROVIDERS) {
    const url = submitted[provider];
    if (!url) continue;
    const identity = followIdentity(kind, provider, url);
    if (!identity) return c.json({ error: `Enter a valid ${providers[provider]} ${kind} profile URL.` }, 400);
    links[provider] = identity.url;
    ids.set(provider, identity.id);
  }
  if (kind === "label" && links.bandcamp) links.bandcampManual = "true";
  const { user, userId } = c.var;
  const plan = getPlan(user.subscriptionStatus || "free");
  return db.transaction(async tx => {
    // Same lock order as legacy link import, including email-driven artists.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`${kind}s:${userId}`}))`);
    if (kind === "artist") await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`bandcamp-email:${userId}`}))`);
    const rows: ImportRow[] = kind === "artist"
      ? await tx.select().from(watchlistArtists).where(eq(watchlistArtists.userId, userId)).orderBy(watchlistArtists.id).for("no key update")
      : await tx.select().from(libraryLabels).where(eq(libraryLabels.userId, userId)).orderBy(libraryLabels.id).for("no key update");

    const namesakes = rows.filter(row => exactImportName(row.name) === exactImportName(name));
    const savedIds = (row: ImportRow, provider: FollowProvider): Set<string> => {
      const saved = [row.matchedLinks?.[provider], provider === "bandcamp" ? row.matchedLinks?.bandcampUrl : undefined].filter(Boolean) as string[];
      const prior = saved.map(url => followIdentity(kind, provider, url)?.id ?? "invalid-profile");
      if (!prior.length && row.matchedProvider === provider && row.matchedProviderId) prior.push(row.matchedProviderId);
      if (!prior.length && provider === "discogs" && "discogsId" in row && row.discogsId) prior.push(String(row.discogsId));
      return new Set(prior);
    };
    const byIdentity = rows.filter(row => [...ids].some(([provider, id]) => savedIds(row, provider).has(id)));
    const unlinked = namesakes.filter(row => FOLLOW_PROVIDERS.every(provider => !savedIds(row, provider).size));
    const matches = byIdentity.length ? byIdentity : ids.size ? unlinked : namesakes;
    if (matches.length > 1) return c.json({ error: "More than one library entry matches. Choose a provider profile." }, 409);
    const existing = matches[0];
    const [provider, providerId] = [...ids][0] || [null, null];
    if (existing) {
      const merged = { ...existing.matchedLinks };
      for (const [p, id] of ids) {
        const prior = savedIds(existing, p);
        if ([...prior].some(saved => saved !== id)) return c.json({ error: "A different profile is already saved. Edit links in Library to replace it." }, 409);
        if (!merged[p]) merged[p] = links[p];
      }
      if (JSON.stringify(merged) === JSON.stringify(existing.matchedLinks || {})) {
        if (kind === "artist") await markExplicitArtistFollow(tx, userId, existing.id);
        return c.json({ status: "duplicate", kind, name: existing.name, id: existing.id });
      }
      if (links.bandcampManual) merged.bandcampManual = links.bandcampManual;
      const fields = { matchedLinks: merged, matchStatus: "matched", matchedName: existing.matchedName || existing.name,
        matchedProvider: existing.matchedProvider || provider, matchedProviderId: existing.matchedProvider ? existing.matchedProviderId : providerId };
      if (kind === "artist") await tx.update(watchlistArtists).set({ ...fields, explicitFollow: true, lockedIdentity: true, matchConfidence: 100, ambiguousCandidates: null })
        .where(and(eq(watchlistArtists.id, existing.id), eq(watchlistArtists.userId, userId)));
      else await tx.update(libraryLabels).set(fields).where(ownedLabel(userId, existing.id));
      return c.json({ status: "linked", kind, name: existing.name, id: existing.id });
    }
    if (rows.length >= (kind === "artist" ? plan.maxArtists : plan.maxLabels)) return c.json({ error: `${kind}_limit_reached` }, 403);
    const id = crypto.randomUUID();
    const key = (kind === "label" && normalizedName(name)) || artistStorageKey(name);
    // The existing unique index is on a lossy name key. A second confirmed
    // namesake (or punctuation collision) gets a distinct internal key.
    const normalizedNameKey = rows.some(row => row.normalizedName === key) ? `${key}:follow:${id}` : key;
    const fields = { id, userId, name, normalizedName: normalizedNameKey, matchStatus: provider ? "matched" : "unmatched",
      matchedName: provider ? name : null, matchedProvider: provider, matchedProviderId: providerId,
      matchedLinks: provider ? links : null };
    if (kind === "artist") await tx.insert(watchlistArtists).values({ ...fields, explicitFollow: true, lockedIdentity: !!provider, matchConfidence: provider ? 100 : null });
    else await tx.insert(libraryLabels).values(fields);
    return c.json({ status: "added", kind, name, id });
  });
});

/* ── POST /library/import-link ─────────────────── */
library.post("/library/import-link", async (c) => {
  if (c.req.header("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
    return c.json({ error: "Expected application/json" }, 400);
  }
  const parsed = importLinkSchema.safeParse(await c.req.json().catch(() => undefined));
  if (!parsed.success) return c.json({ error: "Invalid profile import" }, 400);
  const { url, name: suppliedName, kind } = parsed.data;
  const profile = importProfile(url, kind);
  // Discogs uses trailing numbers to distinguish namesakes. The profile ID
  // identifies the act; keep that suffix out of cross-catalogue searches.
  const name = profile?.startsWith('https://www.discogs.com/')
    ? suppliedName.replace(/ \(\d+\)$/, '').trim() : suppliedName;
  const storageKey = artistStorageKey(name);
  if (!profile || !/[\p{L}\p{N}]/u.test(storageKey)) return c.json({ error: "Invalid profile link or name" }, 400);
  // Label ingest still uses the legacy storage key; keep both creation paths
  // aligned, without using that lossy key to choose an import target.
  const normalized = (kind === "label" && normalizedName(name)) || storageKey;

  const { userId, user } = c.var;
  const plan = getPlan(user.subscriptionStatus || "free");
  const parsedProfile = new URL(profile);
  const provider = parsedProfile.hostname === "www.discogs.com" ? "discogs" : "bandcamp";
  const providerId = provider === "discogs" ? parsedProfile.pathname.split("/")[2] : kind === "artist" ? parsedProfile.hostname : null;
  return db.transaction(async (tx) => {
    // Share creation locks with the regular library ingests; row locks also
    // protect the link merge from manual edits and background reconciliation.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`${kind}s:${userId}`}))`);
    if (kind === "artist") {
      // Email import can also create artists and check their plan cap.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`bandcamp-email:${userId}`}))`);
    }
    const rows: ImportRow[] = kind === "artist"
      ? await tx.select().from(watchlistArtists).where(eq(watchlistArtists.userId, userId)).orderBy(watchlistArtists.id).for("no key update")
      : await tx.select().from(libraryLabels).where(eq(libraryLabels.userId, userId)).orderBy(libraryLabels.id).for("no key update");
    const candidates = rows.map(row => ({ row, ...importProviderSlot(row, kind, provider) }));
    const byIdentity = candidates.filter(candidate => candidate.identities.includes(profile));
    const nameKey = exactImportName(name);
    const matches = byIdentity.length ? byIdentity : candidates.filter(candidate => exactImportName(candidate.row.name) === nameKey);
    if (matches.length > 1) return c.json({ error: "Multiple library entries match this profile" }, 409);

    const found = matches[0];
    if (found) {
      const { row, saved, identities } = found;
      if (identities.some(identity => identity !== profile)) return c.json({ error: "A different profile is already saved for this provider" }, 409);
      if (saved.length) {
        if (kind === "artist") await markExplicitArtistFollow(tx, userId, row.id);
        return c.json({ status: "duplicate", name: row.name, kind, id: row.id });
      }

      const fields = {
        matchedLinks: { ...row.matchedLinks, [provider]: profile },
        matchStatus: "matched",
        matchedProvider: row.matchedProvider || provider,
        matchedProviderId: row.matchedProvider && row.matchedProvider !== provider ? row.matchedProviderId : providerId,
        matchedName: row.matchedName || row.name,
      };
      if (kind === "artist") {
        await tx.update(watchlistArtists).set({ ...fields, explicitFollow: true, lockedIdentity: true, matchConfidence: 100, ambiguousCandidates: null })
          .where(and(eq(watchlistArtists.id, row.id), eq(watchlistArtists.userId, userId)));
      } else {
        if (provider === "bandcamp") fields.matchedLinks.bandcampManual = "true";
        await tx.update(libraryLabels).set(fields).where(ownedLabel(userId, row.id));
      }
      return c.json({ status: "linked", name: row.name, kind, id: row.id });
    }

    if (rows.some(row => row.normalizedName === normalized)) {
      return c.json({ error: "The profile name conflicts with an existing library entry" }, 409);
    }
    if (rows.length >= (kind === "artist" ? plan.maxArtists : plan.maxLabels)) {
      return c.json({ error: `${kind}_limit_reached` }, 403);
    }

    const id = crypto.randomUUID();
    const fields = {
      id, userId, name, normalizedName: normalized,
      matchStatus: "matched", matchedName: kind === 'artist' ? suppliedName : name, matchedProvider: provider,
      matchedProviderId: providerId,
      matchedLinks: { [provider]: profile },
    };
    if (kind === "label" && provider === "bandcamp") fields.matchedLinks.bandcampManual = "true";
    const [created] = kind === "artist"
      ? await tx.insert(watchlistArtists).values({ ...fields, explicitFollow: true, lockedIdentity: true, matchConfidence: 100 })
        .onConflictDoNothing({ target: [watchlistArtists.userId, watchlistArtists.normalizedName] }).returning({ id: watchlistArtists.id })
      : await tx.insert(libraryLabels).values(fields)
        .onConflictDoNothing({ target: [libraryLabels.userId, libraryLabels.normalizedName] }).returning({ id: libraryLabels.id });
    if (!created) return c.json({ error: "The profile name conflicts with an existing library entry" }, 409);
    return c.json({ status: "added", name, kind, id });
  });
});

async function markExplicitArtistFollow(tx: Pick<typeof db, "update">, userId: string, id: string) {
  await tx.update(watchlistArtists).set({ explicitFollow: true }).where(and(
    eq(watchlistArtists.id, id), eq(watchlistArtists.userId, userId), sql`${watchlistArtists.explicitFollow} IS DISTINCT FROM true`,
  ));
}

library.post("/library/artists/ingest", zValidator("json", ingestSchema), async (c) => {
  const userId = c.var.userId;
  const user = c.var.user;
  const plan = getPlan(user.subscriptionStatus || "free");
  const { names } = c.req.valid("json");
  const rawNames = typeof names === "string" ? names.split(/[\n,]+/).map(s => s.trim()).filter(Boolean) : names.map(s => s.trim());

  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`artists:${userId}`}))`);
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`bandcamp-email:${userId}`}))`);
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
        await markExplicitArtistFollow(tx, userId, existing.id);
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
        explicitFollow: true,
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
  return c.json({ artists: result.map(row => ({ ...row, syncIssue: artistSyncIssue(userId, row) })) });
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
  if (provider === "bandcamp" || provider === "musicbrainz") return followIdentity("artist", provider, value)?.id ?? null;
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

  } catch { /* malformed URL */ }
  return null;
}

library.patch("/library/artists/:id", zValidator("json", updateArtistSchema), async (c) => {
  const userId = c.var.userId;
  const artistId = c.req.param("id");
  const { matchedLinks, bandcampUrl, matchedName, name } = c.req.valid("json");

  const owned = and(eq(watchlistArtists.id, artistId), eq(watchlistArtists.userId, userId));
  const error = await db.transaction(async (tx) => {
    await historyMutationLock(tx, userId);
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
    const providers = ["apple_music", "discogs", "musicbrainz", "bandcamp"];
    for (const provider of providers) {
      const value = changed[provider];
      if (value && !artistLinkId(provider, value)) return { status: 400, message: `Invalid ${provider} artist profile URL` } as const;
    }
    const links = { ...prior, ...changed };
    for (const provider of providers) if (changed[provider] === '') delete links[provider];
    if (changed.discogs === '') update.discogsId = null;
    if (Object.keys(changed).length) update.matchedLinks = links;
    if (matchedName && matchedName !== artist.matchedName) update.matchedName = matchedName;

    const corrected = providers.flatMap(provider => {
      const id = artistLinkId(provider, changed[provider]);
      return id ? [{ provider, id }] : [];
    });
    const primary = corrected.find(x => x.provider === artist.matchedProvider) ?? corrected[0];
    if (primary) {
      // Older rows can store a usable profile only in the primary provider columns.
      const old = artist.matchedProvider;
      if (old && old !== primary.provider && !Object.hasOwn(prior, old) && !Object.hasOwn(changed, old)) {
        const id = artist.matchedProviderId || '';
        if (/^[1-9]\d{0,14}$/.test(id)) {
          if (old === 'apple_music') links[old] = `https://music.apple.com/de/artist/${id}`;
          if (old === 'discogs') links[old] = `https://www.discogs.com/artist/${id}`;
        }
      }
      // Editing one provider must not erase the other saved links.
      Object.assign(update, {
        matchStatus: "matched", lockedIdentity: true, ambiguousCandidates: null, matchConfidence: 100,
        matchedProvider: primary.provider, matchedProviderId: primary.id,
        matchedName: matchedName || displayName || artist.name, matchedArtwork: null, matchedGenre: null,
        discogsId: changed.discogs !== undefined ? null : artist.discogsId,
      });
    } else if (artist.matchedProvider && changed[artist.matchedProvider] === '') {
      const provider = providers.find(p => artistLinkId(p, links[p]));
      Object.assign(update, { matchedProvider: provider ?? null, matchedProviderId: provider ? artistLinkId(provider, links[provider]) : null,
        matchStatus: provider ? "matched" : "unmatched", lockedIdentity: artist.lockedIdentity || !!provider });
    } else if (Object.keys(update).length && (artist.matchStatus === "matching" || (update.name && !artist.lockedIdentity))) {
      Object.assign(update, { matchStatus: "unmatched", lastChecked: null, ambiguousCandidates: null });
    }
    if (Object.keys(update).length) {
      await tx.update(watchlistArtists).set(update).where(owned);
      await forgetHistoryTargets(tx, userId, retiredTargets("artist", artist, { ...artist, ...update }));
    }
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
  await db.transaction(async tx => {
    await historyMutationLock(tx, userId);
    const removed = await tx.delete(watchlistArtists).where(and(eq(watchlistArtists.userId, userId), inArray(watchlistArtists.id, ids))).returning();
    await forgetHistoryTargets(tx, userId, removed.flatMap(row => followPreviousTargets("artist", row).map(t => t.key)));
  });
  return c.json({ ok: true });
});

/* ── DELETE /library/artists/:id/releases ─────── */
library.delete("/library/artists/:id/releases", async (c) => {
  const userId = c.var.userId;
  const artistId = c.req.param("id");
  await db.transaction(async tx => {
    await historyMutationLock(tx, userId);
    const [artist] = await tx.select().from(watchlistArtists).where(and(eq(watchlistArtists.userId, userId), eq(watchlistArtists.id, artistId)));
    if (!artist) return;
    const historicalIds = await forgetHistoryTargets(tx, userId, followPreviousTargets("artist", artist).map(t => t.key));
    const ownRows = and(eq(releases.artistId, artistId), eq(releases.userId, userId));
    const shared = sql`(${anyPreviousMembership} OR ${releases.deepLinks}->>'_label_mbids' IS NOT NULL OR ${releases.deepLinks}->>'_label_discogs_ids' IS NOT NULL)`;
    await tx.update(releases).set({ artistId: null, isNew: false }).where(and(ownRows, shared));
    await tx.delete(releases).where(ownRows);
    if (historicalIds.length) await tx.delete(releases).where(and(eq(releases.userId, userId), eq(releases.backfillOnly, true),
      inArray(releases.id, historicalIds), sql`NOT ${anyPreviousMembership}`));
  });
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
        await db.update(watchlistArtists).set({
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
const resolveSchema = z.object({ candidateIndex: z.number().int().min(0),
  provider: z.enum(["discogs", "apple_music"]), providerId: z.string().regex(/^[1-9]\d{0,14}$/) });

library.post("/library/artists/:id/resolve", zValidator("json", resolveSchema), async (c) => {
  const userId = c.var.userId;
  const artistId = c.req.param("id");
  const { candidateIndex, provider, providerId } = c.req.valid("json");

  const owned = and(eq(watchlistArtists.id, artistId), eq(watchlistArtists.userId, userId));
  const resolved = await db.transaction(async (tx) => {
    const [artist] = await tx.select().from(watchlistArtists).where(owned).limit(1).for("update");
    const chosen = artist?.ambiguousCandidates?.[candidateIndex] as {
      provider: string; providerId: string; name: string;
      artworkUrl: string | null; genre: string | null; externalUrl: string;
    } | undefined;
    if (!chosen || artist?.lockedIdentity || artist?.matchStatus !== "ambiguous"
        || chosen.provider !== provider || chosen.providerId !== providerId) return false;
    const identity = followIdentity("artist", provider, chosen.externalUrl);
    if (!identity || identity.id !== providerId) return false;
    await tx.update(watchlistArtists).set({
      matchStatus: "matched",
      matchedProvider: chosen.provider,
      matchedProviderId: chosen.providerId,
      matchedName: chosen.name,
      matchedArtwork: chosen.artworkUrl,
      matchedGenre: chosen.genre,
      matchedLinks: { [chosen.provider]: identity.url },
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

/* Legacy endpoint: no automatic Bandcamp lookups. */
library.get("/library/artists/bandcamp-search", c => c.json({ results: [] }));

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
  const [artist] = await db.select().from(watchlistArtists).where(and(eq(watchlistArtists.userId, userId), eq(watchlistArtists.id, artistId)));
  if (!artist) return c.json({ releases: [] });
  const result = await db.select().from(releases)
    .where(and(eq(releases.userId, userId), eq(releases.dismissed, false), or(eq(releases.artistId, artistId),
      previousMembership(followPreviousTargets("artist", artist)))))
    .orderBy(desc(releases.releaseDate))
    .limit(200);
  return c.json({ releases: result.map(row => ({ ...row, artistId, coverUrl: storedReleaseCover(row.coverUrl, row.backfillOnly) })) });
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
    const issue = artistSyncIssue(userId, artist);
    if (issue) return c.json({ error: issue }, 422);
    const partial = new Set<string>();
    try {
      const added = await syncArtistReleases(userId, artist, monthsBack, undefined, name => partial.add(name));
      return c.json({ ok: true, added, ...(partial.size ? { warning: `Some results from ${[...partial].join(' and ')} may be missing. Try again.` } : {}) });
    } catch (error) {
      console.warn('[sync] artist catalogue unavailable:', artistId, error);
      return c.json({ error: "Couldn’t load the artist catalogue. Check the saved profiles or try again." }, 503);
    }
  } finally {
    release();
  }
});

function artistReleaseIdentity(userId: string, artist: WatchlistArtistRow) {
  const disconnected = (globalThis as typeof globalThis & { _appleDisconnected?: Set<string> })._appleDisconnected;
  const links = artist.matchedLinks;
  const saved = (provider: string) => artistLinkId(provider, links?.[provider])
    ?? (!Object.hasOwn(links || {}, provider) && artist.matchedProvider === provider ? artist.matchedProviderId : null);
  const appleId = saved('apple_music');
  const appleArtistId = !disconnected?.has(userId) && /^[1-9]\d{0,14}$/.test(appleId || '') ? appleId : null;
  const discogsId = Number(saved('discogs') ?? (!Object.hasOwn(links || {}, 'discogs') ? artist.discogsId : null));
  const discogsArtistId = Number.isSafeInteger(discogsId) && discogsId > 0 ? discogsId : null;
  const musicbrainzArtistId = links?.musicbrainz ? followIdentity("artist", "musicbrainz", links.musicbrainz)?.id : undefined;
  return { appleArtistId, discogsArtistId, musicbrainzArtistId,
    confirmedOnly: Boolean(artist.lockedIdentity || musicbrainzArtistId) };
}

function labelMusicBrainzId(label: LibraryLabelRow) {
  const value = label.matchedLinks?.musicbrainz ?? (label.matchedProvider === 'musicbrainz' && label.matchedProviderId
    ? `https://musicbrainz.org/label/${label.matchedProviderId}` : '');
  return followIdentity('label', 'musicbrainz', value)?.id;
}

function labelDiscogsId(label: LibraryLabelRow) {
  const value = label.matchedLinks?.discogs ?? (label.matchedProvider === 'discogs' && /^[1-9]\d{0,14}$/.test(label.matchedProviderId || '')
    ? `https://www.discogs.com/label/${label.matchedProviderId}` : '');
  const id = discogsLabelLinkId(value);
  return id ? Number(id) : undefined;
}

function artistSyncIssue(userId: string, artist: WatchlistArtistRow) {
  const identity = artistReleaseIdentity(userId, artist);
  if (!identity.confirmedOnly || identity.appleArtistId || identity.discogsArtistId || identity.musicbrainzArtistId) return null;
  const edit = 'Save a MusicBrainz, Discogs or Apple Music artist profile in Library.';
  return artist.matchedProvider === 'bandcamp' || artist.matchedLinks?.bandcamp ? `Bandcamp is link-only. ${edit}` : edit;
}

function labelSyncIssue(label: LibraryLabelRow) {
  return labelMusicBrainzId(label) || labelDiscogsId(label) ? null : 'Save a MusicBrainz or Discogs label profile in Library.';
}

// Discogs appends a numeric suffix to distinguish artists with the same name.
// Keep the provider ID, but don't send that suffix to the other catalogues.
export function artistLookupName(artist: Pick<WatchlistArtistRow, "name" | "matchedName" | "matchedProvider">) {
  if (artist.matchedProvider === "discogs" && artist.matchedName && / \(\d+\)$/.test(artist.matchedName)) {
    return artist.name;
  }
  return artist.matchedName || artist.name;
}

function librarySignal(row: Pick<ReleaseRow, "source" | "title" | "artistName" | "releaseDate" | "label" | "deepLinks">) {
  const date = row.releaseDate || '';
  const legacyYear = row.source === 'discogs' && /-01-01$/.test(date) && row.deepLinks?._discogs_exact_date !== date;
  return toReleaseSignal({ ...row, source: row.source || 'unknown', releaseDate: legacyYear ? date.slice(0, 4) : date, deepLinks: row.deepLinks || {} });
}

function linkedReleaseFields(stored: ReleaseRow, incoming: ReleaseResult): Partial<ReleaseRow> {
  const deepLinks = { ...incoming.deepLinks, ...stored.deepLinks };
  const labelIds = new Set([...(stored.deepLinks?._label_mbids || "").split(","), ...(incoming.deepLinks._label_mbids || "").split(",")].filter(Boolean));
  if (labelIds.size) deepLinks._label_mbids = [...labelIds].sort().join(",");
  const discogsIds = new Set([...(stored.deepLinks?._label_discogs_ids || '').split(','), ...(incoming.deepLinks._label_discogs_ids || '').split(',')].filter(Boolean));
  if (discogsIds.size) deepLinks._label_discogs_ids = [...discogsIds].sort().join(',');
  const legacyYear = stored.source === 'discogs' && /-01-01$/.test(stored.releaseDate || '') && !stored.deepLinks?._discogs_exact_date &&
    incoming.deepLinks.discogs && incoming.deepLinks.discogs === stored.deepLinks?.discogs;
  const setDate = legacyYear || (incoming.releaseDate.startsWith(stored.releaseDate || '') && incoming.releaseDate.length > (stored.releaseDate || '').length);
  return { deepLinks, coverUrl: storedReleaseCover(stored.coverUrl, stored.backfillOnly) || incoming.coverUrl || stored.coverUrl, amEmbedUrl: stored.amEmbedUrl || incoming.amEmbedUrl,
    releaseDate: setDate ? incoming.releaseDate : stored.releaseDate,
    tracks: stored.tracks?.length ? stored.tracks : incoming.tracks, genre: stored.genre || incoming.genre,
    label: stored.label || incoming.label };
}

// Group complete observations once. Conflicting or multiply plausible editions
// stay separate, including when a previous observation has more provider links.
type LibraryTx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const editionLock = (tx: LibraryTx, userId: string) => tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`editions:${userId}`}))`);
async function historyMutationLock(tx: LibraryTx, userId: string) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`release-previous:${userId}`}))`);
  await editionLock(tx, userId);
}
const anyPreviousMembership = sql`EXISTS (SELECT 1 FROM ${releaseBackfillMembership} m WHERE m.release_id = ${releases.id})`;
const previousMembership = (targets: PreviousTarget[]) => targets.length ? sql`EXISTS (SELECT 1 FROM ${releaseBackfillMembership} m
  WHERE m.release_id = ${releases.id} AND m.target = ANY(${sql.param(targets.map(t => t.key))}::text[]))` : undefined;

async function forgetHistoryTargets(tx: LibraryTx, userId: string, keys: string[]) {
  if (!keys.length) return [];
  const removed = await tx.delete(releaseBackfillMembership).where(and(inArray(releaseBackfillMembership.target, keys),
    inArray(releaseBackfillMembership.releaseId, tx.select({ id: releases.id }).from(releases).where(eq(releases.userId, userId)))))
    .returning({ id: releaseBackfillMembership.releaseId });
  await tx.delete(releaseBackfillJobs).where(and(eq(releaseBackfillJobs.userId, userId), inArray(releaseBackfillJobs.target, keys)));
  await tx.update(releaseBackfill).set({ targets: sql`ARRAY(SELECT value FROM unnest(${releaseBackfill.targets}) AS value
    WHERE NOT (value = ANY(${sql.param(keys)}::text[])))` }).where(eq(releaseBackfill.userId, userId));
  return [...new Set(removed.map(row => row.id))];
}

function retiredTargets(kind: PreviousTarget["kind"], before: WatchlistArtistRow | LibraryLabelRow, after: typeof before) {
  const current = new Set(followPreviousTargets(kind, after).map(t => t.key));
  return followPreviousTargets(kind, before).map(t => t.key).filter(key => !current.has(key));
}
async function saveReleaseEditions(userId: string, results: ReleaseResult[], options: {
  artistId?: string; labelIdentity?: { id: string; mbid?: string; discogs?: number }; labelName?: string; maxAdded?: number; isNew?: boolean;
  artistIdentity?: ReturnType<typeof artistReleaseIdentity>; trackOnly?: string[];
  progress?: (done: number, added: number) => void;
  previousTarget?: string;
}, existingTx?: LibraryTx) {
  const scope = options.artistId ? eq(releases.artistId, options.artistId) : isNull(releases.artistId);
  const save = async (tx: LibraryTx) => {
    await editionLock(tx, userId);
    if (options.artistId && options.artistIdentity) {
      const [row] = await tx.select().from(watchlistArtists)
        .where(and(eq(watchlistArtists.userId, userId), eq(watchlistArtists.id, options.artistId))).for('share');
      if (!row || JSON.stringify(artistReleaseIdentity(userId, row)) !== JSON.stringify(options.artistIdentity)) return 0;
      if (options.trackOnly?.length) {
        // Keep the release and its saved references. Only remove the now-disproved primary attribution.
        await tx.update(releases).set({ artistId: null, isNew: false }).where(and(eq(releases.userId, userId), scope,
          eq(releases.source, 'musicbrainz'), inArray(sql`${releases.deepLinks}->>'musicbrainz'`, options.trackOnly)));
      }
    }
    // Don't persist results from a label profile that was replaced during I/O.
    if (options.labelIdentity) {
      const { id, mbid, discogs } = options.labelIdentity;
      const [row] = await tx.select().from(libraryLabels).where(ownedLabel(userId, id)).for("share");
      if (!row || (mbid ? labelMusicBrainzId(row) !== mbid : labelMusicBrainzId(row) || labelDiscogsId(row) !== discogs)) return 0;
    }
    const existing = await tx.select().from(releases).where(and(eq(releases.userId, userId), options.previousTarget ? undefined : or(scope, eq(releases.backfillOnly, true))));
    // A master link identifies a provider listing, not a particular pressing.
    // Avoid re-inserting that exact listing, without using it to merge editions.
    const masterKey = (links?: Record<string, string> | null) => /^https:\/\/www\.discogs\.com\/master\/\d+$/.test(links?.discogs ?? "") ? links?.discogs : undefined;
    const masters = new Map(existing.flatMap(row => {
      const key = masterKey(row.deepLinks);
      return key ? [[key, row] as const] : [];
    }));
    type Observation = ReturnType<typeof librarySignal> & { stored?: ReleaseRow; incoming?: ReleaseResult };
    const signals: Observation[] = [...existing.map(stored => ({ ...librarySignal(stored), stored })),
      ...results.map(incoming => ({ ...toReleaseSignal(incoming), incoming }))];
    const exactExisting = new Map<string, ReleaseRow>();
    const editionKeys = (ids?: Record<string, string>) => Object.entries(ids ?? {}).map(([provider, id]) => `${provider}:${id}`);
    const mbGroups = new Map<string, ReleaseRow>();
    const rememberGroup = (stored: ReleaseRow) => {
      const group = stored.deepLinks?._mb_release_group;
      if (group && (stored.dismissed || !mbGroups.has(group))) mbGroups.set(group, stored);
    };
    if (options.previousTarget) for (const { stored, ids } of signals) {
      if (!stored) continue;
      rememberGroup(stored);
      for (const key of editionKeys(ids)) if (stored.dismissed || !exactExisting.has(key)) exactExisting.set(key, stored);
    }
    let added = 0, done = 0;
    for (const group of dedupeReleaseSignals(signals)) {
      const incoming = group.flatMap(s => s.incoming ?? []);
      if (!incoming.length) continue;
      if (options.maxAdded && added >= options.maxAdded) break;
      const first = incoming[0];
      const combined = mergeReleaseObservations(first, incoming.slice(1));
      const master = masterKey(first.deepLinks);
      if (!options.previousTarget && master && masters.has(master)) continue;
      // Even if conflicting legacy links prevent grouping, don't create another row for the same provider edition.
      const exact = editionKeys(toReleaseSignal(first).ids).flatMap(key => exactExisting.get(key) ?? []);
      const mbGroup = combined.deepLinks._mb_release_group;
      const groupCard = options.previousTarget && mbGroup ? mbGroups.get(mbGroup) : undefined;
      const edition = exact.find(row => row.dismissed) || (options.previousTarget && group.find(s => s.stored?.dismissed)?.stored)
        || exact[0] || group.find(s => s.stored)?.stored || (master ? masters.get(master) : undefined);
      const stored = groupCard || edition;
      let releaseId: string;
      if (stored) {
        releaseId = stored.id;
        // A group card may stand for several editions. Keep its own playback and pressing metadata intact.
        if (!groupCard || groupCard.id === edition?.id) {
          const promoted = !options.previousTarget && stored.backfillOnly;
          const fields = { ...linkedReleaseFields(stored, combined),
            ...(options.artistId && !stored.artistId ? { artistId: options.artistId } : {}),
            ...(promoted ? { backfillOnly: false, createdAt: new Date(), isNew: !stored.dismissed && Boolean(options.isNew) } : {}),
          };
          await tx.update(releases).set(fields).where(and(eq(releases.id, stored.id), eq(releases.userId, userId)));
          if (options.previousTarget) {
            const updated = { ...stored, ...fields };
            rememberGroup(updated);
            for (const key of editionKeys(librarySignal(updated).ids)) exactExisting.set(key, updated);
          }
        }
      } else {
        releaseId = crypto.randomUUID();
        const row = { ...combined, id: releaseId, userId, artistId: options.artistId || null,
          releaseDate: combined.releaseDate || null, label: options.labelName || combined.label,
          isNew: Boolean(options.isNew && withinWindow(combined, '0000-01-01')), dismissed: false, createdAt: new Date(),
          backfillOnly: Boolean(options.previousTarget) };
        await tx.insert(releases).values(row);
        if (master) masters.set(master, row);
        if (options.previousTarget) {
          rememberGroup(row);
          for (const key of editionKeys(librarySignal(row).ids)) exactExisting.set(key, row);
        }
        added++;
      }
      if (options.previousTarget) await tx.insert(releaseBackfillMembership).values({ releaseId, target: options.previousTarget }).onConflictDoNothing();
      done += incoming.length;
      options.progress?.(done, added);
    }
    return added;
  };
  return existingTx ? save(existingTx) : db.transaction(save);
}

async function syncArtistReleases(userId: string, artist: WatchlistArtistRow, monthsBack: number, progress?: (done: number, added: number) => void, onIncomplete?: (provider: string) => void) {
  const identity = artistReleaseIdentity(userId, artist);
  let trackOnly: string[] = [];
  const results = await searchAllReleases(artistLookupName(artist), { ...identity, monthsBack, onIncomplete, onTrackOnly: urls => { trackOnly = urls; } });
  if (progress) {
    // Backfill art only via a verified Discogs edition link, outside DB locks.
    const existing = await db.select({ deepLinks: releases.deepLinks }).from(releases)
      .where(and(eq(releases.userId, userId), or(eq(releases.artistId, artist.id), eq(releases.backfillOnly, true))));
    const seen = new Set(existing.map(row => row.deepLinks?.discogs));
    await reuseEditionArtwork(results, identity).catch(() => {});
    for (const row of results) if (!row.coverUrl && row.deepLinks.discogs && !seen.has(row.deepLinks.discogs)) {
      row.coverUrl = await fetchDiscogsReleaseArtwork(row.deepLinks.discogs).catch(() => null);
    }
  }
  const added = await saveReleaseEditions(userId, results, { artistId: artist.id, artistIdentity: identity, trackOnly, progress, isNew: !!progress });
  if (results.length) await saveToCatalog(results, identity);
  return added;
}

const releaseFeedCutoff = (months: string | undefined, status: string) => subtractMonths(new Date().toISOString().slice(0, 10), clampMonths(months, maxMonthsBack(status)));

function followPreviousTargets(kind: PreviousTarget["kind"], row: WatchlistArtistRow | LibraryLabelRow): PreviousTarget[] {
  const providers: PreviousTarget["provider"][] = kind === "label" ? ["musicbrainz", "discogs"] :
    ("lockedIdentity" in row && row.lockedIdentity && row.explicitFollow !== false ? ["apple_music", "musicbrainz", "discogs"] : []);
  return providers.flatMap(provider => {
    const link = row.matchedLinks?.[provider];
    const id = row.matchedProvider === provider ? row.matchedProviderId : null;
    const fallback = provider === "apple_music" ? `https://music.apple.com/de/artist/${id}`
      : provider === "discogs" ? `https://www.discogs.com/${kind}/${id}` : `https://musicbrainz.org/${kind}/${id}`;
    const identity = followIdentity(kind, provider, link ?? (id ? fallback : ""));
    if (!identity) return [];
    const storefront = provider === "apple_music" ? identity.storefront || "de" : undefined;
    return [{ key: JSON.stringify([kind, row.id, provider, identity.id, storefront]), kind, id: identity.id, provider, name: row.name, storefront }];
  });
}

async function previousTargets(userId: string, database: typeof db | LibraryTx = db, lock = false) {
  const artistQuery = database.select().from(watchlistArtists).where(eq(watchlistArtists.userId, userId));
  const labelQuery = database.select().from(libraryLabels).where(eq(libraryLabels.userId, userId));
  const artists = await (lock ? artistQuery.for("share") : artistQuery);
  const labels = await (lock ? labelQuery.for("share") : labelQuery);
  const targets: PreviousTarget[] = [];
  let unlinked = 0;
  for (const [kind, rows] of [["artist", artists.filter(row => row.explicitFollow !== false)], ["label", labels]] as const) {
    for (const row of rows) {
      const current = followPreviousTargets(kind, row);
      if (current.length) targets.push(...current); else unlinked++;
    }
  }
  return { targets: targets.sort((a, b) => a.key.localeCompare(b.key)), unlinked };
}

type PreviousState = InferSelectModel<typeof releaseBackfill>;
const storedPreviousWindow = (state: PreviousState | undefined, until: string) =>
  state?.bridgeStarts[until] ? { since: state.bridgeStarts[until], until } : windowFromUntil(until);
function selectPreviousWindow(state: PreviousState | undefined, targets: PreviousTarget[], cutoff: string) {
  if (!state) return { window: previousWindow(cutoff), bridgeBefore: null, insertedBridge: false };
  const rewind = targets.some(t => !state.targets.includes(t.key));
  if (state.bridgeBefore) return { window: storedPreviousWindow(state, state.anchor), insertedBridge: false,
    bridgeBefore: rewind ? addDays(state.bridgeStarts[state.anchor], -1) : state.bridgeBefore };
  const since = addDays(state.anchor, 1);
  if (since < cutoff && (!state.resumeOlder || rewind)) {
    // Cover a moving cutoff in bounded, contiguous slices before returning to the older cursor.
    const until = addDays([cutoff, subtractMonths(since, -3)].sort()[0], -1);
    return { window: { since, until }, bridgeBefore: rewind ? state.anchor : state.until, insertedBridge: true };
  }
  return { window: storedPreviousWindow(state, rewind ? state.anchor : state.until), bridgeBefore: null, insertedBridge: false };
}

library.get("/library/releases/previous", async c => {
  c.header("Cache-Control", "no-store");
  const [{ targets }, [state]] = await Promise.all([
    previousTargets(c.var.userId), db.select().from(releaseBackfill).where(eq(releaseBackfill.userId, c.var.userId)),
  ]);
  return c.json(selectPreviousWindow(state, targets, releaseFeedCutoff(c.req.query("months"), c.var.user.subscriptionStatus || "free")).window);
});

const daySchema = z.string().refine(day => /^[1-9]/.test(day) && exactReleaseDate(day));
const previousRequest = z.object({ since: daySchema, until: daySchema }).strict().refine(w => w.since <= w.until);
library.post("/library/releases/previous", bodyLimit({ maxSize: 1024 }), zValidator("json", previousRequest), async c => {
  c.header("Cache-Control", "no-store");
  const userId = c.var.userId;
  const requested = c.req.valid("json");
  if (!checkRate(`previous-releases:${userId}`, 12, 60_000)) return c.json({ error: "Try again in a minute.", continueWindow: false }, 429);
  const cutoff = releaseFeedCutoff(c.req.query("months"), c.var.user.subscriptionStatus || "free");
  return db.transaction(async tx => {
    // One scan across all app processes using this database; never queue expensive HTTP requests.
    const { rows: [permit] } = await tx.execute<{ allowed: boolean }>(sql`SELECT pg_try_advisory_xact_lock(29310913, 1) AS allowed`);
    if (!permit.allowed) return c.json({ error: "A previous-release scan is already running. Try again shortly.", continueWindow: false }, 409);
    const { rows: [accountPermit] } = await tx.execute<{ allowed: boolean }>(sql`SELECT pg_try_advisory_xact_lock(hashtext(${`release-previous:${userId}`})) AS allowed`);
    if (!accountPermit.allowed) return c.json({ error: "Library is changing. Try again shortly.", continueWindow: false }, 409);

    const [{ targets, unlinked }, [state]] = await Promise.all([
      previousTargets(userId, tx), tx.select().from(releaseBackfill).where(eq(releaseBackfill.userId, userId)),
    ]);
    const { window, bridgeBefore, insertedBridge } = selectPreviousWindow(state, targets, cutoff);
    const anchor = !state || insertedBridge ? window.until : state.anchor;
    if (window.since !== requested.since || window.until !== requested.until) {
      if (state && requested.until <= state.anchor && storedPreviousWindow(state, requested.until).since === requested.since) {
        const seen = await tx.select().from(releaseBackfillJobs)
          .where(and(eq(releaseBackfillJobs.userId, userId), eq(releaseBackfillJobs.until, requested.until)));
        const active = new Set(targets.map(t => t.key));
        const finished = seen.filter(job => active.has(job.target) && job.cursor === null);
        if (targets.length && finished.length === targets.length) {
          const skippedSources = finished.filter(job => job.skipped).length;
          return c.json({ ...requested, added: 0, partial: skippedSources > 0, skippedSources, continueWindow: false, next: window,
            ...(unlinked ? { unlinked } : {}) });
        }
      }
      return c.json({ error: "The next window changed. Confirm the new dates before retrying.", continueWindow: false, next: window }, 409);
    }

    const jobs = await tx.select().from(releaseBackfillJobs).where(and(eq(releaseBackfillJobs.userId, userId), eq(releaseBackfillJobs.until, window.until)));
    const saved = new Map(jobs.map(job => [job.target, job]));
    const initialCursor = { page: 1, entry: 0 };
    const changed = new Map<string, { rows: ReleaseResult[]; cursor: PreviousCursor | null; failures: number; skipped: boolean }>();
    const budget = new PreviousBudget(), blocked = new Set<string>();
    let providerFailed = false;
    while (budget.available) {
      let attempted = false;
      for (const target of targets) {
        if (!budget.available) break;
        const prior = changed.get(target.key) ?? saved.get(target.key);
        const cursor = prior?.cursor;
        if (cursor === null || blocked.has(target.key)) continue;
        attempted = true;
        const before = cursor ?? initialCursor;
        const result = await readPreviousPage(target, window, before, budget).catch(error => ({
          rows: [], cursor: before, skipped: false,
          stopped: error instanceof PreviousBudgetExceeded ? "budget" as const : permanentPreviousFailure(error) ? "permanent" as const : "provider" as const,
        }));
        const failed = result.stopped === "provider" || result.stopped === "permanent";
        const sameCheckpoint = result.cursor?.page === before.page && result.cursor.entry === before.entry;
        const failures = (failed ? 1 : 0) + (sameCheckpoint ? prior?.failures ?? 0 : 0);
        const terminal = result.stopped === "permanent" || failures >= 3;
        const skipped = Boolean(prior?.skipped || result.skipped || terminal);
        changed.set(target.key, { rows: [...(changed.get(target.key)?.rows ?? []), ...result.rows],
          cursor: terminal ? null : result.cursor, failures, skipped });
        if (result.stopped) blocked.add(target.key);
        providerFailed ||= failed;
      }
      if (!attempted) break;
    }
    const budgetExhausted = !budget.available;

    // Do not write observations for profiles removed or corrected while awaiting providers.
    const [account] = await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("key share");
    if (!account) return c.json({ error: "Account not found.", continueWindow: false }, 404);
    await editionLock(tx, userId);
    const current = await previousTargets(userId, tx, true);
    const initialKeys = new Set(targets.map(t => t.key));
    const jobFor = (key: string) => changed.get(key) ?? saved.get(key);
    const pending = !current.targets.length || current.targets.some(t => jobFor(t.key)?.cursor !== null);
    const skippedSources = current.targets.filter(t => jobFor(t.key)?.skipped).length;
    const stateUpdate = { userId, anchor, until: pending ? window.until : bridgeBefore ?? followingOlderWindow(window).until,
      bridgeBefore: pending ? bridgeBefore : null,
      bridgeStarts: insertedBridge ? { ...state?.bridgeStarts, [window.until]: window.since } : state?.bridgeStarts ?? {},
      // Once caught up, honour the older action through another cutoff change or daily drift.
      resumeOlder: bridgeBefore ? !pending && (addDays(window.until, 1) >= cutoff || addDays(window.until, 1) < subtractMonths(window.since, -3))
        : pending && Boolean(state?.resumeOlder),
      targets: current.targets.map(t => t.key).filter(key => initialKeys.has(key)) };
    await tx.insert(releaseBackfill).values(stateUpdate).onConflictDoUpdate({ target: releaseBackfill.userId, set: stateUpdate });
    let added = 0;
    for (const target of current.targets) {
      const result = changed.get(target.key);
      if (!result) continue;
      if (result.rows.length) added += await saveReleaseEditions(userId, result.rows, { previousTarget: target.key }, tx);
      const { cursor, failures, skipped } = result;
      await tx.insert(releaseBackfillJobs).values({ userId, until: window.until, target: target.key, cursor, failures, skipped })
        .onConflictDoUpdate({ target: [releaseBackfillJobs.userId, releaseBackfillJobs.until, releaseBackfillJobs.target], set: { cursor, failures, skipped } });
    }
    // A follow added mid-request rewinds on the next read, even when it was once scanned in this window.
    const newTarget = current.targets.some(t => !initialKeys.has(t.key));
    const nextWindow = selectPreviousWindow(stateUpdate, current.targets, cutoff).window;
    const advanced = current.targets.some(({ key }) => {
      const progress = changed.get(key);
      if (!progress) return false;
      const before = saved.get(key)?.cursor ?? initialCursor;
      const after = progress.cursor;
      return after === null || after.page > before.page || (after.page === before.page && after.entry > before.entry);
    });
    const continueWindow = pending && !newTarget && current.targets.length === targets.length && budgetExhausted && !providerFailed && advanced
      && nextWindow.since === window.since && nextWindow.until === window.until;
    return c.json({ ...window, added, partial: pending || newTarget || skippedSources > 0, skippedSources, continueWindow, next: nextWindow,
      ...(current.unlinked ? { unlinked: current.unlinked } : {}) });
  });
});

/* ── GET /library/releases ──────────────────── */
library.get("/library/releases", async (c) => {
  const userId = c.var.userId;
  const user = c.var.user;
  const max = releasesQueryLimit(user.subscriptionStatus || "free");
  // Honor the user's sync window (Settings › Library › Sync Window), capped by plan.
  const cutoffStr = releaseFeedCutoff(c.req.query("months"), user.subscriptionStatus || "free");
  const before = c.req.query("cursor") ?? c.req.query("before");
  // IDs are opaque PostgreSQL text; old rows are not guaranteed to have UUID IDs.
  const key = before?.match(/^(\d{4}-\d{2}-\d{2}):([^\0]+)$/u);
  if (before !== undefined && (!key || !exactReleaseDate(key[1]))) return c.json({ error: "Invalid release page cursor." }, 400);
  const { targets } = await previousTargets(userId);
  const membership = previousMembership(targets);
  const artistTargets = targets.filter(t => t.kind === "artist").map(t => t.key);
  // Keep the legacy singular display/action ID without limiting ownership to one follow.
  const artistId = !artistTargets.length ? releases.artistId : sql<string | null>`COALESCE(${releases.artistId},
    (SELECT m.target::jsonb->>1 FROM ${releaseBackfillMembership} m WHERE m.release_id = ${releases.id}
      AND m.target = ANY(${sql.param(artistTargets)}::text[]) ORDER BY m.target LIMIT 1))`;
  const eligible = and(eq(releases.userId, userId), eq(releases.dismissed, false),
    sql`${releases.releaseDate} <= ${new Date().toISOString().slice(0, 10)}`,
    sql`CASE WHEN ${releases.releaseDate} ~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'
      THEN right(${releases.releaseDate}, 2)::int <= extract(day from (make_date(left(${releases.releaseDate}, 4)::int, substring(${releases.releaseDate}, 6, 2)::int, 1) + interval '1 month - 1 day'))
      ELSE false END`,
    // Old Discogs scans sometimes stored a bare year as January 1.
    sql`(${releases.source} IS DISTINCT FROM 'discogs' OR right(${releases.releaseDate}, 6) <> '-01-01' OR ${releases.deepLinks}->>'_discogs_exact_date' = ${releases.releaseDate})`);
  const order = [desc(releases.releaseDate), desc(releases.id)];
  const recent = and(eq(releases.backfillOnly, false), isNotNull(releases.artistId), gte(releases.releaseDate, cutoffStr));
  // Pagination must not lift finite plans' total cap on ordinary recent releases.
  const ordinary = Number.isFinite(getPlan(user.subscriptionStatus || "free").maxReleasesShown)
    ? inArray(releases.id, db.select({ id: releases.id }).from(releases).where(and(eligible, recent)).orderBy(...order).limit(max))
    : recent;
  const result = await db.select({ ...getTableColumns(releases), artistId }).from(releases)
    .where(and(
      eligible,
      or(ordinary, membership),
      key ? or(lt(releases.releaseDate, key[1]), and(eq(releases.releaseDate, key[1]), lt(releases.id, key[2]))) : undefined,
    ))
    .orderBy(...order)
    .limit(max + 1);
  const page = result.slice(0, max);
  const last = page.at(-1);
  return c.json({ releases: page.map(row => ({ ...row, coverUrl: storedReleaseCover(row.coverUrl, row.backfillOnly) })), nextCursor: result.length > max && last ? `${last.releaseDate}:${last.id}` : null });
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

// Account-scoped on-demand enrichment for both archived rows and newly saved rows.
// Reading media never rewrites an edition, provider association, queue or purchase.
library.get("/library/releases/:id/media", async c => {
  c.header('Cache-Control', 'private, no-store');
  if (!checkRate(`release-media:${c.var.userId}`, 48, 60_000)) return c.json({ error: 'Try again in a minute.' }, 429);
  const [row] = await db.select().from(releases).where(and(eq(releases.id, c.req.param('id')),
    eq(releases.userId, c.var.userId), eq(releases.dismissed, false))).limit(1);
  if (!row) return c.json({ error: 'Not found' }, 404);
  return c.json(await resolveReleaseMedia(row));
});

const bandcampPlayerInput = z.object({ embed: z.string().trim().min(1).max(4000), confirmed: z.literal(true) });
library.put("/library/releases/:id/bandcamp-player", bodyLimit({ maxSize: 8192 }), zValidator('json', bandcampPlayerInput), async c => {
  if (!checkRate(`release-bandcamp-player:${c.var.userId}`, 24, 60_000)) return c.json({ error: 'Try again in a minute.' }, 429);
  const { embed } = c.req.valid('json');
  const player = officialBandcampEmbed(embed);
  if (!player) return c.json({ error: 'Paste the player from Bandcamp’s Share / Embed menu.' }, 400);
  // Keep the user's explicit override separate from catalogue identities and auto-matching.
  const links = { _bc_manual_embed: `${player.type}:${player.id}`, _bc_manual_url: player.url || '' };
  const [row] = await db.update(releases).set({ deepLinks: sql`coalesce(${releases.deepLinks}, '{}'::jsonb) || ${JSON.stringify(links)}::jsonb` })
    .where(and(eq(releases.id, c.req.param('id')), eq(releases.userId, c.var.userId), eq(releases.dismissed, false)))
    .returning({ deepLinks: releases.deepLinks });
  return row ? c.json({ deepLinks: row.deepLinks }) : c.json({ error: 'Not found' }, 404);
});

/* ── GET /library/releases/:id (rich detail, lazy-resolves Apple tracks) ── */
library.get("/library/releases/:id", async (c) => {
  const userId = c.var.userId;
  const releaseId = c.req.param("id");

  const [rel] = await db.select().from(releases)
    .where(and(eq(releases.id, releaseId), eq(releases.userId, userId)))
    .limit(1);

  if (!rel) return c.json({ error: "Not found" }, 404);

  const links = { ...(rel.deepLinks as Record<string, string> || {}) };
  let tracks = rel.tracks || [];
  // Lazily resolve iTunes tracklist for Apple Music releases
  if (rel.amEmbedUrl && (!tracks || tracks.length === 0)) {
    const catalogId = appleAlbumIdentity(rel.amEmbedUrl)?.id;
    if (catalogId) {
      try {
        const resolved = await lookupItunesTracklist(catalogId);
        if (resolved.length > 0) {
          tracks = resolved;
          await db.update(releases).set({ tracks: resolved }).where(and(eq(releases.id, releaseId), eq(releases.userId, userId)));
        }
      } catch { /* non-fatal */ }
    }
  }

  return c.json({ release: { ...rel, deepLinks: links, coverUrl: storedReleaseCover(rel.coverUrl, rel.backfillOnly), tracks } });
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
    .where(and(eq(releases.userId, userId), eq(releases.dismissed, false), eq(releases.backfillOnly, false)));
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

      if (links.discogs) {
        const art = await fetchDiscogsReleaseArtwork(links.discogs);
        if (art) coverUrl = art;
      }

      if (coverUrl) {
        await db.update(releases).set({ coverUrl }).where(and(eq(releases.id, row.id), eq(releases.userId, userId), isNull(releases.coverUrl)));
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
      issues: [],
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

async function syncLabelReleases(userId: string, label: LibraryLabelRow, monthsBack: number, maxAdded?: number,
  progress?: (phase: "matching" | "saving", total: number, done: number, added: number) => void) {
  const mbid = labelMusicBrainzId(label);
  const discogs = labelDiscogsId(label);
  let partial = false;
  const cutoff = maxAdded ? '0000-01-01' : cutoffString(monthsBack);
  let results: ReleaseResult[];
  if (mbid) results = (await searchMusicBrainzReleases('label', mbid, () => { partial = true; })).filter(row => withinSyncWindow(row, cutoff));
  else if (discogs) {
    const response = await searchDiscogsLabelReleases(discogs, cutoff);
    partial = response.partial;
    results = response.rows.map(row => ({ ...row, deepLinks: { ...row.deepLinks, _label_discogs_ids: String(discogs) } }));
  } else return { added: 0 };
  progress?.("matching", results.length, 0, 0);
  const added = await saveReleaseEditions(userId, results, { labelIdentity: { id: label.id, mbid, discogs }, labelName: label.name, maxAdded,
    progress: (done, added) => progress?.("saving", results.length, done, added) });
  const warning = partial ? mbid ? 'MusicBrainz returned an incomplete catalogue. Try again.' : 'The Discogs scan was incomplete. Open History to browse more pages.' : undefined;
  return { added, warning };
}

/** Sync all labels in the background, updating shared progress. */
async function processLabelSync(userId: string, labels: LibraryLabelRow[], monthsBack: number) {
  for (const [i, label] of labels.entries()) {
    setProgress(userId, { labelDone: i, labelCurrent: label.name });
    const entry = { kind: 'label' as const, id: label.id, name: label.name };
    const issue = labelSyncIssue(label);
    if (issue) { reportSyncIssue(userId, { ...entry, message: issue, edit: true }); continue; }
    try {
      const { added, warning } = await syncLabelReleases(userId, label, monthsBack);
      if (added) setProgress(userId, { added: (syncProgress.get(userId)?.added || 0) + added });
      if (warning) reportSyncIssue(userId, { ...entry, message: warning });
    } catch { reportSyncIssue(userId, { ...entry, message: 'Couldn’t load the label catalogue. Check the saved profile or try again.', edit: true }); }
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


function catalogScope(identity: ReturnType<typeof artistReleaseIdentity>) {
  const keys = [identity.musicbrainzArtistId && `mb:${identity.musicbrainzArtistId}`,
    identity.appleArtistId && `am:${identity.appleArtistId}`, identity.discogsArtistId && `dc:${identity.discogsArtistId}`].filter(Boolean);
  return identity.confirmedOnly ? keys.join("|") : ""; // A shared name is not an identity.
}

async function saveToCatalog(results: ReleaseResult[], identity: ReturnType<typeof artistReleaseIdentity>) {
  const artistNormalized = catalogScope(identity);
  if (!artistNormalized) return;
  for (const r of results) {
    const ids = toReleaseSignal(r).ids;
    if (!ids || !ids[r.source]) continue;
    const titleNormalized = `${r.source}:${ids[r.source]}`;
    await db.insert(releaseCatalog).values({ ...r, id: crypto.randomUUID(), artistNormalized, titleNormalized })
      .onConflictDoUpdate({ target: [releaseCatalog.artistNormalized, releaseCatalog.titleNormalized], set: {
        deepLinks: r.deepLinks, coverUrl: r.coverUrl, amEmbedUrl: r.amEmbedUrl, updatedAt: new Date(),
      } }).catch(() => {}); // The cache must not make a personal sync fail.
  }
}

async function reuseEditionArtwork(results: ReleaseResult[], identity: ReturnType<typeof artistReleaseIdentity>) {
  const scope = catalogScope(identity);
  if (!scope) return;
  const keys = results.flatMap(row => {
    const id = toReleaseSignal(row).ids?.[row.source];
    return id && !row.coverUrl ? [{ row, key: `${row.source}:${id}` }] : [];
  });
  if (!keys.length) return;
  const cached = await db.select({ titleNormalized: releaseCatalog.titleNormalized, coverUrl: releaseCatalog.coverUrl }).from(releaseCatalog)
    .where(and(eq(releaseCatalog.artistNormalized, scope), inArray(releaseCatalog.titleNormalized, keys.map(k => k.key))));
  const covers = new Map(cached.map(row => [row.titleNormalized, row.coverUrl]));
  for (const { row, key } of keys) row.coverUrl = covers.get(key) || row.coverUrl;
}

async function processReleases(userId: string, artists: { id: string }[], monthsBack: number) {
  for (const [i, { id: artistId }] of artists.entries()) {
    const release = await acquireArtistReleaseSync(userId, artistId);
    let name = '';
    try {
      const [artist] = await db.select().from(watchlistArtists)
        .where(and(eq(watchlistArtists.id, artistId), eq(watchlistArtists.userId, userId))).limit(1);
      if (!artist) continue;
      name = artist.name;
      const entry = { kind: 'artist' as const, id: artistId, name };
      const issue = artistSyncIssue(userId, artist);
      if (issue) { reportSyncIssue(userId, { ...entry, message: issue, edit: true }); continue; }
      const identity = artistReleaseIdentity(userId, artist);
      const sources = [identity.appleArtistId && "Apple Music", identity.discogsArtistId && "Discogs",
        identity.musicbrainzArtistId && "MusicBrainz"].filter(Boolean).join(" · ");
      setProgress(userId, { done: i, current: artist.name, sources });
      const prior = syncProgress.get(userId)?.added || 0;
      let reported = 0;
      await syncArtistReleases(userId, artist, monthsBack, (_done, added) => {
        setProgress(userId, { added: (syncProgress.get(userId)?.added ?? prior) + added - reported });
        reported = added;
      }, provider => reportSyncIssue(userId, { ...entry, message: `Some results from ${provider} may be missing. Try again.` }));
    } catch (e) {
      console.warn("[sync] error for artist:", artistId, e);
      reportSyncIssue(userId, { kind: 'artist', id: artistId, name, message: 'Couldn’t load the artist catalogue. Check the saved profiles or try again.', edit: true });
    } finally {
      release();
      setProgress(userId, { done: i + 1 });
    }
    await new Promise(r => setTimeout(r, 300));
  }
  setProgress(userId, { done: artists.length, current: "", sources: "" });
}

/* ════════════════════════════════════════════════════════════════
   LABELS
   ════════════════════════════════════════════════════════════════ */

/* ── POST /library/labels/ingest ─────────────── */
const literalLabelKey = (name: string) => name.normalize("NFC").toLowerCase().replace(/\s+/gu, " ").trim();
const ingestLabelSchema = z.object({ names: z.union([
  z.string().min(1).max(50000),
  // Lists already reviewed by the caller: preserve commas and do not guess provider profiles.
  z.array(z.string().trim().min(1).max(256).refine(name => !/[\p{Cc}]/u.test(name) && /[\p{L}\p{N}]/u.test(name))).min(1).max(100),
]) });

library.post("/library/labels/ingest", zValidator("json", ingestLabelSchema), async (c) => {
  const userId = c.var.userId;
  const user = c.var.user;
  const plan = getPlan(user.subscriptionStatus || "free");
  const { names } = c.req.valid("json");
  const literal = Array.isArray(names);
  const rawNames = literal ? names : names.split(/[\n,]+/).map((s: string) => s.trim()).filter(Boolean);

  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`labels:${userId}`}))`);
    const currentRes = await tx.select({ count: sql<number>`count(*)`.as("count") })
      .from(libraryLabels)
      .where(eq(libraryLabels.userId, userId));
    const current = Number(currentRes[0]?.count || 0);

    let added = 0;
    let limitHit = false;
    for (const name of rawNames) {
      const exact = literalLabelKey(name);
      const legacy = normalizedName(name);
      const normalized = literal ? exact : legacy;
      if (!normalized) continue;
      const keys = [...new Set([exact, legacy].filter(Boolean))];
      const existing = await tx.select({ name: libraryLabels.name, key: libraryLabels.normalizedName })
        .from(libraryLabels)
        .where(and(eq(libraryLabels.userId, userId), inArray(libraryLabels.normalizedName, keys)));
      if (existing.some(row => row.key === normalized || literalLabelKey(row.name) === exact)) continue;

      if (plan.maxLabels !== Infinity && (current + added) >= plan.maxLabels) {
        limitHit = true;
        break;
      }

      await tx.insert(libraryLabels).values({
        id: crypto.randomUUID(), userId, name, normalizedName: normalized,
        matchStatus: "unmatched",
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
  return c.json({ labels: result.map(row => ({ ...row, syncIssue: labelSyncIssue(row) })) });
});

/* ── PATCH /library/labels/:id ─────────────────── */
function discogsLabelLinkId(value: string): string | undefined {
  if (/[\s\p{Cc}]/u.test(value)) return;
  const id = /^https:\/\/(?:www\.)?discogs\.com\/(?:[a-z]{2}\/)?label\/(\d+)(?:-[^/?#\\]+)?\/?$/i.exec(value)?.[1];
  return id && Number.isSafeInteger(Number(id)) && Number(id) > 0 ? id : undefined;
}

const updateLabelSchema = z.object({
  matchedLinks: z.object({
    discogs: z.string().max(2048).refine(v => v === "" || !!discogsLabelLinkId(v), "Invalid Discogs label URL").optional(),
    bandcamp: z.string().max(2048).refine(v => v === "" || !!bandcampLabelRootHost(v), "Invalid Bandcamp root URL").optional(),
    musicbrainz: z.string().max(2048).refine(v => v === "" || !!followIdentity("label", "musicbrainz", v), "Invalid MusicBrainz label URL").optional(),
  }).strict(),
}).strict();

library.patch("/library/labels/:id", async (c) => {
  const parsed = updateLabelSchema.safeParse(await c.req.json().catch(() => undefined));
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message || "Invalid label links" }, 400);

  const { discogs, bandcamp, musicbrainz } = parsed.data.matchedLinks;
  const owned = ownedLabel(c.var.userId, c.req.param("id"));
  const found = await db.transaction(async (tx) => {
    await historyMutationLock(tx, c.var.userId);
    const [label] = await tx.select().from(libraryLabels).where(owned).limit(1).for("update");
    if (!label) return false;
    const prior = label.matchedLinks || {};
    const links = { ...prior };
    if (discogs === undefined && !Object.hasOwn(links, 'discogs') && labelDiscogsId(label)) links.discogs = `https://www.discogs.com/label/${labelDiscogsId(label)}`;
    if (musicbrainz === undefined && !Object.hasOwn(links, 'musicbrainz') && labelMusicBrainzId(label)) links.musicbrainz = `https://musicbrainz.org/label/${labelMusicBrainzId(label)}`;
    if (discogs === "") delete links.discogs;
    else if (discogs !== undefined) links.discogs = discogs;
    if (musicbrainz === "") delete links.musicbrainz;
    else if (musicbrainz !== undefined) links.musicbrainz = followIdentity("label", "musicbrainz", musicbrainz)!.url;
    if (bandcamp !== undefined) {
      links.bandcampManual = "true";
      // These are aliases/IDs for the old Bandcamp identity, not other providers.
      delete links.bandcampUrl;
      delete links.bandcampArtistId;
      if (bandcamp === "") delete links.bandcamp;
      else links.bandcamp = bandcamp;
    }
    if (JSON.stringify(prior) !== JSON.stringify(links) || (discogs === '' && labelDiscogsId(label)) || (musicbrainz === '' && labelMusicBrainzId(label))) {
      const provider = links.musicbrainz ? 'musicbrainz' : links.bandcamp || links.bandcampUrl ? 'bandcamp' : links.discogs ? 'discogs' : null;
      const providerId = provider === 'musicbrainz' ? followIdentity("label", "musicbrainz", links.musicbrainz)?.id ?? null
        : provider === 'bandcamp' ? links.bandcampArtistId ?? null
        : discogsLabelLinkId(links.discogs || '') ?? null;
      const retain = provider && provider === label.matchedProvider && prior[provider] === links[provider];
      const fields = {
        matchedLinks: links, matchStatus: provider ? 'matched' : 'unmatched',
        matchedProvider: provider, matchedProviderId: providerId,
        matchedName: retain ? label.matchedName : null,
        matchedArtwork: retain ? label.matchedArtwork : null,
      };
      await tx.update(libraryLabels).set(fields).where(owned);
      await forgetHistoryTargets(tx, c.var.userId, retiredTargets("label", label, { ...label, ...fields }));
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
  await db.transaction(async tx => {
    await historyMutationLock(tx, userId);
    const removed = await tx.delete(libraryLabels).where(and(eq(libraryLabels.userId, userId), inArray(libraryLabels.id, ids))).returning();
    await forgetHistoryTargets(tx, userId, removed.flatMap(row => followPreviousTargets("label", row).map(t => t.key)));
  });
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
  const [label] = await db.select().from(libraryLabels).where(ownedLabel(userId, labelId)).limit(1);
  if (!label) return c.json({ error: "Not found" }, 404);
  const fail = (status: string) => setLabelProgress(userId, labelId, { phase: "error", status });
  const issue = labelSyncIssue(label);
  if (issue) {
    fail(issue);
    const key = labelProgressKey(userId, labelId), snapshot = labelSyncProgress.get(key);
    setTimeout(() => { if (labelSyncProgress.get(key) === snapshot) labelSyncProgress.delete(key); }, 90_000).unref();
    return c.json({ error: issue }, 422);
  }
  const provider = labelMusicBrainzId(label) ? 'MusicBrainz' : 'Discogs';
  setLabelProgress(userId, labelId, { phase: "searching", labelName: label.name,
    status: `Searching ${provider}`, current: label.name, total: 0, done: 0, added: 0, startedAt: Date.now() });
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

  try {
    let total = 0;
    const { added, warning } = await syncLabelReleases(userId, label, monthsBack, targetCount ?? undefined, (phase, count, done, added) => {
      total = count;
      setLabelProgress(userId, labelId, { phase, total, done, added,
        status: phase === "matching" ? "Checking editions" : "Saving editions" });
    });
    setLabelProgress(userId, labelId, { phase: "done", status: warning || "Fetch complete", current: "", total, done: total, added });
    return c.json({ ok: true, added, ...(warning ? { warning } : {}) });
  } catch {
    const error = `Couldn’t load the ${provider} catalogue. Check the saved profile or try again.`;
    fail(error);
    return c.json({ error }, 503);
  } finally {
    const key = labelProgressKey(userId, labelId), snapshot = labelSyncProgress.get(key);
    setTimeout(() => { if (labelSyncProgress.get(key) === snapshot) labelSyncProgress.delete(key); }, 90_000).unref();
  }
});

async function labelReleaseRows(userId: string, labelId: string, coversOnly = false) {
  const [label] = await db.select().from(libraryLabels)
    .where(and(eq(libraryLabels.id, labelId), eq(libraryLabels.userId, userId)))
    .limit(1);
  if (!label) return null;
  const mbid = labelMusicBrainzId(label);
  const discogs = labelDiscogsId(label);
  // Both projections need provider membership, not a label-name string.
  const normalMembership = or(mbid ? sql`${mbid} = ANY(string_to_array(${releases.deepLinks}->>'_label_mbids', ','))` : undefined,
    discogs ? sql`${String(discogs)} = ANY(string_to_array(${releases.deepLinks}->>'_label_discogs_ids', ','))` : undefined,
    sql`false`);
  const rows = await db.select().from(releases)
    .where(and(eq(releases.userId, userId), eq(releases.dismissed, false),
      coversOnly ? lte(releases.releaseDate, new Date().toISOString().slice(0, 10)) : undefined, or(
      and(eq(releases.backfillOnly, false), normalMembership), previousMembership(followPreviousTargets("label", label)))))
    .orderBy(desc(releases.releaseDate), desc(releases.id))
    .limit(coversOnly ? 12 : 200);
  return { rows, label };
}

/* ── GET /library/labels/:id/releases ─────────── */
library.get("/library/labels/:id/releases", async c => {
  const result = await labelReleaseRows(c.var.userId, c.req.param('id'));
  if (!result) return c.json({ error: 'Not found' }, 404);
  const { rows, label } = result;
  return c.json({ releases: rows.map(row => ({ ...row, label: label.name, coverUrl: storedReleaseCover(row.coverUrl, row.backfillOnly) })),
    label: { ...label, syncIssue: labelSyncIssue(label) } });
});

// Reuse existing sleeves, never substitute an unrelated artist portrait/logo.
library.get('/library/labels/:id/release-covers', async c => {
  c.header('Cache-Control', 'private, no-store');
  if (!checkRate(`label-release-covers:${c.var.userId}`, 32, 60_000)) return c.json({ error: 'Try again in a minute.' }, 429);
  const result = await labelReleaseRows(c.var.userId, c.req.param('id'), true);
  if (!result) return c.json({ error: 'Not found' }, 404);
  const today = new Date().toISOString().slice(0, 10);
  const rows = result.rows.filter(row => row.releaseDate && exactReleaseDate(row.releaseDate) && row.releaseDate <= today);
  const covers = new Set(rows.flatMap(row => storedReleaseCover(row.coverUrl, row.backfillOnly) || []));
  const attachedApple = (row: ReleaseRow) => row.deepLinks?.apple_music || row.amEmbedUrl;
  const unresolved = rows.filter(row => !storedReleaseCover(row.coverUrl, row.backfillOnly) && (attachedApple(row) || row.deepLinks?.discogs))
    .sort((a, b) => Number(Boolean(attachedApple(b))) - Number(Boolean(attachedApple(a))));
  let incomplete = false;
  for (const row of unresolved.slice(0, Math.min(2, 4 - Math.min(4, covers.size)))) {
    const media = await resolveReleaseMedia(row);
    if (media.coverUrl) covers.add(media.coverUrl);
    incomplete ||= media.incomplete;
  }
  return c.json({ covers: [...covers].slice(0, 4), incomplete });
});

export { library as libraryRoutes };
