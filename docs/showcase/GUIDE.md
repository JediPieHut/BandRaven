# Using BandRaven

## Start with the artists you already play

Export a track list from Rekordbox as a text file and import it into BandRaven. The [importer](../../br/library.js#L319-L381) reads the artist column, so you do not have to enter each name by hand. You can also follow artists and labels individually.

## Browse by month or label

The release library brings together records from Bandcamp, Discogs and Apple Music in date order. BandRaven can import Bandcamp release emails into the same grid. You can catch up on a whole month without opening each notification.

![BandRaven’s release library, with releases grouped by date.](../../br/assets/product-preview-releases.png)

Use the mini player to listen on Bandcamp or Apple Music while you browse. Open the label on a record you like to find other artists on the same label. Follow it to see future releases in your library.

## Set tracks aside to buy

On a release, choose **Buy list** to save it for later. If you prefer to listen away from the computer, connect Apple Music and open **Playlist sync**. Under **Weekly new releases**, choose **Sync this week's releases**.

The [playlist](../../br/apple-sync.js) gives you a week of releases to listen through. I use my Apple Music likes as a shortlist, then go back to Bandcamp to buy the tracks.

## Run your own copy

The app uses TypeScript, Hono and PostgreSQL with an installable web interface. The [setup guide](../../README.md#self-hosting) covers the database, development server and optional integrations. BandRaven is [MIT-licensed](../../LICENSE).

[Back to BandRaven](../../README.md)
