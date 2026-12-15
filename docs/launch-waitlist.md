# Launch waiting list

In BandRaven, sign in with the verified owner account and open **Settings → Admin → Launch waiting list**. The console shows the number of addresses, not a public list. Tester access and the legacy admin flag do not grant access.

- **Download CSV** exports email, consent time (UTC) and consent version. Keep downloads in private storage. The CSV prefixes formula-like values with an apostrophe for spreadsheet safety. If a mail tool reads the literal CSV values, it will also read that protective prefix. Do not feed this export directly into a sender.
- To handle a withdrawal, enter the address under **Email to remove**, choose **Remove address** and confirm. Also remove it from any saved export, or discard the old export and download a fresh one. Waiting-list entries are separate from accounts.
- The form does not verify address ownership or send email. Before any separately approved launch send, check that the addresses and consent versions are eligible and that withdrawals have been honoured. Do not reuse the list for newsletters or marketing without separate permission and consent checks.
- The privacy notice states that the legal basis is consent under Article 6(1)(a) of the GDPR. Remove an entry from the active list on withdrawal, after sending the launch email, or if the launch is cancelled, whichever comes first. Remove saved exports when the one-off purpose ends. Check the withdrawal link and the separate data-access link on the privacy page.

## Backport and configuration

The app's startup migration creates `launch_waitlist`. It does not change accounts, registration or billing. Keep both `launch-email-v1` constants (`br/waitlist.js` and `src/routes/launchWaitlist.ts`) in sync if the words beside the form change. Existing rows retain the notice version they agreed to.

In production, the POSTs require the canonical `https://PUBLIC_HOST` browser origin. Rate limits are per process: 25 attempts per minute per source and 100 per minute overall. The default uses the socket peer and ignores forwarded headers, so a reverse proxy shares one source bucket. Only if Cloudflare overwrites `CF-Connecting-IP` and cloudflared is the sole ingress to a loopback-only origin, pass `BANDRAVEN_WAITLIST_TRUST_CLOUDFLARE=1` through the server launcher's environment allowlist to use the visitor IP. Leave it unset otherwise. The limits and hidden bot field reduce abuse but cannot prove who submitted an address.

## Local verification

With Chromium already installed for Playwright and local PostgreSQL binaries available:

```sh
npm run build
BANDRAVEN_TEST_PG_BIN=/path/to/postgres/bin \
BANDRAVEN_WAITLIST_SCREENSHOTS=/absolute/path/outside/the/checkout \
node --test tests/launchWaitlist.http.test.mjs
```

Set `LD_LIBRARY_PATH` too if the binaries require it. The fixture starts its own Unix-socket cluster and loopback listener. It uses synthetic addresses and blocks external requests. Omit the screenshot variable when you only need the tests.
