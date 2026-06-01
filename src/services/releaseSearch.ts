/**
 * Multi-source release search: Apple Music, Discogs, Bandcamp, Beatport deep link.
 * Ported and adapted from BandBridge.
 */

const APPLE_API = "https://api.music.apple.com";
const UA = "BandRaven/2.0 (+https://bandraven.com)";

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

// ── Apple Music token ────────────────────────────────────────

export async function getAppleDevToken(): Promise<string | null> {
  const teamId = process.env.APPLE_TEAM_ID;
  const keyId = process.env.APPLE_KEY_ID;
  const keyPath = process.env.APPLE_PRIVATE_KEY_PATH;
  const keyInline = process.env.APPLE_PRIVATE_KEY;
  if (!teamId || !keyId || (!keyPath && !keyInline)) return null;

  try {
    let keyPem = keyInline || "";
    if (keyPath) {
      const fs = await import("node:fs");
      keyPem = fs.readFileSync(keyPath, "utf-8");
    }
    keyPem = keyPem.trim().replace(/^['"]|['"]$/g, "").replace(/\\n/g, "\n").trim();
    if (!keyPem.includes("BEGIN PRIVATE KEY")) {
      try {
        const decoded = Buffer.from(keyPem, "base64").toString("utf-8");
        if (decoded.includes("BEGIN PRIVATE KEY")) keyPem = decoded;
      } catch (_) {}
    }
    if (!keyPem.includes("BEGIN PRIVATE KEY")) throw new Error("Invalid PEM");

    const { SignJWT } = await import("jose");
    const privateKey = await import("node:crypto").then(c =>
      c.createPrivateKey({ key: keyPem, format: "pem", type: "pkcs8" })
    );
    return new SignJWT({})
      .setProtectedHeader({ alg: "ES256", kid: keyId })
      .setIssuer(teamId).setIssuedAt().setExpirationTime("150d")
      .sign(privateKey);
  } catch (e) {
    console.warn("[apple] dev token error:", e);
    return null;
  }
}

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
// Uses Bandcamp's public autocomplete API (same endpoint the site uses).
// The API returns the numeric album ID directly — no page fetch needed.

// Build a usable album URL from a Bandcamp autocomplete result row.
function bandcampUrlFromResult(r: any): string {
  const rawPath = (r.item_url_path as string).split("?")[0];
  if (rawPath.startsWith("http")) return rawPath;
  const rootRaw = (r.item_url_root as string).replace(/^https?:\/\//, "").replace(/\/$/, "");
  const hostname = rootRaw.includes(".") ? rootRaw : `${rootRaw}.bandcamp.com`;
  return `https://${hostname}${rawPath}`;
}

/**
 * Find the Bandcamp album that matches a SPECIFIC release (artist + title),
 * so the expanded card can use Bandcamp's embedded player. Returns the album
 * URL and numeric album ID (which the embed player needs) when a confident
 * match is found. Searches by "artist title" and matches on the album title,
 * which is far more reliable than the artist-only top-albums search.
 */
export async function findBandcampRelease(
  artistName: string,
  title: string
): Promise<{ url: string; albumId: string } | null> {
  const artistNorm = norm(artistName);
  const titleNorm = norm(title);

  // Try multiple search strategies: artist+title, title-only, artist-only (with album filter)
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
          body: JSON.stringify({
            search_text: q.text,
            search_filter: q.filter,
            full_page: false,
            fan_id: null,
          }),
          signal: AbortSignal.timeout(12000),
        }
      );
      if (!res.ok) continue;
      const data = await res.json() as { auto?: { results?: any[] } };
      const results = data.auto?.results ?? [];

      const candidates = results.filter((r: any) =>
        r.type === "a" && r.id && r.item_url_path && r.item_url_root
      );

      // For artist-only queries, require stronger title matching
      const minScore = q.text === artistName ? 1 : 0;

      // Prefer exact title match by the right artist, then fuzzy.
      const scored = candidates.map((r: any) => {
        const bandNorm = norm(r.band_name || "");
        const nameNorm = norm(r.name || "");
        // Artist match: band name contains artist norm, OR artist norm contains band norm
        // OR band name contains the first word of the artist name (handles "Border One" vs "Borderland")
        const artistFirstWord = artistNorm.split(/[^a-z0-9]/).filter(Boolean)[0] || artistNorm;
        const artistOk = !bandNorm || bandNorm.includes(artistNorm) || artistNorm.includes(bandNorm)
          || (artistFirstWord && artistFirstWord.length >= 4 && bandNorm.includes(artistFirstWord));
        let score = -1;
        if (nameNorm === titleNorm) score = 3;
        else if (nameNorm.includes(titleNorm)) score = 2;
        else if (titleNorm.includes(nameNorm)) score = 1;
        else {
          // Fuzzy: both share significant words
          const titleWords = titleNorm.split(/[^a-z0-9]/).filter(Boolean);
          const nameWords = nameNorm.split(/[^a-z0-9]/).filter(Boolean);
          const overlap = titleWords.filter(w => nameWords.includes(w)).length;
          if (overlap >= Math.min(2, titleWords.length)) score = 1;
        }
        if (!artistOk) score = -1;
        return { r, score };
      }).filter((x: any) => x.score >= minScore)
        .sort((a: any, b: any) => b.score - a.score);

      const best = scored[0]?.r;
      if (best) return { url: bandcampUrlFromResult(best), albumId: String(best.id) };
    } catch (e) {
      console.warn("[bandcamp] findRelease attempt failed:", q.text, String(e).slice(0, 80));
      continue;
    }
  }
  console.warn('[bandcamp] findRelease: no match for "%s" — "%s"', artistName, title);
  return null;
}

