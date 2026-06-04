# BandRaven Rollback Runbook

Updated: 2026-06-04

## Create A Launch Tag

After the final verification pass, tag the exact commit deployed to production:

```bash
git switch main
git pull origin main
git tag -a launch-2026-06-04 -m "BandRaven public launch candidate"
git push origin launch-2026-06-04
```

If another launch candidate is created on a later day, use that date instead.

## Fast Rollback

If a launch deploy is broken and Railway is deploying from GitHub:

```bash
git switch main
git pull origin main
git revert --no-edit <bad_commit_sha>
git push origin main
```

Use this for code-level regressions where the database schema remains compatible.

## Deploy Previous Known-Good Tag

If Railway supports redeploying a previous commit in the dashboard, redeploy the most recent known-good launch tag, for example:

```text
launch-2026-06-04
```

Prefer dashboard redeploy for urgent production recovery because it avoids creating new code changes during an incident.

## Database Caution

Do not roll back code across incompatible schema changes without checking migrations first. If a migration already ran and changed data shape, restore from backup or write a forward fix.

## Incident Notes Template

- Start time:
- Detection source:
- User impact:
- Current deploy SHA:
- Last known-good SHA/tag:
- Rollback action:
- Verification after rollback:
- Follow-up issue:
