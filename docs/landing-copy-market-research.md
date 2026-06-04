# BandRaven Landing Copy And Reddit Launch Research

Updated: 2026-06-04

## Short Read

BandRaven should not sound like "AI-powered music discovery" or a generic release tracker. The strongest story is smaller, more personal, and more believable:

> I got tired of finding out about records after they had already disappeared from my attention, so I built a release radar for the artists and labels I actually follow.

The market already has "never miss a release" products. BandRaven's useful difference is the DJ/crate-digger workflow:

- Artist and label tracking, not only artist following.
- Bandcamp, Apple Music, and Discogs source context.
- Purchase list and playlist queue, not just notifications.
- Built for people who dig through labels, mixes, Bandcamp pages, and release feeds.
- More honest about source misses: better to abstain than attach a wrong card.

## Sources Consulted

- Current BandRaven frontend: `br/auth.js`, `br/releases.js`, `br/library.js`, `br/purchase.js`, `br/apple-sync.js`, `br/settings.js`.
- MusicHarbor App Store listing: https://apps.apple.com/us/app/musicharbor-track-new-music/id1440405750
- Radaar: https://www.radaar.app/
- MusicButler: https://www.musicbutler.io/
- Tracknack: https://tracknack.com/album-notifications
- Reddit: r/DJs, "What's your system for finding new music?": https://www.reddit.com/r/DJs/comments/1dy8y3z/whats_your_system_for_finding_new_music/
- Reddit: r/BandCamp, "My New Releases from artists you follow aren't new": https://www.reddit.com/r/BandCamp/comments/1jukqln/my_new_releases_from_artists_you_follow_arent_new/
- Reddit: r/realdubstep, "Kept missing releases so I ended up making something for it": https://www.reddit.com/r/realdubstep/comments/1swkz30/kept_missing_releases_so_i_ended_up_making/
- Reddit: r/truespotify, "Spotify badly needs a better New Releases display": https://www.reddit.com/r/truespotify/comments/1ql1akt/spotify_badly_needs_a_better_new_releases_display/
- Reddit: r/musichoarder, "Notifications of new releases from favorite bands?": https://www.reddit.com/r/musichoarder/comments/1oy088j/notifications_of_new_releases_from_favorite_bands/
- Reddit self-promo signal, r/DJs removed app post: https://www.reddit.com/r/DJs/comments/1tw61xz/removed/
- r/DJs rules thread: https://www.reddit.com/r/DJs/comments/dbg3nr

## What The Research Says

### Pain Points People Actually Mention

1. Keeping up takes a system.
   - DJs talk about weekly rituals: Spotify/Beatport/Bandcamp, label pages, mixes, Shazam, SoundCloud, radio, carts, playlists.
   - The pain is not only "notify me." It is "I need a repeatable weekly digging workflow."

2. Labels matter.
   - People specifically mention following labels on Beatport, Bandcamp, Instagram, email lists, and using labels as a trail to new artists.
   - Spotify/Apple-style artist following misses this.

3. Streaming release feeds are inconsistent.
   - Reddit complaints mention hidden release pages, confusing "new" sections, remasters/old releases, capped playlists, and missing followed artists.
   - Bandcamp users also report the "new releases from artists you follow" sidebar surfacing old releases while missing actual new ones.

4. People want less checking, not less digging.
   - The ideal framing is not "BandRaven discovers music for you."
   - Better: "BandRaven does the boring checking, so you can spend your time listening and deciding."

5. Reddit is hostile to launch spam, especially r/DJs.
   - r/DJs explicitly removes many app/tool self-promo posts, including passion projects.
   - "Free" or "personal project" is not enough. Account history and actual participation matter.

### Competitor Positioning

MusicHarbor:
- Polished, app-first, broad favorite-artist tracking.
- Strength: established, iOS-native, award mentions.
- BandRaven should not try to sound like a slick App Store app.

Radaar:
- Simple Spotify artist import, weekly roundup.
- Strength: clean, easy, free.
- BandRaven difference: label/Bandcamp/Discogs/purchase workflow.

