# BandRaven Support FAQ

Updated: 2026-06-04

## Account

### I did not get my verification or reset email.

Ask the user to check spam and confirm the address. Then check Resend delivery logs for the recipient. If delivery failed, resend from the app or use the logged manual reset/verification link only after confirming account ownership.

### I cannot sign in.

Confirm the user has verified their email. If they forgot their password, use the reset flow. If 2FA is enabled and unavailable, treat recovery as a manual support case.

### I want to delete my account.

Users can delete their account in Settings. Owner admin can also delete a user account, but should only do this after a clear written request from that user.

## Billing

### Checkout opened but my plan did not upgrade.

Check Stripe for a completed Checkout Session. If it completed, check whether the webhook delivered successfully. If the webhook failed, replay it from Stripe. The expected app state is `subscription_status=pro`.

### I cancelled but still see Pro.

Check the Stripe subscription status and webhook delivery. BandRaven updates status from subscription events; replay the latest relevant event if needed.

### I want a refund.

Handle the refund in Stripe. BandRaven does not currently automate refund decisions.

## Release Tracking

### A release is missing.

Ask for artist, title, label, release date, and source URL. Check whether it is Bandcamp-only, Apple-only, label-hosted, a reissue, or a title variant. Add stable misses to the benchmark before changing matcher logic.

### The wrong artwork appears.

Ask for the release URL and the expected artwork URL. Check whether the issue is an artist/label name collision or a source artwork mismatch.

### The player does not load.

Check whether the release has a Bandcamp album embed, an Apple preview, or only an external link. Apple-only releases should use the compact BandRaven player path, not a large Apple iframe card.

## Admin

### What should I check each day after launch?

Open Admin and review Launch Diagnostics, recent user count, active sessions, Apple-connected users, and warnings. Then check Railway logs, Stripe webhook failures, and Resend delivery failures.
