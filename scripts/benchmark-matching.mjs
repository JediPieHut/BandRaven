import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import "dotenv/config";

import {
  findAppleReleaseMatch,
  findBandcampRelease,
  findBandcampReleaseOnLabel,
  searchAllReleases,
  searchBandcampLabelReleases,
} from "../dist/services/releaseSearch.js";

const root = process.cwd();
const fixturePath = path.join(root, "tests/fixtures/matching-benchmark.json");
const outDir = path.join(root, "benchmark-results");
const latestPath = path.join(outDir, "matching-latest.json");
const fixture = JSON.parse(await readFile(fixturePath, "utf8"));
const previousLatest = await readFile(latestPath, "utf8").then((s) => JSON.parse(s)).catch(() => null);

const today = new Date().toISOString().slice(0, 10);
const startedAt = new Date().toISOString();
const onlyOffline = process.argv.includes("--offline");

function norm(s) {
  return String(s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, "");
}

function contains(actual, expected) {
  return norm(actual).includes(norm(expected));
}

function linkMap(row) {
  return row?.deepLinks || {};
}

function releaseMatches(row, expected) {
  if (!row) return false;
  if (expected.titleContains && !contains(row.title, expected.titleContains)) return false;
  if (expected.artistName && norm(row.artistName) !== norm(expected.artistName)) return false;
  if (expected.releaseDate && row.releaseDate !== expected.releaseDate) return false;
  for (const link of expected.requiredLinks || []) {
    if (!linkMap(row)[link]) return false;
  }
  for (const link of expected.forbiddenLinks || []) {
    if (linkMap(row)[link]) return false;
  }
  if (expected.forbiddenFuture && row.releaseDate && row.releaseDate > today) return false;
  return true;
}

function summarizeLinks(row) {
  const links = linkMap(row);
  return {
    bandcamp: Boolean(links.bandcamp),
    apple_music: Boolean(links.apple_music),
    discogs: Boolean(links.discogs),
    bc_album_id: links.bc_album_id || null,
  };
}

