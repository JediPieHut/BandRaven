/**
 * Multi-source release search: Apple Music, Discogs, Bandcamp, Beatport deep link.
 * Ported and adapted from BandBridge.
 */

import { type ApiRecord, str, rec, arr, bool } from "../utils/apiRecord.js";
import { getAppleDevToken } from "../utils/apple.js";

const APPLE_API = "https://api.music.apple.com";
export const UA = "BandRaven/2.0 (+https://bandraven.com)";
const DEFAULT_APPLE_STOREFRONTS = "us,gb,de,nz,au";

// Default sync window if the caller doesn't pass one through from user settings.
export const DEFAULT_MONTHS_BACK = 3;

/** Start-of-day cutoff `monthsBack` months ago. */
function cutoffDate(monthsBack: number): Date {
  const d = new Date();
  d.setMonth(d.getMonth() - (monthsBack > 0 ? monthsBack : DEFAULT_MONTHS_BACK));
  d.setHours(0, 0, 0, 0);
  return d;
}

function todayDate(): Date {
  const d = new Date();
  d.setHours(23, 59, 59, 999);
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

export interface ReleaseMatchingMetrics {
  totalLookups: number;
  matchedCount: number;
  abstainedCount: number;
  dualSourceCount: number;
  bandcampOnlyCount: number;
  appleOnlyCount: number;
  discogsOnlyCount: number;
}

const releaseMatchingMetrics: ReleaseMatchingMetrics = {
  totalLookups: 0,
  matchedCount: 0,
  abstainedCount: 0,
  dualSourceCount: 0,
  bandcampOnlyCount: 0,
  appleOnlyCount: 0,
  discogsOnlyCount: 0,
};

function recordSourceProfile(links: Record<string, string> | null | undefined): void {
  const hasBandcamp = Boolean(links?.bandcamp || links?.bc_album_id);
  const hasApple = Boolean(links?.apple_music);
  const hasDiscogs = Boolean(links?.discogs);
  if (hasBandcamp && hasApple) releaseMatchingMetrics.dualSourceCount++;
  else if (hasBandcamp && !hasApple && !hasDiscogs) releaseMatchingMetrics.bandcampOnlyCount++;
  else if (hasApple && !hasBandcamp && !hasDiscogs) releaseMatchingMetrics.appleOnlyCount++;
  else if (hasDiscogs && !hasBandcamp && !hasApple) releaseMatchingMetrics.discogsOnlyCount++;
}

function recordReleaseLookup(results: ReleaseResult[]): void {
  releaseMatchingMetrics.totalLookups++;
  if (results.length > 0) releaseMatchingMetrics.matchedCount++;
  else releaseMatchingMetrics.abstainedCount++;
  results.forEach((r) => recordSourceProfile(r.deepLinks));
}

function recordSingleLookup(result: ReleaseResult | { url: string; albumId: string } | null): void {
  releaseMatchingMetrics.totalLookups++;
  if (result) releaseMatchingMetrics.matchedCount++;
  else releaseMatchingMetrics.abstainedCount++;
  if (result && "deepLinks" in result) recordSourceProfile(result.deepLinks);
  else if (result) releaseMatchingMetrics.bandcampOnlyCount++;
}

export function getReleaseMatchingMetrics(): ReleaseMatchingMetrics {
  return { ...releaseMatchingMetrics };
}

export function resetReleaseMatchingMetrics(): void {
  for (const key of Object.keys(releaseMatchingMetrics) as Array<keyof ReleaseMatchingMetrics>) {
    releaseMatchingMetrics[key] = 0;
  }
}

// ── Utilities ────────────────────────────────────────────────

function norm(s: string): string {
  return s.toLowerCase().normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[æǽ]/g, "ae")
    .replace(/œ/g, "oe")
    .replace(/[^a-z0-9]/g, "");
}

function normWords(s: string): string[] {
  const words = s.toLowerCase().normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[æǽ]/g, "ae")
    .replace(/œ/g, "oe")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const merged: string[] = [];
  for (let i = 0; i < words.length; i++) {
    if (words[i] === "e" && words[i + 1] === "p") {
      merged.push("ep");
      i++;
    } else {
      merged.push(words[i]);
    }
  }
  return merged;
}

function appleStorefronts(): string[] {
  return (process.env.APPLE_MUSIC_SEARCH_STOREFRONTS || DEFAULT_APPLE_STOREFRONTS)
    .split(",")
    .map(s => s.trim().toLowerCase())
    .filter(Boolean);
}

function bandcampNameMatches(query: string, candidate: string): boolean {
  const q = normWords(query);
  const c = normWords(candidate);
  if (!q.length || !c.length) return false;
  if (q.join("") === c.join("")) return true;
  return q.length === c.length && q.every((word, i) => word === c[i]);
}

const LABEL_SUFFIX_WORDS = new Set([
  "record",
  "records",
  "recordings",
  "recs",
  "music",
  "label",
  "labels",
  "sound",
  "sounds",
  "audio",
  "tapes",
  "tape",
  "editions",
]);

const LABEL_SUFFIX_KEYS = Array.from(LABEL_SUFFIX_WORDS);

function stripLabelSuffixWords(words: string[]): string[] {
  const out = [...words];
  while (out.length > 1 && LABEL_SUFFIX_WORDS.has(out[out.length - 1])) out.pop();
  return out;
}

function bandcampRootKey(rawUrl: string): string {
  try {
    const url = new URL(rawUrl);
    const host = url.hostname.toLowerCase();
    if (host.endsWith(".bandcamp.com")) return norm(host.replace(/\.bandcamp\.com$/, ""));
    return norm(host.replace(/^www\./, ""));
  } catch {
    return norm(rawUrl.split("/")[0] || rawUrl);
  }
}

function labelTailOnlyHasSuffixes(words: string[], baseLength: number): boolean {
  return words.length > baseLength && words.slice(baseLength).every((word) => LABEL_SUFFIX_WORDS.has(word));
}

