import type pg from 'pg';

// Run after users, watchlist_artists and releases exist. No backfill or consent by default.
export async function ensureSocialSchema(client: pg.PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS social_settings (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      alias TEXT NOT NULL UNIQUE,
      share_following BOOLEAN NOT NULL DEFAULT FALSE,
      listening_consent UUID
    );
    CREATE TABLE IF NOT EXISTS social_invites (
      user_id TEXT PRIMARY KEY REFERENCES social_settings(user_id) ON DELETE CASCADE,
      code_hash TEXT NOT NULL UNIQUE,
      expires_at TIMESTAMPTZ NOT NULL
    );
    CREATE TABLE IF NOT EXISTS social_friends (
      id UUID PRIMARY KEY,
      requester TEXT NOT NULL REFERENCES social_settings(user_id) ON DELETE CASCADE,
      recipient TEXT NOT NULL REFERENCES social_settings(user_id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      accepted_at TIMESTAMPTZ,
      CHECK (requester <> recipient)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS social_friends_pair
      ON social_friends (LEAST(requester,recipient),GREATEST(requester,recipient));
    CREATE INDEX IF NOT EXISTS social_friends_requester ON social_friends (requester);
    CREATE INDEX IF NOT EXISTS social_friends_recipient ON social_friends (recipient);
    CREATE TABLE IF NOT EXISTS social_shares (
      id UUID PRIMARY KEY,
      sender TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      source_artist_id TEXT NOT NULL REFERENCES watchlist_artists(id) ON DELETE CASCADE,
      recipient TEXT REFERENCES users(id) ON DELETE CASCADE,
      friendship UUID REFERENCES social_friends(id) ON DELETE CASCADE,
      code_hash TEXT UNIQUE,
      artist JSONB NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      CHECK ((recipient IS NULL AND friendship IS NULL AND code_hash IS NOT NULL)
        OR (recipient IS NOT NULL AND friendship IS NOT NULL AND code_hash IS NULL))
    );
    CREATE INDEX IF NOT EXISTS social_shares_sender ON social_shares (sender,expires_at);
    CREATE INDEX IF NOT EXISTS social_shares_recipient ON social_shares (recipient,expires_at);
    CREATE INDEX IF NOT EXISTS social_shares_friendship ON social_shares (friendship);
    CREATE INDEX IF NOT EXISTS social_shares_artist ON social_shares (source_artist_id);
    CREATE TABLE IF NOT EXISTS social_listening_shares (
      user_id TEXT NOT NULL REFERENCES social_settings(user_id) ON DELETE CASCADE,
      release_id TEXT NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
      shared_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      PRIMARY KEY (user_id,release_id)
    );
    CREATE INDEX IF NOT EXISTS social_listening_shares_recent ON social_listening_shares (user_id,shared_at DESC);
  `);
}
