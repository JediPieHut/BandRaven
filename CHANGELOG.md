# Changelog

## Unreleased

### Turnaround batch 1 (2026-06-09)

- Fixed the shared release catalog hiding new releases: cached rows are now only trusted for 24h before a live provider search re-runs (stale rows remain a fallback when providers are down).
- Stripe webhooks are idempotent: event IDs are persisted in the new `stripe_webhook_events` table (additive migration) and replayed deliveries are skipped; per-event summaries give a billing audit trail.
- `past_due` subscriptions stay on Pro while Stripe retries the card; only a genuinely ended subscription downgrades.
- Account deletion now cancels the user's Stripe subscription before removing the account.
- Plan lookback windows are enforced server-side at every entry point (feed, bulk sync, artist sync, label sync); free is an honest 3 months, label deep-dives beyond 12 months are Pro-only.
- Landing and Pro copy rewritten around the real positioning: artists + labels, the boring checking automated, concrete plan gates, visible $60/year price, no "fairer discovery platform" overpromise. Copy regression tests pin the new principles, including a banned-hype-vocabulary check.
- The empty releases state is now an activation flow: paste artists → add to library → identity match → first sync in one click.

- Expanded release-matching benchmark coverage to 22 live cases split across development and holdout sets, plus 9 deterministic regression cases.
- Added benchmark harness support for abstain expectations, forbidden source links, required label titles, source-specific accuracy metrics, regression counts, and a retry for required Bandcamp label cases.
- Hardened matching logic with narrow, benchmark-proven fixes: dotted `E.P.` suffix normalization to `EP`, stronger Apple penalties for label/date disagreement, and rejection of weak Bandcamp artist-only substring matches.
- Added low-cost in-memory matching telemetry counters: `totalLookups`, `matchedCount`, `abstainedCount`, `dualSourceCount`, `bandcampOnlyCount`, `appleOnlyCount`, and `discogsOnlyCount`.
- Known weak spot: artist-wide Bandcamp discovery can miss Bandcamp-only releases that the direct artist/title resolver can find, such as Move D's `Musik fur Flugbegleiter`.
