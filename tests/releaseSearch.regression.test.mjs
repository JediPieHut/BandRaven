import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  __releaseSearchTestInternals,
  searchBandcampLabelReleases,
  withinWindow,
} from "../dist/services/releaseSearch.js";

const fixture = JSON.parse(
  await readFile(new URL("./fixtures/matching-benchmark.json", import.meta.url), "utf8")
);
const releaseSearchSource = await readFile(
  new URL("../src/services/releaseSearch.ts", import.meta.url),
  "utf8"
);

test("release title normalization regression fixtures", () => {
  for (const c of fixture.pureCases) {
    assert.equal(
      __releaseSearchTestInternals.preferredReleaseTitleKey(c.inputTitle),
      c.expectedPreferredKey,
      c.id
    );
    assert.equal(
      __releaseSearchTestInternals.appleTitleMatches(c.inputTitle, c.appleTitle),
      c.shouldAppleTitleMatch,
      c.id
    );
  }
});

test("release date window regression fixtures", () => {
  for (const c of fixture.windowCases) {
    assert.equal(
      withinWindow(
        {
          artistName: "Fixture Artist",
          title: c.id,
          releaseDate: c.releaseDate,
          releaseType: "Album",
          source: "fixture",
          coverUrl: null,
          label: null,
          genre: null,
          deepLinks: {},
          tracks: [],
          amEmbedUrl: null,
        },
        c.cutoff
      ),
      c.expectedWithinWindow,
      c.id
    );
  }
});

test("same-year precise dates replace synthetic year fallback dates during source merge", () => {
  const mergeReleaseDate = __releaseSearchTestInternals.mergeReleaseDate;

  assert.equal(
    mergeReleaseDate("2026-01-01", "2026-03-09"),
    "2026-03-09",
    "Apple/metadata precise date should replace a Bandcamp/Discogs year fallback"
  );
  assert.equal(
    mergeReleaseDate("2026-01-01", "2025-12-12"),
    "2026-01-01",
    "different-year dates should not be merged as precision fixes"
  );
  assert.equal(
    mergeReleaseDate("2026-01-15", "2026-03-09"),
    "2026-01-15",
    "real non-fallback dates should remain stable"
  );
});

test("Bandcamp rows are trust-gated backfilled with Apple source links", () => {
  assert.ok(
    releaseSearchSource.includes("bandcamp.filter((r) => !r.deepLinks.apple_music)"),
    "Bandcamp-only rows are considered for Apple enrichment"
  );
  assert.ok(
    releaseSearchSource.includes("findAppleReleaseMatch(r.artistName || artistName, r.title"),
    "Apple enrichment uses the existing artist/title matcher"
  );
  assert.ok(
    releaseSearchSource.includes("isYearFallbackDate(r.releaseDate) ? null : r.releaseDate"),
    "synthetic year fallback dates do not penalize exact Apple enrichment"
  );
});

test("matching telemetry exposes resettable counters", () => {
  __releaseSearchTestInternals.resetReleaseMatchingMetrics();
  assert.deepEqual(__releaseSearchTestInternals.getReleaseMatchingMetrics(), {
    totalLookups: 0,
    matchedCount: 0,
    abstainedCount: 0,
    dualSourceCount: 0,
    bandcampOnlyCount: 0,
    appleOnlyCount: 0,
    discogsOnlyCount: 0,
  });
});

test("Bandcamp label matching prefers label suffix pages over exact artist collisions", () => {
  const tokenRecords = __releaseSearchTestInternals.bandcampLabelCandidateScore(
    "Token",
    "Token Records",
    "https://tokenrecords.bandcamp.com"
  );
  const tokenArtist = __releaseSearchTestInternals.bandcampLabelCandidateScore(
    "Token",
    "Token",
    "https://tokenhiphop.bandcamp.com"
  );
  const sleepToken = __releaseSearchTestInternals.bandcampLabelCandidateScore(
    "Token",
    "Sleep Token",
    "https://sleeptoken.bandcamp.com"
  );

  assert.ok(tokenRecords > tokenArtist, "Token Records outranks the unrelated Token artist page");
  assert.equal(sleepToken, 0, "Sleep Token is not a Token label match");
  assert.equal(
    __releaseSearchTestInternals.bandcampRootKey("https://tokenrecords.bandcamp.com"),
    "tokenrecords"
  );
});

test("an unresolved explicit label host never falls back to another catalog or fetches the host directly", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    calls.push({ url, opts });
    return Response.json({ auto: { results: [
      { type: "b", name: "Fixture Label", id: 401, item_url_root: "https://fixturelabel.bandcamp.com" },
    ] } });
  });
  assert.deepEqual(await searchBandcampLabelReleases("Fixture Label", 12, { bandcampHost: "exact-catalog.bandcamp.com" }), []);
  assert.deepEqual(await searchBandcampLabelReleases("Fixture Label", 12, { bandcampHost: "example.test" }), []);
  assert.deepEqual(await searchBandcampLabelReleases("Fixture Label", 12, { bandcampHost: null }), []);
  assert.deepEqual(calls.map(c => [c.url, c.opts.redirect, c.opts.body && JSON.parse(c.opts.body).search_text]), [
    ["https://bandcamp.com/api/bcsearch_public_api/1/autocomplete_elastic", "error", "exact-catalog"],
  ]);
});

test("manual label discographies retain confirmed artist URLs but never guess missing release links", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    calls.push([url, opts.redirect]);
    if (url.endsWith("autocomplete_elastic")) return Response.json({ auto: { results: [
      { type: "b", name: "Catalog", id: 401, item_url_root: "https://exact-catalog.bandcamp.com" },
    ] } });
    if (url.endsWith("band_details?band_id=401")) return Response.json({ discography: [
      { title: "Confirmed", item_id: 501, band_id: 402 },
      { title: "No URL", item_id: 502, band_id: 403 },
      { title: "Untrusted URL", item_id: 503, band_id: 404 },
      { title: "Missing band", item_id: 504 },
    ] });
    if (url.endsWith("tralbum_id=501")) return Response.json({ bandcamp_url: "https://artist.bandcamp.com/album/confirmed" });
    if (url.endsWith("tralbum_id=503")) return Response.json({ bandcamp_url: "https://example.test/album/untrusted" });
    return new Response(null, { status: 404 });
  });
  const rows = await searchBandcampLabelReleases("Fixture Label", 12, { allTime: true, bandcampHost: "exact-catalog.bandcamp.com" });
  assert.deepEqual(rows.map(row => [row.title, row.deepLinks.bandcamp]), [
    ["Confirmed", "https://artist.bandcamp.com/album/confirmed"],
    ["No URL", undefined], ["Untrusted URL", undefined], ["Missing band", undefined],
  ]);
  assert.equal(calls.length, 5);
  assert.ok(calls.every(([url, redirect]) => url.startsWith("https://bandcamp.com/api/") && redirect === "error"));
});
