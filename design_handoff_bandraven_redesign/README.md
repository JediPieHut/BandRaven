# Handoff: BandRaven Frontend Redesign

## Overview
A complete visual + interaction redesign of the **BandRaven** web app (release tracker / library
manager for DJs and collectors). The redesign covers all six surfaces: **Auth**, **Onboarding**,
**Releases** (the hero screen), **Library**, **Purchase List**, and **Settings**, plus a new
collapsing left rail, a detail sheet, a sync FAB, toasts, and a full micro-interaction layer.

Aesthetic target: *Linear's density + Apple's tactility + Raycast's power-user confidence.*
Dark-first, surgical, one accent colour used with intent.

---

## About the design files
The files in `prototype/` are a **design reference built in vanilla HTML/CSS/JS** — a working
prototype that shows the intended look and behaviour. They are **not** meant to be dropped into
the repo verbatim.

Your job is to **re-implement this design inside the existing BandRaven codebase**, which is a
**single-file SPA**: `public/index.html` (inline `<script>` app, ~7600 lines) + `public/styles/app.css`.
Keep the existing architecture (vanilla JS, no frameworks, no libraries) and **all existing
behaviour** — only the **presentation layer** changes.

> The prototype already mirrors the real architecture on purpose: plain ES, no build step, no
> dependencies. You can lift CSS and DOM-construction patterns almost directly; the main work is
> rewiring them to the app's real data and element IDs.

### Hard constraints (from the project brief — do not violate)
1. **Do not change existing DOM element IDs.** The app's JS references nodes by ID
   (`syncBtn`, `setupWizard`, `library`, `playlists`, `player`, `nowPlayingBar`, `playerCoverArt`,
   `bcPlayerReleaseList`, `bcPlayerLoadBtn`, `signedOut`, `librarySummaryExtra`, …). Re-style and
   re-structure markup around them, but preserve the IDs the script reads/writes. Add new IDs/classes freely.
2. **Keep all existing API calls** (`fetch('/me/bandcamp-player/tracks')`, `/me/bandcamp-releases`,
   purchase-list, library, settings, auth endpoints). Only the rendering changes.
3. **No external JS libraries** (no React, no jQuery). Vanilla JS only.
4. **All design-system values as CSS custom properties** under `:root` (see *Design Tokens*).
5. **All animations must respect** `@media (prefers-reduced-motion: reduce)` (the prototype's
   `core.css` has the global guard at the bottom — copy it).

## Fidelity
**High-fidelity.** Colours, type, spacing, radii, easings, and timings are final — implement them
exactly. Where this redesign reorganises information (e.g. the old `player` tab becomes the
**Releases** hero grid; the old top navbar becomes a **left rail**), follow the redesign's structure,
not the old one.

---

## Information architecture — old → new mapping

| Redesign surface | Maps to existing section / data | Existing IDs to preserve |
|---|---|---|
| **Left rail** (new) | Replaces `.app-header` top navbar + `#mobileTabbar` | keep `#mobileTabbar` for mobile; rail is desktop-only |
| **Releases** (hero grid) | The Bandcamp **player** grid (`#player`, `renderPlayerGrid`, `/me/bandcamp-player/tracks`) | `#player`, `#bcPlayerReleaseList`, `#bcPlayerLoadBtn`, `#nowPlayingBar`, `#playerCoverArt`, `#currentTrackName`, `#currentTrackArtist`, sync btn(s) |
| **Library** (Artists / Labels) | `#library` block + library API | `#library`, `#librarySummaryExtra` |
| **Purchase List** (kanban) | Purchase-list routes (`src/api/routes/purchaseList.ts`) | existing purchase-list node IDs |
| **Settings** | `#settings` + Apple/Spotify connect, billing, MFA, danger zone | `#signOutBtn`, `billingUpgradeBtn`, connection nodes |
| **Onboarding** | The `#setupWizard` flow | `#setupWizard`, `#setupBanner` |
| **Auth** | The signed-out state (`#signedOut`) | `#signedOut` |
| **Playlists** (existing `#playlists`) | Keep — fold into Releases toolbar or a Settings/Library action; do not delete its IDs | `#releasePlaylistMonths`, `#releasePlaylistName`, `#appleReleasesPlaylistBtn`, `#releasesPlaylistProgress*` |