MusicButler:
- Email drop, no social fluff, release type filters.
- Strength: simple notification utility.
- BandRaven difference: more of an active crate workflow than passive notification.

Tracknack:
- Spotify/Apple playlist updates, labels/producers, Discogs credits.
- Closest competitor in copy and feature logic.
- BandRaven difference: stronger Bandcamp/DJ angle, purchase list, one-person underground project voice.

## Copy Principles

Use:

- "artists and labels" constantly.
- "digging", "watchlist", "release radar", "purchase list", "Friday check", "Bandcamp tabs", "record bag", "crate".
- Plain first-person founder context.
- Specific workflows: add labels, sync releases, preview, save to buy list, queue for Apple Music.
- A little humility: "It will miss things sometimes; wrong matches are worse."

Avoid:

- "AI", "revolutionary", "game-changing", "personalized discovery platform".
- Overusing "algorithm" as a villain.
- Claiming every source is perfect.
- "For music lovers" as the main audience. Too broad.
- Saying "never miss" too loudly. It is common competitor copy and overpromises.

## Draft Version 1: The Honest Founder One

### Hero Eyebrow

Built because I kept missing records.

### H1

A release radar for the artists and labels you actually follow.

### Hero Copy

BandRaven is a small project I built for my own digging routine. I was tired of opening Bandcamp, Apple Music, Discogs, label pages, email tabs, and random playlists just to work out what had dropped while I was busy doing everything else.

Add the artists and labels you care about. BandRaven checks for new releases, pulls the source links together, and gives you one dated feed to work through.

No recommendations feed. No "you might like this" pile. Just your watchlist.

### Hero Buttons

- Start a watchlist
- See the workflow

### Proof Row

- Artists and labels
- Bandcamp, Apple Music, Discogs
- Purchase list and playlist queue
- Free to start

### Preview Section

#### H2

The boring part of digging, automated.

#### Copy

BandRaven does the checking. You still do the listening. New releases are grouped by month with source badges, artwork, label context, and links back to the places you actually buy or play music.

### Benefits

#### Track labels, not just artists

A lot of good music starts with a label page. Follow labels alongside artists so compilations, unknown names, and label-hosted Bandcamp releases do not disappear.

#### Keep buying separate from browsing

Hear something worth coming back to? Add it to the purchase list instead of trusting yourself to remember it three tabs later.

#### Queue what you want to play

Save releases to a playlist queue and push them into Apple Music when you are ready to listen through properly.

#### Wrong links are worse than missing links

BandRaven tries to match sources carefully. If confidence is low, it should abstain rather than glue the wrong Bandcamp or Apple page onto a release.

### Final CTA

Start with ten artists and a few labels. If it saves you one missed record, it is doing its job.

## Draft Version 2: The DJ Workflow One

### Hero Eyebrow

For the weekly release check.

### H1

Stop rebuilding your digging routine from scratch every Friday.

### Hero Copy

If you DJ, collect, or just follow music a bit too seriously, you probably already have a system: check a few label pages, skim Bandcamp, look at Apple Music, open Discogs, forget what you meant to buy, then remember a release three weeks late.

BandRaven turns that mess into a watchlist. Add artists and labels. Run a check. Get a clean release feed with source links, player options, and a buy list for anything worth coming back to.

It is not trying to pick music for you. It is there so you can stop doing admin before you even start listening.

### Hero Buttons

- Build my radar
- Look inside

### Proof Row

- Label tracking
- Bandcamp player links
- Apple Music queue
- Discogs context

### Preview Section

#### H2

One feed before the real listening starts.

#### Copy

Use BandRaven as the first pass: what dropped, who released it, where it lives, and whether it belongs in the purchase pile or listening queue.

### Benefits

#### Built around labels

The app treats labels as first-class follows because that is how a lot of DJs actually find music.

#### Source links in one place

Open Bandcamp to buy, Apple Music to preview or queue, Discogs to check catalog context.

