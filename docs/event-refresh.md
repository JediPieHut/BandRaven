# Schedule Gigs and Signals refreshes

Gigs and Signals do not refresh on startup or register a timer. The weekly digest keeps its own schedule. Manual calendar and mailbox actions are separate from this job.

## Enable the job

1. In the app's runtime environment, set `BANDRAVEN_EVENTS_REFRESH_GIGS=1` for [subscribed calendars](gigs.md#approve-a-public-feed) or `BANDRAVEN_EVENTS_REFRESH_SIGNALS=1` for [mailboxes with scheduled-scan consent](signals.md#scheduled-email-sync). Set both only if both should run. Unset flags leave their pass disabled.
2. Provide `BANDRAVEN_EVENTS_REFRESH_TOKEN` to the app and scheduler through private runtime configuration. Use a dedicated random Base64URL token of at least 32 characters. Keep it out of the repo, URL, shell history and request logs. If a launcher passes only allowlisted variables, add these names to its allowlist before enabling the job.
3. Use one external timer on the app host. A 15-minute interval is a reasonable starting point. Each POST checks up to 10 due calendar subscriptions and five due mailboxes. Sources become due again after six hours. Use a direct PostgreSQL connection or session pooling for the advisory lock.

Send `POST /jobs/events-refresh` to the loopback origin so the request can wait for both passes without a public proxy timeout. The example expects the token and the app's loopback port (`BANDRAVEN_PORT`) in the scheduler environment. Pass the header on stdin rather than exposing the token in curl's arguments. Do not follow redirects or enable shell tracing.

```sh
: "${BANDRAVEN_EVENTS_REFRESH_TOKEN:?Missing scheduler token}"
: "${BANDRAVEN_PORT:?Missing loopback app port}"
printf 'header = "Authorization: Bearer %s"\n' "$BANDRAVEN_EVENTS_REFRESH_TOKEN" |
  curl -q --noproxy '*' --config - --silent --show-error --fail-with-body \
    --connect-timeout 5 --max-time 420 --request POST \
    "http://127.0.0.1:${BANDRAVEN_PORT}/jobs/events-refresh"
```

## Read the result

- `200` with `status: "ok"`: every enabled pass completed without reported failures. Counts of zero mean nothing was due or eligible, not that a provider was reached.
- `200` with `status: "partial"`: inspect `jobs.gigs` and `jobs.signals`. A failed stage does not block the other one. A stage may also report failed rows alongside successful writes. Alert on `partial` even though curl exits successfully.
- `409` with `status: "busy"`: another process holds the job lock. Let the next timer tick try again.
- `503`: the job could not run, lost its lock connection, or no enabled pass completed. Inspect the JSON and check database availability. A client timeout is not proof that the server stopped working.
- `401` means the bearer token is missing or incorrect. `404` means neither pass is enabled or the server token is missing or invalid.

To stop future scheduled runs, disable the external timer and unset the flags in the app environment.