async function runCase(c) {
  const result = {
    id: c.id,
    tier: c.tier,
    genres: c.genres || [],
    kind: c.kind,
    passed: false,
    failureBucket: null,
    actual: null,
    expected: c.expectedRelease || c.expectedApple || c.expectedBandcamp || c.expectedLabel || null,
  };

  try {
    if (c.kind === "searchAllReleases") {
      const rows = await searchAllReleases(c.artistName, { monthsBack: c.monthsBack || 12 });
      const expected = c.expectedRelease || {};
      const match = expected.shouldAbstain ? null : rows.find((row) => releaseMatches(row, expected));
      const hasFuture = rows.some((row) => row.releaseDate && row.releaseDate > today);
      const forbiddenHit = (expected.forbiddenTitles || []).find((title) =>
        rows.some((row) => contains(row.title, title))
      );
      result.passed = expected.shouldAbstain
        ? rows.length === 0
        : Boolean(match) && !(expected.forbiddenFuture && hasFuture) && !forbiddenHit;
      result.actual = {
        count: rows.length,
        matched: match ? {
          artistName: match.artistName,
          title: match.title,
          releaseDate: match.releaseDate,
          source: match.source,
          links: summarizeLinks(match),
        } : null,
        sample: rows.slice(0, 5).map((row) => ({
          artistName: row.artistName,
          title: row.title,
          releaseDate: row.releaseDate,
          source: row.source,
          links: summarizeLinks(row),
        })),
      };
      if (!result.passed) {
        result.failureBucket = expected.shouldAbstain
          ? "should-abstain-but-matched"
          : hasFuture
            ? "future-date-leak"
            : forbiddenHit
              ? "should-abstain-but-matched"
              : "should-match-but-missed";
      }
    } else if (c.kind === "findAppleReleaseMatch") {
      const apple = await findAppleReleaseMatch(c.artistName, c.title, {
        labelName: c.labelName,
        releaseDate: c.releaseDate,
      });
      const expected = c.expectedApple || {};
      result.passed = expected.shouldAbstain
        ? apple === null
        : Boolean(apple)
          && (!expected.titleContains || contains(apple.title, expected.titleContains))
          && (!expected.releaseDate || apple.releaseDate === expected.releaseDate)
          && (!expected.labelContains || contains(apple.label, expected.labelContains))
          && (!expected.artistName || norm(apple.artistName) === norm(expected.artistName));
      result.actual = apple ? {
        artistName: apple.artistName,
        title: apple.title,
        releaseDate: apple.releaseDate,
        label: apple.label,
        links: summarizeLinks(apple),
      } : null;
      if (!result.passed) result.failureBucket = expected.shouldAbstain ? "should-abstain-but-matched" : apple ? "wrong-release-version" : "should-match-but-missed";
    } else if (c.kind === "findBandcampRelease") {
      const bc = await findBandcampRelease(c.artistName, c.title);
      const expected = c.expectedBandcamp || {};
      result.passed = expected.shouldAbstain
        ? bc === null
        : Boolean(bc)
          && (!expected.urlContains || bc.url.includes(expected.urlContains))
          && (!expected.albumId || bc.albumId === expected.albumId);
      result.actual = bc;
      if (!result.passed) result.failureBucket = expected.shouldAbstain ? "should-abstain-but-matched" : bc ? "wrong-entity" : "should-match-but-missed";
    } else if (c.kind === "findBandcampReleaseOnLabel") {
      const bc = await findBandcampReleaseOnLabel(c.artistName, c.title, c.labelName, {
        releaseDate: c.releaseDate,
        monthsBack: c.monthsBack || 12,
        allTime: Boolean(c.allTime),
      });
      const expected = c.expectedBandcamp || {};
      result.passed = expected.shouldAbstain
        ? bc === null
        : Boolean(bc)
          && (!expected.urlContains || bc.url.includes(expected.urlContains))
          && (!expected.albumId || bc.albumId === expected.albumId);
      result.actual = bc;
      if (!result.passed) result.failureBucket = expected.shouldAbstain ? "should-abstain-but-matched" : bc ? "wrong-entity" : "should-match-but-missed";
    } else if (c.kind === "searchBandcampLabelReleases") {
      let rows = await searchBandcampLabelReleases(c.labelName, c.monthsBack || 12);
      if (rows.length === 0 && (c.expectedLabel.requiredTitles || []).length > 0) {
        rows = await searchBandcampLabelReleases(c.labelName, c.monthsBack || 12);
      }
      const hasFuture = rows.some((row) => row.releaseDate && row.releaseDate > today);
      const forbiddenHit = (c.expectedLabel.forbiddenTitles || []).find((title) =>
        rows.some((row) => contains(row.title, title))
      );
      const missingRequired = (c.expectedLabel.requiredTitles || []).find((title) =>
        !rows.some((row) => contains(row.title, title))
      );
      result.passed = !(c.expectedLabel.forbiddenFuture && hasFuture) && !forbiddenHit && !missingRequired;
      result.actual = {
        count: rows.length,
        hasFuture,
        forbiddenHit: forbiddenHit || null,
        missingRequired: missingRequired || null,
        sample: rows.slice(0, 8).map((row) => ({
          artistName: row.artistName,
          title: row.title,
          releaseDate: row.releaseDate,
          links: summarizeLinks(row),
        })),
      };
      if (!result.passed) result.failureBucket = hasFuture ? "future-date-leak" : forbiddenHit ? "should-abstain-but-matched" : "should-match-but-missed";
    } else {
      result.failureBucket = "unknown-case-kind";
    }
  } catch (err) {
    result.failureBucket = "external-error";
    result.actual = { error: err instanceof Error ? err.message : String(err) };
  }

  return result;
}

function metricBlock(results) {
  const total = results.length;
  const passed = results.filter((r) => r.passed).length;
  const failed = total - passed;
  const falsePositives = results.filter((r) =>
    ["wrong-entity", "wrong-release-version", "should-abstain-but-matched", "future-date-leak"].includes(r.failureBucket)
  ).length;
  const falseNegatives = results.filter((r) => r.failureBucket === "should-match-but-missed").length;
  const precision = total ? (total - falsePositives) / total : 1;
  const recallDenominator = total - results.filter((r) => r.failureBucket === "should-abstain-but-matched").length;
  const recall = recallDenominator ? (recallDenominator - falseNegatives) / recallDenominator : 1;
  const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
  const buckets = {};
  for (const r of results) {
    if (!r.failureBucket) continue;
    buckets[r.failureBucket] = (buckets[r.failureBucket] || 0) + 1;
  }
  const sourceCase = (source) => results.filter((r) => {
    const expected = r.expected || {};
    return expected.requiredLinks?.includes(source)
      || (source === "apple_music" && r.kind === "findAppleReleaseMatch")
      || (source === "bandcamp" && (
        r.kind === "findBandcampRelease"
        || r.kind === "findBandcampReleaseOnLabel"
        || r.kind === "searchBandcampLabelReleases"
      ));
  });
  const sourceAccuracy = (source) => {
    const cases = sourceCase(source);
    return cases.length ? cases.filter((r) => r.passed).length / cases.length : 1;
  };
  const dualSourceCases = results.filter((r) => r.expected?.requiredLinks?.includes("bandcamp") && r.expected?.requiredLinks?.includes("apple_music"));
  return {
    total,
    passed,
    failed,
    top1Correctness: total ? passed / total : 1,
    precision,
    recall,
    f1,
    falsePositives,
    falseNegatives,
    abstentionRate: results.filter((r) => r.actual === null).length / Math.max(total, 1),
    wrongEntityRate: results.filter((r) => r.failureBucket === "wrong-entity").length / Math.max(total, 1),
    bandcampMatchAccuracy: sourceAccuracy("bandcamp"),
    appleMatchAccuracy: sourceAccuracy("apple_music"),
    dualSourceCardAccuracy: dualSourceCases.length ? dualSourceCases.filter((r) => r.passed).length / dualSourceCases.length : 1,
    failureBuckets: buckets,
  };
}

