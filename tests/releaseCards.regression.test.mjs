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

test("release cards no longer render duplicate hover metadata strips", () => {
  assert.equal(releasesSource.includes("rel-strip"), false);
  assert.equal(screensSource.includes(".rel-strip"), false);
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
