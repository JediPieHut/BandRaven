import { arr, rec, str, type ApiRecord } from "../utils/apiRecord.js";
import type { ProfileKind } from "../utils/profileLinks.js";
import { followIdentity, type FollowProvider } from "./entityHistory.js";
import { exactNameKey, MusicBrainzError, musicBrainzIntelligence } from "./musicbrainz.js";
import { createCatalogueLane, createDiscogsCatalogue, discogsCatalogue } from "./catalogueLane.js";

const ID = /^[1-9][0-9]{0,14}$/;
const COUNTRY = "DE";
type Options = {
  fetcher?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  mb?: Pick<typeof musicBrainzIntelligence, "discogsProfileIds" | "profile" | "soloArtistReleaseGroups">;
};

export function createFollowEnrichment({ mb = musicBrainzIntelligence, ...options }: Options = {}) {
  const discogs = options.fetcher || options.now || options.sleep ? createDiscogsCatalogue(options) : discogsCatalogue;
  const apple = createCatalogueLane(3100, options);
  async function itunes(path: "search" | "lookup", params: Record<string, string>) {
    const data = await apple(`https://itunes.apple.com/${path}?${new URLSearchParams({ ...params, country: COUNTRY })}`,
      { Accept: "application/json" }, data => Array.isArray(data.results));
    return arr(data.results);
  }

  async function corroborateApple(name: string, mbid: string) {
    const searchLimit = 25;
    const [search, evidence] = await Promise.all([
      itunes("search", { term: name, media: "music", entity: "musicArtist", attribute: "artistTerm", limit: String(searchLimit) }),
      mb.soloArtistReleaseGroups(mbid),
    ]);
    if (evidence.stale) throw Error("Catalogue unavailable");
    const ids = [...new Set(search.flatMap(row => {
      const id = String(row.artistId ?? "");
      return row.wrapperType === "artist" && exactNameKey(str(row.artistName)) === exactNameKey(name) && ID.test(id) ? [id] : [];
    }))];
    if (!ids.length || ids.length > 3 || search.length >= searchLimit) return undefined;
    const known = new Set(evidence.releases.map(row => releaseKey(row.title, row.date)).filter(Boolean));
    if (known.size < 2) return undefined;
    const qualifying = await Promise.all(ids.map(async id => {
      const albums = await itunes("lookup", { id, entity: "album", limit: "100" });
      const sharedTitles = new Set<string>();
      for (const album of albums) {
        if (album.wrapperType !== "collection" || album.collectionType !== "Album" || String(album.artistId) !== id) continue;
        const title = str(album.collectionName), key = releaseKey(title, str(album.releaseDate).slice(0, 10));
        if (key && known.has(key)) sharedTitles.add(exactNameKey(title));
      }
      return sharedTitles.size >= 2 ? id : null;
    }));
    const matches = qualifying.filter(Boolean);
    return matches.length === 1 ? `https://music.apple.com/${COUNTRY.toLowerCase()}/artist/${matches[0]}` : undefined;
  }

  return async function enrichDiscogsFollow(kind: ProfileKind, id: string) {
    if (!ID.test(id)) throw Error("Invalid Discogs ID");
    const anchor = `https://www.discogs.com/${kind}/${id}`;
    const links: Partial<Record<FollowProvider, string>> = { discogs: anchor };
    const [dc, reverse] = await Promise.allSettled([
      discogs(`${kind}s/${id}`, data => String(data.id) === id && !!str(data.name)),
      mb.discogsProfileIds(kind, anchor),
    ]);
    let partial = dc.status === "rejected";
    const discogsName = dc.status === "fulfilled" ? str(dc.value.name).replace(/ \(\d+\)$/, "") : "";
    const sites = dc.status === "fulfilled" && Array.isArray(dc.value.urls) ? dc.value.urls.filter((url): url is string => typeof url === "string") : [];
    let mbSites: ApiRecord[] = [], mbName = "", mbid = "";
    if (reverse.status === "fulfilled") {
      partial ||= reverse.value.stale;
      if (!reverse.value.stale && reverse.value.ids.length === 1) {
        try {
          const profile = await mb.profile(kind, reverse.value.ids[0]);
          partial ||= profile.stale;
          const profileAnchors = profileUrls(kind, "discogs", activeSites(profile.urlRelations, ["discogs"]));
          if (!profile.stale && profileAnchors.size === 1 && profileAnchors.has(anchor)) {
            mbid = profile.item.mbid;
            mbName = profile.item.name;
            links.musicbrainz = `https://musicbrainz.org/${kind}/${mbid}`;
            mbSites = profile.urlRelations;
          }
        } catch { partial = true; }
      }
    } else if (!(reverse.reason instanceof MusicBrainzError && reverse.reason.status === 404)) partial = true;

    const discogsBandcamp = profileUrls(kind, "bandcamp", sites);
    const mbBandcamp = profileUrls(kind, "bandcamp", activeSites(mbSites, ["bandcamp"]));
    const bandcamp = only([...mbBandcamp, ...discogsBandcamp]);
    // Discogs sites are untyped. Without a typed MB relationship, require the
    // listed storefront to identify this entity, not a label hosting its work.
    if (bandcamp && (mbBandcamp.size || storefrontName(new URL(bandcamp).hostname.split(".")[0]) === storefrontName(discogsName))) {
      links.bandcamp = bandcamp;
    }
    if (kind === "artist") {
      const explicit = profileUrls(kind, "apple_music", [...sites, ...activeSites(mbSites, ["purchase for download", "streaming music", "free streaming"])]);
      const appleProfile = only([...explicit]);
      if (appleProfile) links.apple_music = appleProfile;
      else if (!explicit.size && mbid) {
        try {
          const matched = await corroborateApple(mbName, mbid);
          if (matched) links.apple_music = matched;
        } catch { partial = true; }
      }
    }
    return { links, partial };
  };
}

const activeSites = (rows: ApiRecord[], types: string[]) => rows.filter(row => !row.ended && types.includes(str(row.type))).map(row => str(rec(row.url).resource));
const storefrontName = (name: string) => exactNameKey(name).replace(/[\s-]/gu, "");
function releaseKey(title: string, date: string) {
  return title && /^\d{4}-\d{2}-\d{2}$/.test(date) ? `${exactNameKey(title)}\0${date}` : "";
}
function only(urls: string[]) { return new Set(urls).size === 1 ? urls[0] : undefined; }
function profileUrls(kind: ProfileKind, provider: FollowProvider, urls: string[]) {
  return new Set(urls.flatMap(raw => {
    // Pass the original path to validation, not a URL that normalized dots.
    if (raw.length > 2048 || /(?:\/|^)(?:\.|%2e){1,2}(?=\/|[?#]|$)/i.test(raw)) return [];
    const value = followIdentity(kind, provider, raw.replace(/^http:\/\//i, "https://"));
    return value ? [provider === "apple_music" ? `https://music.apple.com/${COUNTRY.toLowerCase()}/artist/${value.id}` : value.url] : [];
  }));
}

export const enrichDiscogsFollow = createFollowEnrichment();