function bandcampLabelCandidateScore(labelName: string, candidateName: string, candidateUrl: string): number {
  const queryWords = normWords(labelName);
  const candidateWords = normWords(candidateName);
  if (!queryWords.length || !candidateWords.length) return 0;

  const queryKey = queryWords.join("");
  const queryBaseWords = stripLabelSuffixWords(queryWords);
  const queryBaseKey = queryBaseWords.join("");
  const candidateKey = candidateWords.join("");
  const rootKey = bandcampRootKey(candidateUrl);

  let score = 0;
  if (candidateKey === queryKey) {
    score += 50;
  } else if (queryBaseKey && candidateKey === queryBaseKey) {
    score += 42;
  } else if (
    queryBaseWords.length > 0 &&
    candidateWords.slice(0, queryBaseWords.length).every((word, i) => word === queryBaseWords[i]) &&
    labelTailOnlyHasSuffixes(candidateWords, queryBaseWords.length)
  ) {
    score += 70;
  } else {
    return 0;
  }

  if (rootKey === queryKey || (queryBaseKey && rootKey === queryBaseKey)) score += 24;
  if (queryBaseKey && LABEL_SUFFIX_KEYS.some((suffix) => rootKey === `${queryBaseKey}${suffix}`)) score += 48;
  if (candidateWords.some((word) => LABEL_SUFFIX_WORDS.has(word))) score += 12;
  if (rootKey.includes(queryBaseKey || queryKey)) score += 4;
  return score;
}

function nameMatchesLoose(query: string, candidate: string): boolean {
  const q = normWords(query);
  const c = normWords(candidate);
  if (!q.length || !c.length) return false;
  if (q.join("") === c.join("")) return true;
  return q.every(word => c.includes(word));
}

function stripAppleTitleSuffixWords(words: string[]): string[] {
  const suffixes = new Set(["album", "ep", "single"]);
  const out = [...words];
  while (out.length > 1 && suffixes.has(out[out.length - 1])) out.pop();
  return out;
}

function stripFeaturedTitleWords(words: string[]): string[] {
  const idx = words.findIndex((word) => word === "feat" || word === "featuring" || word === "ft");
  return idx > 0 ? words.slice(0, idx) : words;
}

