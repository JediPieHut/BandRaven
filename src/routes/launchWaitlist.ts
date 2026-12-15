import { getConnInfo } from "@hono/node-server/conninfo";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { createMiddleware } from "hono/factory";
import { isIP } from "node:net";
import { pool } from "../db/index.js";
import type { HonoVariables } from "../types.js";
import { permissionsFor } from "../utils/accessPolicy.js";
import { checkRate } from "../utils/rateLimit.js";

// Change with the text beside the submit button in br/waitlist.js.
const CONSENT_VERSION = "launch-email-v1";
const MINUTE = 60_000;
const accepted = { ok: true };
const unavailable = { error: "Waiting list unavailable" };

type Env = { Variables: HonoVariables };

export const launchWaitlistRoutes = new Hono<Env>();
export const launchWaitlistAdminRoutes = new Hono<Env>();

function normalizeEmail(raw: unknown) {
  if (typeof raw !== "string") return null;
  const email = raw.trim();
  if (email.length > 254 || !/^[\x21-\x7e]+$/.test(email)) return null;
  const [local, domain, extra] = email.toLowerCase().split("@");
  if (!domain || extra !== undefined || local.length > 64 || domain.length > 253) return null;
  if (!/^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/.test(local)) return null;
  const labels = domain.split(".");
  if (labels.length < 2 || !labels.every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return null;
  return `${local}@${domain}`;
}

const sameOriginJson = createMiddleware<Env>(async (c, next) => {
  const origin = c.req.header("Origin");
  const expected = process.env.NODE_ENV === "production"
    ? `https://${process.env.PUBLIC_HOST?.trim()}`
    : new URL(c.req.url).origin;
  const fetchSite = c.req.header("Sec-Fetch-Site");
  if (origin !== expected || (fetchSite && fetchSite !== "same-origin")) return c.json({ error: "Forbidden" }, 403);
  if (c.req.header("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return c.json({ error: "Expected JSON" }, 415);
  }
  await next();
});

const limitBody = bodyLimit({ maxSize: 1024, onError: (c) => c.json({ error: "Request too large" }, 413) });

const rateLimit = createMiddleware<Env>(async (c, next) => {
  const peer = getConnInfo(c).remote.address || "unknown";
  const loopback = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(peer);
  // Only opt in if cloudflared is the sole ingress to a loopback-only origin.
  const cf = process.env.BANDRAVEN_WAITLIST_TRUST_CLOUDFLARE === "1" && loopback ? c.req.header("CF-Connecting-IP") : undefined;
  const source = cf && isIP(cf) ? cf : peer;
  if (!checkRate(`launch-waitlist:source:${source}`, 25, MINUTE) || !checkRate("launch-waitlist:global", 100, MINUTE)) {
    c.header("Retry-After", "60");
    return c.json({ error: "Too many requests" }, 429);
  }
  await next();
});

launchWaitlistRoutes.post("/api/launch-waitlist", async (c, next) => {
  c.header("Cache-Control", "no-store");
  await next();
}, sameOriginJson, rateLimit, limitBody, async (c) => {
  const body = await c.req.json().catch(() => null);
  if (typeof body?.website === "string" && body.website) return c.json(accepted);
  const email = normalizeEmail(body?.email);
  if (!email) return c.json({ error: "Enter a valid email address" }, 400);
  if (body?.consentVersion !== CONSENT_VERSION) return c.json({ error: "Reload to see the current consent notice", code: "consent" }, 400);
  try {
    await pool.query(`INSERT INTO launch_waitlist (email, consent_version) VALUES ($1, $2)
      ON CONFLICT (email) DO NOTHING`, [email, CONSENT_VERSION]);
    return c.json(accepted);
  } catch {
    // Pg constraint/driver error text can contain the submitted address.
    return c.json(unavailable, 503);
  }
});

// Mount after the shared /admin/* session middleware. The same verified-owner
// policy as the existing console applies on every request, not just in the UI.
const ownerOnly = createMiddleware<Env>(async (c, next) => {
  c.header("Cache-Control", "private, no-store");
  if (!permissionsFor(c.var.user).canAccessAdmin) return c.json({ error: "Forbidden" }, 403);
  await next();
});

async function listCount() {
  const { rows } = await pool.query<{ count: number }>("SELECT count(*)::int AS count FROM launch_waitlist");
  return rows[0].count;
}

function csvField(value: string) {
  // Quote all fields and neutralize formula prefixes before CSV escaping.
  const safe = /^[=+\-@\t\r\n]/.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

async function adminQuery(c: Context<Env>, run: () => Promise<Response>) {
  try { return await run(); }
  catch { return c.json(unavailable, 503); }
}

launchWaitlistAdminRoutes.get("/admin/launch-waitlist", ownerOnly, (c) => adminQuery(c, async () => {
  return c.json({ count: await listCount() });
}));

launchWaitlistAdminRoutes.get("/admin/launch-waitlist.csv", ownerOnly, (c) => adminQuery(c, async () => {
  const { rows } = await pool.query<{ email: string; consented_at: Date; consent_version: string }>(
    "SELECT email, consented_at, consent_version FROM launch_waitlist ORDER BY consented_at, email");
  const header = "email,consented_at,consent_version\r\n";
  const records = rows.map((r) => [r.email, r.consented_at.toISOString(), r.consent_version].map(csvField).join(",") + "\r\n");
  return c.body(header + records.join(""), 200, {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": 'attachment; filename="bandraven-launch-waiting-list.csv"',
    "X-Content-Type-Options": "nosniff",
  });
}));

launchWaitlistAdminRoutes.post("/admin/launch-waitlist/remove", ownerOnly, sameOriginJson, limitBody, async (c) => {
  const body = await c.req.json().catch(() => null);
  const email = normalizeEmail(body?.email);
  if (!email) return c.json({ error: "Enter a valid email address" }, 400);
  return adminQuery(c, async () => {
    const { rowCount } = await pool.query("DELETE FROM launch_waitlist WHERE email=$1", [email]);
    return c.json({ removed: rowCount === 1 });
  });
});
