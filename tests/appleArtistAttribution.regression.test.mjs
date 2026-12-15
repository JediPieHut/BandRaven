import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

// Exercise the real service without loading credentials or contacting Apple.
const tokenModule = new URL("../dist/utils/apple.js", import.meta.url).href;
const hooks = registerHooks({
  load(url, context, nextLoad) {
    if (url === tokenModule) {
      return { format: "module", source: 'export async function getAppleDevToken() { return "fixture-token"; }', shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});
const { searchAppleReleases, findAppleReleaseMatch, searchAllReleases } = await import("../dist/services/releaseSearch.js");
hooks.deregister();

const releaseDate = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

function album(id, name, artistName, artists) {
  return {
    id,
    type: "albums",
    attributes: { name, artistName, releaseDate, recordLabel: "Fixture Records" },
    ...(artists && { relationships: { artists: { data: artists } } }),
  };
}

function appleCredit(id, name) {
  return { id, type: "artists", ...(name && { attributes: { name } }) };
}

function mockCatalog(t, albums, route = "search") {
  const unexpected = [];
  t.after(() => assert.deepEqual(unexpected, []));
  return t.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input);
    if (url.origin === "https://api.music.apple.com" && url.pathname.endsWith(`/${route}`)) {
      return Response.json(route === "search" ? { results: { albums: { data: albums } } } : { data: albums });
    }
    unexpected.push(url.href);
    throw new Error("Unexpected request in offline fixture");
  });
}

const titleCollision = album("100", "Keepsakes (feat. Steve Wright)", "Steve Macfarlane");

test("Apple artist search without an ID rejects the Keepsakes album-title collision", async (t) => {
  const fetch = mockCatalog(t, [titleCollision]);
  assert.deepEqual(await searchAppleReleases("Keepsakes"), []);
  assert.ok(fetch.mock.callCount() > 0);
});

test("Apple artist search keeps exact, structured and explicit featured credits", async (t) => {
  mockCatalog(t, [
    album("101", "Solo", " KEEPSAKES "),
    album("102", "Collaboration", "Other Artist & Keepsakes", [appleCredit("1", "Keepsakes")]),
    album("103", "Feature", "Other Artist (feat. Keepsakes)"),
    album("104", "Unrelated", "The Keepsakes Band"),
    album("105", "Uncredited (feat. Keepsakes)", "Other Artist"),
  ]);
  assert.deepEqual((await searchAppleReleases("Keepsakes")).map(r => r.title), ["Solo", "Collaboration", "Feature"]);
});

test("Apple title enrichment rejects an unrelated artist even when title, label and date match", async (t) => {
  const fetch = mockCatalog(t, [titleCollision]);
  assert.equal(await findAppleReleaseMatch("Keepsakes", "Keepsakes", { labelName: "Fixture Records", releaseDate }), null);
  assert.ok(fetch.mock.callCount() > 0);
});

test("Apple title enrichment matches a credited artist, not a name substring or a feature in the title", async (t) => {
  mockCatalog(t, [
    album("104", "New Release", "The Keepsakes Band"),
    album("105", "New Release (feat. Keepsakes)", "Other Artist"),
    album("102", "New Release", "Other Artist & Keepsakes", [appleCredit("1", "Keepsakes")]),
  ]);
  const match = await findAppleReleaseMatch("Keepsakes", "New Release");
  assert.equal(match?.deepLinks.apple_music, "https://music.apple.com/us/album/102");
  assert.equal(match.artistName, "Other Artist & Keepsakes");
});

test("Apple artist-ID discovery keeps matching IDs and rejects conflicting artist IDs", async (t) => {
  mockCatalog(t, [
    album("201", "Namesake", "Keepsakes", [appleCredit("2", "Keepsakes")]),
    album("202", "Real Collaboration", "An Alternate Credit", [appleCredit("2"), appleCredit("1")]),
    album("203", "Solo Without Relationships", "Keepsakes"),
    album("204", "Unrelated Without Relationships", "Other Artist"),
  ], "artists/1/albums");
  assert.deepEqual((await searchAppleReleases("Keepsakes", "1")).map(r => r.title), ["Real Collaboration", "Solo Without Relationships"]);
});

test("Apple title enrichment with an ID rejects same-name credits with a different or missing ID", async (t) => {
  mockCatalog(t, [
    album("201", "New Release", "Keepsakes", [appleCredit("2", "Keepsakes")]),
    album("203", "New Release", "Keepsakes"),
  ]);
  assert.equal(await findAppleReleaseMatch("Keepsakes", "New Release", { appleArtistId: "1", releaseDate }), null);
});

