/**
 * Multi-source release search: Apple Music, Discogs, Bandcamp, Beatport deep link.
 * Ported and adapted from BandBridge.
 */

const APPLE_API = "https://api.music.apple.com";
export const UA = "BandRaven/2.0 (+https://bandraven.com)";

// Default sync window if the caller doesn't pass one through from user settings.
export const DEFAULT_MONTHS_BACK = 3;

/** Start-of-day cutoff `monthsBack` months ago. */
function cutoffDate(monthsBack: number): Date {
  const d = new Date();
  d.setMonth(d.getMonth() - (monthsBack > 0 ? monthsBack : DEFAULT_MONTHS_BACK));
  d.setHours(0, 0, 0, 0);
  return d;
}

function normalizeDate(raw: string | undefined | null, fallbackYear?: number): string {
  if (!raw) return fallbackYear ? `${fallbackYear}-01-01` : "";
  // Already ISO YYYY-MM-DD
  if (raw.match(/^\d{4}-\d{2}-\d{2}$/)) return raw;
  // Try JavaScript date parsing
  const d = new Date(raw);
  if (!isNaN(d.getTime())) {
    return d.toISOString().slice(0, 10);
  }
  // Year only?
  const yr = raw.match(/^\d{4}$/);
  if (yr) return yr[0] + "-01-01";
  // Fallback to year parameter
  if (fallbackYear) return `${fallbackYear}-01-01`;
  return "";
}


export interface ReleaseResult {
  artistName: string;
  title: string;
  releaseDate: string;
  releaseType: string;
  source: string;
  coverUrl: string | null;
  label: string | null;
  genre: string | null;
  deepLinks: Record<string, string>;
  tracks: Array<{ n: number; name: string; dur?: string; previewUrl?: string }>;
  amEmbedUrl: string | null;
}

// ── Utilities ────────────────────────────────────────────────

function norm(s: string): string {
  return s.toLowerCase().normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]/g, "");
}

function formatMs(ms: number): string {
  const sec = Math.round(ms / 1000);
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
}

function extractAppleArtistId(url: string | null | undefined): string | null {
  if (!url) return null;
  // https://music.apple.com/{sf}/artist/{name}/{id}
  const m = url.match(/\/artist\/[^/]+\/(\d+)/);
  if (m) return m[1];
  const m2 = url.match(/\/(\d{5,})\/?$/);
  return m2 ? m2[1] : null;
}

function extractAppleCatalogId(embedOrAppleUrl: string | null | undefined): string | null {
  if (!embedOrAppleUrl) return null;
  const m = embedOrAppleUrl.match(/\/album\/(?:[^/]+\/)?(\d+)/);
  return m ? m[1] : null;
}

function appleReleaseType(attrs: any): string {
  if (attrs.isSingle) return "Single";
  const name = (attrs.name || "").toLowerCase();
  if (name.includes(" ep") || name.endsWith("ep")) return "EP";
  return "Album";
}

// ── Apple Music token (shared via utils/apple.ts) ────────────

import { getAppleDevToken } from "../utils/apple.js";
export { getAppleDevToken };

// ── Apple Music — releases by artist ID ─────────────────────

async function fetchAppleAlbumsByArtistId(artistId: string, artistName: string, monthsBack = DEFAULT_MONTHS_BACK): Promise<ReleaseResult[]> {
  const token = await getAppleDevToken();
  if (!token) return [];

  const cutoff = cutoffDate(monthsBack);
  const storefronts = (process.env.APPLE_MUSIC_SEARCH_STOREFRONTS || "us,gb,de").split(",").map(s => s.trim());

  for (const sf of storefronts) {
    try {
      const res = await fetch(
        `${APPLE_API}/v1/catalog/${sf}/artists/${artistId}/albums?limit=25`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!res.ok) continue;
      const data = await res.json();
      const albums = data.data || [];

      const results: ReleaseResult[] = albums
        .filter((a: any) => {
          if (a.attributes?.isCompilation) return false;
          const rd = a.attributes?.releaseDate ? new Date(a.attributes.releaseDate) : null;
          return rd && rd >= cutoff;
        })
        .map((a: any) => {
          const catalogId = a.id || "";
          return {
            artistName,
            title: a.attributes?.name || "Unknown",
            releaseDate: a.attributes?.releaseDate?.slice(0, 10) || "",
            releaseType: appleReleaseType(a.attributes || {}),
            source: "apple_music",
            coverUrl: a.attributes?.artwork?.url?.replace("{w}", "600").replace("{h}", "600") || null,
            label: a.attributes?.recordLabel || null,
            genre: a.attributes?.genreNames?.[0] || null,
            deepLinks: { apple_music: a.attributes?.url || `https://music.apple.com/${sf}/album/${catalogId}` },
            amEmbedUrl: catalogId ? `https://embed.music.apple.com/${sf}/album/${catalogId}` : null,
            tracks: [],
          };
        });

      if (results.length > 0) return results;
    } catch { continue; }
  }
  return [];
}

