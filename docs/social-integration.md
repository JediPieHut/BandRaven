# Friends and artist sharing: integration notes

Friends and artist sharing are already integrated in the December candidate. For a backport, use a separate checkout and preserve these hooks alongside the target's shell and Library changes:

- `src/index.ts`: import `socialRoutes` from `./routes/social.js` and mount it with `app.route("/", socialRoutes)` alongside the other route modules. Keep `/share/artist` and `/api/social/*` reachable. The module handles its own session checks and makes only the artist preview public.
- `src/db/migrate.ts`: import and call `ensureSocialSchema(client)` after creating `users`, `watchlist_artists` and `releases`. Startup creates the five social tables idempotently without backfilling data or enabling sharing. Use startup migrations, not `drizzle-kit push`, for this change.
- `BandRaven.html`: load `br/social.css` after `br/screens.css` and `br/social.js` after `br/app.js`, before the app boots.
- `br/app.js`: keep the account-only `friends` item in the desktop and mobile nav and call `BR.social?.initialRoute()` after the demo branch exits. Keep the existing `BRPlayerDock` module untouched.
- `br/releases.js`: mount `BR.social?.mountListeningShare` beside the release detail player entry. It takes the actual account release ID, not a track, provider URL, or play event. Consent travels with the existing signed-in session projection. There is no separate consent request from the release detail or dock.
- `br/library.js`: include `BR.social?.shareButton(item)` in the expanded **artist** row only. It takes the saved artist's `id` and `name`. It is not a label, release, or demo action.

For a reachable HTTPS environment set the existing `PUBLIC_HOST` to the canonical hostname, with no scheme or path, and use that same host in the browser. The server uses it for the invite URL, artist share URL and QR, not the forwarded host header. Loopback URLs only open from the test machine. Scanning with a physical phone requires a base URL the phone can reach. The token is in the fragment, never in the request URL. Do not log request headers or bodies for these routes. The already-installed server `qrcode` dependency emits the PNG. The browser has no QR library.

## Disposable verification

Set `BANDRAVEN_TEST_PG_BIN` to a directory with `initdb` and `pg_ctl`. Set `LD_LIBRARY_PATH` if the binaries need it. The fixture creates its own Unix socket and blocks app-side external sockets and provider fetches. Chromium can only reach the loopback server and browser-routed test fixtures. Tests use fictional accounts.

```sh
npm run build
BANDRAVEN_TEST_BROWSER=1 BANDRAVEN_TEST_MERGED_E2E=1 \
  node --test tests/social.http.test.mjs
BANDRAVEN_TEST_PUBLIC_HOST=1 node --test tests/social.http.test.mjs
```

Chromium opens and interacts with a routed provider frame without recording any listening. It then tests manual sharing and revocation on a real account release. The artist share test verifies the native share payload with a stub, reads the actual browser clipboard, decodes the rendered PNG, and opens that URL. The HTTP-only run also tests simultaneous Follow requests. No OS share sheet, physical camera, public deployment or live music provider is tested.

## Boundaries

- Invites expire in 24 hours and are consumed only when a new request is saved. Creating a new invite replaces the old one. Before accepting a request, compare the generated Friends name with the name your friend tells you. It is not proof of identity. Sending a request reveals this generated name, not your account name, email or avatar.
- Following and manual listening shares are off independently. The following setting shares up to 100 artist names with accepted friends. For listening, turn on **Allow manual listening shares** in Friends, then choose **Share what I’m listening to** on an account release. Accepted friends see the artist and release as **User-shared**. Native audio stays demo-only. Neither playing a preview nor opening or interacting with a provider embed records a play.
- Friends see up to 20 releases shared in the last 7 days and after the friendship was accepted. Revoking consent blocks subsequent reads immediately and clears stored shares. An already-open activity panel refreshes every 3 seconds while visible and clears on tab hide or refresh failure. Expired shares are hidden and cleared on the next manual share. Already viewed information cannot be recalled.
- Direct shares disappear for the recipient when the friendship is removed. Revoke independent public links separately. Anyone who gets a public link can open the artist preview until it expires or is revoked. Links and direct shares expire after 7 days. Expired shares are hidden and cleared on the sender's next share. Unfollowing the source artist or deleting its owner also removes the share. Following a share never subscribes the recipient to the sender.
- Only one supported public artist identity is shared, including canonical MusicBrainz artist UUIDs. URLs lose tracking parameters and user-provided slugs. Follow preserves provider IDs and existing library limits. If an existing artist has the same name but no profile, attaching the shared profile requires a separate confirmation. Conflicting IDs are rejected. Sharing and following do not fetch providers or start release sync.
- After a successful invite redemption or Follow, the app removes the token from the current URL. For signed-out artist previews, the sign-in link carries the token into the app and removes it from the preview history entry.
- Wiping the library in Settings also clears the account’s generated Friends name, requests, friendships, invites and shares. It does not delete the account or another person’s already-followed artist.
- Friends and artist sharing are account-only features, apart from the public artist preview. They do not open registration or change billing. The signed-out launch waiting list is separate.