export async function searchBandcampReleases(artistName: string): Promise<ReleaseResult[]> {
  try {
    const res = await fetch(
      "https://bandcamp.com/api/bcsearch_public_api/1/autocomplete_elastic",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "User-Agent": UA },
        body: JSON.stringify({
          search_text: artistName,
          search_filter: "",
          full_page: false,
          fan_id: null,
        }),
        signal: AbortSignal.timeout(8000),
      }
    );
    if (!res.ok) return [];
    const data = await res.json() as { auto?: { results?: any[] } };
    const results = data.auto?.results ?? [];

    const artistNorm = norm(artistName);

    return results
      .filter((r: any) => {
        if (r.type !== "a") return false;
        if (!r.id || !r.item_url_path || !r.item_url_root) return false;
        // Only include results where the band name is a reasonable match
        const bandNorm = norm(r.band_name || "");
        return bandNorm.includes(artistNorm) || artistNorm.includes(bandNorm) || artistNorm === bandNorm;
      })
      .slice(0, 5)
      .map((r: any) => {
        // item_url_path can be either a full URL or just a path — handle both
        const url = bandcampUrlFromResult(r);
        const albumId = String(r.id);
        // Try to extract release date from Bandcamp API response fields
        var bcDate = (r.release_date || r.publish_date || r.date || "").toString().trim();
        // Normalise common Bandcamp date formats: "01 Jan 2025 00:00:00 GMT" → "2025-01-01"
        if (bcDate && bcDate.match(/^\d{1,2}\s\w{3}\s\d{4}/)) {
          var months: Record<string, string> = {Jan:"01",Feb:"02",Mar:"03",Apr:"04",May:"05",Jun:"06",Jul:"07",Aug:"08",Sep:"09",Oct:"10",Nov:"11",Dec:"12"};
          var parts = bcDate.split(" ");
          var dd = parts[0].padStart(2, "0");
          var mm = months[parts[1]] || "01";
          var yyyy = parts[2];
          bcDate = yyyy + "-" + mm + "-" + dd;
        } else if (bcDate && bcDate.match(/^\d{4}-\d{2}-\d{2}/)) {
          // Already ISO
        } else if (bcDate && bcDate.match(/^\d{4}$/)) {
          // Just a year — assume Jan 1
          bcDate = bcDate + "-01-01";
        } else {
          bcDate = "";
        }

        return {
          artistName,
          title: r.name || "Unknown",
          releaseDate: bcDate,
          releaseType: "Album",
          source: "bandcamp",
          coverUrl: null,
          label: null,
          genre: null,
          deepLinks: { bandcamp: url, bc_album_id: albumId },
          amEmbedUrl: null,
          tracks: [],
        };
      });
  } catch (e) {
    console.warn("[bandcamp] search error:", e);
    return [];
  }
}

// ── Bandcamp embed resolution (lazy, when we have URL but no ID) ──