// ── Apple Music — fallback name search ──────────────────────

export async function searchAppleReleases(artistName: string, artistId?: string | null, monthsBack = DEFAULT_MONTHS_BACK): Promise<ReleaseResult[]> {
  if (artistId) return fetchAppleAlbumsByArtistId(artistId, artistName, monthsBack);

  const token = await getAppleDevToken();
  if (!token) return [];

  const cutoff = cutoffDate(monthsBack);
  const storefronts = (process.env.APPLE_MUSIC_SEARCH_STOREFRONTS || "us,gb,de").split(",").map(s => s.trim());

  for (const sf of storefronts) {
    try {
      const res = await fetch(
        `${APPLE_API}/v1/catalog/${sf}/search?term=${encodeURIComponent(artistName)}&types=albums&limit=10`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!res.ok) continue;
      const data = await res.json();
      const albums = data.results?.albums?.data || [];

      const results: ReleaseResult[] = albums
        .filter((a: any) => {
          if (!a.attributes?.releaseDate) return false;
          const rd = new Date(a.attributes.releaseDate);
          return rd >= cutoff && rd <= new Date();
        })
        .map((a: any) => {
          const catalogId = a.id || "";
          return {
            artistName,
            title: a.attributes?.name || "Unknown",
            releaseDate: a.attributes?.releaseDate?.slice(0, 10) || "",
            releaseType: appleReleaseType(a.attributes || {}),
            source: "apple_music",
            coverUrl: a.attributes?.artwork?.url?.replace("{w}", "600").replace("{h}", "600") || null,
            label: a.attributes?.recordLabel || null,
            genre: a.attributes?.genreNames?.[0] || null,
            deepLinks: { apple_music: a.attributes?.url || `https://music.apple.com/${sf}/album/${catalogId}` },
            amEmbedUrl: catalogId ? `https://embed.music.apple.com/${sf}/album/${catalogId}` : null,
            tracks: [],
          };
        });

      if (results.length > 0) return results;
    } catch { continue; }
  }
  return [];
}

// ── Discogs — release artwork (full /releases/{id} endpoint) ─

