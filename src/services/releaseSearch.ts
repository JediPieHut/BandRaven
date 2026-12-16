/**
 * Multi-source release search: Apple Music, Discogs, MusicBrainz and Beatport links.
 * Ported and adapted from BandBridge.
 */

import { type ApiRecord, str, rec, arr, bool } from "../utils/apiRecord.js";
import { getAppleDevToken } from "../utils/apple.js";
import { discogsArtwork, discogsEditionIdentity, normalizeAppleArtwork } from "./releaseMedia.js";
import { canonicalProfile } from "../utils/profileLinks.js";
import { MUSICBRAINZ_ID, musicBrainzIntelligence } from "./musicbrainz.js";
import { dedupeReleaseSignals, type IdentityKind, type ReleaseSignal } from "./releaseMatching.js";
import { createCatalogueLane } from "./catalogueLane.js";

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

export function exactReleaseDate(date: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
}

function discogsDate(r: ApiRecord): string {
  const date = str(r.released).replace(/-00(?:-00)?$/, "");
  if (exactReleaseDate(date) || /^\d{4}(?:-(?:0[1-9]|1[0-2]))?$/.test(date)) return date;
  return /^\d{4}$/.test(String(r.year)) ? String(r.year) : "";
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

function appleArtworkUrl(attrs: ApiRecord): string | null {
  return normalizeAppleArtwork(str(rec(attrs.artwork).url));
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
    artistName: str(attrs.artistName) || artistName,
    title: str(attrs.name, "Unknown"),
    releaseDate: str(attrs.releaseDate).slice(0, 10),
    releaseType: appleReleaseType(attrs),
    source: "apple_music",
    coverUrl: appleArtworkUrl(attrs),
    label: str(attrs.recordLabel) || null,
    genre,
    deepLinks: { apple_music: str(attrs.url) || `https://music.apple.com/${sf}/album/${catalogId}`,
      ...(/^\d{8,14}$/.test(str(attrs.upc)) ? { _barcode: str(attrs.upc) } : {}),
      ...(bool(attrs.isDigitalMaster) ? { _format: "Digital Media" } : {}),
    },
    amEmbedUrl: catalogId ? `https://embed.music.apple.com/${sf}/album/${catalogId}` : null,
    tracks: [],
  };
}

export { getAppleDevToken };

// ── Apple Music — releases by artist ID ─────────────────────

const previousAppleCatalogue = createCatalogueLane(400);
export async function fetchAppleArtistAlbumPage(artistId: string, artistName: string, sf: string, token: string, offset = 0, strict = false) {
  const path = `/v1/catalog/${sf}/artists/${encodeURIComponent(artistId)}/albums`;
  const url = `${APPLE_API}${path}?include%5Balbums%5D=artists&limit=25&offset=${offset}`;
  const headers = { Authorization: `Bearer ${token}` };
  const data = strict ? await previousAppleCatalogue(url, headers, d => {
    if (!Array.isArray(d.data) || d.data.length > 25) return false;
    if (d.next == null) return true;
    if (typeof d.next !== "string" || !d.data.length) return false;
    const next = new URL(d.next, APPLE_API);
    return next.origin === APPLE_API && next.pathname === path && next.searchParams.get("offset") === String(offset + 25);
  }) : await fetch(url, { headers, redirect: "error", signal: AbortSignal.timeout(8000) }).then(res => {
    if (!res.ok) throw new Error("Apple Music releases unavailable");
    return res.json() as Promise<ApiRecord>;
  });
  if (!Array.isArray(data.data)) throw new Error("Invalid Apple Music release response");
  const releases = arr(data.data).filter(a => {
    if (bool(appleAttrs(a).isCompilation)) return false;
    const ids = appleAlbumArtistIds(a);
    return strict ? ids.includes(artistId) && /^[1-9]\d{0,14}$/.test(str(a.id))
      : ids.length ? ids.includes(artistId) : !!appleArtistCreditScore(a, artistName);
  });
  return { releases, hasNext: typeof data.next === "string" && !!data.next };
}

