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

test("Apple title enrichment abstains when same-credit editions have tied evidence", async (t) => {
  mockCatalog(t, [album("701", "Shared Title", "Keepsakes"), album("702", "Shared Title", "Keepsakes")]);
  assert.equal(await findAppleReleaseMatch("Keepsakes", "Shared Title", { releaseDate }), null);
});

function mockSources(t, { appleDown = false, discogsDown = false } = {}) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input);
    calls.push(url);
    if (url.hostname === "api.music.apple.com") {
      if (appleDown) return new Response(null, { status: 503 });
      assert.match(url.pathname, /\/artists\/71\/albums$/);
      return Response.json({ data: [
        { ...titleCollision, relationships: { artists: { data: [appleCredit('99')] } } },
        album("301", "Shared Title", "Keepsakes", [appleCredit('71')]), album("302", "Shared Title", "Keepsakes", [appleCredit('71')]),
      ] });
    }
    if (url.hostname === "api.discogs.com") {
      if (discogsDown) return new Response(null, { status: 429 });
      if (url.pathname === "/database/search") return Response.json({ results: [
        { id: 88, title: "The Keepsakes Band" }, { id: 90, title: "Keepsakes" },
      ] });
      if (url.pathname === "/artists/90/releases") return Response.json({ releases: [
        { id: 41, role: "Main", title: "Shared Title", released: releaseDate },
        { id: 42, role: "TrackAppearance", title: "Keepsakes", released: releaseDate },
      ] });
    }
    throw new Error("Unexpected request in offline fixture");
  });
  t.after(() => assert.ok(calls.every(url => ["api.discogs.com", "api.music.apple.com"].includes(url.hostname))));
  return calls;
}

test("artist sync keeps same-day editions and does not infer a provider link from shared title", async (t) => {
  mockSources(t);
  const releases = await searchAllReleases("Keepsakes", { appleArtistId: '71', discogsArtistId: 90, bandcampArtistHost: "keepsakes.bandcamp.com" });
  assert.deepEqual(releases.map(row => [row.title, row.deepLinks.apple_music || row.deepLinks.discogs]), [
    ["Shared Title", "https://music.apple.com/us/album/301"],
    ["Shared Title", "https://music.apple.com/us/album/302"],
    ["Shared Title", "https://www.discogs.com/release/41"],
  ]);
  assert.ok(releases.every(row => !row.deepLinks.bandcamp));
});

test("artist sync survives Apple failure and uses the selected Discogs ID", async (t) => {
  mockSources(t, { appleDown: true });
  const results = await searchAllReleases("Keepsakes", { appleArtistId: '71', discogsArtistId: 90 });
  assert.deepEqual(results.map(row => row.deepLinks.discogs), ["https://www.discogs.com/release/41"]);
});

test("artist sync survives Discogs rate limits without falling back to Bandcamp", async (t) => {
  mockSources(t, { discogsDown: true });
  const results = await searchAllReleases("Keepsakes", { appleArtistId: '71', discogsArtistId: 90 });
  assert.equal(results.length, 2);
  assert.ok(results.every(row => row.source === "apple_music"));
});

test("name-only artist sync does not guess any provider, even with one exact result", async (t) => {
  const calls = mockSources(t);
  const results = await searchAllReleases("Keepsakes");
  assert.deepEqual(results, []);
  assert.deepEqual(calls, []);
});
