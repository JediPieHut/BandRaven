# Turnaround Decision Log

Running log of product/engineering decisions made during the SaaS turnaround.
Newest first. Format: decision → why → reversal cost.

## 2026-06-09

**D8. Empty releases state is now the activation flow.**
Why: new users landed on a blank app with instructions instead of an action
(`showOnboarding()` was a no-op). Paste artists → add → match → first sync in
one click is the shortest path to the aha moment.
Reversal: trivial (frontend only).

**D7. Removed "fairer discovery platform / producer exposure" mission copy.**
Why: BandRaven is a release radar, not an exposure platform — the copy
overpromised a mission the product doesn't deliver, violating the
no-overpromise principle. Kept the honest support framing ("built and run by
one person", "Support monthly"). Paywall modals now state the concrete limit
and the concrete unlock.
Reversal: trivial, but the proCopy regression test now pins the new framing.

**D6. Landing leads with "artists and labels you actually follow" + real plan gates.**
Why: previous eyebrow said "for music lovers" (explicitly banned positioning);
pricing cards listed vague features ("smarter filters") that didn't match the
actual gates. Cards now state 10 artists / 2 labels / 3-month window free, and
unlimited / 12-month / auto-sync / playlist export Pro, plus the $60 yearly
price that existed in checkout but was invisible on the landing page.
Reversal: trivial.

**D5. Free lookback set to 90 days (was an unenforced "30").**
Why: the 30-day free limit was never enforced — every user actually got the
3-month default, and any client could request 12 months. Enforcing 30 days
would have made first sync feel dead for small libraries (activation killer).
90 days matches real behavior, is honest, and preserves the Pro gate (12
months + label deep-dives). NOTE: plan-shape adjacent — flagged for Brooke's
veto, but it loosens nothing in practice.
Reversal: one constant in `src/utils/plans.ts`.

**D4. Plan lookback is enforced server-side at all four entry points.**
Why: feed, bulk sync, artist sync, and label sync all accepted arbitrary
`months` from the client. Label deep-dives (up to 120 months) are now Pro-only.
Reversal: remove the `maxMonths` argument from `clampMonths` call sites.

**D3. Account deletion cancels the Stripe subscription first.**
Why: deleting a paying account left an orphaned subscription that kept
charging someone who could no longer log in — a guaranteed chargeback and
trust disaster. Cancellation is immediate (not period-end) because the account
and its data are gone.
Reversal: n/a (this is strictly correct).

**D2. Stripe webhooks are idempotent; `past_due` keeps Pro.**
Why: Stripe retries deliveries — replayed events must not re-run state
changes, so event IDs are persisted in `stripe_webhook_events` (also the
billing audit trail the known-issues doc called for). `past_due` no longer
downgrades instantly: Stripe retries cards for days; an instant downgrade over
one bounced card reads as a billing bug. Only a genuinely ended subscription
downgrades.
Reversal: forward-fix only; the table is additive (no destructive migration).

**D1. Shared release catalog is only trusted for 24h.**
Why: any cached rows for an artist used to skip the live provider search
forever, so releases newer than the last live search silently never appeared.
A release radar hiding releases via its own cache is the worst trust failure
the product can have. Stale rows are still used as a fallback when a live
search returns nothing (provider outage tolerance).
Reversal: tune `CATALOG_FRESH_MS` in `src/routes/library.ts`.