export async function appleArtistHistoryPage(artistId: string, artistName: string, sf: string, offset: number, strict = false) {
  const token = await getAppleDevToken();
  if (!token) return null;
  const page = await fetchAppleArtistAlbumPage(artistId, artistName, sf, token, offset, strict);
  return { ...page, releases: page.releases.map(a => ({
    ...mapAppleAlbum(a, artistName, sf), releaseDate: str(appleAttrs(a).releaseDate),
  })) };
}

async function fetchAppleAlbumsByArtistId(artistId: string, artistName: string, monthsBack = DEFAULT_MONTHS_BACK): Promise<ReleaseResult[]> {
  const token = await getAppleDevToken();
  if (!token) throw new Error('Apple Music catalogue is not configured');

  const cutoff = cutoffDate(monthsBack);
  const storefronts = appleStorefronts();
  let answered = false;
  for (const sf of storefronts) {
    try {
      const { releases: albums } = await fetchAppleArtistAlbumPage(artistId, artistName, sf, token);
      answered = true;

      const results: ReleaseResult[] = albums
        .filter((a) => {
          const attrs = appleAttrs(a);

          const rd = str(attrs.releaseDate) ? new Date(str(attrs.releaseDate)) : null;
          return rd && rd >= cutoff && rd <= todayDate();
        })
        .map((a) => mapAppleAlbum(a, artistName, sf));

      if (results.length > 0) return results;
    } catch { continue; }
  }
  if (!answered) throw new Error('Apple Music catalogue unavailable');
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
  const result = best && best.score >= (candidates.length === 1 ? 1 : 2) && best.score !== candidates[1]?.score ? best.result : null;
  recordSingleLookup(result);
  return result;
}

// ── Discogs — release artwork (full /releases/{id} endpoint) ─

