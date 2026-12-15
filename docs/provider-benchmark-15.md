# BandRaven public provider benchmark: 15 artists

**Base:** `48cea6e494cafd532c9e3bf92fead968599eae16`. **Run:** 2026-12-15 23:42 UTC (Dec 16 in Berlin); history cutoff 2025-12-15 UTC. This was an isolated, credential-free run of the compiled service functions, not a production or end-to-end account test.

The German iTunes store returned an exact-name candidate for **15/15** artists (37 IDs; eight queries had more than one). **14/15** contained an independently supported ID; the one spelling match for Flör was not accepted. The app’s public iTunes history fallback successfully looked up all 14 selected IDs: **10** had recent releases, **four** returned zero and **one** was not queried. It returned **34** past-year collection rows, no upcoming rows, and all **10/10** independently sourced recent release examples. These examples are a spot check, not a discography or a recall estimate.

| Artist | iTunes exact IDs | Selected iTunes ID | Past-year rows | Example found | Discogs reference ID (not API-verified) |
| --- | ---: | --- | ---: | --- | --- |
| Keepsakes | 1 | `425752690` | 2 | Dystopian Euphoria - EP | `3296734` |
| Amotik | 2 | `1090474025` | 2 | Raat - EP | — |
| Brukisan | 1 | `1588447135` | 0 | — | — |
| Fiedel | 1 | `266845665` | 0 | — | `346540` |
| Alex Albrecht | 2 | `1792835037` | 3 | In The Turpid Heat Of The Afternoon - EP | `4668760` |
| Makam | 2 | `414640645` | 1 | TARP | `586054` |
| Vril | 5 | `54889788` | 6 | KRUX | `1031881` |
| Red Rooms | 1 | `1239786242` | 5 | Blind Spot - EP | `6450466` |
| Claudio PRC | 2 | `265933617` | 5 | Self Surrender Deconstructed | `881554` |
| Kabay | 1 | `1671219516` | 5 | If Not You Then Who - Single | `14529670` |
| Keanu Raves | 3 | `1458634476` | 0 | — | `7066263` |
| Decoder | 11 | `1216714524` | 3 | Vaanavil - EP | `8167226` |
| Flör | 1 | — | — | — | — |
| Bas Mooy | 1 | `46873787` | 0 | — | `57475` |
| Rethe | 3 | `1456796543` | 2 | Inner Rebel - EP | — |

- **Exact spellings can mislead.** The Flör iTunes ID `1689327500` is tagged Pop and lists *Hours* and *Won’t Let the Light Die*. It was not linked to the techno reference *Modern Bullet EP*. Decoder’s selected ID carries the Dallas producer’s Toca release *Vaanavil*, not the Bristol namesake. The Makam result set included a Metal ID (`1655781205`), but *TARP* matches the Dutch artist’s ID.
- **Zero means no qualifying rows on that ID.** Brukisan’s older *Initial Disturbance* corroborates the ID; this run says nothing about newer material on other stores. Keanu Raves is split across at least two Apple profiles: [`1458634476`](https://music.apple.com/us/artist/keanu-raves/1458634476) and [`1558943846`](https://music.apple.com/us/artist/keanu-raves/1558943846) both list *Rugged Coast*. The latter also lists a 2026 remix under top songs. The benchmark looked up the first ID only; it did not count the remix as an album-level release or merge IDs.
- **MusicBrainz was partial.** One HTTP 200 returned the intended Keepsakes (`95e85e03-c738-4a0e-93cb-86dcb50b5dfa`, disambiguated as NZ producer James Barrett). Its relationship follow-up returned HTTP 503; the lane stopped. No live MusicBrainz history was verified. The earlier discovery-only run had one HTTP 503 and no MusicBrainz results. This does not establish that the other 14 artists are absent.
- **Discogs was blocked.** Its documented search requires authentication, so no search call was made. The first anonymous by-ID profile request (`3296734`) returned HTTP 401 and the lane stopped. The other reference IDs were not queried and no release pages were reached. This does not establish that an authenticated BandRaven installation would fail.

## Repeat

```sh
npm run build
# Run one instance at a time; don't schedule polling.
env -i PATH="$PATH" node scripts/benchmark-providers.mjs > /path/to/scratch/provider-15.json
node --test tests/provider-benchmark.test.mjs tests/history.test.mjs tests/intelligence.test.mjs tests/releaseMatching.test.mjs tests/appleArtistAttribution.regression.test.mjs
```

Identity sources and release examples are in [`scripts/provider-benchmark-artists.json`](../scripts/provider-benchmark-artists.json). `--discover-only` skips histories and includes bounded MusicBrainz profile lookups to inspect candidates. The full run issued 29 iTunes requests (all HTTP 200), two MusicBrainz requests (200, 503), and one Discogs request (401). The transport only sends credential-free HTTPS GETs to the three API hosts. It does not follow redirects, load `.env`, call BandRaven, or request Bandcamp pages or media assets. Minimum start intervals are 3.25 s for [iTunes](https://developer.apple.com/library/archive/documentation/AudioVideo/Conceptual/iTuneSearchAPI/Searching.html), 1.15 s for [MusicBrainz](https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting), and 2.6 s for [Discogs](https://www.discogs.com/developers). A 401/403/429/503 halts that provider for the run. The build and 35 targeted offline tests passed; the app linter reported 11 warnings and no errors.

The benchmark calls the app’s `createExactFollowSearch` and `historyPage` (`src/services/entityHistory.ts`), not a parallel matcher. With no developer token, Apple history uses the DE iTunes lookup fallback (up to 200 rows; exact artist ID required). Discogs would sample page one of the linked artist’s main credits; MusicBrainz uses the app’s indexed, ID-attributed artist/track history for seeded MBIDs. The run did **not** exercise signed-in follow writes, licensed Apple Music search or sync, scheduled feed assembly/deduplication, or complete pagination. Beatport and other stores supplied reference evidence only; Bandcamp storefronts, mail ingestion and Spotify coverage were not measured.
