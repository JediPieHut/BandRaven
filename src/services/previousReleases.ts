import { arr, rec, str, type ApiRecord } from "../utils/apiRecord.js";
import { CatalogueHttpError, discogsCatalogue } from "./catalogueLane.js";
import { MusicBrainzError, musicBrainzIntelligence } from "./musicbrainz.js";
import { appleArtistHistoryPage, discogsEdition, exactReleaseDate, type ReleaseResult } from "./releaseSearch.js";

export type PreviousWindow = { since: string; until: string };
export type PreviousCursor = { page: number; entry: number };
export type PreviousTarget = {
  key: string; kind: "artist" | "label"; name: string; id: string;
  provider: "apple_music" | "discogs" | "musicbrainz"; storefront?: string;
};

const utcDate = (d: Date) => d.toISOString().slice(0, 10);
export function addDays(day: string, days: number) {
  const d = new Date(day); d.setUTCDate(d.getUTCDate() + days); return utcDate(d);
}
export function subtractMonths(day: string, months: number) {
  const d = new Date(day), date = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(date, last));
  return utcDate(d);
}
export function previousWindow(endExclusive: string): PreviousWindow {
  return { since: subtractMonths(endExclusive, 3), until: addDays(endExclusive, -1) };
}
export const followingOlderWindow = (window: PreviousWindow) => previousWindow(window.since);
export const windowFromUntil = (until: string) => previousWindow(addDays(until, 1));

export class PreviousBudgetExceeded extends Error {}
class PreviousNotConfigured extends Error {}
export function permanentPreviousFailure(error: unknown) {
  return error instanceof PreviousNotConfigured ||
    ((error instanceof CatalogueHttpError || error instanceof MusicBrainzError) && [401, 403, 404, 410].includes(error.status));
}

export class PreviousBudget {
  private requests = 0;
  private deadline = performance.now() + 12_000;
  get available() { return this.requests < 8 && performance.now() < this.deadline; }
  async use<T>(read: () => Promise<T>): Promise<T> {
    if (!this.available) throw new PreviousBudgetExceeded("Previous releases budget reached");
    ++this.requests;
    return read();
  }
}

const inWindow = (date: string, window: PreviousWindow) => exactReleaseDate(date) && date >= window.since && date <= window.until;
const numeric = /^[1-9]\d{0,14}$/;
const nextPage = (page: number, hasNext: boolean) => hasNext ? { page: page + 1, entry: 0 } : null;
const MAX_DISCOGS_PAGES = 12;

