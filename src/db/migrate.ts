import { ensureSocialSchema } from "./socialMigration.js";
import { pool } from "./index.js";
import { ensureGigsSchema } from "./gigsMigration.js";
import type pg from "pg";
import { ensureOrganiseSchema } from "./organise.js";
import { migrateSignals } from "./migrateSignals.js";

/** Idempotent passkeys table + columns (CREATE IF NOT EXISTS skips existing tables). */
async function ensurePasskeysSchema(client: pg.PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS passkeys (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      credential_id TEXT NOT NULL,
      public_key TEXT NOT NULL,
      counter INTEGER NOT NULL DEFAULT 0,
      device_name TEXT,
      aaguid TEXT,
      transports TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_used_at TIMESTAMPTZ
    )
  `);
  await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_passkeys_cred_id ON passkeys(credential_id)`);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_passkeys_user ON passkeys(user_id)`);

  const columns = [
    "device_name TEXT",
    "aaguid TEXT",
    "transports TEXT",
    "last_used_at TIMESTAMPTZ",
    "counter INTEGER NOT NULL DEFAULT 0",
  ] as const;
  for (const col of columns) {
    const name = col.split(" ")[0];
    await client.query(`ALTER TABLE passkeys ADD COLUMN IF NOT EXISTS ${col}`);
    console.log(`[migrate] passkeys.${name} verified`);
  }
}

async function ensureBandcampEmailImportSchema(client: pg.PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS imap_connections (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      provider TEXT NOT NULL DEFAULT 'custom',
      host TEXT NOT NULL,
      port INTEGER NOT NULL DEFAULT 993,
      secure BOOLEAN NOT NULL DEFAULT true,
      username TEXT NOT NULL,
      password_encrypted TEXT NOT NULL,
      mailbox TEXT NOT NULL DEFAULT 'INBOX',
      enabled BOOLEAN NOT NULL DEFAULT true,
      auto_sync BOOLEAN NOT NULL DEFAULT false,
      last_synced_at TIMESTAMPTZ,
      last_error TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_imap_connections_user ON imap_connections(user_id)`);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_imap_connections_enabled ON imap_connections(enabled, auto_sync)`);

  await client.query(`
    CREATE TABLE IF NOT EXISTS bandcamp_email_imports (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      connection_id TEXT REFERENCES imap_connections(id) ON DELETE SET NULL,
      mailbox TEXT NOT NULL DEFAULT 'INBOX',
      message_uid INTEGER NOT NULL,
      message_id TEXT,
      subject TEXT,
      artist_name TEXT NOT NULL,
      normalized_artist_name TEXT NOT NULL,
      release_title TEXT,
      bandcamp_url TEXT,
      received_at TIMESTAMPTZ,
      imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_bc_email_user_msg ON bandcamp_email_imports(user_id, mailbox, message_uid)`);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_bc_email_user_artist ON bandcamp_email_imports(user_id, normalized_artist_name)`);
}

