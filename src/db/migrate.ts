import { pool } from "./index.js";
import type pg from "pg";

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

/** Event catalog + internal source ingestion tables. */
async function ensureEventsSchema(client: pg.PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS event_areas (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      normalized_name TEXT NOT NULL,
      country TEXT,
      region TEXT,
      source TEXT,
      source_area_id TEXT,
      source_url TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_event_areas_norm ON event_areas(normalized_name);
    CREATE INDEX IF NOT EXISTS idx_event_areas_source ON event_areas(source, source_area_id);

    CREATE TABLE IF NOT EXISTS event_venues (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      normalized_name TEXT NOT NULL,
      area_id TEXT REFERENCES event_areas(id) ON DELETE SET NULL,
      address TEXT,
      latitude TEXT,
      longitude TEXT,
      source TEXT,
      source_venue_id TEXT,
      source_url TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_event_venues_area_norm ON event_venues(area_id, normalized_name);
    CREATE INDEX IF NOT EXISTS idx_event_venues_source ON event_venues(source, source_venue_id);

    CREATE TABLE IF NOT EXISTS event_source_runs (
      id TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'running',
      area_id TEXT REFERENCES event_areas(id) ON DELETE SET NULL,
      area_name TEXT,
      started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      finished_at TIMESTAMPTZ,
      events_discovered INTEGER NOT NULL DEFAULT 0,
      events_upserted INTEGER NOT NULL DEFAULT 0,
      error TEXT,
      meta JSONB
    );
    CREATE INDEX IF NOT EXISTS idx_event_source_runs_source ON event_source_runs(source, started_at);
    CREATE INDEX IF NOT EXISTS idx_event_source_runs_area ON event_source_runs(area_id);

    CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      normalized_title TEXT NOT NULL,
      area_id TEXT REFERENCES event_areas(id) ON DELETE SET NULL,
      venue_id TEXT REFERENCES event_venues(id) ON DELETE SET NULL,
      starts_at TIMESTAMPTZ NOT NULL,
      ends_at TIMESTAMPTZ,
      timezone TEXT,
      event_url TEXT,
      ticket_url TEXT,
      image_url TEXT,
      description TEXT,
      genre TEXT,
      attendance INTEGER,
      source TEXT NOT NULL,
      source_event_id TEXT NOT NULL,
      source_updated_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_events_source_event ON events(source, source_event_id);
    CREATE INDEX IF NOT EXISTS idx_events_area_date ON events(area_id, starts_at);
    CREATE INDEX IF NOT EXISTS idx_events_date ON events(starts_at);

    CREATE TABLE IF NOT EXISTS event_lineup_artists (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      artist_name TEXT NOT NULL,
      normalized_name TEXT NOT NULL,
      source_position INTEGER,
      billing TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_event_lineup_unique ON event_lineup_artists(event_id, normalized_name);
    CREATE INDEX IF NOT EXISTS idx_event_lineup_event ON event_lineup_artists(event_id);
    CREATE INDEX IF NOT EXISTS idx_event_lineup_norm ON event_lineup_artists(normalized_name);

    CREATE TABLE IF NOT EXISTS event_artist_matches (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      lineup_artist_id TEXT NOT NULL REFERENCES event_lineup_artists(id) ON DELETE CASCADE,
      watchlist_artist_id TEXT NOT NULL REFERENCES watchlist_artists(id) ON DELETE CASCADE,
      matched_name TEXT NOT NULL,
      match_method TEXT NOT NULL,
      confidence INTEGER NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_event_artist_matches_unique ON event_artist_matches(user_id, lineup_artist_id, watchlist_artist_id);
    CREATE INDEX IF NOT EXISTS idx_event_artist_matches_user_event ON event_artist_matches(user_id, event_id);
    CREATE INDEX IF NOT EXISTS idx_event_artist_matches_artist ON event_artist_matches(watchlist_artist_id);

    CREATE TABLE IF NOT EXISTS user_event_preferences (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      home_area_id TEXT REFERENCES event_areas(id) ON DELETE SET NULL,
      home_area_name TEXT,
      radius_km INTEGER NOT NULL DEFAULT 80,
      secondary_area_ids JSONB,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_user_event_prefs_area ON user_event_preferences(home_area_id);

    CREATE TABLE IF NOT EXISTS user_event_actions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      saved BOOLEAN NOT NULL DEFAULT false,
      hidden BOOLEAN NOT NULL DEFAULT false,
      dismissed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_user_event_actions_unique ON user_event_actions(user_id, event_id);
    CREATE INDEX IF NOT EXISTS idx_user_event_actions_user ON user_event_actions(user_id);

    CREATE TABLE IF NOT EXISTS event_source_payloads (
      id TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      source_event_id TEXT,
      event_id TEXT REFERENCES events(id) ON DELETE CASCADE,
      run_id TEXT REFERENCES event_source_runs(id) ON DELETE SET NULL,
      url TEXT,
      payload JSONB,
      raw_text TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_event_payloads_event ON event_source_payloads(event_id);
    CREATE INDEX IF NOT EXISTS idx_event_payloads_run ON event_source_payloads(run_id);
    CREATE INDEX IF NOT EXISTS idx_event_payloads_source ON event_source_payloads(source, source_event_id);
  `);
  console.log("[migrate] events schema verified");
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

      CREATE TABLE IF NOT EXISTS oauth_states (
        state TEXT PRIMARY KEY,
        kind TEXT NOT NULL DEFAULT 'apple_music',
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_oauth_states_created ON oauth_states(created_at);
    `);

    // Passkeys: separate step so a partial table never blocks column adds
    await ensurePasskeysSchema(client);
    await ensureEventsSchema(client);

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

    console.log("[migrate] Schema up-to-date");
  } catch (err) {
    console.error("[migrate] failed:", err);
    throw err;
  } finally {
    client.release();
  }
}
