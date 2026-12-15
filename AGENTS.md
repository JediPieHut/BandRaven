# BandRaven — Agent Instructions

## Overview
BandRaven is a music release tracker and library manager for DJs and collectors.
It aggregates new releases from Apple Music, Discogs, Bandcamp, and Spotify into a single radar view.

- **Backend**: Hono (Node.js/TypeScript) + Drizzle ORM + PostgreSQL + Stripe (billing)
- **Frontend**: Vanilla JS SPA (no frameworks, no libraries, no build step)
- **Entry point**: `src/index.ts` (backend), `BandRaven.html` + `br/` modules (frontend)

## Hard Constraints (DO NOT VIOLATE)

- Public sets must support artists only and artists plus labels without exposing hidden track data. See [rule 01](docs/01-set-visibility.md).

1. **No external JS libraries** — no React, no jQuery, no npm frontend deps. Vanilla ES only.
2. **Preserve existing DOM element IDs** — the app's JS references nodes by ID. Re-style and re-structure markup around them, but keep these IDs:

   | ID | Used By |
   |---|---|
   | `syncBtn`, `bcPlayerLoadBtn`, `bcPlayerReleaseList` | Releases sync |
   | `nowPlayingBar`, `playerCoverArt`, `currentTrackName`, `currentTrackArtist` | Audio player |
   | `library`, `librarySummaryExtra` | Library view |
   | `playlists`, `releasePlaylistMonths`, `releasePlaylistName` | Playlist controls |
   | `appleReleasesPlaylistBtn`, `releasesPlaylistProgress*` | Apple Music export |
   | `setupWizard`, `setupBanner` | Onboarding |
   | `signedOut` | Auth view |
   | `signOutBtn`, `billingUpgradeBtn` | Settings |

3. **Keep all existing API calls** — only the rendering changes. API surface:
   - `GET /me` — session check
   - `GET /me/profile`, `PATCH /me/profile` — user profile
   - `GET /me/preferences`, `PATCH /me/preferences` — user preferences
   - `POST /me/profile/avatar` — base64 avatar upload
   - `POST /me/profile/password` — password change
   - `GET /me/2fa`, `POST /me/2fa/setup`, `POST /me/2fa/verify`, `POST /me/2fa/disable` — 2FA
   - `GET /me/sessions`, `DELETE /me/sessions/:id` — session management
   - `POST /me/apple/disconnect` — Apple Music disconnect
   - `GET /me/billing`, `POST /me/billing/redeem`, `POST /me/billing/checkout`, `POST /me/billing/portal` — Stripe billing
   - `GET /status` — service status (Apple/Discogs configured)
   - `DELETE /me` — account deletion
   - `DELETE /me/data` — wipe library data
   - `POST /auth/forgot-password`, `POST /auth/reset-password` — password reset
   - `GET /auth/apple/callback`, etc. — OAuth (see `src/routes/auth.ts`)
   - Library endpoints (see `src/routes/library.ts`)

4. **All design-system values as CSS custom properties** under `:root` — no hardcoded colors, radii, or spacing in JS or inline styles. Reference existing tokens in `br/core.css`.

5. **All animations must respect `prefers-reduced-motion: reduce`** — wrap animation rules in a `@media (prefers-reduced-motion: reduce)` guard.

## Codebase Map

```
BandRaven.html          — HTML shell (fonts, meta, rail/view/sheet/toasts scaffolding)
br/
  core.css              — Design tokens, base reset, left rail, buttons, inputs, chips, toasts, sheet, mobile
  screens.css           — Per-screen styles: auth, onboarding, releases, library, purchase, settings
  app.js                — Core: state, rail, router, toasts, sheet, player dock, keyboard, tweaks
  api.js                — API client (fetch wrappers)
  data.js               — Mock data + procedural cover generator (cover(), hash(), rng(), PAL, buildMotif())
  icons.js              — Inline SVG icon set (window.IC)
  auth.js               — Auth + Onboarding screens
  releases.js           — Releases grid, cards, detail sheet, sync FAB
  library.js            — Library split view (Artists/Labels), sparklines, inline add, bulk bar
  purchase.js           — Purchase kanban + drag
  settings.js           — Settings, toggles, danger zone
  artist.js             — Artist utilities
  favicon.svg           — Favicon
src/
  index.ts              — Hono app entry (routes, middleware, Stripe webhooks)
  db/                   — Drizzle schema + migrations
  middleware/session.ts — Session auth middleware
  routes/auth.ts        — Auth routes (login, register, OAuth)
  routes/library.ts     — Library CRUD routes
  services/             — Apple Music, Discogs, Bandcamp integration services
  utils/                — Email (Resend), Stripe, rate limiting
  types.ts              — TypeScript types (HonoVariables, etc.)
design_handoff_bandraven_redesign/
  design-system.css     — Site-wide drop-in design tokens + legacy aliases
  README.md             — Full redesign spec (reference, not prescriptive)
  prototype/br/         — Working prototype (mirrors br/ structure, design reference only)
```

## Design System

