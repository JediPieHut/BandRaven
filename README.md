# BandRaven

I kept missing new music from artists I already followed on Bandcamp. Some releases never showed up in my feed, and getting a separate email for each one soon filled my inbox.

As a DJ, I already had a list of the artists I wanted to hear from. It was in my DJ software. I built BandRaven so I could import that list and see what those artists had released across Bandcamp, Discogs and Apple Music.

[![BandRaven’s landing page: a raven wearing headphones, a note that I am not taking new sign-ups, and a sign-in form for existing accounts.](docs/showcase/cover.jpg)](https://bandraven.com/)

## From my DJ library to my Bandcamp shopping list

BandRaven shows me new music in release date order. No recommendation algorithm decides what I see. I can filter by month or label and listen in the mini player as I browse. When I find a track I like, I can follow the label and hear what else they put out.

BandRaven also added new releases to an Apple Music playlist every week, until the server move broke the Apple Music link. I liked the tracks I wanted to buy on Bandcamp, and those likes became my shopping list.

It worked well for me as a DJ. Given the terms of service for Bandcamp and Apple Music, I decided against pursuing it as a business. I have kept [the site](https://bandraven.com/) up as a portfolio piece.

I built BandRaven with Claude and Cursor, which is why they show up as contributors. I worked out what was needed, gave the agents the build framework, and tried each build iteration in my daily digging for new tunes.

If I did it again, I would check the terms first. Charging for BandRaven would have broken Bandcamp's and Apple Music's terms, and it was a good lesson in checking the terms and conditions of companies you use data from.

bandraven.com runs the [`portfolio-mode`](https://github.com/JediPieHut/BandRaven/tree/portfolio-mode) branch: the June 2026 build with sign-ups, checkout and analytics switched off. It is not the same code as `main`.

[See the release library](docs/showcase/GUIDE.md) · [Read the case study](https://jedipiehut.com/#bandraven-case) · [Self-hosting](#self-hosting)

## Tech stack

- **Runtime / API:** [Hono](https://hono.dev/) on Node, written in **TypeScript**
- **Database:** **PostgreSQL** via [Drizzle ORM](https://orm.drizzle.team/) +
  drizzle-kit migrations
- **Billing:** [Stripe](https://stripe.com/) (subscriptions + webhooks)
- **Email:** [Resend](https://resend.com/) (password reset, weekly digest)
- **Auth:** bcrypt password hashing, [jose](https://github.com/panva/jose) sessions,
  and WebAuthn/passkeys via [@simplewebauthn/server](https://simplewebauthn.dev/)
- **Integrations:** Apple Music (MusicKit), Discogs, and Bandcamp email import via
  IMAP (imapflow + mailparser)
- **Front end:** vanilla JavaScript PWA (the static client in `br/`) — no framework

## Self-hosting

### Prerequisites

- Node.js 20+
- A PostgreSQL database

### Setup

```bash
# 1. Clone
git clone https://github.com/JediPieHut/BandRaven.git
cd BandRaven

# 2. Install dependencies
npm install

# 3. Configure environment
cp .env.example .env
# then edit .env and fill in your values (see Environment variables below)

# 4. Create the database schema
npm run db:push

# 5. Run in development (tsx watch, restarts on change)
npm run dev
```

By default the server listens on `PORT` (3000 if unset).

For production, build and run the compiled output:

```bash
npm run build   # tsc -> dist/
npm start       # node dist/index.js
```

BandRaven validates launch-critical config at startup in production. Two health
endpoints are exposed: `GET /health` reports only that the HTTP server is alive, while
`GET /ready` additionally checks configuration and database connectivity.

## Environment variables

Copy `.env.example` to `.env` and set the keys below. See `.env.example` for inline
notes and placeholder formats.

### Required

| Key | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string |
| `ENCRYPTION_KEY` | App encryption key (min 32 chars) |

### Runtime

| Key | Purpose |
| --- | --- |
| `NODE_ENV` | `production` enables startup config validation |
| `PORT` | HTTP port to listen on (default 3000) |
| `PUBLIC_HOST` | Public hostname used in email links |
| `ALLOWED_ORIGINS` | Comma-separated allowed CORS origins (production) |

### Stripe (billing)

| Key | Purpose |
| --- | --- |
| `STRIPE_SECRET_KEY` | Stripe API secret key |
| `STRIPE_WEBHOOK_SECRET` | Signing secret for the Stripe webhook |
| `STRIPE_PRICE_ID_MONTHLY` | Price ID for the monthly plan |
| `STRIPE_PRICE_ID_YEARLY` | Price ID for the yearly plan |
| `STRIPE_PRICE_ID` | Legacy single-price fallback (optional) |

### Email — Resend

| Key | Purpose |
| --- | --- |
| `RESEND_API_KEY` | Resend API key |
| `FROM_EMAIL` | From address for outgoing mail |
| `DIGEST_DAY` | Weekly digest day, 0=Sun…6=Sat (default 1) |
| `DIGEST_HOUR` | Weekly digest UTC hour, 0–23 (default 9) |

### Apple Music (optional)

| Key | Purpose |
| --- | --- |
| `APPLE_TEAM_ID` | Apple Developer team ID |
| `APPLE_KEY_ID` | MusicKit key ID |
| `APPLE_PRIVATE_KEY` | PEM or base64-encoded `.p8` key |
| `APPLE_PRIVATE_KEY_PATH` | Alternative: path to the `.p8` key file |
| `APPLE_MUSIC_SERVICE_ID` | MusicKit Services ID |
| `APPLE_MUSIC_REDIRECT_URL` | OAuth callback URL |
| `APPLE_MUSIC_SEARCH_STOREFRONTS` | Storefronts to search (e.g. `us,gb,de`) |
| `APPLE_TOKEN_ENCRYPTION_KEY` | 32-byte hex key for stored Apple tokens |

### Other integrations (optional)

| Key | Purpose |
| --- | --- |
| `DISCOGS_TOKEN` | Discogs personal access token |
| `ADMIN_SECRET` | Protects `POST /admin/digest` (manual digest trigger) |
| `INVITE_CODE` / `INVITE_CODES` | Gate signups to invite code(s); unset = open signup |

## License

MIT — see [LICENSE](LICENSE).
