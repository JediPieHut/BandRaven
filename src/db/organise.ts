import type pg from "pg";

export async function ensureOrganiseSchema(client: pg.PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS artist_organisation (
      follow_id TEXT PRIMARY KEY REFERENCES watchlist_artists(id) ON DELETE CASCADE,
      starred BOOLEAN NOT NULL DEFAULT false,
      tags TEXT[] NOT NULL DEFAULT '{}'
    );
    CREATE TABLE IF NOT EXISTS label_organisation (
      follow_id TEXT PRIMARY KEY REFERENCES library_labels(id) ON DELETE CASCADE,
      starred BOOLEAN NOT NULL DEFAULT false,
      tags TEXT[] NOT NULL DEFAULT '{}'
    );
  `);
}