#### A purchase list that is not your memory

Keep "maybe buy this" separate from your release feed so good records do not vanish into browser history.

#### Simple enough to keep using

No dashboards for the sake of dashboards. The main loop is add follows, check releases, listen, save, buy.

### Final CTA

Give it a small corner of your library and see whether it fits your Friday routine.

## Draft Version 3: The Bandcamp/Label One

### Hero Eyebrow

For people who follow labels.

### H1

Bandcamp tabs, label pages, and new releases in one place.

### Hero Copy

Most release trackers are built around streaming follows. That is fine until the release you care about is sitting on a label Bandcamp page, a compilation, a weird artist alias, or a record you only hear about after everyone else has already posted it.

BandRaven watches artists and labels together. It checks Bandcamp, Apple Music, and Discogs, then gives you a practical release feed: listen, save to buy list, queue for later, move on.

I built it because my own "system" was mostly a pile of open tabs and mild regret.

### Hero Buttons

- Track artists and labels
- See release cards

### Proof Row

- Label-hosted Bandcamp releases
- Source matching
- Buy list
- Weekly digest

### Preview Section

#### H2

Made for the awkward releases normal feeds miss.

#### Copy

Label-hosted EPs. Artist aliases. Reissues. Compilations. BandRaven tries to reconcile the sources without pretending every match is obvious.

### Benefits

#### Bandcamp is part of the workflow

If there is a Bandcamp release, BandRaven tries to surface the direct page and player instead of leaving you to Google it later.

#### Apple Music is useful, not dominant

Use Apple Music for previews and playlist sync, but keep Bandcamp and Discogs context beside it.

#### Discogs helps with catalog sanity

Catalog context helps separate real releases from similarly named noise.

#### Keep the misses visible

The app is intentionally conservative. A blank source is easier to fix than a confident wrong link.

### Final CTA

Add one label you always check manually. That is probably the best first test.

## Draft Version 4: The Anti-Hype One

### Hero Eyebrow

No discovery magic.

### H1

Just a cleaner way to keep up with your own music taste.

### Hero Copy

BandRaven does not tell you what to like. It does not rank your taste, optimize your vibe, or generate a weekly mood.

You add artists and labels. It checks for releases. You get a dated feed with source links, artwork, player options, and a place to save things you might buy.

That is it. That is the point.

I built it after realizing I had better tools for tracking parcels than records from labels I actually care about.

### Hero Buttons

- Start tracking
- See what it does

### Proof Row

- No recommendation feed
- No promoted releases
- No taste scoring
- Free to start

### Preview Section

#### H2

Useful before it is clever.

#### Copy

The release page is meant to be worked through quickly: scan dates, open the player, check sources, save anything worth revisiting.

### Benefits

#### You choose the watchlist

BandRaven only follows what you add. It is not a feed trying to train itself on you.

#### It respects music admin

Tracking releases, checking links, and keeping a buy list are boring but real parts of following music.

#### It works across sources

Apple Music, Bandcamp, and Discogs each tell part of the story. BandRaven tries to keep them on the same card.

#### Small project, sharp use case

This is not trying to become a social network. It is a tool for one recurring problem.

### Final CTA

Try it with the artists you are scared of missing.

## Draft Version 5: The Warm Personal One

### Hero Eyebrow

A small tool for serious listening habits.

### H1

For the records you only find if you keep checking.

### Hero Copy

Some releases do not arrive with a big campaign. They show up quietly on a label page, a Bandcamp post, an artist profile, or a Discogs entry you were not looking at that week.

BandRaven is my attempt to make that a little less annoying. Add artists and labels you care about, and it builds a release feed you can check when you have time: what dropped, where it is, whether it is worth hearing, whether it belongs in the buy list.

It is made by one person who loves music and got tired of missing things.

### Hero Buttons

- Start your release radar
- See the app

### Proof Row

- Artists and labels
- Real source links
- Listening queue
- Purchase list

### Preview Section

#### H2

A place for the little releases to land.

#### Copy