> If the current `main` has additional features (e.g. release search) that aren't represented here,
> keep them — the redesign's toolbar already includes a search input you can bind to the existing
> filter logic.

---

## Site-wide rollout — every page

This redesign is **site-wide**, not just the app. The repo serves these HTML pages from `public/`:

| Page | What it is | Approach |
|---|---|---|
| `index.html` | The app SPA (~7600 lines) | Full redesign — see *Screens* below. The bulk of the work. |
| `landing.html` | Marketing landing **+** dashboard shell (shares chrome with the app) | Restyle via tokens; rebuild the hero/cards/feature blocks (component map below). |
| `pricing.html` | Pricing | Tokens + restyle cards/table as `.card` + the button system. |
| `privacy.html`, `tos.html` | Legal prose | Tokens + a `.prose` pass: `--text-2` body, `--text` headings, `--accent` links, generous line-height. |
| `roadmap.html`, `changelog.html` | Roadmap / changelog | Tokens + `.card` rows; use `.eyebrow` (mono) for dates/version tags. |
| `favicon.svg`, `bandraven-logo.svg/png`, `raven-mark.jpg`, `raven-mascot.jpg` | Brand assets | Keep. The wordmark is type-set (`band` + serif-italic `Raven`); recolour any accent fills to `--accent` (indigo). |

### The one-file include
Drop **`design-system.css`** (in this bundle) into `public/styles/` and link it on **every page
`<head>`**, before each page's own `<style>`. It defines all tokens, the base reset, typography,
buttons, inputs, chips/badges, cards, focus rings, the reduced-motion guard — **and re-points the
old theme's legacy variables** so existing markup flips automatically. Then delete each page's old
`:root{…}` token block so `design-system.css` wins.

### Font swap (every page)
The old pages load **Inter**. Replace the Google Fonts import with **Geist + Instrument Serif +
JetBrains Mono** (snippet at the top of `design-system.css`). Search-and-replace any
`font-family:'Inter'…` → `var(--ui)`.

### Legacy variable mapping (already wired in `design-system.css`)
| Old var | Re-pointed to | Note |
|---|---|---|
| `--amber`, `--amber-bg`, `--amber-dim` | `--accent` / `--accent-soft` / `--accent-line` | Amber was the old **primary** accent. |
| `--teal`, `--teal-bg`, `--teal-dim` | `--ok` / `--ok-bg` / `--ok-line` | Teal was "connected/ok". |
| `--red`, `--red-bg` | `--err` / `--err-bg` | |
| `--border`, `--border-subtle`, `--border-strong` | `--line-2` / `--line` / `--line-3` | |
| `--text-muted`, `--text-subtle` | `--text-3` / `--text-4` | |
| `--font` | `--ui` (Geist) | |

> ⚠ **Two spots to audit after the bulk swap** (amber had a dual role):
> 1. **`status-partial` / `.badge.warn` / setup "needs attention"** used amber as a *warning*. After
>    the alias swap these turn indigo — change those specific rules to `var(--warn)` so warnings read
>    as warnings, not as brand accent.
> 2. **Source badges** (`.source-badge.bc` amber / `.source-badge.am` teal) become indigo/green. The
>    redesign prefers neutral mono `BC / DG / AM` chips (`--text-3` on a blur/`--surface` chip) — see
>    the release-card *Source badge* spec. Recolour these to neutral.

### Landing page — component restyle map (`landing.html`)
Keep the markup/IDs; restyle these classes with the new system:
- `.landing-header` / `.landing-wordmark` → type-set wordmark (`band` + serif-italic `Raven`, accent).
- `.landing-hero` → eyebrow (`.eyebrow` mono) · `.landing-headline` `30–44px/600/-0.03em` with the
  `em` accent word set in **Instrument Serif italic** `var(--accent)` · `.landing-lede` `--text-2`.
  Replace the old amber radial `::before/::after` glows with a single soft indigo radial
  (`radial-gradient(...,var(--accent-glow),transparent)`).
