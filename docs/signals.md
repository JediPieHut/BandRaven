# Release signals

The signed-in **Signals** page has an inbox, Upcoming, Radar, follow preferences, and publisher requests. These views are separate from the provider release catalogue and the demo. They do not update a follow, purchase or public listing.

- Inbox: Paste a newsletter excerpt or an HTTPS share link, import a feed file, or scan an opted-in mailbox. Review the parsed title, credits, stage and date alongside the evidence. Confirm, dismiss or return an item to review. Dismissal survives a repeat import. Deleting evidence removes the replay record as well.
- Upcoming: Shows confirmed announcements and preorders with dates on or after today (UTC). A feed’s posting date is not a release date. A later source can advance the stage, but does not replace reviewed title, credits, category or date. Correct conflicting metadata in Review.
- Radar: Matches exact, normalized artist or label credits against this account’s library names and aliases. Preferences can hide a follow or exclude remixes, compilations and unknown types. Radar can include notices awaiting review. Confidence describes the amount of parsed metadata, not verification of the publisher.
- Publisher requests: Artist and label suggestions and identity claims go to the configured owner’s review queue. The owner sees the submitter’s username, not their email, and cannot decide their own request. Accepting records the decision only. It grants no permissions and publishes nothing.
- Feeds: Import a UTF-8 RSS or Atom file from a publisher you trust (up to 512 KB and 200 entries). There is no feed URL fetcher. Non-HTTPS links, links with credentials, XML document types, and external entities are not resolved. A source link opens only when clicked.

The app stores per-account extracted metadata and source fingerprints in PostgreSQL, not full emails, feed files, or pasted text. A canonical Bandcamp album or track URL can group different sources. Other URLs need the same artist and title to group. Names alone do not link two distinct sources. Account deletion removes all Signals records. Library wipe removes inbox evidence and follow preferences but keeps publisher requests. Limits: 2,000 releases per account, 100 sources per release, and 10 pending requests or requests per day.

## Scheduled email sync

[The optional scheduled job](event-refresh.md) calls `syncScheduledReleaseSignals()` for up to five due mailboxes per pass. It returns counts (`attempted`, `added`, `duplicates`, `skipped`, `failed`) without user data. A result with `attempted: 0` does not verify end-to-end sync.

Release mail uses a separate **Email import** permission in Signals. Existing receipt auto-sync settings do not enable it. The account must have a verified address on the existing tester allowlist and an existing Gmail, iCloud, Outlook or Yahoo connection on TLS port 993. Scheduled scans require the **Allow scheduled scans** setting. Manual scans do not require a scheduled runner. Reconnecting clears release email consent. The runner claims due accounts in the database, attempts each scheduled mailbox at most once per six hours, and scans at most the newest 100 Bandcamp messages from the last 30 days. It does not import receipts or send mail. The classifier checks the From domain and release wording without authenticating the sender. Review notices before confirming them.

## Local verification

Run `npm run build`, then `node --test tests/signals.test.mjs tests/signals.http.test.mjs`. Set `BANDRAVEN_TEST_PG_BIN` to a directory with `initdb` and `pg_ctl` to run the HTTP tests with disposable PostgreSQL. Set `BANDRAVEN_TEST_BROWSER=1` to also run Chromium against that app. Tests block external app and browser traffic. The loopback IMAP fixture checks read-only commands without a mailbox or credentials.