export async function resolveBandcampEmbed(bandcampUrl: string): Promise<{ albumId: string | null; coverArt: string | null }> {
  try {
    const res = await fetch(bandcampUrl, {
      headers: { "User-Agent": UA },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return { albumId: null, coverArt: null };
    const html = await res.text();

    let albumId: string | null = null;

    // twitter:player URL contains album=ID
    const playerRe = /<meta[^>]+property=["']twitter:player["'][^>]+content=["']([^"']+)["']/i;
    const playerRevRe = /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']twitter:player["']/i;
    const playerMatch = html.match(playerRe) ?? html.match(playerRevRe);
    if (playerMatch) {
      const am = playerMatch[1].match(/album=(\d+)/i);
      if (am) albumId = am[1];
    }

    // Fallback: data-tralbum attribute
    if (!albumId) {
      const dm = html.match(/data-tralbum=["'](\d+)["']/i);
      if (dm) albumId = dm[1];
    }

    // og:image for cover art
    const ogImg = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)
      ?? html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
    const coverArt = ogImg ? ogImg[1] : null;

    return { albumId, coverArt };
  } catch {
    return { albumId: null, coverArt: null };
  }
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
    const res = await fetch(
      "https://bandcamp.com/api/bcsearch_public_api/1/autocomplete_elastic",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "User-Agent": UA },
        body: JSON.stringify({
          search_text: labelName,
          search_filter: "b",
          full_page: false,
          fan_id: null,
        }),
        signal: AbortSignal.timeout(8000),
      }
    );
    if (!res.ok) return [];
    const data = await res.json() as { auto?: { results?: any[] } };
    const results = data.auto?.results ?? [];
    const labelNorm = norm(labelName);
    const labelResult = results.find((r: any) =>
      r.type === "b" && norm(r.name || "").includes(labelNorm)
    );
    if (!labelResult || !labelResult.item_url_path && !labelResult.item_url_root) return [];

    // Fetch the label page to get releases
    const labelUrl = bandcampUrlFromResult(labelResult);
    const pageRes = await fetch(labelUrl, {
      headers: { "User-Agent": UA },
      signal: AbortSignal.timeout(12000),
    });
    if (!pageRes.ok) return [];
    const html = await pageRes.text();

    // Parse release data from bandcamp label page
    const releases: ReleaseResult[] = [];
    const musicGridRe = /<li[^>]*data-item-id=["'](\d+)["'][^>]*>([\s\S]*?)<\/li>/gi;
    let m: RegExpExecArray | null;
    while ((m = musicGridRe.exec(html)) !== null) {
      const itemId = m[1];
      const block = m[2];
      const titleMatch = block.match(/<[^>]+class=["'][^"']*title[^"']*["'][^>]*>([\s\S]*?)<\/[^>]+>/i);
      const artistMatch = block.match(/<[^>]+class=["'][^"']*artist[^"']*["'][^>]*>([\s\S]*?)<\/[^>]+>/i);
      const bcDateMatch = block.match(/(\d{1,2}\s\w{3}\s\d{4})/);
      const coverMatch = block.match(/src=["']([^"']+)["']/);
      const itemUrlMatch = block.match(/href=["']([^"']+)["']/);
      if (!titleMatch) continue;
      const title = titleMatch[1].replace(/<[^>]*>/g, "").trim();
      const artistName = artistMatch ? artistMatch[1].replace(/<[^>]*>/g, "").trim() : labelName;
      let releaseDate = "";
      if (bcDateMatch) {
        const months: Record<string, string> = {Jan:"01",Feb:"02",Mar:"03",Apr:"04",May:"05",Jun:"06",Jul:"07",Aug:"08",Sep:"09",Oct:"10",Nov:"11",Dec:"12"};
        const parts = bcDateMatch[1].split(" ");
        const dd = parts[0].padStart(2, "0");
        const mm = months[parts[1]] || "01";
        releaseDate = parts[2] + "-" + mm + "-" + dd;
      }
      if (releaseDate && new Date(releaseDate) < cutoff) continue;
      let coverUrl = coverMatch ? coverMatch[1] : null;
      let itemUrl = "";
      if (itemUrlMatch) {
        itemUrl = itemUrlMatch[1];
        if (itemUrl.startsWith("/")) itemUrl = "https://bandcamp.com" + itemUrl;
      }
      const deepLinks: Record<string, string> = { bandcamp: itemUrl, bc_album_id: itemId };
      releases.push({
        artistName, title, releaseDate,
        releaseType: "Album", source: "bandcamp",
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
    searchBandcampReleases(artistName).catch(() => [] as ReleaseResult[]),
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

  // Final guard: only surface releases with a real date inside the window.
  // Drops undated Bandcamp hits (which would otherwise group under "Releases")
  // and anything older than the user's sync window.
  return Array.from(seen.values()).filter(r => withinWindow(r, cutoffStr));
}