EPs, singles, label comps, digital-only drops, Bandcamp pages, Apple previews, Discogs context. Not everything will matter. The point is that you get to decide.

### Benefits

#### Follow the scene, not just the profile

Artists move between labels. Labels introduce new artists. BandRaven lets you track both sides of that loop.

#### Save what deserves another listen

Queue releases for listening or keep them in the purchase list until you are ready to buy.

#### Built with doubt in the matcher

Music metadata is messy. BandRaven is designed to be careful about source identity and source links.

#### Start small

Add a handful of artists, a few labels, and see if it catches something you would have missed.

### Final CTA

Put your next ten favorite labels in and let it watch them for a week.

## Recommended Direction

Best first version: Draft 1 with pieces from Draft 3.

Why:

- It sounds personal without becoming diary copy.
- It names the real workflow.
- It makes "labels" a core difference early.
- It does not overpromise "never miss."
- It gives a believable reason for the app to exist.

Suggested final hero:

### Eyebrow

Built because I kept missing records.

### H1

A release radar for the artists and labels you actually follow.

### Lede

BandRaven is a small project I built for my own digging routine. I was tired of opening Bandcamp, Apple Music, Discogs, label pages, email tabs, and random playlists just to work out what had dropped while I was busy doing everything else.

Add the artists and labels you care about. BandRaven checks for new releases, pulls the source links together, and gives you one dated feed to work through.

No recommendation feed. No "you might like this" pile. Just your watchlist.

## Reddit Marketing Strategy

### The Big Rule

Do not launch-blast Reddit.

Especially do not start with r/DJs. Recent r/DJs mod comments explicitly say they remove multiple app/tool self-promo posts per day and want long-term community participation first. Posting "I built a tool for DJs" there from a low-history account is likely to be removed even if the product is good.

### Better Launch Shape

1. Spend 2 weeks participating before linking.
   - Comment on threads about finding music, Bandcamp digging, label following, release radar frustrations.
   - Do not mention BandRaven unless directly asked.
   - Share your actual workflow as a DJ/music lover.

2. Start with feedback posts, not launch posts.
   - Ask for critique from people who follow labels.
   - Offer a small beta, not a broad "sign up now."
   - Use screenshots more than links.

3. Post in smaller genre communities first.
   - r/realdubstep
   - r/BandCamp
   - r/Beatmatch, carefully
   - r/electronicmusic, carefully
   - genre-specific subs where you actually participate: dub techno, jungle, electro, ambient, IDM, etc.

4. Ask moderators before posting where rules are strict.
   - Message: "I built a small release-tracking tool for my own Bandcamp/label workflow. It is free to try. Would a feedback post without a direct signup push be okay here?"

5. Use the "problem/process/proof/ask" format.
   - Problem: "I kept missing releases from labels I follow."
   - Process: "I built a small tracker that checks artists/labels across Bandcamp/Apple/Discogs."
   - Proof: "Here is a screenshot of what it catches."
   - Ask: "Would this fit your digging routine? What would make it useful?"

### Posts To Make Before Promoting

These build trust and are useful even without BandRaven:

1. "How I do my Friday release check as a DJ who follows labels"
2. "What sources do you trust for label releases: Bandcamp emails, Beatport, Discogs, Spotify/Apple?"
3. "Do you follow labels or mostly artists?"
4. "What makes you add a release to your buy list instead of just streaming it?"
5. "Bandcamp new release sidebar has been weird for me. What do people use instead?"

### Draft Reddit Post 1: Feedback, No Hard Sell

Title:

I kept missing label releases, so I built a small release radar for my own digging routine. Looking for honest feedback.

Body:

I DJ and buy a lot of music in the usual slightly chaotic way: Bandcamp tabs, label pages, Apple Music previews, Discogs checks, a purchase list that used to live mostly in my head.

I kept finding out about releases late, especially label-hosted Bandcamp stuff, so I built a small web app for myself. You add artists and labels, it checks for releases across Bandcamp / Apple Music / Discogs, then gives you one dated feed with source links and a buy list.