export async function fetchDiscogsReleaseArtwork(discogsReleaseUrl: string): Promise<string | null> {
  const m = discogsReleaseUrl.match(/\/release\/(\d+)/);
  if (!m) return null;
  const token = process.env.DISCOGS_TOKEN;
  try {
    const headers: Record<string, string> = { "User-Agent": UA };
    if (token) headers.Authorization = `Discogs token=${token}`;
    const res = await fetch(`https://api.discogs.com/releases/${m[1]}`, { headers, signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const data = await res.json();
    const images: any[] = data.images || [];
    const primary = images.find((i: any) => i.type === "primary") || images[0];
    return primary?.uri || null;
  } catch {
    return null;
  }
}

// ── Discogs — releases by artist ID ─────────────────────────

async function fetchDiscogsArtistReleases(artistId: number, artistName: string, monthsBack = DEFAULT_MONTHS_BACK): Promise<ReleaseResult[]> {
  const token = process.env.DISCOGS_TOKEN;
  const cutoff = cutoffDate(monthsBack);

  try {
    const headers: Record<string, string> = { "User-Agent": UA };
    if (token) headers.Authorization = `Discogs token=${token}`;

    const res = await fetch(
      `https://api.discogs.com/artists/${artistId}/releases?per_page=25&sort=year&sort_order=desc`,
      { headers }
    );
    if (!res.ok) return [];
    const data = await res.json();

    return (data.releases || [])
      .filter((r: any) => {
        const role = (r.role || "").toLowerCase();
        if (role && role !== "main") return false;
        // Require a real date within the window — undated releases can't be
        // grouped into a month and must not leak in as "Releases".
        const normDate = normalizeDate(r.released, r.year);
        if (!normDate) return false;
        const rd = new Date(normDate);
        return !isNaN(rd.getTime()) && rd >= cutoff;
      })
      .slice(0, 15)
      .map((r: any) => ({
        artistName,
        title: r.title || "Unknown",
        releaseDate: normalizeDate(r.released, r.year),
        releaseType: r.format?.[0]?.includes("EP") ? "EP" : r.format?.[0]?.includes("Single") ? "Single" : "Album",
        source: "discogs",
        coverUrl: r.thumb || r.cover_image || null,
        label: Array.isArray(r.label) ? r.label[0] : r.label || null,
        genre: r.genre?.[0] || null,
        deepLinks: { discogs: `https://www.discogs.com/release/${r.id}` },
        amEmbedUrl: null,
        tracks: [],
      }));
  } catch {
    return [];
  }
}

// ── Discogs — fallback name search ───────────────────────────

export async function searchDiscogsReleases(artistName: string, artistId?: number | null, monthsBack = DEFAULT_MONTHS_BACK): Promise<ReleaseResult[]> {
  if (artistId) return fetchDiscogsArtistReleases(artistId, artistName, monthsBack);

  const token = process.env.DISCOGS_TOKEN;

  try {
    const searchHeaders: Record<string, string> = { "User-Agent": UA };
    if (token) searchHeaders.Authorization = `Discogs token=${token}`;

    const searchRes = await fetch(
      `https://api.discogs.com/database/search?type=artist&q=${encodeURIComponent(artistName)}&per_page=1`,
      { headers: searchHeaders }
    );
    if (!searchRes.ok) return [];
    const searchData = await searchRes.json();
    const foundId = searchData.results?.[0]?.id;
    if (!foundId) return [];

    return fetchDiscogsArtistReleases(foundId, artistName, monthsBack);
  } catch (e) {
    console.warn("[discogs] search error:", e);
    return [];
  }
}

// ── Bandcamp search ──────────────────────────────────────────
// Two-tier approach:
//   1. autocomplete_elastic — fast, gives exact album URLs+IDs, but results
//      rarely carry release_date so they get dropped by withinWindow.
//   2. band search → band_details mobile API — same approach as label sync.
//      Always returns release_date and item_id; URL is approximated from slug.
//      Used as the primary path for searchBandcampReleases and as a fallback
//      inside findBandcampRelease when autocomplete is blocked/rate-limited.

function bandcampUrlFromResult(r: any): string {
  const rawPath = (r.item_url_path as string).split("?")[0];
  if (rawPath.startsWith("http")) return rawPath;
  const rootRaw = (r.item_url_root as string).replace(/^https?:\/\//, "").replace(/\/$/, "");
  const hostname = rootRaw.includes(".") ? rootRaw : `${rootRaw}.bandcamp.com`;
  return `https://${hostname}${rawPath}`;
}

function slugifyTitle(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

/** Search Bandcamp for band pages matching a name — used for artist URL autofill. */
export async function searchBandcampBands(
  artistName: string
): Promise<Array<{ id: string | null; name: string; url: string; imageUrl: string | null }>> {
  try {
    const res = await fetch(
      "https://bandcamp.com/api/bcsearch_public_api/1/autocomplete_elastic",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "User-Agent": UA },
        body: JSON.stringify({ search_text: artistName, search_filter: "b", full_page: false, fan_id: null }),
        signal: AbortSignal.timeout(8000),
      }
    );
    if (!res.ok) return [];
    const data = await res.json() as { auto?: { results?: any[] } };
    const artistNorm = norm(artistName);
    return (data.auto?.results ?? [])
      .filter((r: any) => r.type === "b" && r.name && (r.item_url_root || r.item_url_path))
      .filter((r: any) => {
        const n = norm(r.name || "");
        return n.includes(artistNorm) || artistNorm.includes(n) || n === artistNorm;
      })
      .slice(0, 5)
      .map((r: any) => ({
        id: r.id ? String(r.id) : null,
        name: r.name as string,
        url: ((r.item_url_root as string) || "").replace(/\/$/, "") || "",
        imageUrl: r.img ? (r.img as string) : null,
      }));
  } catch {
    return [];
  }
}

/** Search Discogs labels by name for library label auto-linking. */
export async function searchDiscogsLabels(
  labelName: string
): Promise<Array<{ id: string; name: string; url: string; imageUrl: string | null }>> {
  const token = process.env.DISCOGS_TOKEN;

  try {
    const headers: Record<string, string> = { "User-Agent": UA };
    if (token) headers.Authorization = `Discogs token=${token}`;

    const res = await fetch(
      `https://api.discogs.com/database/search?type=label&q=${encodeURIComponent(labelName)}&per_page=5`,
      { headers, signal: AbortSignal.timeout(8000) }
    );
    if (!res.ok) return [];

    const data = await res.json() as { results?: any[] };
    return (data.results ?? [])
      .filter((r: any) => r.id && r.title)
      .slice(0, 5)
      .map((r: any) => ({
        id: String(r.id),
        name: r.title as string,
        url: `https://www.discogs.com/label/${r.id}`,
        imageUrl: r.cover_image || r.thumb || null,
      }));
  } catch {
    return [];
  }
}

/**
 * Find an artist's Bandcamp band page then fetch their full discography via
 * the mobile API. Returns the band's root URL plus raw discography items on
 * success, null if the artist isn't found or the API fails.
 */
export async function fetchBandcampBandDiscography(
  artistName: string
): Promise<{ bandRootUrl: string; bandName: string; items: any[] } | null> {
  const artistNorm = norm(artistName);
  try {
    const searchRes = await fetch(
      "https://bandcamp.com/api/bcsearch_public_api/1/autocomplete_elastic",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "User-Agent": UA },
        body: JSON.stringify({ search_text: artistName, search_filter: "b", full_page: false, fan_id: null }),
        signal: AbortSignal.timeout(8000),
      }
    );
    if (!searchRes.ok) return null;
    const searchData = await searchRes.json() as { auto?: { results?: any[] } };

    const band = (searchData.auto?.results ?? []).find((r: any) => {
      if (r.type !== "b") return false;
      const bandNorm = norm(r.name || "");
      return bandNorm === artistNorm || bandNorm.includes(artistNorm) || artistNorm.includes(bandNorm);
    });
    if (!band?.id) return null;

    const bandRootUrl = ((band.item_url_root as string) || "").replace(/\/$/, "");

    const detailRes = await fetch(
      `https://bandcamp.com/api/mobile/24/band_details?band_id=${band.id}`,
      { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(10000) }
    );
    if (!detailRes.ok) return null;
    const detail = await detailRes.json() as { discography?: any[] };
    return { bandRootUrl, bandName: band.name as string, items: detail.discography ?? [] };
  } catch {
    return null;
  }
}

