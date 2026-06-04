import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  __releaseSearchTestInternals,
  withinWindow,
} from "../dist/services/releaseSearch.js";

const fixture = JSON.parse(
  await readFile(new URL("./fixtures/matching-benchmark.json", import.meta.url), "utf8")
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
