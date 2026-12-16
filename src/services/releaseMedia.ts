import { arr, rec, str } from "../utils/apiRecord.js";
import { getAppleDevToken } from "../utils/apple.js";
import { createCatalogueLane, discogsCatalogue } from "./catalogueLane.js";

const positiveId = /^[1-9]\d{0,14}$/u;
const bandcampId = (id: string) => /^[1-9]\d{0,9}$/u.test(id) && Number(id) <= 4294967295;
function https(value: string) {
  if (!/^https:\/\//iu.test(value) || /[\s\\]/u.test(value)) return null;
  try {
    const url = new URL(value);
    return url.username || url.password || url.port ? null : url;
  } catch { return null; }
}

export function normalizeAppleArtwork(value: string): string | null {
  const sized = value.replace(/(?:\{w\}|%7bw%7d)/gi, '600').replace(/(?:\{h\}|%7bh%7d)/gi, '600');
  const url = !/[{}]|%7[bd]/iu.test(sized) && https(sized);
  return url && url.hostname.endsWith('.mzstatic.com') && url.pathname.startsWith('/image/') ? url.href : null;
}

function allowDiscogsArtwork(historical = false) {
  return !historical || process.env.BANDRAVEN_HISTORY_DISCOGS_ARTWORK === '1';
}

export function discogsArtwork(value: string, historical = false): string | null {
  if (!allowDiscogsArtwork(historical)) return null;
  const url = https(value);
  // Keep the provider's signed path and query intact. Support the legacy image CDN as well.
  return url && ['i.discogs.com', 'img.discogs.com'].includes(url.hostname) &&
    /^\/.+\.(?:png|jpe?g|webp)$/iu.test(url.pathname) ? url.href : null;
}

export function appleAlbumIdentity(value: string) {
  const url = https(value);
  if (!url || !['music.apple.com', 'embed.music.apple.com', 'itunes.apple.com'].includes(url.hostname) || url.searchParams.has('i')) return null;
  const match = url.pathname.match(/^\/([a-z]{2})\/album\/(?:[^/]+\/)?(?:id)?([1-9]\d{0,14})\/?$/i);
  return match ? { storefront: match[1]!.toLowerCase(), id: match[2]! } : null;
}

export function discogsEditionIdentity(value: string) {
  const url = https(value);
  if (!url || !['discogs.com', 'www.discogs.com'].includes(url.hostname)) return null;
  const match = url.pathname.match(/^\/(release|master)\/([1-9]\d{0,14})(?:-[^/]+)?\/?$/u);
  return match ? { type: match[1] as 'release' | 'master', id: match[2]! } : null;
}

// Parse only the official iframe URL and its optional store link. Never run or store pasted HTML.
export function officialBandcampEmbed(input: string) {
  const raw = input.trim();
  const iframe = raw.match(/^<iframe\b([^<>]*)>\s*(?:<a\b([^<>]*)>[^<>]*<\/a>\s*)?<\/iframe>$/iu);
  const findAttr = (text: string, key: string) => {
    const values = [...text.matchAll(new RegExp(`(?:^|\\s)${key}\\s*=\\s*(['"])(.*?)\\1`, 'giu'))];
    return values.length === 1 ? values[0]?.[2] || '' : '';
  };
  const embed = https(iframe ? findAttr(iframe[1] || '', 'src') : raw);
  if (embed?.origin !== 'https://bandcamp.com' || embed.search || embed.hash) return null;
  const match = embed.pathname.match(/^\/EmbeddedPlayer\/(album|track)=([1-9]\d{0,9})\/(?:[a-z][a-z0-9]*=[a-z0-9]+\/)*$/u);
  if (!match || !bandcampId(match[2]!)) return null;
  const extra = embed.pathname.split('/').slice(3);
  if (extra.some(part => /^(?:track|album)=/u.test(part))) return null;
  const type = match[1] as 'album' | 'track';
  const href = https(findAttr(iframe?.[2] || '', 'href'));
  const store = href && /^[a-z0-9][a-z0-9-]*\.bandcamp\.com$/u.test(href.hostname) &&
    new RegExp(`^/${type}/[a-z0-9][a-z0-9-]*/?$`, 'iu').test(href.pathname) ? href.origin + href.pathname : null;
  return { type, id: match[2]!, url: store };
}

const appleCatalogue = createCatalogueLane(300);
async function appleCatalogueArtwork(apple: NonNullable<ReturnType<typeof appleAlbumIdentity>>) {
  const token = await getAppleDevToken();
  if (!token || !positiveId.test(apple.id)) return null;
  // Public iTunes Search/Lookup art has separate badge and promotional terms.
  // This requests catalogue artwork using the app's Apple Music credentials instead.
  const response = await appleCatalogue(`https://api.music.apple.com/v1/catalog/${apple.storefront}/albums/${apple.id}`,
    { Authorization: `Bearer ${token}` }, data => Array.isArray(data.data));
  const album = arr(response.data).find(item => str(item.id) === apple.id && item.type === 'albums');
  return normalizeAppleArtwork(str(rec(rec(album?.attributes).artwork).url));
}

export function storedReleaseCover(value: string | null | undefined, historical = false) {
  const url = https(value || '');
  if (!url) return null;
  if (url.hostname.endsWith('.mzstatic.com')) return normalizeAppleArtwork(value || '');
  if (url.hostname === 'discogs.com' || url.hostname.endsWith('.discogs.com')) return discogsArtwork(value || '', historical);
  return url.href;
}

type MediaRow = { title: string; artistName: string | null; releaseDate: string | null; coverUrl: string | null;
  amEmbedUrl: string | null; deepLinks: Record<string, string> | null; source?: string | null; backfillOnly?: boolean };
let activeMediaResolutions = 0;
export async function resolveReleaseMedia(row: MediaRow) {
  const coverUrl = storedReleaseCover(row.coverUrl, row.backfillOnly);
  const links = row.deepLinks || {};
  const hasAppleLink = Boolean(links.apple_music || row.amEmbedUrl);
  const discogs = discogsEditionIdentity(links.discogs || '');
  const needsProvider = (discogs && !hasAppleLink) || (!coverUrl && (hasAppleLink || (discogs && allowDiscogsArtwork(row.backfillOnly))));
  if (!needsProvider) return { coverUrl, appleMusicUrl: null, incomplete: false };
  // At most two media jobs can submit provider requests globally. Leave most of
  // the shared Discogs lane free for explicit catalogue reads and follows.
  if (activeMediaResolutions >= 2) return { coverUrl, appleMusicUrl: null, incomplete: true };
  activeMediaResolutions++;
  try { return await resolveMissingMedia(row, coverUrl); }
  finally { activeMediaResolutions--; }
}

async function resolveMissingMedia(row: MediaRow, storedCover: string | null) {
  const links = row.deepLinks || {};
  const dc = discogsEditionIdentity(links.discogs || '');
  let apple = appleAlbumIdentity(links.apple_music || '') || appleAlbumIdentity(row.amEmbedUrl || '');
  let coverUrl = storedCover;
  let appleMusicUrl: string | null = null;
  let incomplete = false;
  // Do not infer Apple playback on a track-only Apple row, or infer Bandcamp IDs from a Storefront URL.
  if (!apple && dc && !links.apple_music && !row.amEmbedUrl) {
    const { discogsHistoryPlayback } = await import('./entityHistory.js');
    const date = row.source === 'discogs' && row.releaseDate?.endsWith('-01-01') && links._discogs_exact_date !== row.releaseDate
      ? row.releaseDate.slice(0, 4) : row.releaseDate;
    const match = await discogsHistoryPlayback(dc.type, dc.id, { ...row, releaseDate: date });
    if (match.status === 'matched') {
      appleMusicUrl = match.appleMusicUrl;
      apple = appleAlbumIdentity(appleMusicUrl);
    } else incomplete = match.status === 'unavailable';
  }
  if (!coverUrl && apple) {
    try { coverUrl = await appleCatalogueArtwork(apple); } catch { incomplete = true; }
  }
  if (!coverUrl && dc && allowDiscogsArtwork(row.backfillOnly)) {
    try {
      const detail = await discogsCatalogue(`${dc.type}s/${dc.id}`, data => String(data.id) === dc.id);
      const images = arr(detail.images);
      const primary = images.find(image => image.type === 'primary') || images[0];
      coverUrl = discogsArtwork(str(primary?.uri), row.backfillOnly) || discogsArtwork(str(primary?.uri150), row.backfillOnly);
    } catch { incomplete = true; }
  }
  return { coverUrl, appleMusicUrl, incomplete };
}
