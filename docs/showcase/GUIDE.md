# Using BandRaven

BandRaven is not taking new sign-ups. To try these steps, [run your own copy](../../README.md#self-hosting).

## Start with the artists you already play

Export a track list from Rekordbox as a text file and import it into BandRaven. The [importer](../../br/library.js#L319-L381) reads the artist column, so you do not have to enter each name by hand. You can also follow artists and labels individually.

## Browse by month or label

The library shows new music from Bandcamp, Discogs and Apple Music in release date order. BandRaven can import Bandcamp release emails into the same grid. You can catch up on a whole month without opening each notification.

![BandRaven’s release library, with releases grouped by date.](../../br/assets/product-preview-releases.png)

Use the mini player to listen on Bandcamp or Apple Music while you browse. If you like a track, open the label to see who else releases music there. Follow the label to see future releases in your library.

## Set tracks aside to buy

On a release, choose **Buy list** to save it for later.

BandRaven also added new releases to an Apple Music playlist every week, until the server move broke the Apple Music link. I used my Apple Music likes as a shortlist, then went back to Bandcamp to buy the tracks. The [playlist code](../../br/apple-sync.js) is still in the repository.

## Run your own copy

The app uses TypeScript, Hono and PostgreSQL with an installable web interface. The [setup guide](../../README.md#self-hosting) covers the database, development server and optional integrations. BandRaven is [MIT-licensed](../../LICENSE).

[Back to BandRaven](../../README.md)