function regressionCount(previous, currentResults) {
  if (!previous?.results) return 0;
  const previousResults = [...(previous.results.development || []), ...(previous.results.holdout || [])];
  const previousById = new Map(previousResults.map((r) => [r.id, r]));
  return currentResults.filter((r) => previousById.get(r.id)?.passed === true && !r.passed).length;
}

function collectScenes(cases) {
  return Array.from(new Set(cases.flatMap((c) => c.genres || []))).sort();
}

const devCases = fixture.liveCases.development;
const holdoutCases = fixture.liveCases.holdout;
const liveResults = onlyOffline ? { development: [], holdout: [] } : {
  development: [],
  holdout: [],
};

if (!onlyOffline) {
  for (const c of devCases) liveResults.development.push(await runCase(c));
  for (const c of holdoutCases) liveResults.holdout.push(await runCase(c));
}

const allResults = [...liveResults.development, ...liveResults.holdout];
const report = {
  startedAt,
  finishedAt: new Date().toISOString(),
  fixturePath,
  offline: onlyOffline,
  representedGenres: collectScenes([...devCases, ...holdoutCases, ...fixture.pureCases]),
  counts: {
    pureCases: fixture.pureCases.length,
    windowCases: fixture.windowCases.length,
    development: devCases.length,
    holdout: holdoutCases.length,
  },
  metrics: {
    development: metricBlock(liveResults.development),
    holdout: metricBlock(liveResults.holdout),
    combined: metricBlock(allResults),
  },
  regressionCount: regressionCount(previousLatest, allResults),
  results: liveResults,
};

await mkdir(outDir, { recursive: true });
const stamp = startedAt.replace(/[:.]/g, "-");
const outPath = path.join(outDir, `matching-${stamp}.json`);
await writeFile(outPath, JSON.stringify(report, null, 2) + "\n");
await writeFile(latestPath, JSON.stringify(report, null, 2) + "\n");

function pct(n) {
  return `${(n * 100).toFixed(1)}%`;
}

console.log("BandRaven matching benchmark");
console.log(`Fixture: ${path.relative(root, fixturePath)}`);
console.log(`Output: ${path.relative(root, outPath)}`);
console.log(`Genres: ${report.representedGenres.join(", ")}`);
console.log(`Regressions vs previous latest: ${report.regressionCount}`);
for (const [name, metrics] of Object.entries(report.metrics)) {
  console.log(`${name}: ${metrics.passed}/${metrics.total} pass, top-1 ${pct(metrics.top1Correctness)}, precision ${pct(metrics.precision)}, recall ${pct(metrics.recall)}, F1 ${pct(metrics.f1)}`);
  console.log(`  source accuracy: Bandcamp ${pct(metrics.bandcampMatchAccuracy)}, Apple ${pct(metrics.appleMatchAccuracy)}, dual-source ${pct(metrics.dualSourceCardAccuracy)}`);
  if (Object.keys(metrics.failureBuckets).length) {
    console.log(`  failures: ${JSON.stringify(metrics.failureBuckets)}`);
  }
}

if (allResults.some((r) => !r.passed)) {
  console.log("Failed cases:");
  for (const r of allResults.filter((x) => !x.passed)) {
    console.log(`- ${r.id}: ${r.failureBucket}`);
  }
  process.exitCode = 1;
}
