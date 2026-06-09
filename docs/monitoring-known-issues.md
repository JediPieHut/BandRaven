# BandRaven Known Issues And Monitoring

Updated: 2026-06-09

## Known Issues

1. `APPLE_TOKEN_ENCRYPTION_KEY` production warning
   - Status: production `/ready` currently reports this as a warning.
   - Risk: Apple user tokens depend on the private-key fallback.
   - Action: add `APPLE_TOKEN_ENCRYPTION_KEY` in Railway and redeploy.

2. Artist-wide Bandcamp discovery can miss Bandcamp-only releases
   - Status: documented in `docs/ISSUE-artist-bandcamp-discovery.md`.
   - Risk: false negatives for some artist-wide searches.
   - Action: do not weaken trust gates. Add targeted fixtures and resolver improvements only.

3. Sync run status is not durable
   - Status: sync progress is mostly runtime-visible.
   - Risk: process restarts can lose detailed progress context.
   - Action: add persisted sync run records with source-level errors.

4. Stripe webhook event IDs are not persisted — RESOLVED 2026-06-09
   - Event IDs are stored in `stripe_webhook_events` with per-event summaries;
     replayed deliveries are skipped. `past_due` no longer downgrades instantly,
     and account deletion cancels the Stripe subscription.

## Daily Launch Monitoring

- Railway deploy state and recent logs.
- `/health` and `/ready`.
- Owner Admin Launch Diagnostics.
- Stripe webhook failures.
- Resend delivery failures.
- New account signups and verification completion.
- Sync failures by source.
- Support reports of missing releases or incorrect cards.

## Escalate Immediately

- `/ready` returns 503.
- Users cannot register, verify, or reset password.
- Stripe checkout completes but users remain free.
- Release sync crashes the server.
- Production CORS blocks the real frontend origin.

## Add As Regression Fixtures

- Wrong release matched to the wrong artist or label.
- Apple-only release that opens a disruptive Apple iframe.
- Bandcamp label-hosted release missed despite a stable label URL.
- Purchase-list row missing marketplace or player links.
- Artwork collision for label/artist name overlap.