export async function fetchDiscogsReleaseArtwork(discogsReleaseUrl: string): Promise<string | null> {
  const identity = discogsEditionIdentity(discogsReleaseUrl);
  if (!identity) return null;
  const token = process.env.DISCOGS_TOKEN;
  try {
    const headers: Record<string, string> = { "User-Agent": UA };
    if (token) headers.Authorization = `Discogs token=${token}`;
    const res = await fetch(`https://api.discogs.com/${identity.type}s/${identity.id}`, { headers, redirect: 'error', signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const data = await res.json() as ApiRecord;
    const images = arr(data.images);
    const primary = images.find((i) => str(i.type) === "primary") || images[0];
    return String(data.id) === identity.id && primary ? discogsArtwork(str(primary.uri)) : null;
  } catch {
    return null;
  }
}

// ── Discogs — releases by artist ID ─────────────────────────

export async function fetchDiscogsEntityReleasePage(kind: "artist" | "label", id: number, page = 1) {
  const token = process.env.DISCOGS_TOKEN;
  const headers: Record<string, string> = { "User-Agent": UA };
  if (token) headers.Authorization = `Discogs token=${token}`;
  const url = `https://api.discogs.com/${kind === "artist" ? "artists" : "labels"}/${id}/releases?per_page=25&sort=year&sort_order=desc`;
  const res = await fetch(page === 1 ? url : `${url}&page=${page}`, {
    headers, redirect: "error", signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error("Discogs releases unavailable");
  const data = await res.json() as ApiRecord;
  if (!Array.isArray(data.releases)) throw new Error("Invalid Discogs release response");
  const pages = Number(rec(data.pagination).pages);
  return { releases: arr(data.releases), hasNext: Number.isSafeInteger(pages) && pages > page };
}

async function fetchDiscogsArtistReleases(artistId: number, artistName: string, monthsBack = DEFAULT_MONTHS_BACK): Promise<ReleaseResult[]> {
  const cutoff = cutoffDate(monthsBack).toISOString().slice(0, 10);
  const { releases } = await fetchDiscogsEntityReleasePage("artist", artistId);
  return releases
    .filter(r => str(r.role).toLowerCase() === "main")
    .flatMap(r => discogsEdition(r, str(r.artist) || artistName))
    .filter(r => withinSyncWindow(r, cutoff))
    .slice(0, 15);
}

export function discogsEdition(r: ApiRecord, artistName: string, historical = false): ReleaseResult[] {
  const id = String(r.id ?? "");
  const title = str(r.title);
  if (!/^[1-9]\d{0,14}$/.test(id) || !title || !artistName) return [];
  const releaseDate = discogsDate(r);
  const format = (Array.isArray(r.format) ? str(r.format[0]) : str(r.format)).toLowerCase();
  const label = Array.isArray(r.label) ? str(r.label[0]) : str(r.label);
  const genre = Array.isArray(r.genre) ? str(r.genre[0]) : '';
  return [{
    artistName, title, releaseDate,
    releaseType: /\bcompilation\b/.test(format) ? 'Compilation' : /\bep\b/.test(format) ? 'EP' : /\bsingle\b/.test(format) ? 'Single' : 'Album',
    source: 'discogs', coverUrl: discogsArtwork(str(r.cover_image), historical) || discogsArtwork(str(r.thumb), historical),
    label: label || null, genre: genre || null,
    deepLinks: {
      discogs: `https://www.discogs.com/${r.type === 'master' ? 'master' : 'release'}/${id}`,
      ...(exactReleaseDate(releaseDate) ? { _discogs_exact_date: releaseDate } : {}),
      ...(r.type !== 'master' && str(r.catno) ? { _catalog_number: str(r.catno) } : {}),
    },
    amEmbedUrl: null, tracks: [],
  }];
}

export async function searchDiscogsLabelReleases(id: number, cutoff: string, maxPages = 4) {
  const rows: ReleaseResult[] = [];
  let partial = false;
  for (let page = 1; page <= maxPages; page++) {
    try {
      const { releases, hasNext } = await fetchDiscogsEntityReleasePage("label", id, page);
      rows.push(...releases.flatMap(r => discogsEdition(r, str(r.artist)))
        .filter(row => withinSyncWindow(row, cutoff)));
      if (!hasNext) break;
      partial = page === maxPages;
    } catch (error) {
      if (page === 1) throw error;
      partial = true;
      break;
    }
  }
  return { rows, partial };
}

export async function searchDiscogsReleases(artistName: string, artistId?: number | null, monthsBack = DEFAULT_MONTHS_BACK): Promise<ReleaseResult[]> {
  return artistId ? fetchDiscogsArtistReleases(artistId, artistName, monthsBack) : [];
}

/** Search Discogs labels for user selection. */
export async function searchDiscogsLabels(
  labelName: string, strict = false
): Promise<Array<{ id: string; name: string; url: string; imageUrl: string | null }>> {
  const token = process.env.DISCOGS_TOKEN;

  try {
    const headers: Record<string, string> = { "User-Agent": UA };
    if (token) headers.Authorization = `Discogs token=${token}`;

    const res = await fetch(
      `https://api.discogs.com/database/search?type=label&q=${encodeURIComponent(labelName)}&per_page=5`,
      { headers, signal: AbortSignal.timeout(8000) }
    );
    if (!res.ok) {
      if (strict) throw new Error("Discogs label search unavailable");
      return [];
    }

    const data = await res.json() as { results?: ApiRecord[] };
    if (strict && !Array.isArray(data.results)) throw new Error("Invalid Discogs search response");
    return (data.results ?? [])
      .filter((r) => r.id && r.title)
      .slice(0, 5)
      .map((r) => ({
        id: String(r.id),
        name: str(r.title),
        url: `https://www.discogs.com/label/${r.id}`,
        imageUrl: str(r.cover_image) || str(r.thumb) || null,
      }));
  } catch (e) {
    if (strict) throw e;
    return [];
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

// Compatibility for callers being migrated. None of these resolves, enriches, or fetches a Bandcamp page.
export function bandcampLabelRootHost(value: string): string | null {
  if (!/^https:\/\/[^/?#]+\/?$/i.test(value)) return null;
  const profile = canonicalProfile(value, "label");
  return profile?.endsWith(".bandcamp.com/") ? new URL(profile).hostname : null;
}

type BandcampIdentity = { id: string | null; name: string; url: string; imageUrl: string | null };
export async function searchBandcampBands(_artistName: string): Promise<BandcampIdentity[]> { return []; }
export async function resolveBandcampLabelIdentity(_labelName: string): Promise<BandcampIdentity | null> { return null; }
export async function searchBandcampLabelReleases(_labelName: string, _monthsBack?: number, _opts?: { allTime?: boolean; bandcampHost?: string | null }): Promise<ReleaseResult[]> { return []; }
export async function fetchBandcampBandDiscography(_artistName: string, _host?: string | null): Promise<{ bandRootUrl: string; bandName: string; items: ApiRecord[] } | null> { return null; }
export async function findBandcampRelease(_artistName: string, _title: string): Promise<{ url: string; albumId: string } | null> { return null; }
export async function findBandcampReleaseOnLabel(_artistName: string, _title: string, _labelName: string, _opts?: { releaseDate?: string | null; monthsBack?: number; allTime?: boolean }): Promise<{ url: string; albumId: string } | null> { return null; }
export async function resolveBandcampEmbed(_url: string): Promise<{ albumId: string | null; coverArt: string | null; artistName: string | null }> {
  return { albumId: null, coverArt: null, artistName: null };
}
export async function resolveBandcampUrlFromAlbumId(_albumId: string, _artistName: string, _title: string): Promise<string | null> { return null; }

// ── Main: search all sources ─────────────────────────────────

export interface SearchOptions {
  appleArtistId?: string | null;
  discogsArtistId?: number | null;
  bandcampArtistHost?: string | null; // Legacy input; no catalogue lookup.
  musicbrainzArtistId?: string | null;
  confirmedOnly?: boolean;
  monthsBack?: number;
  onIncomplete?: (provider: string) => void;
  onTrackOnly?: (urls: string[]) => void;
}

/** Keep only releases with a real ISO date that falls within the sync window. */
export function withinWindow(r: ReleaseResult, cutoffStr: string): boolean {
  const d = r.releaseDate;
  if (!d || !exactReleaseDate(d)) return false;
  return d >= cutoffStr && d <= new Date().toISOString().slice(0, 10);
}

export function withinSyncWindow(r: ReleaseResult, cutoffStr: string): boolean {
  const date = r.releaseDate;
  if (!exactReleaseDate(date) && !/^\d{4}(?:-(?:0[1-9]|1[0-2]))?$/.test(date)) return false;
  return date >= cutoffStr.slice(0, date.length);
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

/** An explicitly confirmed MBID can also back the legacy release-card shape. */
export async function searchMusicBrainzReleases(kind: IdentityKind, mbid: string, onPartial?: () => void, onTrackOnly?: (urls: string[]) => void): Promise<ReleaseResult[]> {
  if (!MUSICBRAINZ_ID.test(mbid)) return [];
  const history = await musicBrainzIntelligence.history(kind, mbid.toLowerCase());
  if (history.partial) onPartial?.();
  // Don't correct existing associations from an incomplete result or thin release-level credits.
  else onTrackOnly?.(history.releases.filter(release => release.credit === 'track' && release.artist).map(release => release.url));
  return history.releases.filter(release => release.artist && release.credit !== 'track').map(release => ({
    artistName: release.artist,
    title: release.title,
    releaseDate: release.date,
    releaseType: release.releaseType,
    source: "musicbrainz",
    coverUrl: null,
    label: release.label,
    genre: null,
    deepLinks: { musicbrainz: release.url,
      ...(release.releaseGroupMbid ? { _mb_release_group: release.releaseGroupMbid } : {}),
      ...(release.labelMbids.length ? { _label_mbids: release.labelMbids.join(",") } : {}),
      ...(release.barcode ? { _barcode: release.barcode } : {}),
      ...(release.catalogNumber ? { _catalog_number: release.catalogNumber } : {}),
      ...(release.format ? { _format: release.format } : {}),
    },
    tracks: [],
    amEmbedUrl: null,
  }));
}

/** Use this for legacy rows; richer adapters should supply structured credits and edition evidence. */
export function toReleaseSignal(row: Pick<ReleaseResult, "source" | "title" | "releaseDate" | "artistName" | "label" | "deepLinks">): ReleaseSignal {
  const links = row.deepLinks;
  const ids: Record<string, string> = {};
  const discogs = /^https:\/\/(?:www\.)?discogs\.com\/release\/(\d+)(?:-[^/?#]+)?(?:[/?#]|$)/i.exec(links.discogs || "")?.[1];
  const apple = /^https:\/\/music\.apple\.com\/(?:[a-z]{2}\/)?album\/(?:[^/?#]+\/)?(\d+)(?:[/?#]|$)/i.exec(links.apple_music || "")?.[1];
  const mbid = /^https:\/\/musicbrainz\.org\/release\/([a-f0-9-]+)\/?$/i.exec(links.musicbrainz || "")?.[1];
  if (discogs) ids.discogs = discogs;
  if (apple) ids.apple_music = apple;
  if (mbid && MUSICBRAINZ_ID.test(mbid)) ids.musicbrainz = mbid.toLowerCase();
  if (/^[1-9]\d{0,17}$/.test(links.bc_album_id || "")) ids.bandcamp = links.bc_album_id;
  return {
    source: row.source, ids, title: row.title, date: row.releaseDate,
    barcode: links._barcode, catalogNumber: links._catalog_number, format: links._format,
    artists: [{ name: row.artistName }], labels: row.label ? [{ name: row.label }] : [],
  };
}

/** Merge only observations the edition matcher already grouped together. */
export function mergeReleaseObservations(head: ReleaseResult, rows: ReleaseResult[]): ReleaseResult {
  const all = [head, ...rows];
  const exact = all.find(row => exactReleaseDate(row.releaseDate) && row.releaseDate.startsWith(head.releaseDate));
  return { ...head, releaseDate: exact?.releaseDate || head.releaseDate,
    deepLinks: Object.assign({}, ...all.map(row => row.deepLinks).reverse()),
    coverUrl: all.find(row => row.coverUrl)?.coverUrl ?? null,
    amEmbedUrl: all.find(row => row.amEmbedUrl)?.amEmbedUrl ?? null,
    tracks: all.find(row => row.tracks.length)?.tracks ?? [],
    label: all.find(row => row.label)?.label ?? null,
    genre: all.find(row => row.genre)?.genre ?? null };
}

export async function searchAllReleases(artistName: string, opts: SearchOptions = {}): Promise<ReleaseResult[]> {
  const monthsBack = opts.monthsBack && opts.monthsBack > 0 ? opts.monthsBack : DEFAULT_MONTHS_BACK;
  const cutoffStr = cutoffDate(monthsBack).toISOString().slice(0, 10);
  const providers = await Promise.allSettled([
    opts.appleArtistId ? searchAppleReleases(artistName, opts.appleArtistId, monthsBack) : Promise.resolve([]),
    opts.discogsArtistId ? searchDiscogsReleases(artistName, opts.discogsArtistId, monthsBack) : Promise.resolve([]),
    opts.musicbrainzArtistId ? searchMusicBrainzReleases("artist", opts.musicbrainzArtistId, () => opts.onIncomplete?.('MusicBrainz'), opts.onTrackOnly) : Promise.resolve([]),
  ]);
  const names = ['Apple Music', 'Discogs', 'MusicBrainz'];
  const failures = providers.flatMap((result, i) => result.status === 'rejected' ? [names[i]] : []);
  if (failures.length && !providers.some(result => result.status === 'fulfilled' && result.value.length)) {
    throw new Error(`Couldn’t load the catalogue from ${failures.join(' or ')}. Try again.`);
  }
  failures.forEach(name => opts.onIncomplete?.(name));
  const rows = providers.flatMap(result => result.status === "fulfilled" ? result.value : [])
    .filter(row => withinSyncWindow(row, cutoffStr));
  const groups = dedupeReleaseSignals(rows.map(row => ({ ...toReleaseSignal(row), row })));
  const releases = groups.map(group => {
    const row = mergeReleaseObservations(group[0].row, group.slice(1).map(signal => signal.row));
    const deepLinks = row.deepLinks;
    const genre = (row.genre || "").toLowerCase();
    if (!genre || /electronic|dance|techno|house|drum|bass|ambient|jazz/.test(genre)) {
      deepLinks.beatport = buildBeatportSearchUrl(row.artistName, row.title);
    }
    return { ...row, deepLinks };
  });
  recordReleaseLookup(releases);
  return releases;
}

export const __releaseSearchTestInternals = {
  appleTitleMatches,
  getReleaseMatchingMetrics,
  mergeReleaseDate,
  preferredReleaseTitleKey,
  releaseTitleKeys,
  resetReleaseMatchingMetrics,
};