/**
 * Find the Bandcamp album that matches a SPECIFIC release (artist + title).
 * Tries the autocomplete album search first (fast, gives the exact URL).
 * Falls back to band → discography lookup (mobile API, same as label sync)
 * when autocomplete is blocked or returns no match.
 */
export async function findBandcampRelease(
  artistName: string,
  title: string
): Promise<{ url: string; albumId: string } | null> {
  const artistNorm = norm(artistName);
  const titleNorm = norm(title);

  // ── Strategy 1: autocomplete album search ────────────────────
  const queries = [
    { text: `${artistName} ${title}`.trim(), filter: "a" },
    { text: title, filter: "a" },
    { text: artistName, filter: "a" },
  ];

  for (const q of queries) {
    try {
      const res = await fetch(
        "https://bandcamp.com/api/bcsearch_public_api/1/autocomplete_elastic",
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "User-Agent": UA },
          body: JSON.stringify({ search_text: q.text, search_filter: q.filter, full_page: false, fan_id: null }),
          signal: AbortSignal.timeout(6000),
        }
      );
      if (!res.ok) continue;
      const data = await res.json() as { auto?: { results?: any[] } };
      const candidates = (data.auto?.results ?? []).filter((r: any) =>
        r.type === "a" && r.id && r.item_url_path && r.item_url_root
      );
      const minScore = q.text === artistName ? 1 : 0;
      const scored = candidates.map((r: any) => {
        const bandNorm = norm(r.band_name || "");
        const nameNorm = norm(r.name || "");
        const artistFirstWord = artistNorm.split(/[^a-z0-9]/).filter(Boolean)[0] || artistNorm;
        const artistOk = !bandNorm || bandNorm.includes(artistNorm) || artistNorm.includes(bandNorm)
          || (artistFirstWord.length >= 4 && bandNorm.includes(artistFirstWord));
        let score = -1;
        if (nameNorm === titleNorm) score = 3;
        else if (nameNorm.includes(titleNorm)) score = 2;
        else if (titleNorm.includes(nameNorm)) score = 1;
        else {
          const tw = titleNorm.split(/[^a-z0-9]/).filter(Boolean);
          const nw = nameNorm.split(/[^a-z0-9]/).filter(Boolean);
          if (tw.filter(w => nw.includes(w)).length >= Math.min(2, tw.length)) score = 1;
        }
        if (!artistOk) score = -1;
        return { r, score };
      }).filter((x: any) => x.score >= minScore).sort((a: any, b: any) => b.score - a.score);

      const best = scored[0]?.r;
      if (best) return { url: bandcampUrlFromResult(best), albumId: String(best.id) };
    } catch {
      continue;
    }
  }

  // ── Strategy 2: band page → discography (mobile API fallback) ─
  try {
    const disc = await fetchBandcampBandDiscography(artistName);
    if (disc) {
      const match = disc.items.find((item: any) =>
        item.item_id && item.title && norm(item.title) === titleNorm
      );
      if (match) {
        const slug = slugifyTitle(match.title);
        const url = disc.bandRootUrl ? `${disc.bandRootUrl}/album/${slug}` : disc.bandRootUrl;
        return { url, albumId: String(match.item_id) };
      }
    }
  } catch { /* non-fatal */ }

  return null;
}

