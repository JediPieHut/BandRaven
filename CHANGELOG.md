# Changelog

## Unreleased

- Expanded release-matching benchmark coverage to 22 live cases split across development and holdout sets, plus 9 deterministic regression cases.
- Added benchmark harness support for abstain expectations, forbidden source links, required label titles, source-specific accuracy metrics, regression counts, and a retry for required Bandcamp label cases.
- Hardened matching logic with narrow, benchmark-proven fixes: dotted `E.P.` suffix normalization to `EP`, stronger Apple penalties for label/date disagreement, and rejection of weak Bandcamp artist-only substring matches.
- Added low-cost in-memory matching telemetry counters: `totalLookups`, `matchedCount`, `abstainedCount`, `dualSourceCount`, `bandcampOnlyCount`, `appleOnlyCount`, and `discogsOnlyCount`.
- Known weak spot: artist-wide Bandcamp discovery can miss Bandcamp-only releases that the direct artist/title resolver can find, such as Move D's `Musik fur Flugbegleiter`.
