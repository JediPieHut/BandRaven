import { randomUUID } from "node:crypto";
import { and, asc, count, desc, eq, gt, gte, ne, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import { libraryLabels, signalEvidence, signalFollowPrefs, signalReleases, signalSubmissions, users, watchlistArtists } from "../db/schema.js";
import type { FollowKind, FollowPreferences } from "../db/signalsSchema.js";
import { evidenceKey, hash, identityFor, nameKey, phases, type EvidenceInput } from "./signalEvidence.js";
import { creditProfile, savedCreditId } from "./creditIdentity.js";

const MAX_RELEASES = 2_000;
const MAX_EVIDENCE_PER_RELEASE = 100;
export const pageSize = 25;
type Item = typeof signalReleases.$inferSelect;
type Submission = typeof signalSubmissions.$inferSelect;
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const ownItem = (userId: string, id: string) => and(eq(signalReleases.userId, userId), eq(signalReleases.id, id));
const lock = (tx: Tx, userId: string) => tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`signals:${userId}`}))`);
const itemFields = {
  id: signalReleases.id, title: signalReleases.title, artist: signalReleases.artist, label: signalReleases.label,
  url: signalReleases.url, releaseDate: signalReleases.releaseDate, phase: signalReleases.phase,
  category: signalReleases.category, confidence: signalReleases.confidence, status: signalReleases.status, updatedAt: signalReleases.updatedAt,
};
const submissionFields = {
  id: signalSubmissions.id, type: signalSubmissions.type, kind: signalSubmissions.kind, name: signalSubmissions.name,
  url: signalSubmissions.url, note: signalSubmissions.note, status: signalSubmissions.status,
  reviewNote: signalSubmissions.reviewNote, reviewedAt: signalSubmissions.reviewedAt, createdAt: signalSubmissions.createdAt,
};
const confidenceLevels = ["low", "medium", "high"];

export async function ingestEvidence(userId: string, evidence: EvidenceInput[], guard?: (tx: Tx) => Promise<boolean>) {
  return db.transaction(async tx => {
    await lock(tx, userId);
    if (guard && !await guard(tx)) return { added: 0, duplicates: 0, skipped: 0 };
    if (!evidence.length) return { added: 0, duplicates: 0, skipped: 0 };
    const [existingCount] = await tx.select({ n: count() }).from(signalReleases).where(eq(signalReleases.userId, userId));
    let releaseCount = existingCount.n;
    let added = 0, duplicates = 0, skipped = 0;
    for (const input of evidence) {
      const fingerprint = evidenceKey(input);
      const e = { ...input };
      delete e.sourceSalt;
      if ((await tx.select({ fingerprint: signalEvidence.fingerprint }).from(signalEvidence)
        .where(and(eq(signalEvidence.userId, userId), eq(signalEvidence.fingerprint, fingerprint))).limit(1)).length) {
        duplicates++;
        continue;
      }
      const key = identityFor(e);
      const identity = key ? hash(key) : null;
      const [existing] = identity ? await tx.select().from(signalReleases)
        .where(and(eq(signalReleases.userId, userId), eq(signalReleases.identity, identity))).limit(1) : [];
      const id = existing?.id || randomUUID();
      if (existing) {
        const [stats] = await tx.select({ n: count() }).from(signalEvidence)
          .where(and(eq(signalEvidence.userId, userId), eq(signalEvidence.releaseId, id)));
        if (stats.n >= MAX_EVIDENCE_PER_RELEASE) { skipped++; continue; }
        const phase = phases.indexOf(e.phase) > phases.indexOf(existing.phase) ? e.phase : existing.phase;
        // Never overwrite reviewed metadata. Keep competing metadata in the timeline.
        const updates: Partial<Item> = { phase, updatedAt: new Date() };
        if (existing.status === "pending") {
          const better = confidenceLevels.indexOf(e.confidence) > confidenceLevels.indexOf(existing.confidence);
          Object.assign(updates, {
            title: better ? e.title : existing.title,
            artist: existing.artist || e.artist, label: existing.label || e.label,
            releaseDate: existing.releaseDate || e.releaseDate,
            category: existing.category === "unknown" ? e.category : existing.category,
            confidence: better ? e.confidence : existing.confidence,
          });
        }
        await tx.update(signalReleases).set(updates).where(ownItem(userId, id));
      } else {
        if (releaseCount >= MAX_RELEASES) { skipped++; continue; }
        const { title, artist, label, url, releaseDate, phase, category, confidence } = e;
        await tx.insert(signalReleases).values({ id, userId, identity, title, artist, label, url, releaseDate, phase, category, confidence });
        releaseCount++;
      }
      await tx.insert(signalEvidence).values({ userId, releaseId: id, fingerprint, detail: e });
      added++;
    }
    return { added, duplicates, skipped };
  });
}

export async function getSignal(userId: string, id: string) {
  const [item] = await db.select(itemFields).from(signalReleases).where(ownItem(userId, id)).limit(1);
  if (!item) return null;
  const entries = await db.select({ detail: signalEvidence.detail, addedAt: signalEvidence.addedAt }).from(signalEvidence)
    .where(and(eq(signalEvidence.userId, userId), eq(signalEvidence.releaseId, id)));
  const evidence = entries.map(({ detail, addedAt }) => ({ ...detail, addedAt }))
    .sort((a, b) => (a.occurredAt || a.addedAt.toISOString()).localeCompare(b.occurredAt || b.addedAt.toISOString()));
  return { item, evidence };
}

type ItemEdit = Partial<Pick<Item, "status" | "title" | "artist" | "label" | "category" | "phase" | "releaseDate">>;
export async function reviewSignal(userId: string, id: string, edit: ItemEdit) {
  return db.transaction(async tx => {
    await lock(tx, userId);
    const [item] = await tx.update(signalReleases).set({ ...edit, updatedAt: new Date() }).where(ownItem(userId, id)).returning(itemFields);
    return item || null;
  });
}
export async function removeSignal(userId: string, id: string) {
  return db.transaction(async tx => {
    await lock(tx, userId);
    return (await tx.delete(signalReleases).where(ownItem(userId, id)).returning({ id: signalReleases.id })).length > 0;
  });
}

const defaults: FollowPreferences = { aliases: [], enabled: true, remixes: true, compilations: true, unknown: true };
async function loadFollows(userId: string) {
  const [artists, labels, preferences] = await Promise.all([
    db.select({ id: watchlistArtists.id, name: watchlistArtists.name, matchedName: watchlistArtists.matchedName,
      matchStatus: watchlistArtists.matchStatus, matchedLinks: watchlistArtists.matchedLinks, discogsId: watchlistArtists.discogsId,
      matchedProvider: watchlistArtists.matchedProvider, matchedProviderId: watchlistArtists.matchedProviderId,
      lockedIdentity: watchlistArtists.lockedIdentity })
      .from(watchlistArtists).where(eq(watchlistArtists.userId, userId)).orderBy(asc(watchlistArtists.name)),
    db.select({ id: libraryLabels.id, name: libraryLabels.name, matchedName: libraryLabels.matchedName,
      matchStatus: libraryLabels.matchStatus, matchedLinks: libraryLabels.matchedLinks,
      matchedProvider: libraryLabels.matchedProvider, matchedProviderId: libraryLabels.matchedProviderId })
      .from(libraryLabels).where(eq(libraryLabels.userId, userId)).orderBy(asc(libraryLabels.name)),
    db.select().from(signalFollowPrefs).where(eq(signalFollowPrefs.userId, userId)),
  ]);
  const byKindAndId = new Map(preferences.map(p => [`${p.kind}:${p.followId}`, p.settings]));
  return [...artists.map(row => ({ row, kind: "artist" as const, confirmed: row.lockedIdentity && row.matchStatus === "matched" })),
    ...labels.map(row => ({ row, kind: "label" as const, confirmed: row.matchStatus === "matched" }))]
    .map(({ row, kind, confirmed }) => ({ row, confirmed, follow: { id: row.id, name: row.name, kind,
      ...defaults, ...byKindAndId.get(`${kind}:${row.id}`) } }));
}

export async function getFollows(userId: string) {
  return (await loadFollows(userId)).map(({ follow }) => follow);
}

export async function saveFollow(userId: string, kind: FollowKind, followId: string, input: Partial<FollowPreferences>) {
  return db.transaction(async tx => {
    await lock(tx, userId);
    const table = kind === "artist" ? watchlistArtists : libraryLabels;
    const [follow] = await tx.select({ id: table.id, name: table.name }).from(table).where(and(eq(table.userId, userId), eq(table.id, followId))).limit(1);
    if (!follow) return null;
    const [current] = await tx.select({ settings: signalFollowPrefs.settings }).from(signalFollowPrefs).where(and(
      eq(signalFollowPrefs.userId, userId), eq(signalFollowPrefs.kind, kind), eq(signalFollowPrefs.followId, followId),
    ));
    const settings = { ...defaults, ...current?.settings, ...input };
    settings.aliases = [...new Map(settings.aliases.filter(a => nameKey(a) !== nameKey(follow.name)).map(a => [nameKey(a), a])).values()];
    await tx.insert(signalFollowPrefs).values({ userId, kind, followId, settings }).onConflictDoUpdate({
      target: [signalFollowPrefs.userId, signalFollowPrefs.kind, signalFollowPrefs.followId], set: { settings },
    });
    return { ...follow, kind, ...settings };
  });
}

export async function listSignals(userId: string, view: "inbox" | "upcoming" | "radar", page: number, status: Item["status"]) {
  const owner = eq(signalReleases.userId, userId);
  const offset = (page - 1) * pageSize;
  if (view === "radar") {
    const [rows, follows, credits] = await Promise.all([
      db.select(itemFields).from(signalReleases).where(and(owner, ne(signalReleases.status, "dismissed")))
        .orderBy(desc(signalReleases.updatedAt), asc(signalReleases.id)), loadFollows(userId),
      db.select({ id: signalEvidence.releaseId, detail: signalEvidence.detail }).from(signalEvidence)
        .where(and(eq(signalEvidence.userId, userId), sql`${signalEvidence.detail}->>'artistProfile' IS NOT NULL`)),
    ]);
    const profiles = new Map<string, Map<string, NonNullable<ReturnType<typeof creditProfile>>>>();
    for (const { id, detail } of credits) {
      if (!detail.artist || !detail.artistProfile) continue;
      const profile = creditProfile("artist", detail.artistProfile);
      if (!profile) continue;
      const key = `${id}:${nameKey(detail.artist)}`;
      const values = profiles.get(key) || new Map();
      values.set(`${profile.provider}:${profile.id}`, profile);
      profiles.set(key, values);
    }
    const names = new Map<string, Map<string, string | null>>();
    const byId = new Map(follows.map(entry => [`${entry.follow.kind}:${entry.follow.id}`, entry]));
    for (const { row, follow } of follows) {
      for (const name of [follow.name, row.matchedName, ...follow.aliases]) {
        if (!name) continue;
        const key = `${follow.kind}:${nameKey(name)}`;
        const values = names.get(key) || new Map<string, string | null>();
        const id = `${follow.kind}:${follow.id}`;
        if (!values.has(id)) values.set(id, follow.aliases.includes(name) ? name : null);
        names.set(key, values);
      }
    }
    const matched = rows.flatMap(row => {
      const ambiguousCredits: FollowKind[] = [];
      const eligible = (follow: typeof follows[number]["follow"]) => follow.enabled && (row.category === "remix" ? follow.remixes
        : row.category === "compilation" ? follow.compilations : row.category !== "unknown" || follow.unknown);
      const matches = (["artist", "label"] as const).flatMap(kind => {
        const credit = row[kind];
        if (!credit) return [];
        const candidates = names.get(`${kind}:${nameKey(credit)}`);
        if (!candidates?.size) return [];
        const evidence = kind === "artist" ? profiles.get(`${row.id}:${nameKey(credit)}`) : undefined;
        if (evidence && evidence.size > 1) {
          if ([...candidates.keys()].some(id => eligible(byId.get(id)!.follow))) ambiguousCredits.push(kind);
          return [];
        }
        const profile = evidence?.values().next().value;
        const identified = profile ? follows.filter(entry => entry.follow.kind === kind &&
          savedCreditId(kind, profile.provider, entry.row) === profile.id) : [];
        const certainty = profile ? "confirmed" : "possible";
        if ((profile ? identified.length : candidates.size) > 1) {
          if ([...candidates.keys()].some(id => eligible(byId.get(id)!.follow))) ambiguousCredits.push(kind);
          return [];
        }
        const id = profile ? identified[0] && `${kind}:${identified[0].follow.id}` : candidates.keys().next().value;
        if (!id || !candidates.has(id)) return [];
        const { follow, confirmed } = byId.get(id)!;
        if (!eligible(follow) || (profile && !confirmed)) return [];
        return [{ id: follow.id, name: follow.name, kind, alias: candidates.get(id)!, certainty }];
      });
      return matches.length || ambiguousCredits.length ? [{ ...row, matches, ambiguousCredits }] : [];
    });
    return { items: matched.slice(offset, offset + pageSize), page, hasMore: matched.length > offset + pageSize };
  }
  const byDate = view === "upcoming";
  const where = byDate ? and(owner, eq(signalReleases.status, "confirmed"), ne(signalReleases.phase, "release"),
    gte(signalReleases.releaseDate, new Date().toISOString().slice(0, 10))) : and(owner, eq(signalReleases.status, status));
  const rows = await db.select(itemFields).from(signalReleases).where(where)
    .orderBy(byDate ? asc(signalReleases.releaseDate) : desc(signalReleases.updatedAt), asc(signalReleases.id)).limit(pageSize + 1).offset(offset);
  return { items: rows.slice(0, pageSize), page, hasMore: rows.length > pageSize };
}

export async function listSubmissions(userId: string, page: number, allPending = false) {
  const rows = await db.select({ ...submissionFields, ...(allPending ? { submittedBy: users.username } : {}) }).from(signalSubmissions)
    .innerJoin(users, eq(users.id, signalSubmissions.userId))
    .where(allPending ? and(eq(signalSubmissions.status, "pending"), ne(signalSubmissions.userId, userId)) : eq(signalSubmissions.userId, userId))
    .orderBy(allPending ? asc(signalSubmissions.createdAt) : desc(signalSubmissions.createdAt), asc(signalSubmissions.id))
    .limit(pageSize + 1).offset((page - 1) * pageSize);
  return { items: rows.slice(0, pageSize), page, hasMore: rows.length > pageSize };
}
export async function submitPublisher(userId: string, input: Pick<Submission, "kind" | "type" | "name" | "url" | "note">) {
  return db.transaction(async tx => {
    await lock(tx, userId);
    const pending = await tx.select({ url: signalSubmissions.url, name: signalSubmissions.name, kind: signalSubmissions.kind, type: signalSubmissions.type })
      .from(signalSubmissions).where(and(eq(signalSubmissions.userId, userId), eq(signalSubmissions.status, "pending")));
    if (pending.some(r => r.kind === input.kind && r.type === input.type && r.url === input.url && nameKey(r.name) === nameKey(input.name))) {
      return { error: "This request is already waiting for review." } as const;
    }
    const [recent] = await tx.select({ n: count() }).from(signalSubmissions).where(and(eq(signalSubmissions.userId, userId),
      gt(signalSubmissions.createdAt, new Date(Date.now() - 24 * 3600_000))));
    if (pending.length >= 10 || recent.n >= 10) return { error: "Submission limit reached. Try again after a review or after 24 hours." } as const;
    const [item] = await tx.insert(signalSubmissions).values({ ...input, id: randomUUID(), userId }).returning(submissionFields);
    return { item };
  });
}
export async function decideSubmission(reviewer: string, id: string, status: "accepted" | "declined", reviewNote?: string) {
  const [item] = await db.update(signalSubmissions).set({ status, reviewNote: reviewNote || null, reviewedAt: new Date() })
    .where(and(eq(signalSubmissions.id, id), ne(signalSubmissions.userId, reviewer), eq(signalSubmissions.status, "pending")))
    .returning(submissionFields);
  return item || null;
}

export async function wipePrivateSignals(userId: string) {
  await db.transaction(async tx => {
    await lock(tx, userId);
    await tx.delete(signalReleases).where(eq(signalReleases.userId, userId));
    await tx.delete(signalFollowPrefs).where(eq(signalFollowPrefs.userId, userId));
  });
}