/**
 * Get all recent releases for an artist from Bandcamp.
 * Uses the band → discography mobile API (same as label sync) so results
 * always carry a release_date and album ID — they won't be dropped by
 * withinWindow and will merge correctly with Apple Music / Discogs results.
 */
export async function searchBandcampReleases(artistName: string, monthsBack = DEFAULT_MONTHS_BACK): Promise<ReleaseResult[]> {
  const cutoff = cutoffDate(monthsBack);
  try {
    const disc = await fetchBandcampBandDiscography(artistName);
    if (!disc) return [];

    return disc.items
      .filter((item: any) => {
        if (!item.title || !item.item_id) return false;
        if (!item.release_date) return false;
        const d = new Date(item.release_date);
        return !isNaN(d.getTime()) && d >= cutoff;
      })
      .map((item: any) => {
        const releaseDate = new Date(item.release_date).toISOString().slice(0, 10);
        const coverUrl = item.art_id ? `https://f4.bcbits.com/img/a${item.art_id}_16.jpg` : null;
        // Construct album URL from band root + slugified title (reliable enough for the link;
        // the embed player uses bc_album_id directly so even an approximate URL is fine)
        const slug = slugifyTitle(item.title as string);
        const albumUrl = disc.bandRootUrl ? `${disc.bandRootUrl}/album/${slug}` : "";
        return {
          artistName: item.artist_name || artistName,
          title: item.title as string,
          releaseDate,
          releaseType: (item.item_type === "track" ? "Single" : "Album") as string,
          source: "bandcamp",
          coverUrl,
          label: (disc.bandName && norm(disc.bandName) !== norm(artistName)) ? disc.bandName : null,
          genre: null,
          deepLinks: {
            ...(albumUrl ? { bandcamp: albumUrl } : {}),
            bc_album_id: String(item.item_id),
          },
          amEmbedUrl: null,
          tracks: [],
        } as ReleaseResult;
      });
  } catch (e) {
    console.warn("[bandcamp] artist releases error:", artistName, String(e).slice(0, 80));
    return [];
  }
}

// ── Bandcamp embed resolution (lazy, when we have URL but no ID) ──

