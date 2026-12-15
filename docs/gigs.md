# Gigs and area alerts

Signed-in users can add gigs by hand, import an `.ics` file or subscribe to an approved public calendar. Gigs and calendar subscriptions are private to the account that adds them. Demo changes stay in separate browser storage and Reset clears them.

## Set up a calendar

- An artist calendar uses its name as the artist credit unless you set a different credit. A label or venue calendar can supply `X-ARTIST` for individual shows (repeated properties or a comma-separated list). If it has no artist credits, an exact event title can match a confirmed artist. Partial titles and descriptions never trigger alerts.
- `X-CITY` and `X-AREA` take precedence over a calendar’s defaults. Set defaults only for calendars that cover one city or area. A venue address is displayed but is not used to guess the city or a neighbourhood. An alert requires a confirmed Library artist and an exact match to the saved city and, if entered, one of the saved areas.
- Re-import an updated file under the same name and type. BandRaven uses the iCalendar `UID` within a source and respects `SEQUENCE` and modification timestamps. It accepts explicit cancellations (`STATUS:CANCELLED` or `METHOD:CANCEL`), even without a new date. An event disappearing from a feed or file does not cancel it. A feed can be incomplete or only list some dates.
- UTC instants, IANA time zones, floating times with a calendar default, and all-day dates are supported. Entries with custom `VTIMEZONE` identifiers that are not actual IANA zones, recurring entries and exceptions are skipped. The file limit is 512 KB and 500 entries per check. Each account can add up to 10 calendars and 250 manual entries.
- New gigs, changes and cancellations appear in Area alerts. Marking shown alerts as read does not mark a newer revision as read. Optional browser notices are available while that tab is open if the browser grants permission. Gigs does not send email or push notifications to a closed tab.

## Approve a public feed

Set `BANDRAVEN_GIG_FEEDS` in the server environment to a JSON array, for example:

```json
[
  {"key":"example-venue","kind":"venue","name":"Example Venue","url":"https://calendar.example.test/shows.ics","city":"Berlin","zone":"Europe/Berlin"}
]
```

Replace the example with an official, public iCalendar endpoint you have permission to read. A subscription needs a user’s explicit opt-in. The server does not accept user-supplied fetch URLs, proxies, redirects, query strings, cookies, credentials, nonstandard ports or IPv6-only endpoints. The exact configured HTTPS URL is fetched over a validated public IPv4 address with hostname certificate verification. Keep each key stable for the same calendar. Remove a key to stop automatic checks for it. Previously imported gigs stay until the user removes the calendar or they expire.

[The optional scheduled job](event-refresh.md) calls `refreshGigs()` for up to 10 due subscriptions per pass. It runs only when triggered. Each subscription is due again after six hours. Five minutes must pass before manually retrying a calendar. Failed refreshes keep the last successful import.

## Verify in isolation

Run `npm run build`, then `node --test tests/gigs.test.mjs tests/gigs.http.test.mjs`. Set `BANDRAVEN_TEST_PG_BIN` to exercise the mounted routes against a disposable Unix-socket cluster. The fixture blocks provider and mail traffic and uses synthetic calendar and mailbox responses. Set `BANDRAVEN_TEST_GIG_BROWSER=1` to also run the Chromium suite on that isolated server. `BANDRAVEN_TEST_CHROMIUM` optionally selects an existing executable. To keep screenshots, set `BANDRAVEN_TEST_GIG_SCREENSHOTS` to a new directory outside the checkout.
