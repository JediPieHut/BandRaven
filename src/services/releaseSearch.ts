/**
 * Apple Music + Discogs release search for artist matching.
 * Searches both providers for new releases (last 3 months).
 */

const APPLE_API = "https://api.music.apple.com";

interface ReleaseResult {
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
    // Clean PEM
    keyPem = keyPem.trim().replace(/^['"]|['"]$/g, "").replace(/\\n/g, "\n").trim();
    // Try base64 decode if not valid PEM
    if (!keyPem.includes("BEGIN PRIVATE KEY")) {
      try {
        const decoded = Buffer.from(keyPem, "base64").toString("utf-8");
        if (decoded.includes("BEGIN PRIVATE KEY")) keyPem = decoded;
      } catch (_) {}
    }
    if (!keyPem.includes("BEGIN PRIVATE KEY")) throw new Error("Invalid PEM");

    // Simple JWT signing for ES256
    const { SignJWT } = await import("jose");
    const privateKey = await import("node:crypto").then(c =>
      c.createPrivateKey({ key: keyPem, format: "pem", type: "pkcs8" })
    );

    const token = await new SignJWT({})
      .setProtectedHeader({ alg: "ES256", kid: keyId })
      .setIssuer(teamId)
      .setIssuedAt()
      .setExpirationTime("150d")
      .sign(privateKey);

    return token;
  } catch (e) {
    console.warn("[appleMusic] dev token error:", e);
    return null;
  }
}

export async function searchAppleReleases(artistName: string): Promise<ReleaseResult[]> {
  const token = await getAppleDevToken();
  if (!token) return [];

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
      const now = new Date();
      const threeMonthsAgo = new Date(now.getFullYear(), now.getMonth() - 3, now.getDate());

      return albums
        .filter((a: any) => {
          if (!a.attributes?.releaseDate) return false;
          const rd = new Date(a.attributes.releaseDate);
          return rd >= threeMonthsAgo && rd <= now;
        })
        .map((a: any) => {
          const catalogId = a.id || "";
          const storefront = sf;
          return {
            artistName,
            title: a.attributes?.name || "Unknown",
            releaseDate: a.attributes?.releaseDate?.slice(0, 10) || "",
            releaseType: a.attributes?.isSingle ? "Single" : "EP",
            source: "apple_music",
            coverUrl: a.attributes?.artwork?.url?.replace("{w}", "600").replace("{h}", "600") || null,
            label: a.attributes?.recordLabel || null,
            genre: a.attributes?.genreNames?.[0] || null,
            deepLinks: { apple_music: a.attributes?.url || `https://music.apple.com/${sf}/album/${catalogId}` },
            amEmbedUrl: `https://embed.music.apple.com/${sf}/album/${catalogId}`,
            tracks: [],
          };
        });
    } catch (e) {
      continue;
    }
  }

  return [];
}

export async function searchDiscogsReleases(artistName: string): Promise<ReleaseResult[]> {
  const token = process.env.DISCOGS_TOKEN;
  if (!token) return [];

  try {
    // First search for the artist to get their ID
    const searchRes = await fetch(
      `https://api.discogs.com/database/search?type=artist&q=${encodeURIComponent(artistName)}&per_page=1`,
      {
        headers: {
          Authorization: `Discogs token=${token}`,
          "User-Agent": "BandRaven/2.0 (+https://bandraven.com)",
        },
      }
    );
    if (!searchRes.ok) return [];

    const searchData = await searchRes.json();
    const artistId = searchData.results?.[0]?.id;
    if (!artistId) return [];

    // Get artist releases
    const releasesRes = await fetch(
      `https://api.discogs.com/artists/${artistId}/releases?per_page=25&sort=year&sort_order=desc`,
      {
        headers: {
          Authorization: `Discogs token=${token}`,
          "User-Agent": "BandRaven/2.0 (+https://bandraven.com)",
        },
      }
    );
    if (!releasesRes.ok) return [];

    const releasesData = await releasesRes.json();
    const releases = releasesData.releases || [];
    const now = new Date();
    const threeMonthsAgo = new Date(now.getFullYear(), now.getMonth() - 3, now.getDate());

    return releases
      .filter((r: any) => {
        if (!r.year) return false;
        // Discogs only has year, approximate filtering
        const releaseYear = parseInt(r.year);
        return releaseYear >= now.getFullYear() && (releaseYear > now.getFullYear() - 1 || true); // Include current year
      })
      .slice(0, 10)
      .map((r: any) => ({
        artistName,
        title: r.title || "Unknown",
        releaseDate: r.released || `${r.year}-01-01`,
        releaseType: r.type === "master" ? "Album" : r.format?.[0]?.includes("EP") ? "EP" : "Single",
        source: "discogs",
        coverUrl: r.thumb || r.cover_image || null,
        label: r.label || null,
        genre: r.genre?.[0] || null,
        deepLinks: { discogs: `https://www.discogs.com/release/${r.id}` },
        amEmbedUrl: null,
        tracks: [],
      }));
  } catch (e) {
    console.warn("[discogs] search error:", e);
    return [];
  }
}

export async function searchAllReleases(artistName: string): Promise<ReleaseResult[]> {
  const [apple, discogs] = await Promise.all([
    searchAppleReleases(artistName).catch(() => []),
    searchDiscogsReleases(artistName).catch(() => []),
  ]);

  // Deduplicate by title
  const seen = new Set<string>();
  const merged: ReleaseResult[] = [];

  for (const r of [...apple, ...discogs]) {
    const key = `${r.title.toLowerCase()}|${r.artistName.toLowerCase()}`;
    if (seen.has(key)) {
      // Merge deep links
      const existing = merged.find(
        m => m.title.toLowerCase() === r.title.toLowerCase() && m.artistName.toLowerCase() === r.artistName.toLowerCase()
      );
      if (existing) {
        existing.deepLinks = { ...existing.deepLinks, ...r.deepLinks };
        existing.tracks = existing.tracks.length ? existing.tracks : r.tracks;
      }
      continue;
    }
    seen.add(key);
    merged.push(r);
  }

  return merged;
}
