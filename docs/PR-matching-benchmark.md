# PR: Harden release matching and add benchmark coverage

## Summary

This PR turns the release matching investigation into a repeatable benchmark and regression suite. It keeps the matcher conservative: wrong cards are treated as worse than missing cards.

## What changed

- Added deterministic regression fixtures and a live benchmark harness for Apple Music, Bandcamp, Discogs merge behavior, abstentions, and source reconciliation.
- Expanded benchmark coverage to 22 live cases split between development and holdout sets, plus 9 pure regression cases.
- Added harness checks for `shouldAbstain`, `forbiddenLinks`, `requiredTitles`, source-specific accuracy, regression counts, and label-case retry.
- Added narrow matcher fixes:
  - dotted `E.P.` normalizes to `EP`;
  - Apple matches are penalized when explicit label/date context disagrees;
  - Bandcamp artist-only fallback rejects weak substring matches.
- Added in-memory matching telemetry counters that can be exposed by a debug/admin endpoint later without storing user data.

## Benchmark result

Latest saved report: `benchmark-results/matching-latest.json`

- Development: 12/12
- Holdout: 10/10
- Combined live benchmark: 22/22
- Precision: 100%
- Recall: 100%
- F1: 100%
- Bandcamp accuracy: 100%
- Apple accuracy: 100%
- Dual-source card accuracy: 100%
- Regressions vs previous latest: 0

## Remaining risk

Artist-wide Bandcamp discovery can still miss some Bandcamp-only releases even when the direct artist/title resolver can find them. The concrete known example is Move D's `Musik fur Flugbegleiter`. This PR documents that gap separately and intentionally does not loosen matcher gates to hide it.

## Verification

- `npm run benchmark:matching`
- `npm run test:release-search`
- `npm run lint`