export async function resolveBandcampEmbed(bandcampUrl: string): Promise<{ albumId: string | null; coverArt: string | null; artistName: string | null }> {
  // Strategy 1: HTML scraping (kept in case Bandcamp serves cached/static pages)
  try {
    const res = await fetch(bandcampUrl, {
      headers: { "User-Agent": UA },
      signal: AbortSignal.timeout(6000),
    });
    if (res.ok) {
      const html = await res.text();
      let albumId: string | null = null;
      let artistName: string | null = null;

      const playerRe = /<meta[^>]+property=["']twitter:player["'][^>]+content=["']([^"']+)["']/i;
      const playerRevRe = /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']twitter:player["']/i;
      const playerMatch = html.match(playerRe) ?? html.match(playerRevRe);
      if (playerMatch) {
        const am = playerMatch[1].match(/album=(\d+)/i);
        if (am) albumId = am[1];
      }

      if (!albumId) {
        const dm = html.match(/data-tralbum=["'](\d+)["']/i);
        if (dm) albumId = dm[1];
      }

      // TralbumData JS object (older Bandcamp pages)
      if (!albumId) {
        const td = html.match(/TralbumData\s*=\s*\{[^}]*?"id"\s*:\s*(\d+)/i);
        if (td) albumId = td[1];
      }

      const ogTitle = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)
        ?? html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i);
      if (ogTitle) {
        const idx = ogTitle[1].lastIndexOf(", by ");
        if (idx > 0) artistName = ogTitle[1].slice(idx + 5).trim();
      }

      const ogImg = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)
        ?? html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
      const coverArt = ogImg ? ogImg[1] : null;

      if (albumId) return { albumId, coverArt, artistName };
    }
  } catch { /* fall through to search */ }

  // Strategy 2: Search API fallback (Bandcamp pages are now JS-rendered)
  // Parse the URL to derive a search query from subdomain + album slug.
  try {
    const urlObj = new URL(bandcampUrl);
    const subdomain = urlObj.hostname.split(".")[0];
    const slugParts = urlObj.pathname.split("/");
    const albumSlug = slugParts[2] || "";
    const titleHint = albumSlug.replace(/-/g, " ").trim();
    if (!titleHint) return { albumId: null, coverArt: null, artistName: null };

    const searchText = subdomain && subdomain !== "bandcamp" ? `${subdomain} ${titleHint}` : titleHint;
    const searchRes = await fetch(
      "https://bandcamp.com/api/bcsearch_public_api/1/autocomplete_elastic",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "User-Agent": UA },
        body: JSON.stringify({ search_text: searchText, search_filter: "a", full_page: false, fan_id: null }),
        signal: AbortSignal.timeout(6000),
      }
    );
    if (!searchRes.ok) return { albumId: null, coverArt: null, artistName: null };
    const data = await searchRes.json() as { auto?: { results?: any[] } };
    const candidates = (data.auto?.results ?? []).filter((r: any) =>
      r.type === "a" && r.id && r.item_url_root && r.item_url_path
    );

    // Prefer URL match, then slug match in path, then subdomain match
    const normTarget = bandcampUrl.toLowerCase().replace(/\/$/, "");
    let match = candidates.find((r: any) => {
      const cUrl = `${r.item_url_root}${r.item_url_path}`.toLowerCase().replace(/\/$/, "");
      return cUrl === normTarget;
    });
    if (!match && albumSlug) {
      match = candidates.find((r: any) =>
        (r.item_url_path || "").toLowerCase().includes(albumSlug.toLowerCase())
      );
    }
    if (!match && subdomain) {
      match = candidates.find((r: any) =>
        (r.item_url_root || "").toLowerCase().includes(subdomain.toLowerCase())
      );
    }

    if (match) {
      const albumId = String(match.id);
      const artistName: string | null = match.band_name || null;
      const coverArt = match.art_id ? `https://f4.bcbits.com/img/a${match.art_id}_10.jpg` : null;
      return { albumId, coverArt, artistName };
    }
  } catch { /* non-fatal */ }

  return { albumId: null, coverArt: null, artistName: null };
}

// ── iTunes tracklist (lazy) ──────────────────────────────────

