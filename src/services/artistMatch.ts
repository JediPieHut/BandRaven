import { getAppleDevToken } from "./releaseSearch.js";
import { type ApiRecord, str, rec, arr } from "../utils/apiRecord.js";
// Re-export for use by artist matching
export { getAppleDevToken };

interface ArtistMatchCandidate {
  provider: "apple_music" | "discogs" | "spotify";
  providerId: string;
  name: string;
  artworkUrl: string | null;
  genre: string | null;
  externalUrl: string;
  nameScore: number;
}

interface ArtistMatchResult {
  status: "matched" | "ambiguous" | "not_found";
  match?: {
    provider: string;
    providerId: string;
    name: string;
    artworkUrl: string | null;
    genre: string | null;
    confidence: number;
    links: Record<string, string>;
  };
  candidates?: ArtistMatchCandidate[];
}

function normalize(s: string): string {
  return s.toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC")
    .replace(/[^\p{L}\p{M}\p{N}\s&]/gu, " ")
    .replace(/\s+/g, " ").trim()
    .replace(/\band\b/g, "&")
    .replace(/\bfeat\.?\s.*/i, "")
    .replace(/\bft\.?\s.*/i, "");
}

function nameWords(s: string): string[] {
  return normalize(s)
    .replace(/&/g, " and ")
    .split(/\s+/)
    .filter(Boolean);
}

function compactName(s: string): string {
  return nameWords(s).join("");
}

function nameScore(search: string, candidate: string): number {
  const s = nameWords(search);
  const c = nameWords(candidate);
  if (!s.length || !c.length) return 0;
  if (compactName(search) === compactName(candidate)) return 1.0;
  if (s.length === c.length && s.every((word, i) => word === c[i])) return 1.0;
  const sw = new Set(s);
  const cw = new Set(c);
  let overlap = 0;
  for (const w of sw) if (cw.has(w)) overlap++;
  return sw.size > 0 ? Math.min(0.65, overlap / Math.max(sw.size, cw.size)) : 0;
}

export async function matchArtist(artistName: string): Promise<ArtistMatchResult> {
  const [appleResults, discogsResults] = await Promise.all([
    searchAppleArtists(artistName).catch(() => []),
    searchDiscogsArtists(artistName).catch(() => []),
  ]);

  const candidates = Array.from(new Map([...appleResults, ...discogsResults]
    .filter(c => c.providerId)
    .map(c => [`${c.provider}:${c.providerId}`, c])).values());
  if (!candidates.length) return { status: "not_found" };

  // Group by normalized name
  const groups = new Map<string, ArtistMatchCandidate[]>();
  for (const c of candidates) {
    const n = normalize(c.name);
    if (!groups.has(n)) groups.set(n, []);
    groups.get(n)?.push(c);
  }

  // Distinct IDs from the same provider are not the same artist, even if
  // their display names agree. Let the user choose instead of auto-locking.
  const bestPerGroup = Array.from(groups.values()).flatMap(g => {
    const ranked = g.sort((a, b) => {
      const p = (x: string) => x === "apple_music" ? 0 : x === "spotify" ? 1 : 2;
      const pa = p(a.provider), pb = p(b.provider);
      return pa !== pb ? pa - pb : b.nameScore - a.nameScore;
    });
    return new Set(ranked.map(c => c.provider)).size < ranked.length ? ranked : ranked.slice(0, 1);
  });

  const makeMatch = (b: ArtistMatchCandidate, confidence: number): ArtistMatchResult => {
    const links: Record<string, string> = {};
    for (const c of groups.get(normalize(b.name)) || []) {
      links[c.provider] = c.externalUrl;
    }
    links[b.provider] = b.externalUrl;
    return {
      status: "matched",
      match: {
        provider: b.provider,
        providerId: b.providerId,
        name: b.name,
        artworkUrl: b.artworkUrl,
        genre: b.genre,
        confidence,
        links,
      },
    };
  };

  if (bestPerGroup.length === 1 && bestPerGroup[0].nameScore >= 0.99) {
    return makeMatch(bestPerGroup[0], 0.8);
  }

  // Multiple candidate groups: if exactly one is an exact name match, auto-resolve to it.
  // (Avoids forcing manual resolution when e.g. "Aphex Twin" also returns "Not Aphex Twin".)
  const exact = bestPerGroup.filter(c => c.nameScore >= 0.99);
  if (exact.length === 1) {
    return makeMatch(exact[0], 0.85);
  }

  // Otherwise: distinct viable artists — ambiguous, let the user pick.
  const viable = bestPerGroup.filter(c => c.nameScore >= 0.5);
  if (viable.length === 1 && viable[0].nameScore >= 0.75) {
    return makeMatch(viable[0], 0.6);
  }

  if (!viable.length) {
    return { status: "not_found" };
  }

  return {
    status: "ambiguous",
    candidates: viable.slice(0, 5),
  };
}

