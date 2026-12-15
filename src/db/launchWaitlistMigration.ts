import type pg from "pg";

export async function ensureLaunchWaitlistSchema(client: pg.PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS launch_waitlist (
      email VARCHAR(254) PRIMARY KEY CHECK (email = lower(btrim(email))),
      consented_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      consent_version TEXT NOT NULL
    );
    REVOKE ALL ON launch_waitlist FROM PUBLIC;
  `);
}
