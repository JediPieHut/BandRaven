# Artist-wide Bandcamp discovery can miss Bandcamp-only releases

## Reproduction

1. Run the direct Bandcamp resolver for Move D:

   ```bash
   node -r dotenv/config --input-type=module -e "import { findBandcampRelease } from './dist/services/releaseSearch.js'; console.log(await findBandcampRelease('Move D', 'Musik für Flugbegleiter'))"
   ```

2. Run the artist-wide release search:

   ```bash
   node -r dotenv/config --input-type=module -e "import { searchAllReleases } from './dist/services/releaseSearch.js'; console.log(await searchAllReleases('Move D', { monthsBack: 12 }))"
   ```

## Observed Behavior

The direct resolver can find the Bandcamp release:

- `https://move-d.bandcamp.com/album/musik-f-r-flugbegleiter`
- Bandcamp album ID `1203665043`

The artist-wide sync path can miss that Bandcamp-only release and may return only Discogs rows for the artist.

## Expected Behavior

Artist-wide sync should discover recent Bandcamp-only releases that are available through a canonical artist/title Bandcamp resolver, without attaching unrelated Bandcamp pages to Apple or Discogs cards.

## Suggested Next Steps

- Investigate why `fetchBandcampBandDiscography('Move D')` does not surface the release even though `findBandcampRelease('Move D', 'Musik für Flugbegleiter')` does.
- Consider a targeted resolver retry only for high-confidence artist/title candidates already discovered from another source.
- Alternatively, broaden the artist Bandcamp crawler with strict identity gates and benchmark coverage before shipping.

## Guardrail

Do not loosen matcher gates to accommodate this gap. A wrong Bandcamp link is worse than an abstention.