export async function migrate() {
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email VARCHAR(320) NOT NULL UNIQUE,
        username VARCHAR(64) NOT NULL UNIQUE,
        display_name VARCHAR(128) NOT NULL,
        password_hash TEXT NOT NULL,
        is_admin BOOLEAN NOT NULL DEFAULT false,
        avatar_url TEXT,
        two_factor_secret TEXT,
        two_factor_enabled BOOLEAN NOT NULL DEFAULT false,
        two_factor_verified_at TIMESTAMPTZ,
        webauthn_challenge TEXT,
        apple_disconnected BOOLEAN NOT NULL DEFAULT false,
        apple_user_token TEXT,
        apple_user_token_expires TIMESTAMPTZ,
        subscription_status TEXT NOT NULL DEFAULT 'free',
        applied_discount_code TEXT,
        preferences JSONB,
        password_reset_token TEXT,
        password_reset_expires TIMESTAMPTZ,
        stripe_customer_id TEXT,
        stripe_subscription_id TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_lower ON users (LOWER(email));
      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_lower ON users (LOWER(username));

      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        user_agent TEXT,
        ip VARCHAR(64),
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

      CREATE TABLE IF NOT EXISTS watchlist_artists (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        normalized_name TEXT NOT NULL,
        track_count INTEGER NOT NULL DEFAULT 0,
        sync_enabled BOOLEAN NOT NULL DEFAULT true,
        match_status TEXT NOT NULL DEFAULT 'unmatched',
        matched_provider TEXT,
        matched_provider_id TEXT,
        matched_name TEXT,
        matched_artwork TEXT,
        matched_genre TEXT,
        matched_links JSONB,
        match_confidence DOUBLE PRECISION,
        ambiguous_candidates JSONB,
        locked_identity BOOLEAN NOT NULL DEFAULT false,
        library_genre TEXT,
        discogs_id INTEGER,
        last_checked TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_wl_artists_user_name ON watchlist_artists(user_id, normalized_name);
      CREATE INDEX IF NOT EXISTS idx_wl_artists_user ON watchlist_artists(user_id);
      CREATE INDEX IF NOT EXISTS idx_wl_artists_match ON watchlist_artists(user_id, match_status);
      ALTER TABLE watchlist_artists ADD COLUMN IF NOT EXISTS explicit_follow BOOLEAN;

      CREATE TABLE IF NOT EXISTS releases (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        artist_id TEXT REFERENCES watchlist_artists(id) ON DELETE SET NULL,
        artist_name TEXT NOT NULL,
        title TEXT NOT NULL,
        release_date TEXT,
        release_type TEXT DEFAULT 'Album',
        source TEXT DEFAULT 'discogs',
        cover_url TEXT,
        label TEXT,
        genre TEXT,
        deep_links JSONB,
        tracks JSONB,
        am_embed_url TEXT,
        is_new BOOLEAN DEFAULT false,
        dismissed BOOLEAN DEFAULT false,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_releases_user ON releases(user_id);
      CREATE INDEX IF NOT EXISTS idx_releases_artist ON releases(artist_id);
      CREATE INDEX IF NOT EXISTS idx_releases_user_feed ON releases(user_id, release_date, id);
      ALTER TABLE releases ADD COLUMN IF NOT EXISTS backfill_only BOOLEAN NOT NULL DEFAULT false;
      CREATE TABLE IF NOT EXISTS release_backfill (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        anchor TEXT NOT NULL, until_day TEXT NOT NULL, targets TEXT[] NOT NULL
      );
      CREATE TABLE IF NOT EXISTS release_backfill_jobs (
        user_id TEXT NOT NULL REFERENCES release_backfill(user_id) ON DELETE CASCADE,
        until_day TEXT NOT NULL, target TEXT NOT NULL, cursor JSONB,
        PRIMARY KEY (user_id, until_day, target)
      );
      CREATE TABLE IF NOT EXISTS release_backfill_membership (
        release_id TEXT NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
        target TEXT NOT NULL, PRIMARY KEY (release_id, target)
      );
      ALTER TABLE release_backfill ADD COLUMN IF NOT EXISTS bridge_before TEXT;
      ALTER TABLE release_backfill ADD COLUMN IF NOT EXISTS bridge_starts JSONB NOT NULL DEFAULT '{}';
      ALTER TABLE release_backfill ADD COLUMN IF NOT EXISTS resume_older BOOLEAN NOT NULL DEFAULT false;
      ALTER TABLE release_backfill_jobs ADD COLUMN IF NOT EXISTS failures INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE release_backfill_jobs ADD COLUMN IF NOT EXISTS skipped BOOLEAN NOT NULL DEFAULT false;
      CREATE INDEX IF NOT EXISTS idx_release_backfill_target ON release_backfill_membership(target);

      CREATE TABLE IF NOT EXISTS purchase_items (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        release_id TEXT REFERENCES releases(id) ON DELETE SET NULL,
        artist_name TEXT NOT NULL,
        title TEXT NOT NULL,
        artist_normalized TEXT NOT NULL,
        title_normalized TEXT NOT NULL,
        cover_url TEXT,
        label TEXT,
        genre TEXT,
        release_date TEXT,
        bandcamp_url TEXT,
        discogs_url TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_purchase_user_release ON purchase_items(user_id, release_id);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_purchase_user_title ON purchase_items(user_id, artist_normalized, title_normalized);
      CREATE INDEX IF NOT EXISTS idx_purchase_user ON purchase_items(user_id);

      CREATE TABLE IF NOT EXISTS library_labels (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        normalized_name TEXT NOT NULL,
        track_count INTEGER NOT NULL DEFAULT 0,
        sync_enabled BOOLEAN NOT NULL DEFAULT true,
        match_status TEXT NOT NULL DEFAULT 'unmatched',
        matched_provider TEXT,
        matched_provider_id TEXT,
        matched_name TEXT,
        matched_artwork TEXT,
        matched_links JSONB,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_lbl_user_name ON library_labels(user_id, normalized_name);
      CREATE INDEX IF NOT EXISTS idx_lbl_user ON library_labels(user_id);

      CREATE TABLE IF NOT EXISTS release_catalog (
        id TEXT PRIMARY KEY,
        artist_name TEXT NOT NULL,
        artist_normalized TEXT NOT NULL,
        title TEXT NOT NULL,
        title_normalized TEXT NOT NULL,
        release_date TEXT,
        release_type TEXT DEFAULT 'Album',
        source TEXT DEFAULT 'discogs',
        cover_url TEXT,
        label TEXT,
        genre TEXT,
        deep_links JSONB,
        tracks JSONB,
        am_embed_url TEXT,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_catalog_artist_norm ON release_catalog(artist_normalized);
      CREATE INDEX IF NOT EXISTS idx_catalog_title_norm ON release_catalog(title_normalized);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_catalog_artist_title ON release_catalog(artist_normalized, title_normalized);

      ALTER TABLE releases ADD COLUMN IF NOT EXISTS am_embed_url TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS two_factor_secret TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS two_factor_enabled BOOLEAN NOT NULL DEFAULT false;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS two_factor_verified_at TIMESTAMPTZ;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS webauthn_challenge TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS apple_disconnected BOOLEAN NOT NULL DEFAULT false;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS subscription_status TEXT NOT NULL DEFAULT 'free';
      ALTER TABLE users ADD COLUMN IF NOT EXISTS applied_discount_code TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS preferences JSONB;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS password_reset_token TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS password_reset_expires TIMESTAMPTZ;
      UPDATE releases SET release_date = created_at::date::text WHERE release_date IS NULL;

      CREATE TABLE IF NOT EXISTS discount_codes (
        id TEXT PRIMARY KEY,
        code VARCHAR(64) NOT NULL UNIQUE,
        description TEXT,
        percent_off INTEGER NOT NULL DEFAULT 100,
        max_uses INTEGER,
        used_count INTEGER NOT NULL DEFAULT 0,
        expires_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_discount_codes_code ON discount_codes(code);
      ALTER TABLE users ADD COLUMN IF NOT EXISTS stripe_customer_id TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS stripe_subscription_id TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS apple_user_token TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS apple_user_token_expires TIMESTAMPTZ;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT false;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verify_token TEXT;
      -- Grandfather accounts that predate email verification: any user with no
      -- pending verification token is treated as verified. New signups always
      -- get a token (so they stay unverified until they confirm). Idempotent:
      -- once a row is verified + token cleared, this is a no-op.
      UPDATE users SET email_verified = true WHERE email_verify_token IS NULL AND email_verified = false;

      CREATE TABLE IF NOT EXISTS oauth_states (
        state TEXT PRIMARY KEY,
        kind TEXT NOT NULL DEFAULT 'apple_music',
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_oauth_states_created ON oauth_states(created_at);

      CREATE TABLE IF NOT EXISTS digest_runs (
        run_key TEXT PRIMARY KEY,
        ran_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        sent INTEGER NOT NULL DEFAULT 0,
        skipped INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS stripe_webhook_events (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        summary TEXT,
        received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    // Passkeys: separate step so a partial table never blocks column adds
    await ensurePasskeysSchema(client);
    await ensureBandcampEmailImportSchema(client);
    await ensureOrganiseSchema(client);
    await ensureGigsSchema(client);
    await migrateSignals(client);
    await ensureSocialSchema(client);

    // oauth_states.kind — only add when missing (NOT NULL + DEFAULT on existing rows is safe)
    await client.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'oauth_states' AND column_name = 'kind'
        ) THEN
          ALTER TABLE oauth_states ADD COLUMN kind TEXT NOT NULL DEFAULT 'apple_music';
        END IF;
      END $$;
    `);

    const { ensureLaunchWaitlistSchema } = await import("./launchWaitlistMigration.js");
    await ensureLaunchWaitlistSchema(client);
    console.log("[migrate] Schema up-to-date");
  } catch (err) {
    console.error("[migrate] failed:", err);
    throw err;
  } finally {
    client.release();
  }
}
