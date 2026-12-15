import { createHash, timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import { pool } from "../db/index.js";
import { refreshGigs } from "../services/gigs.js";
import { syncScheduledReleaseSignals } from "../services/signalMail.js";

export const eventRefreshRoutes = new Hono();
const lock = [0x4252, 0x4556]; // PostgreSQL advisory lock reserved for the combined pass.
const digest = (value: string) => createHash("sha256").update(value).digest();

async function run<T extends { failed: number }>(enabled: boolean, work: () => Promise<T>) {
  if (!enabled) return { status: "disabled" } as const;
  try {
    const counts = await work();
    return { status: counts.failed ? "partial" : "ok", ...counts } as const;
  } catch {
    return { status: "failed" } as const;
  }
}

eventRefreshRoutes.all("/events-refresh", async (c) => {
  c.header("Cache-Control", "private, no-store");
  if (c.req.method !== "POST") {
    c.header("Allow", "POST");
    return c.json({ status: "method_not_allowed" }, 405);
  }
  const gigsEnabled = process.env.BANDRAVEN_EVENTS_REFRESH_GIGS === "1";
  const signalsEnabled = process.env.BANDRAVEN_EVENTS_REFRESH_SIGNALS === "1";
  const token = process.env.BANDRAVEN_EVENTS_REFRESH_TOKEN;
  if ((!gigsEnabled && !signalsEnabled) || !token || !/^[A-Za-z0-9_-]{32,}$/.test(token)) {
    return c.json({ status: "disabled" }, 404);
  }
  // No cookies, admin credentials, request-body arguments, or URL tokens.
  if (!timingSafeEqual(digest(c.req.header("Authorization") || ""), digest(`Bearer ${token}`))) {
    c.header("WWW-Authenticate", "Bearer");
    return c.json({ status: "unauthorized" }, 401);
  }

  try {
    const client = await pool.connect();
    let discard = false, locked = false;
    const connectionLost = () => { discard = true; };
    client.on("error", connectionLost);
    try {
      const { rows } = await client.query<{ locked: boolean }>(
        "SELECT pg_try_advisory_lock($1::int, $2::int) AS locked", lock,
      );
      locked = rows[0].locked;
      if (!locked) return c.json({ status: "busy" }, 409);
      // The session lock stays held until both exported passes settle, even if the caller disconnects.
      const [gigs, signals] = await Promise.all([
        run(gigsEnabled, refreshGigs),
        run(signalsEnabled, () => syncScheduledReleaseSignals()),
      ]);
      const jobs = { gigs, signals };
      if (discard) return c.json({ status: "unavailable", jobs }, 503);
      const enabled = [gigs.status, signals.status].filter(status => status !== "disabled");
      if (enabled.every(status => status === "failed")) return c.json({ status: "failed", jobs }, 503);
      return c.json({ status: enabled.every(status => status === "ok") ? "ok" : "partial", jobs });
    } catch (error) {
      discard = true;
      throw error;
    } finally {
      // Do not return a session that could still own the lock to the pool.
      try {
        if (locked && !discard) await client.query("SELECT pg_advisory_unlock($1::int, $2::int)", lock);
      } catch { discard = true; }
      client.off("error", connectionLost);
      client.release(discard);
    }
  } catch {
    return c.json({ status: "unavailable" }, 503);
  }
});