async function searchAppleArtists(artistName: string): Promise<ArtistMatchCandidate[]> {
  const token = await getAppleDevToken();
  if (!token) return [];

  const storefronts = (process.env.APPLE_MUSIC_SEARCH_STOREFRONTS || "us,gb,de,nz,au").split(",").map(s => s.trim());
  const signal = AbortSignal.timeout(15000);

  for (const sf of storefronts) {
    if (signal.aborted) break;
    try {
      const res = await fetch(
        `https://api.music.apple.com/v1/catalog/${sf}/search?term=${encodeURIComponent(artistName)}&types=artists&limit=5`,
        { headers: { Authorization: `Bearer ${token}` }, signal }
      );
      if (!res.ok) continue;

      const data = await res.json();
      const artists = data.results?.artists?.data || [];
      if (!Array.isArray(artists) || !artists.length) continue;
      return artists.map((a: ApiRecord) => {
        const attrs = rec(a.attributes);
        const artwork = rec(attrs.artwork);
        const artUrl = str(artwork.url);
        const genreNames = attrs.genreNames;
        const genre = Array.isArray(genreNames) ? str(genreNames[0]) || null : null;
        const name = str(attrs.name, "Unknown");
        return {
          provider: "apple_music" as const,
          providerId: str(a.id),
          name,
          artworkUrl: artUrl ? artUrl.replace("{w}", "300").replace("{h}", "300") : null,
          genre,
          externalUrl: str(attrs.url) || `https://music.apple.com/${sf}/artist/${str(a.id)}`,
          nameScore: nameScore(artistName, name),
        };
      });
    } catch (e) {
      continue;
    }
  }

  return [];
}

async function searchDiscogsArtists(artistName: string): Promise<ArtistMatchCandidate[]> {
  // Discogs allows unauthenticated requests (rate-limited); token raises the limit but isn't required.
  const token = process.env.DISCOGS_TOKEN;

  try {
    const headers: Record<string, string> = { "User-Agent": "BandRaven/2.0 (+https://bandraven.com)" };
    if (token) headers.Authorization = `Discogs token=${token}`;

    const res = await fetch(
      `https://api.discogs.com/database/search?type=artist&q=${encodeURIComponent(artistName)}&per_page=5`,
      { headers, signal: AbortSignal.timeout(10000) }
    );
    if (!res.ok) return [];

    const data = await res.json();
    const results = data.results || [];
    return arr(results)
      .filter((r) => r.id && r.title)
      .slice(0, 3)
      .map((r) => ({
        provider: "discogs" as const,
        providerId: String(r.id),
        name: str(r.title),
        artworkUrl: str(r.cover_image) || str(r.thumb) || null,
        genre: null,
        externalUrl: `https://www.discogs.com/artist/${r.id}`,
        nameScore: nameScore(artistName, str(r.title)),
      }));
  } catch (e) {
    return [];
  }
}
