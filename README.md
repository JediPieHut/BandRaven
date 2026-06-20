# BandRaven

BandRaven is a music release tracker for DJs and collectors. It follows the artists
and labels you care about, aggregates new and upcoming releases from **Apple Music**,
**Discogs**, and **Bandcamp**, and surfaces them in one library so nothing slips past
you. It ships with a weekly email digest, Stripe-powered Pro billing, and an
installable PWA front end so it works like an app on phone and desktop.

This is the codebase behind the hosted service at
[www.bandraven.com](https://www.bandraven.com). It is open source (MIT) — you're free
to self-host your own instance.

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
git clone https://github.com/brookewhatnall/BandRaven.git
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