function releaseTitleWordVariants(title: string): string[][] {
  const out: string[][] = [];
  for (const variant of releaseTitleVariants(title)) {
    const words = normWords(variant);
    if (!words.length) continue;
    out.push(words);
    const withoutFeature = stripFeaturedTitleWords(words);
    if (withoutFeature.length !== words.length) out.push(withoutFeature);
    const withoutSuffix = stripAppleTitleSuffixWords(words);
    if (withoutSuffix.length !== words.length) out.push(withoutSuffix);
    const withoutFeatureSuffix = stripAppleTitleSuffixWords(stripFeaturedTitleWords(words));
    if (withoutFeatureSuffix.length) out.push(withoutFeatureSuffix);
  }
  const seen = new Set<string>();
  return out.filter((words) => {
    const key = words.join("");
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function releaseTitleVariants(title: string): string[] {
  const variants = [title.trim()].filter(Boolean);
  for (const part of title.split(/\s+[-–—]\s+/)) {
    const trimmed = part.trim();
    const words = normWords(trimmed);
    const hasCatalogShape = /[a-z]/i.test(trimmed) && /\d/.test(trimmed);
    if (trimmed && (words.length >= 2 || hasCatalogShape)) variants.push(trimmed);
  }
  for (const part of title.split(/\s*\/\s*/)) {
    const trimmed = part.trim();
    const words = normWords(trimmed);
    if (trimmed && words.length >= 1) variants.push(trimmed);
  }
  for (const variant of [...variants]) {
    const stripped = stripAppleTitleSuffixWords(normWords(variant)).join(" ");
    if (stripped && stripped !== normWords(variant).join(" ")) variants.push(stripped);
  }
  return Array.from(new Set(variants));
}

function releaseTitleKeys(title: string): string[] {
  return releaseTitleWordVariants(title)
    .map((words) => words.join(""))
    .filter((key) => key && !isGenericReleaseTypeKey(key));
}

function titleHasCatalogShape(title: string): boolean {
  const words = normWords(title);
  return words.length <= 2 && /[a-z]/i.test(title) && /\d/.test(title);
}

function isGenericReleaseTypeKey(key: string): boolean {
  return key === "album" || key === "ep" || key === "single";
}

function preferredReleaseTitleKey(title: string): string {
  const variants = releaseTitleVariants(title)
    .map((variant) => ({
      raw: variant,
      key: stripAppleTitleSuffixWords(normWords(variant)).join(""),
    }))
    .filter((v) => v.key && !isGenericReleaseTypeKey(v.key));
  const preferred = variants
    .filter((v) => !titleHasCatalogShape(v.raw))
    .sort((a, b) => a.key.length - b.key.length)[0];
  return preferred?.key || variants[0]?.key || norm(title);
}

function appleTitleMatches(queryTitle: string, appleTitle: string): boolean {
  const appleKeys = new Set(releaseTitleKeys(appleTitle));
  return releaseTitleKeys(queryTitle).some((key) => appleKeys.has(key));
}

function titleMatchesLoose(queryTitle: string, candidateTitle: string): boolean {
  const candidateKeys = new Set(releaseTitleKeys(candidateTitle));
  return releaseTitleKeys(queryTitle).some((key) => candidateKeys.has(key));
}

function formatMs(ms: number): string {
  const sec = Math.round(ms / 1000);
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
}

function appleAttrs(album: ApiRecord): ApiRecord {
  return rec(album.attributes);
}

function artistCreditKey(name: string): string {
  return name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

function artistCreditMatches(artistName: string, credit: string): boolean {
  const key = artistCreditKey(artistName);
  return key !== "" && key === artistCreditKey(credit);
}

function appleAlbumArtists(album: ApiRecord): ApiRecord[] {
  return arr(rec(rec(album.relationships).artists).data);
}

function appleAlbumArtistIds(album: ApiRecord): string[] {
  return appleAlbumArtists(album).map(a => str(a.id)).filter(Boolean);
}

function artistMatchesFeatureCredit(artistName: string, credit: string): boolean {
  // Only split explicit feature credits, not literal group names such as Earth, Wind & Fire.
  const feature = credit.trim().match(/^(.+?)\s+(?:\(\s*)?(?:feat\.?|featuring|ft\.?)\s+(.+?)\)?$/i);
  return Boolean(feature && feature.slice(1).some(name => artistCreditMatches(artistName, name)));
}

function appleArtistCreditScore(album: ApiRecord, artistName: string): number {
  const credit = str(appleAttrs(album).artistName);
  if (artistCreditMatches(artistName, credit)) return 3;
  if (appleAlbumArtists(album).some(a => artistCreditMatches(artistName, str(rec(a.attributes).name)))) return 2;
  return artistMatchesFeatureCredit(artistName, credit) ? 2 : 0;
}

function appleArtworkUrl(attrs: ApiRecord, size = "600"): string | null {
  const url = str(rec(attrs.artwork).url);
  return url ? url.replace("{w}", size).replace("{h}", size) : null;
}

function appleReleaseType(attrs: ApiRecord): string {
  if (bool(attrs.isSingle)) return "Single";
  const name = str(attrs.name).toLowerCase();
  if (name.includes(" ep") || name.endsWith("ep")) return "EP";
  return "Album";
}

function mapAppleAlbum(a: ApiRecord, artistName: string, sf: string): ReleaseResult {
  const attrs = appleAttrs(a);
  const catalogId = str(a.id);
  const genreNames = attrs.genreNames;
  const genre = Array.isArray(genreNames) ? str(genreNames[0]) || null : null;
  return {
    artistName,
    title: str(attrs.name, "Unknown"),
    releaseDate: str(attrs.releaseDate).slice(0, 10),
    releaseType: appleReleaseType(attrs),
    source: "apple_music",
    coverUrl: appleArtworkUrl(attrs),
    label: str(attrs.recordLabel) || null,
    genre,
    deepLinks: { apple_music: str(attrs.url) || `https://music.apple.com/${sf}/album/${catalogId}` },
    amEmbedUrl: catalogId ? `https://embed.music.apple.com/${sf}/album/${catalogId}` : null,
    tracks: [],
  };
}

export { getAppleDevToken };

// ── Apple Music — releases by artist ID ─────────────────────

async function fetchAppleAlbumsByArtistId(artistId: string, artistName: string, monthsBack = DEFAULT_MONTHS_BACK): Promise<ReleaseResult[]> {
  const token = await getAppleDevToken();
  if (!token) return [];

  const cutoff = cutoffDate(monthsBack);
  const storefronts = appleStorefronts();

  for (const sf of storefronts) {
    try {
      const res = await fetch(
        `${APPLE_API}/v1/catalog/${sf}/artists/${encodeURIComponent(artistId)}/albums?include%5Balbums%5D=artists&limit=25`,
        { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) }
      );
      if (!res.ok) continue;
      const data = await res.json() as ApiRecord;
      const albums = arr(data.data);

      const results: ReleaseResult[] = albums
        .filter((a) => {
          const attrs = appleAttrs(a);
          if (bool(attrs.isCompilation)) return false;
          const ids = appleAlbumArtistIds(a);
          // The artist-scoped endpoint supports a name fallback only when no IDs are supplied.
          if (ids.length ? !ids.includes(artistId) : !appleArtistCreditScore(a, artistName)) return false;
          const rd = str(attrs.releaseDate) ? new Date(str(attrs.releaseDate)) : null;
          return rd && rd >= cutoff && rd <= todayDate();
        })
        .map((a) => mapAppleAlbum(a, artistName, sf));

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
  const storefronts = appleStorefronts();

  for (const sf of storefronts) {
    try {
      const res = await fetch(
        `${APPLE_API}/v1/catalog/${sf}/search?term=${encodeURIComponent(artistName)}&types=albums&include%5Balbums%5D=artists&limit=10`,
        { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) }
      );
      if (!res.ok) continue;
      const data = await res.json() as ApiRecord;
      const albumList = arr(rec(rec(data.results).albums).data);

      const results: ReleaseResult[] = albumList
        .filter((a) => {
          const attrs = appleAttrs(a);
          if (!appleArtistCreditScore(a, artistName)) return false;
          if (!str(attrs.releaseDate)) return false;
          const rd = new Date(str(attrs.releaseDate));
          return rd >= cutoff && rd <= todayDate();
        })
        .map((a) => mapAppleAlbum(a, artistName, sf));

      if (results.length > 0) return results;
    } catch { continue; }
  }
  return [];
}

export async function findAppleReleaseMatch(
  artistName: string,
  title: string,
  opts: {
    appleArtistId?: string | null;
    requireArtistCredit?: boolean;
    labelName?: string | null;
    releaseDate?: string | null;
  } = {}
): Promise<ReleaseResult | null> {
  const token = await getAppleDevToken();
  if (!token || !title.trim()) {
    recordSingleLookup(null);
    return null;
  }

  const labelNorm = norm(opts.labelName || "");
  const date = (opts.releaseDate || "").slice(0, 10);
  const storefronts = appleStorefronts();
  const titleVariants = releaseTitleVariants(title);
  const queries = titleVariants.flatMap((titleVariant) => [
    `${artistName} ${titleVariant}`.trim(),
    opts.labelName ? `${titleVariant} ${opts.labelName}`.trim() : "",
    titleVariant.trim(),
  ]).filter(Boolean);
  const dedupedQueries = Array.from(new Set(queries));
  const seen = new Set<string>();
  const candidates: Array<{ score: number; result: ReleaseResult }> = [];

  for (const sf of storefronts) {
    for (const query of dedupedQueries) {
      try {
        const res = await fetch(
          `${APPLE_API}/v1/catalog/${sf}/search?term=${encodeURIComponent(query)}&types=albums&include%5Balbums%5D=artists&limit=15`,
          { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) }
        );
        if (!res.ok) continue;
        const data = await res.json() as ApiRecord;
        const albumList = arr(rec(rec(data.results).albums).data);
        for (const a of albumList) {
          const attrs = appleAttrs(a);
          const catalogId = str(a.id);
          if (!catalogId || seen.has(catalogId)) continue;
          if (!appleTitleMatches(title, str(attrs.name))) continue;
          const creditScore = appleArtistCreditScore(a, artistName);
          if (opts.requireArtistCredit && !creditScore) continue;
          let score = opts.appleArtistId ? (appleAlbumArtistIds(a).includes(opts.appleArtistId) ? 3 : 0) : creditScore;
          if (!score) continue;
          seen.add(catalogId);

          const appleArtist = str(attrs.artistName);
          const appleLabel = str(attrs.recordLabel);
          const appleDate = str(attrs.releaseDate).slice(0, 10);

          if (labelNorm && norm(appleLabel) === labelNorm) score += 2;
          else if (opts.labelName && nameMatchesLoose(opts.labelName, appleLabel)) score += 1;
          else if (labelNorm && appleLabel) score -= 2;
          if (date && appleDate === date) score += 2;
          else if (date && appleDate) score -= 2;

          const result = mapAppleAlbum(a, appleArtist || artistName, sf);
          candidates.push({ score, result });
        }
      } catch { continue; }
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0];
  const result = best && best.score >= (candidates.length === 1 ? 1 : 2) ? best.result : null;
  recordSingleLookup(result);
  return result;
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
    const data = await res.json() as ApiRecord;
    const images = arr(data.images);
    const primary = images.find((i) => str(i.type) === "primary") || images[0];
    return primary ? str(primary.uri) || null : null;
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
      { headers, signal: AbortSignal.timeout(8000) }
    );
    if (!res.ok) return [];
    const data = await res.json() as ApiRecord;

    return arr(data.releases)
      .filter((r) => {
        const role = str(r.role).toLowerCase();
        if (role && role !== "main") return false;
        const normDate = normalizeDate(str(r.released) || undefined, typeof r.year === "number" ? r.year : undefined);
        if (!normDate) return false;
        const rd = new Date(normDate);
        return !isNaN(rd.getTime()) && rd >= cutoff && rd <= todayDate();
      })
      .slice(0, 15)
      .map((r) => {
        const format0 = Array.isArray(r.format) ? str((r.format as unknown[])[0]) : "";
        const labels = r.label;
        const label = Array.isArray(labels) ? str(labels[0]) || null : str(labels) || null;
        const genres = r.genre;
        const genre = Array.isArray(genres) ? str(genres[0]) || null : null;
        return {
          artistName,
          title: str(r.title, "Unknown"),
          releaseDate: normalizeDate(str(r.released) || undefined, typeof r.year === "number" ? r.year : undefined),
          releaseType: format0.includes("EP") ? "EP" : format0.includes("Single") ? "Single" : "Album",
          source: "discogs",
          coverUrl: str(r.thumb) || str(r.cover_image) || null,
          label,
          genre,
          deepLinks: { discogs: `https://www.discogs.com/release/${str(r.id)}` },
          amEmbedUrl: null,
          tracks: [],
        };
      });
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
      { headers: searchHeaders, signal: AbortSignal.timeout(8000) }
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

function bandcampUrlFromResult(r: ApiRecord): string {
  const rawPath = str(r.item_url_path).split("?")[0];
  if (rawPath.startsWith("http")) return rawPath;
  const rootRaw = str(r.item_url_root).replace(/^https?:\/\//, "").replace(/\/$/, "");
  const hostname = rootRaw.includes(".") ? rootRaw : `${rootRaw}.bandcamp.com`;
  return `https://${hostname}${rawPath}`;
}

function bandcampResultRootHost(r: ApiRecord): string {
  const raw = str(r.item_url_root) || bandcampUrlFromResult(r);
  try {
    return new URL(raw).hostname.split(".")[0];
  } catch {
    return raw.replace(/^https?:\/\//, "").split(/[/.]/)[0];
  }
}

function labelMatchesBandcampRoot(labelName: string, rootHost: string): boolean {
  const labelWords = normWords(labelName);
  const hostNorm = norm(rootHost);
  if (!labelWords.length || !hostNorm) return false;
  return labelWords.every((word) => hostNorm.includes(word));
}

function slugifyTitle(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

/**
 * Resolve the canonical Bandcamp URL for a discography item via the mobile
 * tralbum_details API. Label discographies often contain releases that live on
 * the *artist's* own Bandcamp page (a different band_id), so the URL cannot be
 * built from the label subdomain + title slug — that yields a 404 link. The
 * item's own `band_id` is required here, not the label's.
 */
async function resolveBandcampItemUrl(
  bandId: number,
  itemType: "album" | "track",
  itemId: number
): Promise<string | null> {
  try {
    const tralbumType = itemType === "track" ? "t" : "a";
    const res = await fetch(
      `https://bandcamp.com/api/mobile/24/tralbum_details?band_id=${bandId}&tralbum_type=${tralbumType}&tralbum_id=${itemId}`,
      { headers: { "User-Agent": UA }, redirect: "error", signal: AbortSignal.timeout(8000) }
    );
    if (!res.ok) return null;
    const data = await res.json() as ApiRecord;
    const url = str(data.bandcamp_url).split("?")[0];
    return url.startsWith("http") ? url : null;
  } catch {
    return null;
  }
}

/** Run async tasks with bounded concurrency, preserving input order. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  async function worker(): Promise<void> {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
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
    const data = await res.json() as { auto?: { results?: ApiRecord[] } };
    return (data.auto?.results ?? [])
      .filter((r) => str(r.type) === "b" && str(r.name) && (r.item_url_root || r.item_url_path))
      .filter((r) => bandcampNameMatches(artistName, str(r.name)))
      .slice(0, 5)
      .map((r) => ({
        id: r.id ? String(r.id) : null,
        name: str(r.name),
        url: str(r.item_url_root).replace(/\/$/, "") || "",
        imageUrl: r.img ? str(r.img) : null,
      }));
  } catch {
    return [];
  }
}

type BandcampIdentity = {
  id: string | null;
  name: string;
  url: string;
  imageUrl: string | null;
};

function bandcampImageUrl(id: unknown, size = "3"): string | null {
  const clean = String(id || "").replace(/\D/g, "");
  return clean ? `https://f4.bcbits.com/img/${clean}_${size}.jpg` : null;
}

function bandcampArtworkFromDetails(detail: ApiRecord): string | null {
  return bandcampImageUrl(detail.bio_image_id)
    || bandcampImageUrl(detail.band_art_id)
    || bandcampImageUrl(detail.header_image_id);
}

/** Search Bandcamp for label pages. Labels often append "Records"/"Recordings"; artist matching must not. */
export async function searchBandcampLabels(
  labelName: string
): Promise<BandcampIdentity[]> {
  try {
    const res = await fetch(
      "https://bandcamp.com/api/bcsearch_public_api/1/autocomplete_elastic",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "User-Agent": UA },
        body: JSON.stringify({ search_text: labelName, search_filter: "b", full_page: false, fan_id: null }),
        signal: AbortSignal.timeout(8000),
      }
    );
    if (!res.ok) return [];
    const data = await res.json() as { auto?: { results?: ApiRecord[] } };
    return (data.auto?.results ?? [])
      .filter((r) => str(r.type) === "b" && str(r.name) && (r.item_url_root || r.item_url_path))
      .map((r) => {
        const url = str(r.item_url_root).replace(/\/$/, "");
        return {
          id: r.id ? String(r.id) : null,
          name: str(r.name),
          url,
          imageUrl: r.img ? str(r.img) : null,
          score: bandcampLabelCandidateScore(labelName, str(r.name), url),
        };
      })
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 5)
      .map(({ score: _score, ...r }) => r);
  } catch {
    return [];
  }
}

/** Resolve the canonical Bandcamp label page and label-owned artwork. */
export async function resolveBandcampLabelIdentity(labelName: string): Promise<BandcampIdentity | null> {
  const [best] = await searchBandcampLabels(labelName);
  if (!best?.id) return best || null;
  try {
    const detailRes = await fetch(
      `https://bandcamp.com/api/mobile/24/band_details?band_id=${best.id}`,
      { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(10000) }
    );
    if (!detailRes.ok) return best;
    const detail = await detailRes.json() as ApiRecord;
    return {
      id: best.id,
      name: str(detail.name) || best.name,
      url: str(detail.bandcamp_url).replace(/\/$/, "") || best.url,
      imageUrl: bandcampArtworkFromDetails(detail) || best.imageUrl,
    };
  } catch {
    return best;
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

    const data = await res.json() as { results?: ApiRecord[] };
    return (data.results ?? [])
      .filter((r) => r.id && r.title)
      .slice(0, 5)
      .map((r) => ({
        id: String(r.id),
        name: str(r.title),
        url: `https://www.discogs.com/label/${r.id}`,
        imageUrl: str(r.cover_image) || str(r.thumb) || null,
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
  artistName: string,
  artistHost?: string | null
): Promise<{ bandRootUrl: string; bandName: string; items: ApiRecord[] } | null> {
  try {
    const searchRes = await fetch(
      "https://bandcamp.com/api/bcsearch_public_api/1/autocomplete_elastic",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "User-Agent": UA },
        body: JSON.stringify({ search_text: artistName, search_filter: "b", full_page: false, fan_id: null }),
        redirect: "error",
        signal: AbortSignal.timeout(8000),
      }
    );
    if (!searchRes.ok) return null;
    const searchData = await searchRes.json() as { auto?: { results?: ApiRecord[] } };

    const band = (searchData.auto?.results ?? []).find((r) => {
      if (str(r.type) !== "b") return false;
      if (artistHost) {
        try {
          return new URL(str(r.item_url_root)).origin === `https://${artistHost}`;
        } catch { return false; }
      }
      return bandcampNameMatches(artistName, str(r.name));
    });
    const bandId = Number(band?.id);
    if (!band || !Number.isSafeInteger(bandId) || bandId < 1) return null;

    const bandRootUrl = str(band.item_url_root).replace(/\/$/, "");

    const detailRes = await fetch(
      `https://bandcamp.com/api/mobile/24/band_details?band_id=${bandId}`,
      { headers: { "User-Agent": UA }, redirect: "error", signal: AbortSignal.timeout(10000) }
    );
    if (!detailRes.ok) return null;
    const detail = await detailRes.json() as { discography?: ApiRecord[] };
    return { bandRootUrl, bandName: str(band.name), items: detail.discography ?? [] };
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
  const finish = (result: { url: string; albumId: string } | null) => {
    recordSingleLookup(result);
    return result;
  };
  const titleKeys = releaseTitleKeys(title);
  const titleNorm = titleKeys[0] || norm(title);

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
      const data = await res.json() as { auto?: { results?: ApiRecord[] } };
      const candidates = (data.auto?.results ?? []).filter((r: ApiRecord) =>
        r.type === "a" && r.id && r.item_url_path && r.item_url_root
      );
      const minScore = q.text === artistName ? 2 : 0;
      const scored = candidates.map((r) => {
        const bandNorm = norm(str(r.band_name));
        const nameKeys = releaseTitleKeys(str(r.name));
        const artistOk = !bandNorm || bandcampNameMatches(artistName, str(r.band_name));
        let score = -1;
        if (nameKeys.some((key) => titleKeys.includes(key))) score = 3;
        else if (nameKeys.some((key) => key.includes(titleNorm))) score = 2;
        else if (nameKeys.some((key) => titleNorm.includes(key))) score = 1;
        else {
          const tw = normWords(title);
          const nw = normWords(str(r.name));
          if (tw.filter(w => nw.includes(w)).length >= Math.min(2, tw.length)) score = 1;
        }
        if (!artistOk) score = -1;
        return { r, score };
      }).filter((x: { r: ApiRecord; score: number }) => x.score >= minScore).sort((a: { score: number }, b: { score: number }) => b.score - a.score);

      const best = scored[0]?.r;
      if (best) return finish({ url: bandcampUrlFromResult(best), albumId: String(best.id) });
    } catch {
      continue;
    }
  }

  // ── Strategy 2: band page → discography (mobile API fallback) ─
  try {
    const disc = await fetchBandcampBandDiscography(artistName);
    if (disc) {
      const match = disc.items.find((item) => {
        const credit = str(item.artist_name);
        return item.item_id && item.title && titleMatchesLoose(title, str(item.title))
          && (!credit || artistCreditMatches(artistName, credit) || bandcampNameMatches(artistName, credit)
            || artistMatchesFeatureCredit(artistName, credit));
      });
      if (match) {
        const itemType = str(match.item_type) === "track" ? "track" : "album";
        const itemBandId = Number(match.band_id) || 0;
        const resolvedUrl = itemBandId
          ? await resolveBandcampItemUrl(itemBandId, itemType, Number(match.item_id))
          : null;
        const slug = slugifyTitle(str(match.title));
        const url = resolvedUrl ?? (disc.bandRootUrl ? `${disc.bandRootUrl}/${itemType}/${slug}` : disc.bandRootUrl);
        return finish({ url, albumId: String(match.item_id) });
      }
    }
  } catch { /* non-fatal */ }

  return finish(null);
}

/**
 * Get all recent releases for an artist from Bandcamp.
 * Uses the band → discography mobile API (same as label sync) so results
 * always carry a release_date and album ID — they won't be dropped by
 * withinWindow and will merge correctly with Apple Music / Discogs results.
 */
export async function searchBandcampReleases(artistName: string, monthsBack = DEFAULT_MONTHS_BACK, artistHost?: string | null): Promise<ReleaseResult[]> {
  const cutoff = cutoffDate(monthsBack);
  try {
    const disc = await fetchBandcampBandDiscography(artistName, artistHost);
    if (!disc) return [];

    return disc.items
      .filter((item: ApiRecord) => {
        if (!item.title || !item.item_id) return false;
        if (!item.release_date) return false;
        const d = new Date(str(item.release_date));
        return !isNaN(d.getTime()) && d >= cutoff && d <= todayDate();
      })
      .map((item) => {
        const releaseDate = new Date(str(item.release_date)).toISOString().slice(0, 10);
        const coverUrl = item.art_id ? `https://f4.bcbits.com/img/a${item.art_id}_16.jpg` : null;
        const slug = slugifyTitle(str(item.title));
        const albumUrl = disc.bandRootUrl ? `${disc.bandRootUrl}/album/${slug}` : "";
        return {
          artistName: str(item.artist_name) || artistName,
          title: str(item.title),
          releaseDate,
          releaseType: str(item.item_type) === "track" ? "Single" : "Album",
          source: "bandcamp",
          coverUrl,
          label: (!artistHost && disc.bandName && norm(disc.bandName) !== norm(artistName)) ? disc.bandName : null,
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
    const data = await searchRes.json() as { auto?: { results?: ApiRecord[] } };
    const candidates = (data.auto?.results ?? []).filter((r) =>
      str(r.type) === "a" && r.id && r.item_url_root && r.item_url_path
    );

    // Prefer URL match, then slug match in path, then subdomain match
    const normTarget = bandcampUrl.toLowerCase().replace(/\/$/, "");
    let match = candidates.find((r) => {
      const cUrl = `${str(r.item_url_root)}${str(r.item_url_path)}`.toLowerCase().replace(/\/$/, "");
      return cUrl === normTarget;
    });
    if (!match && albumSlug) {
      match = candidates.find((r) =>
        str(r.item_url_path).toLowerCase().includes(albumSlug.toLowerCase())
      );
    }
    if (!match && subdomain) {
      match = candidates.find((r) =>
        str(r.item_url_root).toLowerCase().includes(subdomain.toLowerCase())
      );
    }

    if (match) {
      const albumId = String(match.id);
      const artistName: string | null = str(match.band_name) || null;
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
      const data = await res.json() as { results?: ApiRecord[] };
      const entries = data.results ?? [];

      const tracks = entries
        .filter((r: ApiRecord) => r.wrapperType === "track" || r.kind === "song")
        .sort((a, b) => Number(a.trackNumber ?? 0) - Number(b.trackNumber ?? 0))
        .map((t, i) => ({
          n: Number(t.trackNumber ?? i + 1),
          name: str(t.trackName),
          dur: t.trackTimeMillis ? formatMs(Number(t.trackTimeMillis)) : undefined,
          previewUrl: str(t.previewUrl) || undefined,
        }))
        .filter((t) => t.name.length > 0);

      // Prefer storefronts that have preview URLs
      if (tracks.length > 0 && tracks.some((t) => t.previewUrl)) return tracks;
      if (tracks.length > 0) {
        // Continue looking for previews but save this as fallback
        const fallback = tracks;
        for (const cc2 of countries.filter(c => c !== cc)) {
          const res2 = await fetch(
            `https://itunes.apple.com/lookup?id=${encodeURIComponent(albumId)}&entity=song&limit=200&country=${cc2}`,
            { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(8000) }
          );
          if (!res2.ok) continue;
          const data2 = await res2.json() as { results?: ApiRecord[] };
          const tracks2 = (data2.results ?? [])
            .filter((r: ApiRecord) => r.wrapperType === "track" || r.kind === "song")
            .map((t, i) => ({
              n: Number(t.trackNumber ?? i + 1),
              name: str(t.trackName),
              dur: t.trackTimeMillis ? formatMs(Number(t.trackTimeMillis)) : undefined,
              previewUrl: str(t.previewUrl) || undefined,
            }))
            .filter((t) => t.name.length > 0);
          if (tracks2.some((t) => t.previewUrl)) return tracks2;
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

export function bandcampLabelRootHost(value: string): string | null {
  if (value !== value.trim()) return null;
  const host = /^https:\/\/([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.bandcamp\.com)\/?$/i.exec(value)?.[1]?.toLowerCase();
  return host && host !== "www.bandcamp.com" ? host : null;
}

function verifiedBandcampReleaseUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return !url.username && !url.password && !!bandcampLabelRootHost(url.origin)
      && /^\/(?:album|track)\/[^/]+\/?$/.test(url.pathname);
  } catch { return false; }
}

interface BandcampLabelScanOptions {
  allTime?: boolean;
  bandcampHost?: string | null; // undefined: name match; null: explicitly cleared
}

async function fetchBandcampLabelReleaseRows(
  labelName: string,
  monthsBack = DEFAULT_MONTHS_BACK,
  opts: BandcampLabelScanOptions = {}
): Promise<ReleaseResult[]> {
  const cutoff = opts.allTime ? null : cutoffDate(monthsBack);
  try {
    const manual = opts.bandcampHost !== undefined;
    let discography: ApiRecord[];
    let bandId: number | undefined;
    let labelUrl = "";
    if (manual) {
      const host = bandcampLabelRootHost(`https://${opts.bandcampHost}`);
      if (!host) return [];
      // Only the fixed Bandcamp API is contacted. The host is an exact filter,
      // and the hostname's slug is a better search seed than the library name.
      const disc = await fetchBandcampBandDiscography(host.split(".")[0], host);
      if (!disc) return [];
      discography = disc.items;
    } else {
      // Generic names must still prefer the label over unrelated artists.
      const labelResult = await resolveBandcampLabelIdentity(labelName);
      if (!labelResult?.id) return [];
      bandId = Number(labelResult.id);
      labelUrl = labelResult.url;
      const detailRes = await fetch(
        `https://bandcamp.com/api/mobile/24/band_details?band_id=${bandId}`,
        { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(12000) }
      );
      if (!detailRes.ok) return [];
      const detail = await detailRes.json() as { discography?: ApiRecord[] };
      discography = detail.discography ?? [];
    }

    // Keep only items that fall within the sync window before doing the
    // per-item URL resolution (one extra API call each), so allTime syncs
    // don't fan out to hundreds of requests.
    const inWindow = discography.filter((item) => {
      if (!item.title) return false;
      const releaseDate = item.release_date
        ? new Date(str(item.release_date)).toISOString().slice(0, 10)
        : "";
      if (!releaseDate) return !cutoff;
      const d = new Date(releaseDate);
      if (d > todayDate()) return false;
      return !(cutoff && d < cutoff);
    });

    const releases = await mapLimit(inWindow, 6, async (item) => {
      const releaseDate = item.release_date
        ? new Date(str(item.release_date)).toISOString().slice(0, 10)
        : "";
      const coverUrl = item.art_id
        ? `https://f4.bcbits.com/img/a${item.art_id}_16.jpg`
        : null;
      const itemType = str(item.item_type) === "track" ? "track" : "album";
      const itemId = Number(item.item_id);
      // The release's own band_id — NOT the label's — is needed to resolve the
      // canonical URL, since many label releases live on the artist's page.
      const itemBandId = Number(item.band_id) || bandId;
      const resolvedUrl = itemBandId && itemId
        ? await resolveBandcampItemUrl(itemBandId, itemType, itemId)
        : null;
      // A manual selection may include releases on artists' own Bandcamp pages.
      // Keep only provider-confirmed URLs; never invent their host or slug.
      const itemUrl = manual
        ? (resolvedUrl && verifiedBandcampReleaseUrl(resolvedUrl) ? resolvedUrl : null)
        : resolvedUrl ?? (labelUrl ? `${labelUrl.replace(/\/$/, "")}/${itemType}/${slugifyTitle(str(item.title))}` : labelUrl);
      const deepLinks: Record<string, string> = {
        ...(itemUrl ? { bandcamp: itemUrl } : {}),
        bc_album_id: String(item.item_id ?? ""),
      };
      return {
        artistName: str(item.artist_name) || labelName,
        title: str(item.title),
        releaseDate,
        releaseType: itemType === "track" ? "Single" : "Album",
        source: "bandcamp",
        coverUrl, label: labelName, genre: null,
        deepLinks, tracks: [], amEmbedUrl: null,
      } as ReleaseResult;
    });
    return releases.sort((a, b) => {
      const ad = a.releaseDate || "";
      const bd = b.releaseDate || "";
      return ad < bd ? 1 : ad > bd ? -1 : 0;
    });
  } catch {
    return [];
  }
}

export async function searchBandcampLabelReleases(
  labelName: string,
  monthsBack = DEFAULT_MONTHS_BACK,
  opts: BandcampLabelScanOptions = {}
): Promise<ReleaseResult[]> {
  const results = await fetchBandcampLabelReleaseRows(labelName, monthsBack, opts);
  recordReleaseLookup(results);
  return results;
}

async function fetchBandcampLabelReleaseRowsWithRetry(
  labelName: string,
  monthsBack = DEFAULT_MONTHS_BACK,
  opts: { allTime?: boolean } = {}
): Promise<ReleaseResult[]> {
  const waits = [0, 750, 1500];
  for (const wait of waits) {
    if (wait > 0) await delay(wait);
    const rows = await fetchBandcampLabelReleaseRows(labelName, monthsBack, opts);
    if (rows.length > 0) return rows;
  }
  return [];
}

function artistAppearsOnLabelRelease(artistName: string, row: ReleaseResult): boolean {
  if (bandcampNameMatches(artistName, row.artistName)) return true;
  if (nameMatchesLoose(artistName, row.artistName)) return true;

  const artistWords = normWords(artistName);
  const titleWords = normWords(row.title);
  if (!artistWords.length || !titleWords.length) return false;
  return artistWords.every((word) => titleWords.includes(word));
}

async function findBandcampReleaseOnLabelInternal(
  artistName: string,
  title: string,
  labelName: string,
  opts: {
    releaseDate?: string | null;
    monthsBack?: number;
    allTime?: boolean;
    rows?: ReleaseResult[];
  } = {}
): Promise<{ url: string; albumId: string } | null> {
  if (!artistName.trim() || !title.trim() || !labelName.trim()) return null;

  const releaseDate = (opts.releaseDate || "").slice(0, 10);
  const rows = opts.rows ?? await fetchBandcampLabelReleaseRowsWithRetry(labelName, opts.monthsBack || DEFAULT_MONTHS_BACK, {
    allTime: opts.allTime,
  });
  const candidates = rows
    .filter((row) => {
      if (!row.deepLinks.bandcamp || !row.deepLinks.bc_album_id) return false;
      if (!titleMatchesLoose(title, row.title)) return false;
      if (!artistAppearsOnLabelRelease(artistName, row)) return false;
      if (releaseDate && row.releaseDate && row.releaseDate !== releaseDate) return false;
      return true;
    })
    .map((row) => {
      let score = 0;
      if (bandcampNameMatches(artistName, row.artistName)) score += 3;
      else if (nameMatchesLoose(artistName, row.artistName)) score += 2;
      if (releaseTitleKeys(title).some((key) => releaseTitleKeys(row.title).includes(key))) score += 3;
      else score += 1;
      if (releaseDate && row.releaseDate === releaseDate) score += 2;
      return { row, score };
    })
    .sort((a, b) => b.score - a.score);

  const best = candidates[0]?.row;
  return best ? { url: best.deepLinks.bandcamp, albumId: best.deepLinks.bc_album_id } : null;
}

async function findBandcampReleaseOnLabelAutocomplete(
  artistName: string,
  title: string,
  labelName: string
): Promise<{ url: string; albumId: string } | null> {
  const queries = [
    `${artistName} ${title} ${labelName}`.trim(),
    `${title} ${labelName}`.trim(),
  ];

  for (const query of queries) {
    try {
      const res = await fetch(
        "https://bandcamp.com/api/bcsearch_public_api/1/autocomplete_elastic",
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "User-Agent": UA },
          body: JSON.stringify({ search_text: query, search_filter: "a", full_page: false, fan_id: null }),
          signal: AbortSignal.timeout(6000),
        }
      );
      if (!res.ok) continue;
      const data = await res.json() as { auto?: { results?: ApiRecord[] } };
      const match = (data.auto?.results ?? []).find((r) => {
        if (str(r.type) !== "a" || !r.id || !r.item_url_path || !r.item_url_root) return false;
        if (!labelMatchesBandcampRoot(labelName, bandcampResultRootHost(r))) return false;
        if (!titleMatchesLoose(title, str(r.name))) return false;
        return bandcampNameMatches(artistName, str(r.band_name))
          || nameMatchesLoose(artistName, str(r.band_name));
      });
      if (match) return { url: bandcampUrlFromResult(match), albumId: String(match.id) };
    } catch {
      continue;
    }
  }

  return null;
}

export async function findBandcampReleaseOnLabel(
  artistName: string,
  title: string,
  labelName: string,
  opts: { releaseDate?: string | null; monthsBack?: number; allTime?: boolean } = {}
): Promise<{ url: string; albumId: string } | null> {
  let result = await findBandcampReleaseOnLabelAutocomplete(artistName, title, labelName);
  if (!result) {
    result = await findBandcampReleaseOnLabelInternal(artistName, title, labelName, opts);
  }
  recordSingleLookup(result);
  return result;
}

// ── Resolve canonical Bandcamp URL from album ID alone ────────

/**
 * Given a known bc_album_id, search the Bandcamp autocomplete API for the
 * release by name and find the result whose id matches — yielding the correct
 * subdomain URL even for releases that live on the artist's own page rather
 * than the label's. No band_id required.
 */
export async function resolveBandcampUrlFromAlbumId(
  albumId: string,
  artistName: string,
  title: string
): Promise<string | null> {
  const queries = [
    `${artistName} ${title}`.trim(),
    title,
    artistName,
  ].filter(Boolean);

  for (const q of queries) {
    try {
      const res = await fetch(
        "https://bandcamp.com/api/bcsearch_public_api/1/autocomplete_elastic",
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "User-Agent": UA },
          body: JSON.stringify({ search_text: q, search_filter: "a", full_page: false, fan_id: null }),
          signal: AbortSignal.timeout(6000),
        }
      );
      if (!res.ok) continue;
      const data = await res.json() as { auto?: { results?: ApiRecord[] } };
      const match = (data.auto?.results ?? []).find(
        (r) => str(r.type) === "a" && String(r.id) === String(albumId)
      );
      if (match) return bandcampUrlFromResult(match);
    } catch {
      continue;
    }
  }
  return null;
}

// ── Main: search all sources ─────────────────────────────────

export interface SearchOptions {
  appleArtistId?: string | null;
  discogsArtistId?: number | null;
  bandcampArtistHost?: string | null;
  monthsBack?: number;
}

/** Keep only releases with a real ISO date that falls within the sync window. */
export function withinWindow(r: ReleaseResult, cutoffStr: string): boolean {
  const d = r.releaseDate;
  if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  return d >= cutoffStr && d <= new Date().toISOString().slice(0, 10);
}

function isYearFallbackDate(date: string | undefined | null): boolean {
  return Boolean(date && /^\d{4}-01-01$/.test(date));
}

function mergeReleaseDate(current: string | undefined | null, incoming: string | undefined | null): string {
  const existing = current || "";
  const next = incoming || "";
  if (!existing) return next;
  if (!next || existing === next) return existing;
  if (existing.slice(0, 4) === next.slice(0, 4) && isYearFallbackDate(existing) && !isYearFallbackDate(next)) {
    return next;
  }
  return existing;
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
    searchBandcampReleases(artistName, monthsBack, opts.bandcampArtistHost).catch(() => [] as ReleaseResult[]),
  ]);

  // Enrich before caching/deduping so catalog hits keep Bandcamp player links.
  await mapLimit([...apple, ...discogs], 4, async (r) => {
    if (r.deepLinks.bandcamp) return;
    const found = await findBandcampRelease(r.artistName || artistName, r.title).catch(() => null);
    if (found) {
      r.deepLinks.bandcamp = found.url;
      r.deepLinks.bc_album_id = found.albumId;
      if (r.source !== "bandcamp") r.source = "bandcamp";
    }
  });

  const labelRowsCache = new Map<string, Promise<ReleaseResult[]>>();
  await mapLimit([...apple, ...discogs].filter((r) => !r.deepLinks.bandcamp && r.label), 2, async (r) => {
    if (!r.label) return;
    let found = await findBandcampReleaseOnLabelAutocomplete(r.artistName || artistName, r.title, r.label).catch(() => null);
    if (found) {
      r.deepLinks.bandcamp = found.url;
      r.deepLinks.bc_album_id = found.albumId;
      if (r.source !== "bandcamp") r.source = "bandcamp";
      return;
    }

    const labelKey = norm(r.label);
    let labelRows = labelRowsCache.get(labelKey);
    if (!labelRows) {
      labelRows = fetchBandcampLabelReleaseRowsWithRetry(r.label, monthsBack).catch(() => [] as ReleaseResult[]);
      labelRowsCache.set(labelKey, labelRows);
    }
    found = await findBandcampReleaseOnLabelInternal(r.artistName || artistName, r.title, r.label, {
      releaseDate: r.releaseDate,
      monthsBack,
      rows: await labelRows,
    }).catch(() => null);
    if (!found) {
      found = await findBandcampReleaseOnLabelAutocomplete(r.artistName || artistName, r.title, r.label).catch(() => null);
    }
    if (found) {
      r.deepLinks.bandcamp = found.url;
      r.deepLinks.bc_album_id = found.albumId;
      if (r.source !== "bandcamp") r.source = "bandcamp";
    }
  });

  await mapLimit(bandcamp.filter((r) => !r.deepLinks.apple_music), 2, async (r) => {
    const found = await findAppleReleaseMatch(r.artistName || artistName, r.title, {
      appleArtistId: opts.appleArtistId,
      // The watchlist ID does not prove a separate Bandcamp artist's credit.
      requireArtistCredit: Boolean(r.artistName && !artistCreditMatches(artistName, r.artistName)),
      labelName: r.label,
      releaseDate: isYearFallbackDate(r.releaseDate) ? null : r.releaseDate,
    }).catch(() => null);
    if (!found) return;

    r.deepLinks.apple_music = found.deepLinks.apple_music;
    r.amEmbedUrl = found.amEmbedUrl;
    r.releaseDate = mergeReleaseDate(r.releaseDate, found.releaseDate);
    if (!r.coverUrl && found.coverUrl) r.coverUrl = found.coverUrl;
    if (!r.label && found.label) r.label = found.label;
    if (!r.genre && found.genre) r.genre = found.genre;
    if (!r.tracks.length && found.tracks.length) r.tracks = found.tracks;
  });

  // Dedup: normalize title+artist, merge deep links across providers
  const seen = new Map<string, ReleaseResult>();

  for (const r of [...apple, ...discogs, ...bandcamp]) {
    const key = JSON.stringify([artistCreditKey(r.artistName), preferredReleaseTitleKey(r.title)]);
    const existing = seen.get(key);
    if (existing) {
      // Merge links and prefer richer data
      existing.deepLinks = { ...existing.deepLinks, ...r.deepLinks };
      if (!existing.coverUrl && r.coverUrl) existing.coverUrl = r.coverUrl;
      if (!existing.amEmbedUrl && r.amEmbedUrl) existing.amEmbedUrl = r.amEmbedUrl;
      existing.releaseDate = mergeReleaseDate(existing.releaseDate, r.releaseDate);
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

  // Preserve title-only dedup for non-Apple rows. Across different credits,
  // merge an Apple link only when both rows independently have that link.
  const byTitle = new Map<string, ReleaseResult>();
  for (const r of seen.values()) {
    const tKey = JSON.stringify([preferredReleaseTitleKey(r.title), r.deepLinks.apple_music || ""]);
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
      existing.releaseDate = mergeReleaseDate(existing.releaseDate, r.releaseDate);
      if (!existing.genre && r.genre) existing.genre = r.genre;
      if (!existing.label && r.label) existing.label = r.label;
    } else {
      byTitle.set(tKey, { ...r });
    }
  }

  // Final guard: only surface releases with a real date inside the window.
  // Drops undated Bandcamp hits (which would otherwise group under "Releases")
  // and anything older than the user's sync window.
  const finalResults = Array.from(byTitle.values()).filter(r => withinWindow(r, cutoffStr));
  recordReleaseLookup(finalResults);
  return finalResults;
}

export const __releaseSearchTestInternals = {
  appleTitleMatches,
  bandcampLabelCandidateScore,
  bandcampRootKey,
  getReleaseMatchingMetrics,
  mergeReleaseDate,
  preferredReleaseTitleKey,
  releaseTitleKeys,
  resetReleaseMatchingMetrics,
};