- `.landing-cta-row .btn-primary` → indigo primary (add the shimmer-on-hover from the app if you want
  parity) · `.btn-secondary` → ghost/secondary.
- `.landing-cards .landing-card` → `.card` surface, `1px var(--line)`, `--r-lg`, hover lifts border to
  `--line-2`; `.landing-card-num` in mono `--text-4`; `.landing-card-icon` accent.
- `.landing-trust`, `.landing-features .landing-feature`, `.landing-demo-cta` → `.card` surfaces,
  `--text-3` supporting copy, accent only on the one icon/CTA per block.
- `.site-footer` → `--text-4` mono links, hover `--accent`.

> Note: `landing.html` and `index.html` share header/dashboard/wizard chrome (`.app-header`,
> `.dashboard-hero`, `.setup-wizard`, `.mobile-tabbar`). Style that shared chrome **once** (it's the
> app's rail/header/onboarding work) and both pages inherit it.

---

## Design Tokens

Drop these into `:root`. (Indigo is primary; a `[data-accent="rose"]` block is provided as an
optional theme — the original BandRaven rose `#d75a73`, if you want to keep brand continuity.)

```css
:root {
  /* Surfaces */
  --bg:#080808; --bg-elev:#0c0c0d; --surface:#101012; --surface-2:#151517;
  --surface-3:#1b1b1e; --surface-4:#232327; --scrim:rgba(4,4,6,.72);
  /* Hairline borders (structural, not decorative) */
  --line:rgba(255,255,255,.06); --line-2:rgba(255,255,255,.10); --line-3:rgba(255,255,255,.16);
  /* Text hierarchy */
  --text:#f4f4f5; --text-2:#b4b4bb; --text-3:#76767e; --text-4:#4a4a52;
  /* Accent — electric indigo */
  --accent:#6366f1; --accent-h:#7c7ef6; --accent-d:#4f51d6; --accent-ink:#fff;
  --accent-rgb:99,102,241;
  --accent-soft:rgba(99,102,241,.12); --accent-ghost:rgba(99,102,241,.06);
  --accent-glow:rgba(99,102,241,.08); --accent-ring:rgba(99,102,241,.25);
  --accent-line:rgba(99,102,241,.40);
  /* Status */
  --ok:#4ec07e; --ok-bg:rgba(78,192,126,.12);
  --warn:#d6a25c; --warn-bg:rgba(214,162,92,.12);
  --err:#f0626e; --err-bg:rgba(240,98,110,.12);
  /* Radius — tight */
  --r-xs:4px; --r-sm:6px; --r-md:10px; --r-lg:12px; --r-xl:16px;
  /* Spacing — 8pt grid */
  --s1:4px; --s2:8px; --s3:12px; --s4:16px; --s5:24px; --s6:32px; --s7:48px; --s8:64px;
  /* Type */
  --ui:"Geist",-apple-system,system-ui,sans-serif;
  --serif:"Instrument Serif",Georgia,serif;
  --mono:"JetBrains Mono",ui-monospace,monospace;
  /* Motion */
  --spring:cubic-bezier(0.34,1.56,0.64,1);  /* bouncy: toggles, FAB, row-add */
  --sheet:cubic-bezier(0.32,0.72,0,1);       /* decisive: sheet slide, strip reveal */
  --ease:cubic-bezier(0.4,0,0.2,1);          /* default */
}
```

### Typography
- **Geist** — all UI/body. Body `14px`, `line-height:1.5`, `letter-spacing:-0.006em`,
  `font-feature-settings:"ss01" on,"cv11" on`. Page titles `30px/600/-0.03em`.
- **Instrument Serif italic** — ONE emphasised word per heading only (e.g. *releases*, *library*,
  *Raven* in the wordmark). Never body copy. Always coloured `var(--accent)`.
- **JetBrains Mono** — eyebrows, chips, status pills, source badges, counts, keyboard hints,
  timestamps, BPM. Never paragraphs. Eyebrow: `10.5px`, `letter-spacing:.16em`, uppercase, `--text-3`.
- Wordmark pattern: `<b>band</b>` (Geist 600) + `<i>Raven</i>` (Instrument Serif italic, accent).

Load: `Geist:300,400,500,600,700` · `Instrument+Serif:ital@0;1` · `JetBrains+Mono:300,400,500`.

---

## Real artwork wiring  ⭐ (explicitly requested)

The prototype shows the **intended artwork system**. Production already has the URL ready:
`renderPlayerGrid` uses `rel.artUrl` (from `/me/bandcamp-player/tracks`), and `/me/bandcamp-releases`
exposes `bandcampCoverArt` + `mbCoverArtId`.

**Rule:** every release card / sheet hero / purchase thumb renders the real cover image **on top of a
procedural gradient placeholder**. The gradient shows while the image loads and stays visible if the
image is missing or 404s — so there is never a blank tile and never a layout jump.

```html
<div class="rel-art">
  <div class="rel-art-bg" style="background:{proceduralGradient}"></div>  <!-- fallback/placeholder -->
  <div class="motif">{proceduralMotifSVG}</div>
  <div class="grain"></div>
  <!-- real art, only if present -->
  <img class="rel-art-img" src="{rel.artUrl}" alt="" loading="lazy"
       onload="this.classList.add('loaded')" onerror="this.remove()">
</div>
```
```css
.rel-art-img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;
  opacity:0;transition:opacity 400ms var(--ease),transform 520ms var(--sheet);}
.rel-art-img.loaded{opacity:1;}
.rel-card:hover .rel-art-img{transform:scale(1.05);}  /* zoom matches the fallback */
```

**Artwork URL resolution order in production:**
1. `rel.artUrl` (already resolved server-side for the player grid) — use directly.
2. For `/me/bandcamp-releases` rows: `bandcampCoverArt` (full URL) →
   else `https://coverartarchive.org/release/${mbCoverArtId}/front-250` →
   else procedural fallback.
3. **Procedural fallback** is deterministic per release — see `prototype/br/data.js` →
   `cover(seed)`. Seed on `artist + album` so a release always gets the same gradient.
   Copy `cover()`, `hash()`, `rng()`, the `PAL` palette array, and `buildMotif()` verbatim.

> In the prototype the demo images come from `picsum.photos` (a stand-in, since this environment has
> no access to the user's Bandcamp data). In production, **delete the picsum line in `data.js`** and
> feed `rel.artUrl` instead. The fallback + `<img>` markup is the real, shippable part.

---

## Screens

### 1 · Auth  (`prototype/br/auth.js`, `.auth` in `screens.css`)
- **Layout:** full-bleed `--bg` with a radial indigo wash top-centre. Centred column, `max-width:400px`.
- **Logo block:** animated vinyl mark (`64px`, disc rotates `8s linear`, waveform bars pulse `2.4s`)
  → wordmark `42px` → tagline *"Every release, matched and **on rotation.**"* (last two words serif/accent).
- **Card:** `--surface`, `1px --line`, `--r-xl`, padding `--s5`,
  `box-shadow:0 0 80px rgba(99,102,241,.08)` (the only meaningful shadow in the app).
- **Tab switcher** (Sign in / Create account): segmented control, active = `--surface-4`.
- **Fields:** borderless, `1.5px` bottom border only. **Floating labels** — label sits as the field
  value, lifts to `scale(.74)` + accent colour on focus/filled. No placeholder text. Password (+ confirm on register).
- **Primary CTA:** full-width indigo, `42px`, with a **shimmer sweep** on hover
  (`@keyframes shimmer`, a 110° highlight gradient translating `-120% → 120%`, `900ms`).
- **Error state:** wrong email/password → both fields flash red `220ms` then settle to a persistent red
  underline, error text fades in (*"Wrong email or password"*), **card shakes** (`@keyframes shake`, ±3px, `420ms`).
- Ghost links: *Create an account* / *Sign in* / *Explore the demo →* (skip straight in).
- **Copy:** verbs only. Errors are human (*"Wrong email or password"*, never `invalid_credentials`).

### 2 · Onboarding  (`prototype/br/auth.js` → `showOnboarding`, `.onb`)
- **Two-pane.** Left **progress spine** (`280px`, `--bg-elev`): vertical dots connected by a line; a
  `--accent` fill grows top→down as steps complete (`height` transition, `--sheet`). Steps:
  Connect · Follow · Cadence · Ready. Done steps fill the dot + show a check; active dot gets a `4px` accent ring.
- **Right stage:** one question per step, big `28px/600` heading (one *italic accent* word), minimal input,
  a giant **Continue →** that is **disabled until the step is complete**. Skips are ghost text links, never buttons.
- **Step transition:** outgoing slides left + fades, incoming slides in from `+40px` with **spring**
  (`opacity 360ms --sheet`, `transform 360ms --spring`).
- Steps: (1) service grid (Apple Music / Spotify / Bandcamp / Discogs, single-select cards with check);
  (2) seed chips (artists/labels, multi-select pills); (3) cadence (Real-time / Daily / Weekly cards);
  (4) "You're **set.**" with a final shimmer CTA → app.

### 3 · Releases — the hero  (`prototype/br/releases.js`, `.rel-*`)
- **Page head:** eyebrow *Radar* → `New `*`releases`* → sub line with an animated count-up
  (*"N tracked · M new this week"*; integers count up from 0 on first load, `ease-out`, ~`900ms`).
- **Toolbar (sticky):** pill toggle **Artists | Labels** (active = indigo fill, inactive ghost) +
  a search input (`/` focuses it). Not underline tabs — pills.
- **Grid:** `repeat(auto-fill, minmax(200px,1fr))`, gap `--s4`. Cards `--r-lg`, `--surface`, `1px --line`.
  Grouped by month with a small mono count per group.
- **Card (resting):** full-bleed square artwork (real `<img>` over procedural fallback) + artist
  (`13px/600`) + title (`12px/--text-3`) below. Nothing else.
- **Card (hover):** artwork zooms to `1.05` (transform, no layout shift); a **frosted info strip**
  slides up from the bottom (`backdrop-filter:blur(12px)`, `rgba(8,8,10,.6)`, top border
  `rgba(255,255,255,.08)`) revealing artist + title + `date · type`; **floating pill actions**
  (`+cart`, queue, `✕ dismiss`) fade in top-right — they do **not** exist at rest.
- **New badge:** `8px` pulsing indigo dot, top-left, for releases ≤7 days old (`@keyframes pulseDot`, `2.4s`).
- **Source badge:** mono `BC/DG/AM`, bottom-right, semi-transparent over a blur chip.
- **Card entrance:** cascade — `opacity:0; translateY(16px) → 0`, staggered `40ms × (index % columns)`.
- **Skeletons:** same dimensions as real cards, shimmer sweep (`linear-gradient` translating, `1.4s`).
  Swap skeleton→content as a cross-fade, no flash.
- **Empty state:** radar-sweep SVG (rotating wedge + ping), heading *"All quiet."*, copy
  *"Your artists have been quiet — nothing new yet. Hit sync to check for fresh releases."*, one CTA
  *Check for new music*. Never a sad/error message.
- **Sync FAB:** fixed bottom-right, `64px` indigo circle (id `relSyncBtn`; map to the real sync trigger).
  Has a continuous **pulse** (glow breathes, `3s`) when there are unviewed new releases. On click: sync
  icon spins `360° / 1s`, a **circular progress arc** draws around the FAB
  (`stroke-dashoffset 100→0`, `pathLength=100`), then a checkmark morphs in and the button pulses once
  and returns to rest. Wire to the existing sync/load flow; drive the arc off real progress if available.
- **`j` / `k`** move a vim-style focus ring across cards; **Enter** opens the detail sheet; **Esc** closes.

### 4 · Release detail sheet  (`prototype/br/releases.js` → `openDetail`, `.sheet`)
- Slides in from the **right** as a sheet (not a modal): `420px` desktop / full-width mobile,
  `translateX(100%) → 0`, `cubic-bezier(0.32,0.72,0,1)`, `380ms`. Scrim fades in behind
  (`--scrim`, `blur(2px)`). Close on `Esc` or scrim click.
- Contents: artwork hero (`1.6` aspect, fades into bg), title block (label · type eyebrow → `26px`
  title → artist), meta chips (date, genre, BPM, track count, *New*), action row (Add to cart / Queue),
  **tracklist** (numbered rows, duration, per-track `+` that morphs to a check), and store links
  (Bandcamp / Discogs / Beatport icon buttons). Has its own scroll.

### 5 · Library  (`prototype/br/library.js`, `.lib-*`)
- **Split list** — Artists (left) and Labels (right) side-by-side, not separate tabs.
- **Row:** name (left, with small inline provider glyph — Apple/Spotify — when matched) ·
  release-frequency **sparkline** (`64×22` SVG polyline, recolours to accent on hover) ·
  **status chip** (Matched=green / Pending=amber / Not found=red).
- **Inline add:** a `+` button at the top of each column that **expands** an input inline (no modal).
  Type → Enter → a row **springs in from the top** (`--spring`), flashes green `400–600ms`, then
  resolves to "Matched" after a beat. (Wire to the real add-artist/label endpoint.)
- **Bulk select:** click toggles a checkbox; **Shift-click** selects a range. When ≥1 selected a
  **floating action bar** slides up from the bottom (`--spring`) with `Enable sync` / `Delete` / `Clear`.

### 6 · Purchase List  (`prototype/br/purchase.js`, `.pl-*`)
- **Kanban-lite:** three columns — **To Buy · Ordered · Owned**, colour-dotted headers with mono counts.
- **Dense rows**, `52px`: `36px` rounded thumbnail (art over gradient) + artist + title + a Bandcamp
  open-icon button. No table.
- **Drag** items between columns (HTML5 drag API). Drop target highlights (`--accent-ghost` + dashed
  outline). On drop: item re-renders in the new lane with a spring entrance + a toast. Persist the lane
  change to the purchase-list API.
- **Search** filters live as you type (top). **Open all on Bandcamp** is a small secondary button,
  right-aligned in the header.

### 7 · Settings  (`prototype/br/settings.js`, `.set-*`)
- **Two columns:** category nav left (Connections · Security · Library · Notifications · Billing),
  content right. Active nav item = `--accent-ghost` tint.
- **Connection cards:** provider glyph + name + sub, with `Connected ✓` chip or `Connect →` button.
- **Toggles:** custom CSS switch, `--accent` when on, knob travels with **spring bounce** (`--spring`).
- **Danger zone:** hairline-separated, red accent. "Wipe library" / "Delete account" reveal an **inline**
  confirm that requires typing `DELETE` (no modal); wrong text shakes/toasts. Copy: *"Clean slate."* on wipe.

---

## Micro-interactions (the non-negotiable list) — exact specs

| Interaction | Spec |
|---|---|
| Page transition | section `opacity 0→1`, `translateY(12px→0)`, `ease-out`, `200ms` on nav |
| Card cascade | per-card `opacity 0 / translateY(16px)→0`, stagger `40ms × (i % cols)` |
| Sync FAB pulse | glow breathes, `3s` `ease-in-out`, only when unviewed-new exist |
| Sync progress | spin icon `1s` + SVG arc `stroke-dashoffset 100→0` → checkmark morph → single pulse |
| Toasts | slide from bottom-right, stack, auto-dismiss `3s` with a shrinking underline progress bar; click to dismiss; spring in / linear out |
| Focus ring | soft indigo glow, `box-shadow:0 0 0 3px var(--accent-ring)`, `transition 150ms ease` (not a solid border) |
| Keyboard focus ring | `0 0 0 2px var(--bg), 0 0 0 4px var(--accent-ring)` |
| Library row add | spring materialise from top + green bg flash `400–600ms` then fade |
| Skeleton→content | cross-fade `opacity .4→1`, `200ms`, no flash |
| Cart toggle | `+ Cart` → `✓ Cart`: icon swaps, pill briefly scales up then settles (spring) |
| Number counters | count up from 0, `ease-out`, ~`800–900ms`, `font-variant-numeric:tabular-nums` |
| Keyboard nav | `/` search · `Esc` close · `j/k` card nav · `g` pin rail · logical tab order |

---

## Left rail behaviour
- `48–56px` collapsed (icons only, labels hidden) → `200px` expanded on **hover** or keyboard pin (`g`).
- Width transitions `280ms var(--ease)`; labels/counts fade in on expand. Active item: accent-ghost bg +
  a `2.5px` accent indicator bar on the left edge with a soft glow.
- Brand at top (mark + wordmark), nav in the middle, user chip pinned to the bottom (→ Settings).
- **Mobile (`≤880px`):** rail hidden, **bottom tab bar** appears (≤5 items, `60px`, blurred bg) with
  haptic-style `scale(.82)` tap animation on the icon. Reuse the existing `#mobileTabbar`.

## Accessibility
- Every animation is disabled under `prefers-reduced-motion: reduce` (global guard at the end of
  `core.css` — copy it).
- Keyboard: visible focus rings, logical tab order, `Esc` closes sheets/panels, `/` focuses search.
- Toggles use `role="switch"` + `aria-checked`; the sheet uses `aria-hidden`.

---

## Files in this bundle
```
design-system.css      — ⭐ SITE-WIDE drop-in: tokens + legacy aliases + base + components.
                         Link this on EVERY page (index, landing, pricing, privacy, tos, roadmap, changelog).
prototype/
  BandRaven.html        — shell: fonts, rail, view container, sheet, toasts, mobile tabbar
  br/core.css           — tokens, base, left rail, buttons/inputs/chips, toasts, sheet, mobile, reduced-motion
  br/screens.css        — per-screen styles (auth, onboarding, releases, library, purchase, settings)
  br/icons.js           — inline SVG icon set (window.IC)
  br/data.js            — mock data + procedural cover generator (cover/hash/rng/PAL/buildMotif) ⭐ copy the generator
  br/app.js             — core: state, rail, router, toasts, sheet, count-up, keyboard, accent theme, tweaks panel
  br/auth.js            — Auth + Onboarding
  br/releases.js        — Releases grid, card, sync FAB, detail sheet  ⭐ artwork wiring lives here
  br/library.js         — Library split, sparklines, inline add, bulk bar
  br/purchase.js        — Purchase kanban + drag
  br/settings.js        — Settings, toggles, danger zone
```

## Suggested implementation order
1. Add **`design-system.css`** to `public/styles/`, link it on **every page**, swap Inter→Geist, and
   delete each page's old `:root{}` token block. This alone re-skins the whole site (legacy aliases
   carry existing markup). Then do the amber-warning / source-badge audit noted above.
2. Land the per-page **base** tweaks (buttons, inputs, chips, focus rings already come from the DS file).
3. **Left rail** + mobile tab bar (restructure `.app-header`; keep `#mobileTabbar`).
4. **Releases** grid (the 80% screen): card markup + real-artwork `<img>`/fallback, hover strip,
   actions, skeletons, empty state, sync FAB. Wire to `/me/bandcamp-player/tracks` + existing sync.
5. **Detail sheet** (replaces whatever the current release/track modal is).
6. **Library**, **Purchase**, **Settings**.
7. **Auth** + **Onboarding** (restyle `#signedOut` and `#setupWizard`).
8. **Marketing pages** (`landing`, `pricing`, `privacy`, `tos`, `roadmap`, `changelog`) — apply the
   component restyle map; most of it falls out of the DS file + token swap.
9. Pass over **micro-interactions** + confirm the `prefers-reduced-motion` guard on every page.

## Verify after implementing
Grep that these still exist and still work: `syncBtn`, `bcPlayerLoadBtn`, `bcPlayerReleaseList`,
`nowPlayingBar`, `playerCoverArt`, `library`, `playlists`, `player`, `setupWizard`, `signedOut`,
`librarySummaryExtra`, `signOutBtn`, `billingUpgradeBtn`, and that every `fetch(...)` call from the
original is intact.
