# BandRaven Launch Checklist

Updated: 2026-06-04

## Launch Verdict

Ready with monitoring after the manual payment and email smoke tests pass.

Current public deployment checks:

- `/health`: must return HTTP 200 with `{ "ok": true }`.
- `/ready`: must return HTTP 200 with `ok: true`, no `errors`, and only accepted warnings.
- Current accepted warning: `APPLE_TOKEN_ENCRYPTION_KEY` is missing in production. Add it in Railway before launch to remove this warning.

## Must Pass Before Public Launch

1. Production environment
   - Confirm Railway runs from `main`.
   - Confirm `NODE_ENV=production`.
   - Confirm `PUBLIC_HOST=bandraven.com`.
   - Confirm `ALLOWED_ORIGINS=https://bandraven.com,https://www.bandraven.com`.
   - Confirm `DATABASE_URL`, `ENCRYPTION_KEY`, and `APPLE_TOKEN_ENCRYPTION_KEY` are set.

2. Database
   - Run migrations before opening signups.
   - Confirm `/ready` reports `checks.database.ok: true`.
   - Keep a current Railway/Postgres backup or restore point.

3. Auth and account lifecycle
   - Register a fresh test account.
   - Verify email delivery.
   - Sign out and sign back in.
   - Trigger forgot-password and complete a reset.
   - Confirm session persists after browser refresh.

4. Billing
   - Start monthly checkout from Settings.
   - Complete Stripe checkout with a test customer.
   - Confirm the webhook updates the user to `pro`.
   - Open the Stripe customer portal.
   - Cancel or downgrade and confirm BandRaven reflects the new status.

5. Music workflow
   - Add at least one artist and one label.
   - Run a release sync.
   - Confirm partial-source states are understandable.
   - Open a Bandcamp player.
   - Open an Apple-only preview without the large Apple iframe taking over the card.
   - Add one release to the purchase list and open its player/action links.

6. Admin owner console
   - Sign in as the verified owner configured in the private `BANDRAVEN_ADMIN_EMAIL` environment variable.
   - Open Admin.
   - Confirm Launch Diagnostics is visible.
   - Confirm readiness shows Ready or only accepted warnings.
   - Export CSV once; confirm it has no email column. Search by account ID, username, or display name, not email.
   - Set `BANDRAVEN_FEATURE_TESTER_EMAILS` to a comma-separated list in the private runtime environment. Add the owner to this list only if they should also have Bandcamp import access. Missing or blank values grant no access. The legacy admin flag is not an access grant.
   - The manual digest trigger requires the owner's session and the `ADMIN_SECRET` header. The scheduled digest is unaffected.
   - After a privacy release, verify the edge serves the new shell and `/sw.js`; invalidate any old cached JavaScript URLs at the edge.

## Can Ship And Monitor

- Occasional provider misses from Bandcamp, Apple Music, Discogs, or label-hosted releases.
- Weekly digest first production run, as long as manual email smoke passes.
- Matching false negatives, as long as new cases become fixtures before logic changes.

## Launch Blockers

- `/ready` returns HTTP 503.
- Stripe checkout works but webhook does not update subscription state.
- Registration or password reset emails do not arrive.
- Production CORS fails for `https://bandraven.com`.
- Release sync crashes the process instead of showing a degraded result.
