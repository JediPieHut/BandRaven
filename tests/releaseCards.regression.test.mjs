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
