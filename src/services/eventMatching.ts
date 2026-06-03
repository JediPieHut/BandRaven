import crypto from "node:crypto";
import { and, eq, gte } from "drizzle-orm";
import { db } from "../db/index.js";
import { eventArtistMatches, eventLineupArtists, events, watchlistArtists } from "../db/schema.js";

export function normalizeEventArtistName(s: string): string {
  return String(s || "")
    .toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/\b(feat|ft|featuring|with|live|dj set)\b.*$/i, "")
    .replace(/\band\b/g, "&")
    .replace(/[^a-z0-9&\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function splitLineupArtistString(input: string): string[] {
  const raw = String(input || "").trim();
  if (!raw) return [];
  return raw
    .replace(/\s+b2b\s+/gi, ",")
    .replace(/\s+back\s*to\s*back\s+/gi, ",")
    .replace(/\s+vs\.?\s+/gi, ",")
    .replace(/\s+\/\s+/g, ",")
    .replace(/\s+\+\s+/g, ",")
    .replace(/\s+&\s+/g, ",")
    .split(/[,;\n]+/)
    .map(s => s.trim())
    .filter(s => normalizeEventArtistName(s).length >= 2);
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  const cur = new Array<number>(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(
        prev[j] + 1,
        cur[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    for (let j = 0; j <= b.length; j++) prev[j] = cur[j];
  }
  return prev[b.length];
}

function similarity(a: string, b: string): number {
  const max = Math.max(a.length, b.length);
  if (!max) return 0;
  return 1 - (levenshtein(a, b) / max);
}

type Candidate = {
  id: string;
  name: string;
  normalizedName: string;
  matchedName: string | null;
};

function aliasesFor(artist: Candidate): Array<{ name: string; method: "exact" | "alias" }> {
  const names: Array<{ name: string; method: "exact" | "alias" }> = [
    { name: artist.name, method: "exact" as const },
    { name: artist.normalizedName, method: "exact" as const },
  ];
  if (artist.matchedName) names.push({ name: artist.matchedName, method: "alias" as const });
  const seen = new Set<string>();
  return names.filter(a => {
    const n = normalizeEventArtistName(a.name);
    if (!n || seen.has(n)) return false;
    seen.add(n);
    return true;
  });
}

function matchOne(lineupName: string, candidates: Candidate[]) {
  const lineupParts = splitLineupArtistString(lineupName);
  const normalizedParts = (lineupParts.length ? lineupParts : [lineupName])
    .map(normalizeEventArtistName)
    .filter(Boolean);

  const hits: Array<{ artist: Candidate; method: "exact" | "alias" | "fuzzy"; confidence: number; matchedName: string }> = [];
  for (const artist of candidates) {
    for (const part of normalizedParts) {
      for (const alias of aliasesFor(artist)) {
        const normAlias = normalizeEventArtistName(alias.name);
        if (!normAlias) continue;
        if (part === normAlias) {
          hits.push({
            artist,
            method: alias.method,
            confidence: alias.method === "exact" ? 100 : 96,
            matchedName: alias.name,
          });
        }
      }
    }
  }

  if (!hits.length) {
    for (const artist of candidates) {
      const artistNames = aliasesFor(artist);
      for (const part of normalizedParts) {
        if (part.length < 6) continue;
        for (const alias of artistNames) {
          const normAlias = normalizeEventArtistName(alias.name);
          if (normAlias.length < 6) continue;
          if (Math.abs(normAlias.length - part.length) > 3) continue;
          const score = similarity(part, normAlias);
          if (score >= 0.94) {
            hits.push({ artist, method: "fuzzy", confidence: Math.round(score * 100), matchedName: alias.name });
          }
        }
      }
    }
  }

  const sorted = hits.sort((a, b) => b.confidence - a.confidence);
  if (!sorted.length) return null;
  const best = sorted[0];
  const equallyGood = sorted.filter(h => h.confidence === best.confidence && h.artist.id !== best.artist.id);
  if (equallyGood.length) return null;
  return best;
}

export async function refreshUserEventMatches(userId: string): Promise<{ matched: number }> {
  const [artists, lineup] = await Promise.all([
    db.select({
      id: watchlistArtists.id,
      name: watchlistArtists.name,
      normalizedName: watchlistArtists.normalizedName,
      matchedName: watchlistArtists.matchedName,
    }).from(watchlistArtists).where(and(eq(watchlistArtists.userId, userId), eq(watchlistArtists.syncEnabled, true))),
    db.select({
      id: eventLineupArtists.id,
      eventId: eventLineupArtists.eventId,
      artistName: eventLineupArtists.artistName,
    })
      .from(eventLineupArtists)
      .innerJoin(events, eq(events.id, eventLineupArtists.eventId))
      .where(gte(events.startsAt, new Date())),
  ]);

  await db.delete(eventArtistMatches).where(eq(eventArtistMatches.userId, userId));
  let matched = 0;
  for (const row of lineup) {
    const best = matchOne(row.artistName, artists);
    if (!best) continue;
    await db.insert(eventArtistMatches).values({
      id: crypto.randomUUID(),
      userId,
      eventId: row.eventId,
      lineupArtistId: row.id,
      watchlistArtistId: best.artist.id,
      matchedName: best.matchedName,
      matchMethod: best.method,
      confidence: best.confidence,
      updatedAt: new Date(),
    }).onConflictDoUpdate({
      target: [eventArtistMatches.userId, eventArtistMatches.lineupArtistId, eventArtistMatches.watchlistArtistId],
      set: {
        matchedName: best.matchedName,
        matchMethod: best.method,
        confidence: best.confidence,
        updatedAt: new Date(),
      },
    });
    matched++;
  }

  return { matched };
}
