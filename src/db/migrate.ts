import { pool } from "./index.js";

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
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_passkeys_cred_id ON passkeys(credential_id);
      CREATE INDEX IF NOT EXISTS idx_passkeys_user ON passkeys(user_id);
      -- passkeys may exist from an older partial create; IF NOT EXISTS on the table skips new columns
      ALTER TABLE passkeys ADD COLUMN IF NOT EXISTS device_name TEXT;
      ALTER TABLE passkeys ADD COLUMN IF NOT EXISTS aaguid TEXT;
      ALTER TABLE passkeys ADD COLUMN IF NOT EXISTS transports TEXT;
      ALTER TABLE passkeys ADD COLUMN IF NOT EXISTS last_used_at TIMESTAMPTZ;

      -- Add columns that may be missing on older deployments (CREATE TABLE IF NOT EXISTS won't add them)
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

      CREATE TABLE IF NOT EXISTS oauth_states (
        state TEXT PRIMARY KEY,
        kind TEXT NOT NULL DEFAULT 'apple_music',
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      ALTER TABLE oauth_states ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'apple_music';
      CREATE INDEX IF NOT EXISTS idx_oauth_states_created ON oauth_states(created_at);
    `);
    console.log("[migrate] Schema up-to-date");
  } finally {
    client.release();
  }
}