export async function readPreviousPage(target: PreviousTarget, window: PreviousWindow, cursor: PreviousCursor, budget: PreviousBudget): Promise<{
  rows: ReleaseResult[]; cursor: PreviousCursor | null; stopped?: "budget" | "provider" | "permanent"; skipped?: boolean;
}> {
  const { kind, id, name, provider } = target;
  const { page, entry } = cursor;
  if (provider === "musicbrainz") {
    const result = await budget.use(() => musicBrainzIntelligence.previousReleasePage(kind, id, window.since, window.until, page));
    return { cursor: nextPage(page, result.hasNext), rows: result.releases.filter(r => inWindow(r.date, window)).map(r => ({
      artistName: r.artist, title: r.title, releaseDate: r.date, releaseType: r.releaseType, source: provider,
      coverUrl: null, label: r.label, genre: null, amEmbedUrl: null, tracks: [],
      deepLinks: { musicbrainz: `https://musicbrainz.org/release/${r.id}`,
        ...(r.groupId ? { _mb_release_group: r.groupId } : {}),
        ...(r.labelIds.length ? { _label_mbids: r.labelIds.join(",") } : {}),
        ...(r.barcode ? { _barcode: r.barcode } : {}), ...(r.catalogNumber ? { _catalog_number: r.catalogNumber } : {}),
        ...(r.format ? { _format: r.format } : {}) },
    })) };
  }
  if (provider === "apple_music") {
    const sf = target.storefront || "de";
    const result = await budget.use(() => appleArtistHistoryPage(id, name, sf, (page - 1) * 25, true));
    if (!result) throw new PreviousNotConfigured("Apple Music catalogue not configured");
    const rows = result.releases.filter(r => inWindow(r.releaseDate, window)).map(r => {
      const albumId = r.amEmbedUrl!.split("/").at(-1);
      // Construct links from the catalogue ID and storefront, not provider-supplied URLs.
      return { ...r, coverUrl: null, deepLinks: { ...r.deepLinks, apple_music: `https://music.apple.com/${sf}/album/${albumId}` } };
    });
    return { cursor: nextPage(page, result.hasNext), rows };
  }

  // Neither listing promises an exact-date ordering, especially for labels and unknown years.
  if (page > MAX_DISCOGS_PAGES) return { rows: [], cursor: null, skipped: true };
  const data = await budget.use(() => discogsCatalogue(
    `${kind === "artist" ? "artists" : "labels"}/${id}/releases?per_page=25&sort=year&sort_order=desc&page=${page}`,
    d => {
      const { pages, page: actualPage } = rec(d.pagination);
      return Array.isArray(d.releases) && d.releases.length <= 25 && Number.isSafeInteger(pages) && Number(pages) >= 0
        && (actualPage === undefined || actualPage === page) && (Number(pages) <= page || d.releases.length > 0);
    },
  ));
  const items = arr(data.releases), rows: ReleaseResult[] = [];
  let skipped = false;
  for (let i = entry; i < items.length; i++) {
    const item = items[i];
    if (kind === "artist" && str(item.role).toLowerCase() !== "main") continue;
    const editionId = String(item.id ?? "");
    const entity = kind === "label" && !item.type ? "release" : str(item.type);
    if (!numeric.test(editionId) || !["release", "master"].includes(entity)) continue;
    let release: ApiRecord = { ...item, type: entity };
    if (!exactReleaseDate(str(item.released))) {
      // Listing years are not dates. Look up potentially relevant editions only.
      const year = String(item.year ?? "");
      if (/^[1-9]\d{3}$/.test(year) && (year < window.since.slice(0, 4) || year > window.until.slice(0, 4))) continue;
      try {
        let pressingId = editionId;
        if (entity === "master") {
          pressingId = String(item.main_release ?? "");
          if (!numeric.test(pressingId)) {
            const master = await budget.use(() => discogsCatalogue(`masters/${editionId}`, d => String(d.id) === editionId));
            pressingId = String(master.main_release ?? "");
          }
          if (!numeric.test(pressingId)) continue;
        }
        const detail = await budget.use(() => discogsCatalogue(`releases/${pressingId}`, d => String(d.id) === pressingId));
        const credit = kind === "artist" ? arr(detail.artists) : arr(detail.labels);
        if (!credit.some(v => String(v.id) === id)) continue;
        release = { ...release, ...detail, id: pressingId, type: "release" };
        release.artist = arr(detail.artists).map(a => str(a.name)).filter(Boolean).join(" & ") || item.artist;
      } catch (error) {
        // A vanished pressing need not block the rest of the listing.
        if (error instanceof CatalogueHttpError && [404, 410].includes(error.status)) {
          skipped = true;
          continue;
        }
        return { rows, cursor: { page, entry: i }, skipped,
          stopped: error instanceof PreviousBudgetExceeded ? "budget" : permanentPreviousFailure(error) ? "permanent" : "provider" };
      }
    }
    if (!inWindow(str(release.released), window)) continue;
    rows.push(...discogsEdition(release, str(release.artist) || (kind === "artist" ? name : "")).map(r => ({
      ...r, coverUrl: null, ...(kind === "label" ? { label: name, deepLinks: { ...r.deepLinks, _label_discogs_ids: id } } : {}),
    })));
  }
  const hasNext = Number(rec(data.pagination).pages) > page;
  const capped = hasNext && page === MAX_DISCOGS_PAGES;
  return { rows, cursor: nextPage(page, hasNext && !capped), skipped: skipped || capped };
}
