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
  status: "ambiguous" | "not_found";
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
  const replies = await Promise.allSettled([
    searchAppleArtists(artistName, true), searchDiscogsArtists(artistName, true),
  ]);
  // Name-only ingest can propose provider profiles, never choose or join them.
  const candidates = [...new Map(replies.flatMap(reply => reply.status === "fulfilled" ? reply.value : [])
    .filter(c => /^[1-9]\d{0,14}$/.test(c.providerId) && c.nameScore >= 0.5)
    .map(c => [`${c.provider}:${c.providerId}`, c])).values()].sort((a, b) => b.nameScore - a.nameScore);
  if (candidates.length) return { status: "ambiguous", candidates: candidates.slice(0, 5) };
  if (replies.some(reply => reply.status === "rejected")) throw Error("Artist search unavailable");
  return { status: "not_found" };
}

export async function searchAppleArtists(artistName: string, strict = false): Promise<ArtistMatchCandidate[]> {
  const token = await getAppleDevToken();
  if (!token) return [];

  const storefronts = (process.env.APPLE_MUSIC_SEARCH_STOREFRONTS || "us,gb,de,nz,au").split(",").map(s => s.trim());
  const signal = AbortSignal.timeout(15000);
  let answered = false;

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
      answered = true;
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
    } catch {
      continue;
    }
  }

  if (strict && !answered) throw new Error("Apple Music search unavailable");
  return [];
}

export async function searchDiscogsArtists(artistName: string, strict = false): Promise<ArtistMatchCandidate[]> {
  // Discogs allows unauthenticated requests (rate-limited); token raises the limit but isn't required.
  const token = process.env.DISCOGS_TOKEN;

  try {
    const headers: Record<string, string> = { "User-Agent": "BandRaven/2.0 (+https://bandraven.com)" };
    if (token) headers.Authorization = `Discogs token=${token}`;

    const res = await fetch(
      `https://api.discogs.com/database/search?type=artist&q=${encodeURIComponent(artistName)}&per_page=5`,
      { headers, signal: AbortSignal.timeout(10000) }
    );
    if (!res.ok) {
      if (strict) throw new Error("Discogs artist search unavailable");
      return [];
    }

    const data = await res.json();
    if (strict && !Array.isArray(data.results)) throw new Error("Invalid Discogs search response");
    const results = data.results || [];
    return arr(results)
      .filter((r) => r.id && r.title)
      .map((r) => ({
        provider: "discogs" as const,
        providerId: String(r.id),
        name: str(r.title),
        artworkUrl: str(r.cover_image) || str(r.thumb) || null,
        genre: null,
        externalUrl: `https://www.discogs.com/artist/${r.id}`,
        nameScore: nameScore(artistName, str(r.title).replace(/ \(\d+\)$/, "")),
      }));
  } catch (e) {
    if (strict) throw e;
    return [];
  }
}