export async function lookupItunesTracklist(
  albumId: string
): Promise<Array<{ n: number; name: string; dur?: string; previewUrl?: string }>> {
  const countries = ["de", "gb", "us", "nz"];

  for (const cc of countries) {
    try {
      const res = await fetch(
        `https://itunes.apple.com/lookup?id=${encodeURIComponent(albumId)}&entity=song&limit=200&country=${cc}`,
        { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(8000) }
      );
      if (!res.ok) continue;
      const data = await res.json() as { results?: any[] };
      const entries = data.results ?? [];

      const tracks = entries
        .filter((r: any) => r.wrapperType === "track" || r.kind === "song")
        .sort((a: any, b: any) => (a.trackNumber ?? 0) - (b.trackNumber ?? 0))
        .map((t: any, i: number) => ({
          n: t.trackNumber ?? i + 1,
          name: t.trackName ?? "",
          dur: t.trackTimeMillis ? formatMs(t.trackTimeMillis) : undefined,
          previewUrl: t.previewUrl ?? undefined,
        }))
        .filter((t: any) => t.name.length > 0);

      // Prefer storefronts that have preview URLs
      if (tracks.length > 0 && tracks.some((t: any) => t.previewUrl)) return tracks;
      if (tracks.length > 0) {
        // Continue looking for previews but save this as fallback
        const fallback = tracks;
        for (const cc2 of countries.filter(c => c !== cc)) {
          const res2 = await fetch(
            `https://itunes.apple.com/lookup?id=${encodeURIComponent(albumId)}&entity=song&limit=200&country=${cc2}`,
            { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(8000) }
          );
          if (!res2.ok) continue;
          const data2 = await res2.json() as { results?: any[] };
          const tracks2 = (data2.results ?? [])
            .filter((r: any) => r.wrapperType === "track" || r.kind === "song")
            .map((t: any, i: number) => ({
              n: t.trackNumber ?? i + 1,
              name: t.trackName ?? "",
              dur: t.trackTimeMillis ? formatMs(t.trackTimeMillis) : undefined,
              previewUrl: t.previewUrl ?? undefined,
            }))
            .filter((t: any) => t.name.length > 0);
          if (tracks2.some((t: any) => t.previewUrl)) return tracks2;
        }
        return fallback;
      }
    } catch { continue; }
  }
  return [];
}

// ── Beatport deep link ───────────────────────────────────────

export function buildBeatportSearchUrl(artist: string, title: string): string {
  return `https://www.beatport.com/search?q=${encodeURIComponent(`${artist} ${title}`.trim())}`;
}

// ── Bandcamp — label releases (the most reliable source for label data) ──

export async function searchBandcampLabelReleases(labelName: string, monthsBack = DEFAULT_MONTHS_BACK): Promise<ReleaseResult[]> {
  const cutoff = cutoffDate(monthsBack);
  try {
    // Step 1: find the label's band_id via autocomplete
    const searchRes = await fetch(
      "https://bandcamp.com/api/bcsearch_public_api/1/autocomplete_elastic",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "User-Agent": UA },
        body: JSON.stringify({ search_text: labelName, search_filter: "b", full_page: false, fan_id: null }),
        signal: AbortSignal.timeout(8000),
      }
    );
    if (!searchRes.ok) return [];
    const searchData = await searchRes.json() as { auto?: { results?: any[] } };
    const labelNorm = norm(labelName);
    const labelResult = (searchData.auto?.results ?? []).find((r: any) =>
      r.type === "b" && norm(r.name || "").includes(labelNorm)
    );
    if (!labelResult?.id) return [];

    const bandId = labelResult.id as number;
    const labelUrl = (labelResult.item_url_root || "") as string;

    // Step 2: fetch the label's full discography via the mobile API
    const detailRes = await fetch(
      `https://bandcamp.com/api/mobile/24/band_details?band_id=${bandId}`,
      { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(12000) }
    );
    if (!detailRes.ok) return [];
    const detail = await detailRes.json() as { discography?: any[] };
    const discography = detail.discography ?? [];

    const releases: ReleaseResult[] = [];
    for (const item of discography) {
      if (!item.title) continue;
      const releaseDate = item.release_date
        ? new Date(item.release_date).toISOString().slice(0, 10)
        : "";
      if (releaseDate && new Date(releaseDate) < cutoff) continue;
      const coverUrl = item.art_id
        ? `https://f4.bcbits.com/img/a${item.art_id}_16.jpg`
        : null;
      const deepLinks: Record<string, string> = {
        bandcamp: labelUrl,
        bc_album_id: String(item.item_id ?? ""),
      };
      releases.push({
        artistName: item.artist_name || labelName,
        title: item.title,
        releaseDate,
        releaseType: item.item_type === "track" ? "Single" : "Album",
        source: "bandcamp",
        coverUrl, label: labelName, genre: null,
        deepLinks, tracks: [], amEmbedUrl: null,
      });
    }
    return releases;
  } catch {
    return [];
  }
}

// ── Main: search all sources ─────────────────────────────────