It is not a recommendation engine and it is not trying to tell anyone what to like. It just does the boring checking.

I am trying to work out whether this is useful to people beyond me. If you follow a lot of labels, what would you want this to do before it was worth adding to your routine?

Happy to share a link if people want to test it, but mainly looking for workflow critique.

### Draft Reddit Post 2: Bandcamp/Label Specific

Title:

How do you keep up with labels that release mostly through Bandcamp?

Body:

Curious what people here do. I follow a bunch of artists, but the releases I miss are often label-hosted: EPs, comps, aliases, digital drops, stuff that is obvious if you check the label page every week but easy to miss otherwise.

My current routine was turning into:

- Bandcamp emails
- label pages
- Apple Music / Spotify checks
- Discogs when something looks confusing
- a messy purchase list

I built a small tracker for myself that watches artists and labels and pulls Bandcamp / Apple Music / Discogs links onto one card, but I am still trying to understand how other people actually dig.

Do you rely on Bandcamp notifications? Beatport follows? Email lists? Label Instagrams? Something else?

### Draft Reddit Post 3: SideProject / Indie Hackers Style

Title:

I built a release tracker for DJs because my "music discovery system" was 19 tabs and regret.

Body:

BandRaven is a small web app for tracking new releases from artists and labels you choose.

Why I built it:

- Streaming notifications miss things.
- Most tools track artists but not labels.
- Bandcamp releases often live on label pages.
- I wanted a purchase list and listening queue, not just a notification.

What it does:

- Add artists and labels.
- Check Bandcamp, Apple Music, and Discogs.
- Show releases in a dated feed.
- Open Bandcamp players / Apple previews where possible.
- Save things to a buy list or playlist queue.

It is deliberately not a recommendation app. The whole point is: you choose the watchlist.

I am looking for beta feedback from DJs, collectors, and people who follow underground labels.

### Draft Reddit Comment For Relevant Threads

I had the same problem, especially with labels rather than artists. My old system was basically Bandcamp emails plus manually checking labels, then losing stuff I meant to buy.

I ended up building a small tool for my own use that watches artist and label pages and pulls Bandcamp / Apple Music / Discogs links into one release feed. Not trying to spam the thread, but happy to share it if useful. Mostly curious what your current routine is, because mine was getting ridiculous.

### What Not To Post

Bad:

> I launched BandRaven, the best new AI-powered app for DJs. Never miss a release again. Sign up now.

Why it fails:

- Sounds generic.
- Says "AI-powered" when that is not the product.
- Overpromises.
- Looks like self-promo.
- Does not ask anything useful.

## Non-Reddit Launch Channels

1. Bandcamp label/DJ Discords
   - Ask for 5 beta testers who follow labels heavily.
   - Use screenshots and a personal note.

2. Email to music friends
   - "I built this for myself. Can you add five artists and tell me what it gets wrong?"

3. Small DJ newsletters/Substacks
   - Pitch as a personal project, not a startup.
   - Offer a short "how I track label releases" guest note.

4. Bluesky / Mastodon
   - Better fit than X for niche music/tool posts.
   - Post build notes and examples of tricky matches.

5. Product Hunt later, not first
   - Product Hunt rewards polished SaaS language, but BandRaven's first audience is niche music people.
   - Use it after real user feedback improves copy.

## Landing Page Implementation Notes

If we apply this to the live landing page:

1. Replace the current broad "music lovers" eyebrow with a founder/problem line.
2. Keep the app screenshots.
3. Reduce repeated "algorithm" language.
4. Make "labels" visible in the H1 or first paragraph.
5. Add a small "Built by one person" note near FAQ or footer.
6. Add one honest caveat in FAQ:
   - "Music metadata is messy. BandRaven tries to be careful with matches and will sometimes leave a source blank rather than attach the wrong link."
7. Change CTA from "Start free" everywhere to warmer verbs:
   - "Start a watchlist"
   - "Build my radar"
   - "Track artists and labels"