test("Apple title enrichment with an ID prefers a real ID credit over an exact namesake", async (t) => {
  mockCatalog(t, [
    album("201", "New Release", "Keepsakes", [appleCredit("2", "Keepsakes")]),
    album("202", "New Release", "An Alternate Credit", [appleCredit("2"), appleCredit("1")]),
  ]);
  const match = await findAppleReleaseMatch("Keepsakes", "New Release", { appleArtistId: "1" });
  assert.equal(match?.deepLinks.apple_music, "https://music.apple.com/us/album/202");
});

function mockSources(t, { appleSearch = [], appleScoped = [], bandcampArtist }) {
  const unexpected = [];
  t.after(() => assert.deepEqual(unexpected, []));
  t.mock.method(globalThis, "fetch", async (input, init) => {
    const url = new URL(input);
    if (url.origin === "https://api.music.apple.com") {
      if (url.pathname.endsWith("/search")) return Response.json({ results: { albums: { data: appleSearch } } });
      if (url.pathname.endsWith("/artists/1/albums")) return Response.json({ data: appleScoped });
    }
    if (url.origin === "https://api.discogs.com" && url.pathname === "/database/search") {
      return Response.json({ results: [] });
    }
    if (url.origin === "https://bandcamp.com") {
      if (url.pathname.endsWith("/autocomplete_elastic")) {
        const { search_filter } = JSON.parse(init.body);
        const results = search_filter === "b" ? [{ type: "b", name: "Keepsakes", id: 30, item_url_root: "https://keepsakes.bandcamp.com" }] : [];
        return Response.json({ auto: { results } });
      }
      if (url.pathname.endsWith("/band_details")) {
        return Response.json({ discography: [{ item_id: 31, title: "Shared Title", artist_name: bandcampArtist, release_date: releaseDate }] });
      }
    }
    unexpected.push(url.href);
    throw new Error("Unexpected request in offline fixture");
  });
}

test("cross-source sync does not merge an Apple release into a different artist's same-title Bandcamp release", async (t) => {
  const apple = album("301", "Shared Title", "Keepsakes");
  delete apple.attributes.recordLabel;
  mockSources(t, { appleSearch: [apple], bandcampArtist: "Other Artist" });
  const results = await searchAllReleases("Keepsakes");
  assert.deepEqual(results.map(r => [r.artistName, Boolean(r.deepLinks.apple_music), Boolean(r.deepLinks.bandcamp)]), [
    ["Keepsakes", true, false],
    ["Other Artist", false, true],
  ]);
});

test("cross-source sync passes the known Apple artist ID when enriching that artist's Bandcamp release", async (t) => {
  const wrong = album("201", "Shared Title", "Keepsakes", [appleCredit("2", "Keepsakes")]);
  mockSources(t, { appleSearch: [wrong], bandcampArtist: "Keepsakes" });
  const [result] = await searchAllReleases("Keepsakes", { appleArtistId: "1" });
  assert.equal(result.deepLinks.bandcamp, "https://keepsakes.bandcamp.com/album/shared-title");
  assert.equal(result.deepLinks.apple_music, undefined);
});

test("cross-source sync does not bypass a known Apple ID for a differently credited Bandcamp row", async (t) => {
  const wrong = album("205", "Shared Title", "Other Artist", [appleCredit("2", "Other Artist")]);
  mockSources(t, { appleSearch: [wrong], bandcampArtist: "Other Artist" });
  const [result] = await searchAllReleases("Keepsakes", { appleArtistId: "1" });
  assert.equal(result.artistName, "Other Artist");
  assert.equal(result.deepLinks.apple_music, undefined);
});

test("cross-source sync requires the Bandcamp credit too when its artist differs from the watchlist artist", async (t) => {
  const wrongCredit = album("206", "Shared Title", "Keepsakes", [appleCredit("1", "Keepsakes")]);
  const bothCredits = album("207", "Shared Title", "Keepsakes & Other Artist", [appleCredit("1", "Keepsakes"), appleCredit("2", "Other Artist")]);
  mockSources(t, { appleSearch: [wrongCredit, bothCredits], bandcampArtist: "Other Artist" });
  const [result] = await searchAllReleases("Keepsakes", { appleArtistId: "1" });
  assert.equal(result.deepLinks.apple_music, "https://music.apple.com/us/album/207");
});

test("cross-source sync retains both links for a verified release by the same artist", async (t) => {
  const apple = album("301", "Shared Title", "Keepsakes", [appleCredit("1", "Keepsakes")]);
  delete apple.attributes.recordLabel;
  mockSources(t, { appleSearch: [apple], appleScoped: [apple], bandcampArtist: "KEEPSAKES" });
  const results = await searchAllReleases("Keepsakes", { appleArtistId: "1" });
  assert.equal(results.length, 1);
  assert.equal(results[0].deepLinks.apple_music, "https://music.apple.com/us/album/301");
  assert.equal(results[0].deepLinks.bandcamp, "https://keepsakes.bandcamp.com/album/shared-title");
});
