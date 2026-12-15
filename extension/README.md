# Save to BandRaven

1. In Chrome, open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and select the `extension` folder (the one with `manifest.json`). Pin **Save to BandRaven** from the Extensions menu.
3. Sign in at [BandRaven](https://bandraven.com/app.html) in the same Chrome profile.

On Discogs, click the toolbar button to save an artist or label. On a Discogs release, choose a credited profile. On Bandcamp, open the artist or label profile, click the toolbar button, then enter its name and type. BandRaven saves the link without looking up the Bandcamp page.

The extension sends the supported page URL to BandRaven. If BandRaven can't identify the profile, the extension can read the relevant names and links from that tab. It uses your existing BandRaven session and doesn't need a separate login.

Run the offline tests from the project root: `node --test tests/extension.test.mjs`.