### Tokens (in `br/core.css`)
- **Surfaces**: `--bg`, `--bg-elev`, `--surface`, `--surface-2` through `--surface-4`, `--scrim`
- **Borders**: `--line`, `--line-2`, `--line-3` (hairline, never decorative boxes)
- **Text**: `--text` (primary), `--text-2` (secondary), `--text-3` (muted), `--text-4` (subtle)
- **Accent**: `--accent` (indigo `#6366f1`), with `--accent-h`/`--accent-d`/`--accent-ink`/`--accent-soft`/`--accent-ghost`/`--accent-glow`/`--accent-ring`/`--accent-line` variants
- **Status**: `--ok` (green), `--warn` (amber), `--err` (red), each with `-bg` and `-line` variants
- **Radius**: `--r-xs`(4px), `--r-sm`(6px), `--r-md`(10px), `--r-lg`(12px), `--r-xl`(16px)
- **Spacing**: 8pt grid — `--s1`(4px) through `--s8`(64px)
- **Type**: `--ui` (Geist), `--serif` (Instrument Serif italic), `--mono` (JetBrains Mono)
- **Motion**: `--spring` (bouncy), `--sheet` (decisive), `--ease` (default)
- **Alternate accent**: `[data-accent="rose"]` toggles to `#d75a73` (original brand)

### Typography Rules
- **Geist** — all UI/body. Body: `14px`, `line-height:1.5`, `letter-spacing:-0.006em`. Page titles: `30px/600/-0.03em`.
- **Instrument Serif italic** — ONE emphasized word per heading only. Always `var(--accent)`. Never body copy.
- **JetBrains Mono** — eyebrows, chips, status pills, source badges, counts, keyboard hints, timestamps. Eyebrow: `10.5px`, `letter-spacing:.16em`, uppercase, `--text-3`.
- **Wordmark**: `<b>band</b>` (Geist 600) + `<i>Raven</i>` (Instrument Serif italic, accent).
- Font loading: `Geist:300,400,500,600,700` · `Instrument+Serif:ital@0;1` · `JetBrains+Mono:300,400,500`

### Component Classes
- `.btn` / `.btn-primary` / `.btn-ghost` / `.btn-lg` / `.btn-sm` / `.btn-icon` — button system
- `.input` — form inputs (borderless bottom-border style in auth; bordered elsewhere)
- `.card` — surface container (`--surface`, `1px --line`, `--r-lg`)
- `.chip` / `.badge` — small status labels (`.ok`, `.warn`, `.err` variants)
- `.eyebrow` — mono uppercase section labels
- `.serif`, `.mono` — type helpers
- `.pills` / `.pill` — segmented toggle groups
- `.toast` — notification (auto-dismiss 3s, progress bar)
- `.sheet` — right slide-in detail panel (380ms, `--sheet` easing)

## Frontend Architecture

### Global State (window.BR)
Exposed via `window.BR` in `br/app.js`. Key API:
- `BR.state` — reactive state (route, cart, queue, dismissed, libArtists, libLabels, selected, purchase, accent, etc.)
- `BR.goTo(route)` — SPA router: `"releases"`, `"library"`, `"purchase"`, `"settings"`
- `BR.toast(title, msg, kind)` — show toast notification (`"ok"`, `"err"`, or default)
- `BR.openSheet(html)` / `BR.closeSheet()` — detail sheet management
- `BR.persist()` / `BR.persistSettings()` — save state to localStorage
- `BR.setAccent(v)` — toggle accent (`"indigo"` / `"rose"`)
- `BR.esc(str)` — HTML-escape a string
- `BR.$(sel, root?)` / `BR.$$(sel, root?)` — querySelector helpers
- `BR.player` — persistent audio player dock API
- `BR.enterApp()` — transition from auth/onboarding to main app
- `BR.vinylSVG` / `BR.ravenMark` — SVG templates
- `BR.IC` — icon references (maps to window.IC)
- `BR.DATA` — mock data reference (maps to window.DATA)

### Page Registration
Pages register via `BR.pages[routeId] = { render() → html, init(node), onKey(e) }`. The router calls `render()` to get HTML, injects it into `#view`, then calls `init(node)` for event binding.

### Procedural Artwork
Every release card uses a deterministic gradient fallback. See `br/data.js`:
- `cover(seed)` — returns `{ bg, motif }` where bg is a CSS gradient and motif is an SVG pattern
- Seeds on `artist + title` so a release always gets the same gradient
- When a real `coverUrl` is available, an `<img>` overlays the gradient and fades in on load

### Keyboard Shortcuts
- `/` — focus search input
- `Esc` — close sheet / toast
- `j` / `k` — vim-style card navigation (in releases)
- `g` — pin/unpin left rail
- `Enter` (on focused card) — open detail sheet

## Mobile
- Rail hidden at `≤880px`
- Bottom tab bar appears (`.tabbar` in HTML shell)
- Sheet goes full-width on mobile
- Compact density via `[data-density="compact"]` reduces spacing

## Dev
```bash
npm run dev     # tsx watch src/index.ts (hot-reload backend)
npm run build   # tsc
npm run start   # tsc && node dist/index.js
npm run db:push # drizzle-kit push (schema sync)
```

The backend serves the frontend SPA from `BandRaven.html` at `/app.html` (with `/` redirecting to it).
Static assets in `br/` are served via `app.use("/br/*", serveStatic(...))`.
