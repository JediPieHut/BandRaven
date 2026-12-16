# BandRaven sprint roadmap

Decisions from the 15 December 2026 sprint. **In the candidate** means the code is in the integrated checkout. It does not mean the feature is live or tested against a live provider. Public registration stays closed. This sprint does not turn on checkout, analytics, a launch email, set publishing or payments. The [operator checklist](docs/sprint-release.md) covers verification and release holds.

## In the candidate

### Search before following

In Library and Releases, Enter searches for an artist or label. Show the candidates by kind and let the user choose and confirm the exact identity before saving. Search, ordinary paste, cancellation, no match and lookup failure must never add a follow. Keep explicit provider-link imports. Check ambiguous names and duplicates, and verify a confirmed follow after reload. See [discovery integration](docs/discovery-integration.md).

### Release discovery without Bandcamp scraping

Use confirmed catalogue IDs, release and track credits, and opted-in private notices. Keep Bandcamp storefront and purchase links, but do not scrape to fill missing catalogue data or playback IDs. Save a Bandcamp storefront only after the user confirms its name and type. A release URL does not prove who owns the storefront or performed on the release. Apply this rule to Chrome as well as the app. See [discovery integration](docs/discovery-integration.md#bandcamp) and the [extension guide](extension/README.md).

[Signals](docs/signals.md) adds a private inbox, upcoming releases and a library-matched radar. Users can review pasted notices and links, RSS/Atom files, and release notices from an eligible, opted-in mailbox. Group notices with supporting evidence under the same release and keep uncertain matches for review. The first implementation does not crawl publisher feeds or automatically follow related labels. The target is to catch releases announced only by a label when the artist credit is confirmed, without following the label's whole catalogue. Compare missed releases, false positives and duplicate alerts against known examples before expanding coverage.

### Release history and gigs

Open an artist or label's past year without following them first. Keep history separate from editing a library entry. Query by identity before paging, and keep results from a working provider when another fails. Catalogue gaps, partial dates and provider limits mean history is not a complete discography. The [MusicBrainz notes](docs/discovery-integration.md) describe the bounded window and partial-result behaviour.

[Gigs](docs/gigs.md) accepts manual gigs, iCalendar files and approved calendar subscriptions. Save more than one alert area for confirmed followed artists. Match explicit credits and saved locations. Do not infer a neighbourhood from a venue address or treat a disappeared calendar entry as a cancellation. There is no general gig crawler, background push or gig email. Calendar and eligible mailbox refreshes require a separately configured [scheduled job](docs/event-refresh.md).

### Private tracklists and library organisation

Paste a messy DJ post or upload text or CSV. Strip timestamps, numbering, commentary, links and separators before matching credits. **Follow recognised** is an explicit bulk action. It follows confident matches according to artist, label and remixer preferences. Skip duplicates and unknown identities. Ambiguous or partial matches need a profile choice and confirmation. A live review checks up to 15 credits at a time. This importer does not publish sets. See the [tracklist fixtures](tests/e2e/tracklist-import.spec.ts).

Star followed artists or labels, add private tags, filter by tag or favourites, and sort favourites first alongside search. Tags and stars belong to the saved follow, not the public profile. The demo uses separate fictional state. See the [organisation fixture](tests/fixtures/organise.mjs).

### Friends and artist sharing

Friends require mutual acceptance. Sharing follows and allowing manual listening shares are separate settings, both off by default. A release appears as **User-shared** only after the user shares it. Opening a release, using a provider player or listening to a demo clip does not record a play. Users can send a confirmed artist to a friend or share that public identity by link or QR. Opening or scanning the link shows a preview. Saving still takes an explicit Follow tap and does not expose the sender's private library. See [Friends limits and verification](docs/social-integration.md).

### One persistent player

Keep one dock across in-app navigation. The user chooses when to load the official Apple Music or Bandcamp controls. Keep the provider frame intact on collapse. A Bandcamp release link without a known embed ID opens the store instead of triggering a lookup. Custom audio controls play bundled demo clips only. Provider availability, account or region requirements, actual device playback and permission to use audio are separate checks. Fixture playback is not evidence for live playback or provider clearance. See [player verification](docs/sprint-release.md#verify-the-candidate).

At narrow widths, secondary destinations go under **More** without hiding Friends or other routes an account can access. The mobile menu leaves the player controls usable. This is a navigation fix, not the ground-up redesign below.

### Launch waiting list

The signed-out page offers an opt-in for one launch email. The list stores a normalised address, consent time and notice version separately from accounts and demo state. Repeat submissions neither renew consent nor reveal membership. The verified owner can check the count, download a private CSV and remove an address. The form does not verify address ownership or send email. Before any separately approved send, review eligible consent and honour withdrawals. Remove active rows on withdrawal, after sending, or on cancellation, whichever comes first. See the [waiting-list runbook](docs/launch-waitlist.md).

## Later or parked

### Ground-up redesign

Compare eight distinct directions on phone and desktop. Vary navigation, page responsibilities, layout, controls, typography, colour and theme, not just the palette. Run the same tasks in each: import a messy DJ set, open Keepsakes' past year, filter favourites and find nearby gigs.

**Design feedback, 16 December 2026:** Brooke likes Desk’s dark minimalism, Crate’s retro record-shop feel and Tape’s cassette design. For the next prototype, try Desk as the base, record sleeves in the library and a cassette deck for DJ imports. Keep the controls legible on a phone. This is a direction to test, not a final layout.

### Phase 2: Liquid UI and an embedded agent

**Decision, 16 December 2026:** Build the website and app so their interface can change with the task. Give the embedded agent tools to make permitted changes to both, not just describe them in chat. Compare Pi with a custom BandRaven harness before choosing one. The permission boundaries are still open.

Use the eight designs to identify which parts can move, change density or be combined without losing the player, drafts or navigation. For example, try “Put my favourite artists’ nearby gigs above new releases on my phone.” Check that the result works on desktop too, can be undone and leaves other accounts unchanged.

**Proposed guardrails for review:** Start with approved components and actions. Enforce permissions outside the model. Distinguish personal changes from site-wide changes and changes to software behaviour. Require owner approval for shared changes, with a preview, tests, a change log and rollback. Give the agent no direct production shell, credentials or ability to expand its own permissions. Preserve private sets and existing confirmation requirements.

Run the same trial with both harnesses. Verify an allowed change, a denied change, undo and recovery after a failed change. Compare cost, response time and maintenance before choosing. Agree who can change what before enabling writes.

### Provider integrations and mobile apps

Explore Spotify, other streaming services and Shazam, plus iOS and Android apps. Start with shared links. Check provider permissions, identity resolution and synchronisation before committing to account imports.

### Discovery from one song or a private set

Suggest artists and records beyond what was played. Include verified Bandcamp purchase links where available and compare results blind against genre matching. Keep this experiment parked. This does not override the rules on links for hidden tracks in a public set.

### Public DJ sets and fan support

Pilot discovery and outbound links first. A DJ chooses artists only, separate artist and label lists, or a full tracklist. Reduced views show profiles, with no hidden track details or direct links to buy those tracks. Keep private imports private. If support is later approved, explore a single voluntary contribution split across credited artists. Keep it separate from royalties, music sales and deductions from DJ fees. Verify credits, payout eligibility, fees, refunds and demand before money moves. [Decision 01: DJs control what a set reveals](docs/01-set-visibility.md) is a requirement before any public set pilot.

### First US$1,000 in music sales

This is a marketplace rule, not a live offer. Waive BandRaven's own charges on each artist's first US$1,000 in cumulative music sales across releases and dates. For a sale crossing the threshold, only the amount above it can incur BandRaven fees. Never charge retroactively. Disclose processing costs and taxes separately, keep set contributions separate, and model the cost before launching.
