import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const releasesSource = await readFile(resolve(root, "br/releases.js"), "utf8");
const screensSource = await readFile(resolve(root, "br/screens.css"), "utf8");

test("release thumbnail cards expose the expected actions", () => {
  ["rel-del", "rel-queue", "rel-buy", "rel-unfollow"].forEach((className) => {
    assert.ok(releasesSource.includes(className), `${className} action is rendered`);
  });
});

test("release thumbnail actions separate save and destructive controls", () => {
  assert.ok(releasesSource.includes("rel-save-actions"), "playlist and buy list controls are grouped together");
  assert.ok(releasesSource.includes("rel-danger-actions"), "delete and unfollow controls are grouped separately");
  assert.ok(releasesSource.includes("Playlist"), "playlist action has visible text");
  assert.ok(releasesSource.includes("Buy list"), "purchase action has visible text");
  assert.equal(releasesSource.includes("rel-acts"), false, "old ambiguous icon grid is not rendered");
});

test("release header search matches the shared search/add pattern", () => {
  assert.ok(releasesSource.includes('class="search rel-header-search"'), "release search uses shared search styling");
  assert.ok(releasesSource.includes("rel-header-search-wrap"), "search and add action are grouped inline");
  assert.ok(screensSource.includes(".rel-header-search-wrap"), "search group has layout styles");
  assert.ok(screensSource.includes("flex: 1 1 420px"), "release search can grow across the header");
});

test("release cards no longer render duplicate hover metadata strips", () => {
  assert.equal(releasesSource.includes("rel-strip"), false);
  assert.equal(screensSource.includes(".rel-strip"), false);
});

test("label thumbnails show feedback before release requests resolve", () => {
  const loadingIndex = releasesSource.indexOf("renderLabelDetailLoading(label, node)");
  const requestIndex = releasesSource.indexOf("window.API.getLabelReleases(labelId)");
  assert.ok(loadingIndex > -1, "label detail loading state is rendered");
  assert.ok(requestIndex > -1, "label releases are requested");
  assert.ok(loadingIndex < requestIndex, "loading state appears before the API request resolves");
  assert.equal(releasesSource.includes("Promise.all([\n      window.API.getLabelReleases(labelId)"), false, "release loading is not blocked on label metadata refresh");
  assert.ok(releasesSource.includes("lbl-card-loading"), "clicked label card gets a busy state");
  assert.ok(screensSource.includes(".lbl-loading-card"), "loading detail has visible placeholder styles");
});

test("artist-wide delete removes releases before unfollowing the artist", () => {
  const releaseDeleteIndex = releasesSource.indexOf("window.API.deleteArtistReleases(artistId)");
  const artistDeleteIndex = releasesSource.indexOf("window.API.deleteArtists([artistId])");
  assert.ok(releaseDeleteIndex > -1, "artist release deletion is called");
  assert.ok(artistDeleteIndex > -1, "artist unfollow is called");
  assert.ok(releaseDeleteIndex < artistDeleteIndex, "releases are removed before the artist row");
});

test("release card hover does not move the card", () => {
  const hoverRule = screensSource.match(/\.rel-card:hover\s*\{[^}]*\}/)?.[0] || "";
  assert.equal(hoverRule.includes("transform"), false);
});

test("loading state renders shimmer skeleton cards (not a spinner)", () => {
  assert.ok(releasesSource.includes("function skeletonHTML"), "skeleton renderer exists");
  assert.ok(releasesSource.includes("? skeletonHTML()"), "loading view renders skeletons");
  assert.ok(releasesSource.includes("_loadedOnce"), "skeleton shows until the first release load resolves");
  assert.ok(screensSource.includes(".skel-art") && screensSource.includes(".shimmerbg"), "skeleton + shimmer styles present");
  assert.ok(screensSource.includes("skelSweep"), "shimmer animation defined");
});

test("releases grid has a filter + sort toolbar", () => {
  assert.ok(releasesSource.includes("rel-filter-bar"), "filter bar markup present");
  assert.ok(releasesSource.includes("function filterAndSort"), "filterAndSort applied to releases");
  assert.ok(releasesSource.includes("rel-type-pill") && releasesSource.includes("rel-src-pill"), "type and source pills present");
  assert.ok(releasesSource.includes("rel-sort-select"), "sort control present");
  assert.ok(screensSource.includes(".rel-filter-bar") && screensSource.includes(".rel-fpill"), "toolbar styles present");
});

test("source pills map to canonical deepLinks keys (apple_music, not apple)", () => {
  assert.ok(releasesSource.includes('APPLE: "apple_music"'), "Apple maps to apple_music");
  assert.ok(releasesSource.includes('BANDCAMP: "bandcamp"') && releasesSource.includes('DISCOGS: "discogs"'), "Bandcamp/Discogs mapped");
});

test("filter persistence + filter-empty is distinct from the activation flow", () => {
  ["br_rel_sort", "br_rel_types", "br_rel_srcs"].forEach((k) => {
    assert.ok(releasesSource.includes(k), `${k} persisted to localStorage`);
  });
  assert.ok(releasesSource.includes("function filterEmptyHTML"), "filter-empty message renderer exists");
  assert.ok(releasesSource.includes("No releases match your filters"), "filter-empty copy present");
  // The activation/empty flow must only fire when there are genuinely no releases.
  const emptyGuard = releasesSource.indexOf("if (!liveReleases.length) return emptyHTML();");
  assert.ok(emptyGuard > -1, "emptyHTML gated on an empty radar, not on filtered-to-zero");
});

test("each card shows a release-type badge", () => {
  assert.ok(releasesSource.includes("rel-type-badge"), "type badge rendered on cards");
  assert.ok(releasesSource.includes("function typeBadgeLabel"), "type label helper exists");
  assert.ok(screensSource.includes(".rel-type-badge"), "type badge styled");
});

test("grid visibility window follows the plan, not a hardcoded 3 months", () => {
  assert.equal(releasesSource.includes("threeMonthsAgo"), false, "no hardcoded 3-month cutoff");
  const grid = releasesSource.indexOf("function gridHTML");
  const usesWindow = releasesSource.indexOf("activeMonthsBack()", grid);
  assert.ok(grid > -1 && usesWindow > grid, "gridHTML derives its cutoff from activeMonthsBack()");
});
