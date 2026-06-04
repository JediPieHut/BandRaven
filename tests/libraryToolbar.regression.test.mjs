import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const librarySource = await readFile(resolve(root, "br/library.js"), "utf8");
const screensSource = await readFile(resolve(root, "br/screens.css"), "utf8");

test("library add actions live inline with the search bar", () => {
  assert.ok(librarySource.includes("libAddArtistFromSearch"), "artist add button is rendered from search");
  assert.ok(librarySource.includes("libAddLabelFromSearch"), "label add button is rendered from search");
  assert.ok(librarySource.includes('addFromLibrarySearch("artist"'), "artist add action uses search text");
  assert.ok(librarySource.includes('addFromLibrarySearch("label"'), "label add action uses search text");
});

test("library no longer renders separate column add inputs", () => {
  ["libAddArtistInput", "libAddLabelInput", "libAddArtistBtn", "libAddLabelBtn"].forEach((id) => {
    assert.equal(librarySource.includes(id), false, `${id} has been removed from library markup`);
  });
});

test("library toolbar keeps search, add, match, and upload controls aligned", () => {
  assert.ok(screensSource.includes(".lib-add-search"), "search/add group has layout styles");
  assert.ok(screensSource.includes(".lib-inline-add"), "inline add actions have layout styles");
  assert.ok(screensSource.includes("#libSyncIdentities"), "match button alignment is explicitly styled");
  assert.equal(screensSource.includes(".lib-upload-hint"), false, "upload hint no longer breaks toolbar alignment");
});
