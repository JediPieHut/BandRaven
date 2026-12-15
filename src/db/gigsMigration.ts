import type pg from 'pg';

// Run after users/watchlist migration. All Gigs data follows account deletion.
export async function ensureGigsSchema(client: pg.PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS gig_preferences (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      enabled BOOLEAN NOT NULL,
      city TEXT NOT NULL,
      areas TEXT[] NOT NULL
    );
    CREATE TABLE IF NOT EXISTS gig_sources (
      id UUID PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      source_key TEXT NOT NULL,
      mode TEXT NOT NULL CHECK (mode IN ('manual','file','feed')),
      details JSONB NOT NULL,
      attempted_at TIMESTAMPTZ,
      refreshed_at TIMESTAMPTZ,
      last_error TEXT,
      skipped INTEGER NOT NULL DEFAULT 0,
      UNIQUE (user_id,source_key)
    );
    CREATE INDEX IF NOT EXISTS gig_sources_due ON gig_sources (attempted_at) WHERE mode='feed';
    CREATE TABLE IF NOT EXISTS gig_events (
      id UUID PRIMARY KEY,
      source_id UUID NOT NULL REFERENCES gig_sources(id) ON DELETE CASCADE,
      external_id TEXT NOT NULL,
      sequence INTEGER NOT NULL,
      stamp TEXT NOT NULL,
      gig JSONB,
      expires_at TIMESTAMPTZ,
      cancelled BOOLEAN NOT NULL,
      UNIQUE (source_id,external_id)
    );
    CREATE TABLE IF NOT EXISTS gig_alerts (
      id UUID PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      event_id UUID NOT NULL REFERENCES gig_events(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('new','updated','cancelled')),
      gig JSONB NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1,
      seen BOOLEAN NOT NULL DEFAULT false,
      occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (user_id,event_id)
    );
    CREATE INDEX IF NOT EXISTS gig_alerts_user_time ON gig_alerts (user_id, occurred_at DESC);
  `);
}
