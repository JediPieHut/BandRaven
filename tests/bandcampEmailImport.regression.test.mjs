import assert from "node:assert/strict";
import test from "node:test";

import { __bandcampEmailImportTestInternals } from "../dist/services/bandcampEmailImport.js";

const { extractBandcampPurchase } = __bandcampEmailImportTestInternals;

test("Bandcamp receipt parser extracts artist and release from purchase subject", () => {
  const parsed = extractBandcampPurchase({
    uid: 42,
    messageId: "receipt-42@example.test",
    subject: "Your purchase of Midnight Tools by DJ Example",
    text: "Download it here: https://djexample.bandcamp.com/album/midnight-tools",
    html: "",
    receivedAt: new Date("2026-05-01T12:00:00Z"),
  });

  assert.equal(parsed.artistName, "DJ Example");
  assert.equal(parsed.releaseTitle, "Midnight Tools");
  assert.equal(parsed.bandcampUrl, "https://djexample.bandcamp.com/album/midnight-tools");
});

test("Bandcamp receipt parser falls back to artist slug when copy lacks a clean byline", () => {
  const parsed = extractBandcampPurchase({
    uid: 43,
    messageId: "receipt-43@example.test",
    subject: "Your Bandcamp download is ready",
    text: "Download: https://cool-artist.bandcamp.com/album/live-takes",
    html: "",
    receivedAt: null,
  });

  assert.equal(parsed.artistName, "Cool Artist");
  assert.equal(parsed.releaseTitle, null);
});
