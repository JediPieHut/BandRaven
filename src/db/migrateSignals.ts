import type pg from "pg";

export async function migrateSignals(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE imap_connections ADD COLUMN IF NOT EXISTS signal_mode TEXT NOT NULL DEFAULT 'off';
    ALTER TABLE imap_connections ADD COLUMN IF NOT EXISTS signal_attempt_at TIMESTAMPTZ;
    ALTER TABLE imap_connections ADD COLUMN IF NOT EXISTS signal_synced_at TIMESTAMPTZ;
    ALTER TABLE imap_connections ADD COLUMN IF NOT EXISTS signal_error BOOLEAN NOT NULL DEFAULT false;

    CREATE TABLE IF NOT EXISTS signal_releases (
      id TEXT NOT NULL,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      identity TEXT,
      title TEXT NOT NULL,
      artist TEXT,
      label TEXT,
      url TEXT,
      release_date TEXT,
      phase TEXT NOT NULL,
      category TEXT NOT NULL,
      confidence TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CONSTRAINT signal_release_status CHECK (status IN ('pending','confirmed','dismissed')),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (user_id,id)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_signal_identity ON signal_releases(user_id,identity);
    CREATE INDEX IF NOT EXISTS idx_signal_status ON signal_releases(user_id,status,updated_at);

    CREATE TABLE IF NOT EXISTS signal_evidence (
      user_id TEXT NOT NULL,
      release_id TEXT NOT NULL,
      fingerprint TEXT NOT NULL,
      detail JSONB NOT NULL,
      added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (user_id,fingerprint),
      CONSTRAINT signal_evidence_release FOREIGN KEY (user_id,release_id) REFERENCES signal_releases(user_id,id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_signal_evidence_release ON signal_evidence(user_id,release_id,added_at);

    CREATE TABLE IF NOT EXISTS signal_follow_prefs (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CONSTRAINT signal_follow_kind CHECK (kind IN ('artist','label')),
      follow_id TEXT NOT NULL,
      settings JSONB NOT NULL,
      PRIMARY KEY (user_id,kind,follow_id)
    );

    CREATE TABLE IF NOT EXISTS signal_submissions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CONSTRAINT signal_submission_kind CHECK (kind IN ('artist','label')),
      type TEXT NOT NULL CONSTRAINT signal_submission_type CHECK (type IN ('submission','claim')),
      name TEXT NOT NULL,
      url TEXT NOT NULL,
      note TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CONSTRAINT signal_submission_status CHECK (status IN ('pending','accepted','declined')),
      review_note TEXT,
      reviewed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_signal_submission_user ON signal_submissions(user_id,created_at);
    CREATE INDEX IF NOT EXISTS idx_signal_submission_queue ON signal_submissions(status,created_at);
  `);
}
