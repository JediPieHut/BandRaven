# December sprint release checklist

Use this checklist for the integrated December candidate. The [roadmap](../PLAN.md) separates implemented work from future decisions. The June launch checklist, readiness audit and rollback runbook describe an earlier Railway launch. Do not use their deployment, sign-up or billing steps for this sprint.

## Release holds

- Keep public registration, checkout and analytics off. Do not send a launch email, enable paid support or publish DJ sets. The [waiting-list runbook](launch-waitlist.md) covers private review and withdrawal. A CSV export does not authorise a send.
- Keep scheduled Gigs and Signals refresh off unless separately approved and configured. Startup does not create an external timer. See the [refresh runbook](event-refresh.md) for private runtime settings, the lock and what to do with a partial result. Do not use a zero-attempt response as proof that calendar or mailbox access works.
- Keep the serving checkout untouched during rehearsal. Use a separate checkout, disposable PostgreSQL and fictional accounts. Confirm the serving commit and deployment target before any approved release. Verify a fresh backup and isolated restore, and record the known-good commit and rollback steps for that target before applying startup migrations. Do not assume a code rollback can also undo database changes.

## Verify the candidate

Run `npm run build` and `npm test` from the rehearsal checkout. A green default run can skip database and browser checks. Set `BANDRAVEN_TEST_PG_BIN` to a directory with `initdb` and `pg_ctl`, and install Chromium for Playwright. Check the report for the nested cases you wanted to run, not just the exit status.

| Area | Local gate |
| --- | --- |
| Discovery and Library | Follow the [discovery test setup](discovery-integration.md#bandcamp). Exercise search without writes, confirmation and reload, a non-followed history view, provider failure and tracklist import. Set `BANDRAVEN_TEST_ORGANISE_BROWSER=1` for the private library browser fixture. |
| Player and mobile | Set `BANDRAVEN_TEST_MERGED_E2E=1` for the [disposable Friends suite](social-integration.md#disposable-verification), which runs the [player spec](../tests/e2e/player-dock.spec.ts) in the app. Check navigation and collapse keep the same provider frame, a URL-only Bandcamp release links out, and demo audio advances after one retry. Check the mobile menu and dock together. |
| Gigs and Signals | Run the [Gigs](gigs.md#verify-in-isolation) and [Signals](signals.md#local-verification) fixtures, including their Chromium options. Check updates, cancellations, the refresh lock, partial results and repeat imports. |
| Friends and QR | Run the [Friends fixtures](social-integration.md#disposable-verification). Check mutual consent, QR preview before Follow, and that playing or opening a provider frame does not share activity. Verify revocation with separate sessions. |
| Waiting list | Run the [waiting-list fixture](launch-waitlist.md#local-verification). Check the form on phone and desktop, retry after a failed request, duplicate consent, actual CSV download, withdrawal and denials for non-owners. |

Fixture tests use controlled provider responses, synthetic mail and calendar data, and browser-decoded QR images. Report real provider coverage, audio on physical devices, camera scanning, provider terms and production behaviour separately. Do not test by joining the real waiting list or contacting a real mailbox without approval.

## After an approved deployment

Confirm the public origin serves the intended commit. Check `/health` and `/ready`, then check the signed-out landing page, demo entry and affected signed-in views using only authorised test accounts. Confirm closed registration and checkout. Check readiness separately from the browser, and check the edge separately from the origin if cached assets changed. If a gate fails, stop and use the recorded rollback plan for the verified target. Check readiness and the affected views again after rollback.