export interface SearchOptions {
  appleArtistId?: string | null;
  discogsArtistId?: number | null;
  monthsBack?: number;
}

/** Keep only releases with a real ISO date that falls within the sync window. */
export function withinWindow(r: ReleaseResult, cutoffStr: string): boolean {
  const d = r.releaseDate;
  if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  return d >= cutoffStr;
}

export async function searchAllReleases(
  artistName: string,
  opts: SearchOptions = {}
): Promise<ReleaseResult[]> {
  const monthsBack = opts.monthsBack && opts.monthsBack > 0 ? opts.monthsBack : DEFAULT_MONTHS_BACK;
  const cutoffStr = cutoffDate(monthsBack).toISOString().slice(0, 10);

  const [apple, discogs, bandcamp] = await Promise.all([
    searchAppleReleases(artistName, opts.appleArtistId, monthsBack).catch(() => [] as ReleaseResult[]),
    searchDiscogsReleases(artistName, opts.discogsArtistId, monthsBack).catch(() => [] as ReleaseResult[]),
    searchBandcampReleases(artistName, monthsBack).catch(() => [] as ReleaseResult[]),
  ]);

  // Dedup: normalize title+artist, merge deep links across providers
  const seen = new Map<string, ReleaseResult>();

  for (const r of [...apple, ...discogs, ...bandcamp]) {
    const key = norm(r.artistName) + "|" + norm(r.title);
    const existing = seen.get(key);
    if (existing) {
      // Merge links and prefer richer data
      existing.deepLinks = { ...existing.deepLinks, ...r.deepLinks };
      if (!existing.coverUrl && r.coverUrl) existing.coverUrl = r.coverUrl;
      if (!existing.amEmbedUrl && r.amEmbedUrl) existing.amEmbedUrl = r.amEmbedUrl;
      if (!existing.releaseDate && r.releaseDate) existing.releaseDate = r.releaseDate;
      if (!existing.genre && r.genre) existing.genre = r.genre;
      if (!existing.label && r.label) existing.label = r.label;
      // Prefer Apple source label (most reliable)
      if (r.source === "apple_music" && existing.source !== "apple_music") {
        existing.source = "apple_music";
        existing.releaseType = r.releaseType;
      }
    } else {
      // Add Beatport search link for electronic genres
      const genre = (r.genre || "").toLowerCase();
      const isElectronic = genre.includes("electronic") || genre.includes("dance") ||
        genre.includes("techno") || genre.includes("house") || genre.includes("drum") ||
        genre.includes("bass") || genre.includes("ambient") || genre.includes("jazz");
      if (isElectronic || !r.genre) {
        r.deepLinks.beatport = buildBeatportSearchUrl(artistName, r.title);
      }
      seen.set(key, { ...r });
    }
  }

  // Secondary dedup by title only — catches cross-source duplicates where
  // Bandcamp's `item.artist_name` differs from the watchlist name (e.g. a
  // release by Pablo Wesler on Truncate's artist/label page).  Within a single
  // artist context, matching titles are safely treated as the same release.
  const byTitle = new Map<string, ReleaseResult>();
  for (const r of seen.values()) {
    const tKey = norm(r.title);
    const existing = byTitle.get(tKey);
    if (existing) {
      const srcRank = (s: string) => s === "discogs" ? 2 : s === "apple_music" ? 1 : 0;
      if (srcRank(r.source) > srcRank(existing.source)) {
        existing.artistName = r.artistName;
        existing.source = r.source;
      }
      existing.deepLinks = { ...existing.deepLinks, ...r.deepLinks };
      if (!existing.coverUrl && r.coverUrl) existing.coverUrl = r.coverUrl;
      if (!existing.amEmbedUrl && r.amEmbedUrl) existing.amEmbedUrl = r.amEmbedUrl;
      if (!existing.releaseDate && r.releaseDate) existing.releaseDate = r.releaseDate;
      if (!existing.genre && r.genre) existing.genre = r.genre;
      if (!existing.label && r.label) existing.label = r.label;
    } else {
      byTitle.set(tKey, { ...r });
    }
  }

  // Final guard: only surface releases with a real date inside the window.
  // Drops undated Bandcamp hits (which would otherwise group under "Releases")
  // and anything older than the user's sync window.
  return Array.from(byTitle.values()).filter(r => withinWindow(r, cutoffStr));
}
