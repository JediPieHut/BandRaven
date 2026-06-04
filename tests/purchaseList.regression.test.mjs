import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const purchaseSource = await readFile(resolve(root, "br/purchase.js"), "utf8");
const screensSource = await readFile(resolve(root, "br/screens.css"), "utf8");
const libraryRouteSource = await readFile(resolve(root, "src/routes/library.ts"), "utf8");

test("purchase list renders full-width information rows", () => {
  assert.ok(screensSource.includes(".pl-cols { width: 100%; max-width: none; }"));
  assert.ok(screensSource.includes("grid-template-columns: 56px minmax(220px, 1fr)"));
  assert.ok(purchaseSource.includes("pl-m"), "row metadata is rendered");
  assert.ok(purchaseSource.includes("sourcePills"), "row source chips are rendered");
});

test("purchase rows expose player and marketplace actions", () => {
  assert.ok(purchaseSource.includes("openPlayerCard"), "player card action exists");
  assert.ok(purchaseSource.includes("BR.player.showEmbed"), "Bandcamp embed can open from purchase");
  assert.ok(purchaseSource.includes("BR.player.playPreview"), "preview tracks can play from purchase");
  assert.ok(purchaseSource.includes("https://www.beatport.com/search"), "Beatport fallback search is available");
  assert.ok(purchaseSource.includes("https://www.discogs.com/search"), "Discogs fallback search is available");
});

test("purchase API enriches rows from linked releases", () => {
  assert.ok(libraryRouteSource.includes("beatportUrl: links.beatport || null"));
  assert.ok(libraryRouteSource.includes("appleMusicUrl: links.apple_music || null"));
  assert.ok(libraryRouteSource.includes("deepLinks:"));
  assert.ok(libraryRouteSource.includes("releasesById"));
});
