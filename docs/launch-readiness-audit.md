# BandRaven Launch Readiness Audit

Updated: 2026-06-04

## Current Snapshot

- Main branch contains the matching, player, release-card, library-toolbar, purchase-list, and launch-readiness hardening work.
- Production `/health` and `/ready` are publicly reachable.
- Production `/ready` currently reports one warning: `APPLE_TOKEN_ENCRYPTION_KEY` is not set.
- Launch operating docs are now split into `docs/launch-checklist.md`, `docs/rollback-runbook.md`, `docs/support-faq.md`, `docs/monitoring-known-issues.md`, and `docs/legal-and-onboarding-copy.md`.

## Must Fix Before Launch

1. Production CORS must fail closed.
   - Risk: credentialed API routes could accept browser calls from untrusted origins if `ALLOWED_ORIGINS` is missing.
   - Status: fixed in this branch. Production now only allows configured origins.

2. Deployment must expose a real readiness check.
   - Risk: `/health` can return OK while the database or required launch configuration is broken.
   - Status: fixed in this branch. `/ready` checks launch config and database connectivity.

3. Required production secrets/config must be validated at startup.
   - Risk: broken auth email, billing, or CORS can remain invisible until first user action.
   - Status: fixed for core launch essentials: database, public host, CORS, email, Stripe checkout, Stripe webhooks, and Apple token encryption key format.

4. Stripe webhook coverage must be verified in the deployment environment.
   - Risk: checkout can succeed while subscription state does not update, breaking paid access.
   - Status: guarded by startup/readiness config; still needs one live Stripe test after deploy.

5. Email delivery must be verified on the production domain.
   - Risk: registration, verification, reset, and weekly digest flows silently degrade.
   - Status: guarded by startup/readiness config; still needs one real Resend/domain smoke test.

## Should Fix Soon

1. Add durable sync job state.
   - Current state: release sync progress is in-memory and background jobs survive source failures, but process restarts lose progress visibility.
   - Recommendation: persist sync runs with per-source status, started/finished timestamps, and last error summaries.

2. Add source-level sync diagnostics for user-visible partial results.
   - Current state: the backend isolates source failures, but the frontend mainly sees generic progress/result counts.
   - Recommendation: expose Apple/Discogs/Bandcamp degraded states in sync progress responses.

3. Add retry/backoff helper shared by external integrations.
   - Current state: several source calls have timeouts and localized retries, but behavior is inconsistent.
   - Recommendation: centralize retry policy with source names, timeout tags, and no retry on trust-gate failures.

4. Add webhook event idempotency storage.
   - Current state: Stripe updates are idempotent enough for subscription status, but events are not recorded.
   - Recommendation: store processed Stripe event IDs before expanding billing behavior.

5. Add deeper admin diagnostics for recent sync failures.
   - Current state: owner-only admin diagnostics now exposes launch readiness, database health, provider configuration flags, and release matching counters without leaking secrets.
   - Recommendation: next add recent sync failure summaries by provider once sync runs are persisted.

## Can Ship And Monitor

1. Bandcamp label-hosted release recovery.
   - Current state: benchmarked at 25/25 with no false positives in the latest run.
   - Monitor: label-page API flakiness and source-specific false negatives.

2. Weekly digest scheduler.
   - Current state: DB-backed run keys prevent duplicate scheduled sends.
   - Monitor: failed email counts and scheduler logs after first production run.

3. Release matching trust gates.
   - Current state: benchmark covers abstain, false-positive traps, dual-source cards, and label-hosted Bandcamp cases.
   - Monitor: new false negatives should become fixtures before matcher changes.

4. Apple/Discogs partial coverage.
   - Current state: missing provider secrets degrade coverage but no longer make readiness ambiguous.
   - Monitor: `/ready` warnings and `/status` user-facing provider state.
