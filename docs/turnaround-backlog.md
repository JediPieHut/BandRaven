# Turnaround Backlog

Prioritized execution backlog. Work top-to-bottom. Check items off as they land.
Companion to `turnaround-decisions.md`.

## Phase 1 — ship this week (trust + activation)

- [x] Fix stale catalog cache hiding new releases in bulk sync *(87baa9f)*
- [x] Stripe webhook idempotency (`stripe_webhook_events`) + `past_due` grace *(1d900af)*
- [x] Cancel Stripe subscription on account deletion *(1d900af)*
- [x] Enforce plan lookback server-side; free = honest 3 months *(d27931f)*
- [x] Landing + Pro copy aligned with positioning brief; yearly price visible *(2790a65)*
- [x] Actionable empty state: paste artists → add → first sync *(c5085c7)*
- [ ] Set `APPLE_TOKEN_ENCRYPTION_KEY` in Railway (ops task — `openssl rand -hex 32`,
      paste into Railway, redeploy, confirm `/ready` warning gone). **Owner: Brooke.**
- [ ] Invalidate other sessions on password reset/change (small auth hardening).

## Phase 2 — next 2 weeks (conversion + visible reliability)

- [ ] **Durable sync runs.** `sync_runs` table (id, user, started/finished, phase,
      per-source counts, per-source errors). Replace the in-memory progress maps;
      progress endpoint reads from DB; surviving restarts mid-sync. This also
      unblocks honest "degraded: Bandcamp timed out for 3 artists" messaging.
- [ ] **Post-sync digest prompt.** After a user's first successful sync with >0
      releases, one-time prompt: "Want this as a Friday email?" → sets
      `prefs.email + prefs.weekly`. The weekly digest is the retention loop and
      it's currently buried opt-in in Settings.
- [ ] **Admin: sync failure summary by provider.** Extend `/admin/diagnostics`
      with last-24h sync runs: per-source error counts, slowest artists, abstain
      rate (uses `sync_runs`).
- [ ] **Verify-email banner audit.** Confirm unverified users see a persistent
      nudge (digest silently skips them — they must not wonder why no email).
- [ ] Releases grid: respect the user's sync window in the client-side month
      filter (currently hard-coded to 3 months even for Pro's 12-month feed).
- [ ] Remove dead `globalThis._appleDisconnected` checks in `library.ts`
      (column `users.apple_disconnected` is the real mechanism).
- [ ] Remove `dist/` from git (build artifact; `.gitignore` it).

## Phase 3 — 30 days (retention + moat)

- [ ] **Sync throughput.** Bulk sync is serial with sleeps (~1.5s+/artist). A
      100-artist Pro library takes minutes. Batch 3–4 artists concurrently with
      a per-provider rate limiter. Do AFTER durable sync runs (visibility first).
- [ ] **Bandcamp false-negative fixtures.** Grow the benchmark holdout set from
      support reports (Move D case et al.); resolver improvements only, never
      looser trust gates.
- [ ] **Bandcamp email import as Pro differentiator.** Currently tester-only.
      Once IMAP support burden is understood, decide: Pro feature or cut.
- [ ] **Session sliding renewal.** 30-day fixed expiry logs out active users —
      silent churn. Extend expiry on activity.
- [ ] Purchase-list export (CSV) — already gated `bulkExport`, verify it works
      and is discoverable from the purchase page.
- [ ] Per-artist "last checked" timestamp surfaced in Library (trust: "when did
      you last look?").

## Explicitly NOT doing (cut list)

- New sources/integrations (Spotify, Beatport API, etc.) before sync visibility
  and throughput are fixed.
- Recommendation/discovery features of any kind — off-positioning.
- Public profiles/social features.
- Native/mobile apps; the responsive SPA is fine.
- Loosening matcher trust gates to chase recall.
- Trial periods or new pricing tiers — free tier IS the trial; $6/$60 stands.
