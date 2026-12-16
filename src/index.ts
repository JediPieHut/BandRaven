import "dotenv/config";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { z } from "zod";
import { zValidator } from "@hono/zod-validator";
import { serveStatic } from "@hono/node-server/serve-static";
import { serve } from "@hono/node-server";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync, statSync } from "node:fs";
import type { Context } from "hono";
import type { HonoVariables } from "./types.js";
import { migrate } from "./db/migrate.js";
import { authRoutes } from "./routes/auth.js";
import { libraryRoutes } from "./routes/library.js";
import { intelligenceRoutes } from "./routes/intelligence.js";
import { organiseRoutes } from "./routes/organise.js";
import { profileLinkRoutes } from "./routes/profileLinks.js";
import { socialRoutes } from "./routes/social.js";
import { emailImportRoutes } from "./routes/emailImport.js";
import { gigsRoutes } from "./routes/gigs.js";
import { clearGigs } from "./services/gigs.js";
import { signalsRoutes } from "./routes/signals.js";
import { eventRefreshRoutes } from "./routes/eventRefresh.js";
import { wipePrivateSignals } from "./services/signals.js";
import { sessionMiddleware } from "./middleware/session.js";
import { permissionsFor, sessionUser } from "./utils/accessPolicy.js";
import { publicPreferences } from "./utils/preferences.js";
import { checkRate } from "./utils/rateLimit.js";
import { sendPasswordReset } from "./utils/email.js";
import { startDigestScheduler } from "./services/digest.js";
import { assertLaunchReady, corsOriginForRequest, getLaunchReadinessStatus } from "./utils/launchReadiness.js";
import { generateSecret, verifyTotp } from "./utils/twoFactor.js";
import { getPasskeyRP } from "./utils/webauthn.js";
import { getPlan, getPlanLimits } from "./utils/plans.js";
import { stripe, WEBHOOK_SECRET } from "./utils/stripe.js";
import { getReleaseMatchingMetrics } from "./services/releaseSearch.js";
import { sql } from "drizzle-orm";
import type { AuthenticatorTransportFuture, VerifiedRegistrationResponse } from "@simplewebauthn/server";
import { launchWaitlistRoutes, launchWaitlistAdminRoutes } from "./routes/launchWaitlist.js";

type ApiRecord = Record<string, unknown>;
type SqlRows<T extends ApiRecord = ApiRecord> = { rows?: T[] };
type AmResource = ApiRecord & {
  id?: string;
  attributes?: ApiRecord & {
    name?: string;
    description?: { standard?: string };
    trackCount?: number;
  };
};
type AmListResponse = { data?: AmResource[] };

const __dirname = dirname(fileURLToPath(import.meta.url));

const app = new Hono<{ Variables: HonoVariables }>();

// ── CORS ─────────────────────────────────────────────────────
// Reflect request origin so credentialed requests work.
// In production, lock down via ALLOWED_ORIGINS env var.
app.use("*", cors({
  origin: (origin) => {
    return corsOriginForRequest(origin);
  },
  credentials: true,
}));

// Account responses (including admin exports) must not outlive the session in a cache.
for (const path of ["/me/*", "/auth/*", "/admin/*"]) {
  app.use(path, async (c, next) => {
    c.header("Cache-Control", "private, no-store");
    await next();
  });
}

// Health
app.get("/health", (c) => c.json({ ok: true }));

app.get("/ready", async (c) => {
  const config = getLaunchReadinessStatus();
  let databaseOk = false;
  try {
    const { db } = await import("./db/index.js");
    await db.execute(sql`SELECT 1 AS ok`);
    databaseOk = true;
  } catch {
    // Driver error text can include database identities or connection details.
  }

  const ok = config.ok && databaseOk;
  return c.json({
    ok,
    config,
    checks: {
      database: databaseOk ? { ok: true } : { ok: false, error: "Database unavailable" },
    },
  }, ok ? 200 : 503);
});

// Auth routes (no session required — rate limiting applied inside auth.ts)
app.route("/auth", authRoutes);
app.route("/", launchWaitlistRoutes);

// ── Apple Music OAuth / MusicKit ─────────────────────────────────────────────

// GET /me/apple/developer-token — signed MusicKit developer token for MusicKit JS
app.get("/me/apple/developer-token", sessionMiddleware, async (c) => {
  const { getAppleDevToken } = await import("./utils/apple.js");
  const token = await getAppleDevToken();
  if (!token) return c.json({ error: "Apple Music developer token is not configured" }, 503);
  return c.json({
    developerToken: token,
    app: {
      name: "BandRaven",
      build: "1.0.0",
    },
  });
});

// POST /me/apple/music-user-token — store MusicKit JS user token after browser auth
app.post("/me/apple/music-user-token", sessionMiddleware, async (c) => {
  const userId = c.var.userId;
  const body = await c.req.json().catch(() => ({}));
  const token = String(body.musicUserToken || "").trim();
  if (!token) return c.json({ error: "Missing music user token" }, 400);

  const { db } = await import("./db/index.js");
  const { users } = await import("./db/schema.js");
  const { eq } = await import("drizzle-orm");
  const { encryptToken } = await import("./utils/apple.js");

  await db.update(users)
    .set({
      appleUserToken: encryptToken(token),
      appleUserTokenExpires: new Date(Date.now() + 180 * 24 * 3600 * 1000),
      appleDisconnected: false,
    })
    .where(eq(users.id, userId));

  return c.json({ ok: true });
});

// GET /auth/apple/authorize — redirect user to Apple's OAuth consent page
app.get("/auth/apple/authorize", sessionMiddleware, async (c) => {
  const userId = c.var.userId;
  const serviceId = process.env.APPLE_MUSIC_SERVICE_ID;
  const redirectUri = process.env.APPLE_MUSIC_REDIRECT_URL;
  if (!serviceId || !redirectUri) {
    return c.json({ error: "Apple Music OAuth is not configured" }, 503);
  }
  const crypto = await import("node:crypto");
  const state = crypto.randomBytes(16).toString("hex");
  const { db } = await import("./db/index.js");
  const { oauthStates } = await import("./db/schema.js");
  await db.insert(oauthStates).values({ state, kind: "apple_music", userId });
  const params = new URLSearchParams({
    response_type: "code",
    client_id: serviceId,
    redirect_uri: redirectUri,
    scope: "name email",
    response_mode: "query",
    state,
  });
  return c.redirect(`https://appleid.apple.com/auth/authorize?${params.toString()}`);
});

// GET /auth/apple/callback — Apple redirects here after user authorizes
app.get("/auth/apple/callback", async (c) => {
  const code = c.req.query("code");
  const state = c.req.query("state");
  if (!code || !state) return c.text("Missing code or state", 400);

  const { db } = await import("./db/index.js");
  const { oauthStates, users } = await import("./db/schema.js");
  const { eq, and, gt } = await import("drizzle-orm");

  const tenMinAgo = new Date(Date.now() - 10 * 60 * 1000);
  const [stored] = await db.select({ userId: oauthStates.userId })
    .from(oauthStates)
    .where(and(eq(oauthStates.state, state), eq(oauthStates.kind, "apple_music"), gt(oauthStates.createdAt, tenMinAgo)))
    .limit(1);
  if (!stored) return c.text("Invalid or expired state", 400);
  await db.delete(oauthStates).where(eq(oauthStates.state, state));

  const userId = stored.userId;
  const serviceId = process.env.APPLE_MUSIC_SERVICE_ID;
  const redirectUri = process.env.APPLE_MUSIC_REDIRECT_URL;
  const teamId = process.env.APPLE_TEAM_ID;
  const keyId = process.env.APPLE_KEY_ID;

  if (!serviceId || !redirectUri || !teamId || !keyId) {
    return c.text("Apple Music OAuth is not configured", 503);
  }

  const { loadApplePrivateKey, signES256JWT, encryptToken } = await import("./utils/apple.js");
  const pem = loadApplePrivateKey();
  if (!pem) return c.text("Invalid Apple Music private key", 500);

  const clientSecret = signES256JWT(
    {
      iss: teamId,
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 6 * 3600,
      aud: "https://appleid.apple.com",
      sub: serviceId,
    },
    keyId,
    pem,
  );

  // Exchange code for tokens
  const tokenBody = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    client_id: serviceId,
    client_secret: clientSecret,
    redirect_uri: redirectUri,
  });
  const tokenRes = await fetch("https://appleid.apple.com/auth/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: tokenBody.toString(),
  });
  if (!tokenRes.ok) {
    const errText = await tokenRes.text();
    console.error("[apple-oauth] token exchange failed:", errText);
    return c.text("Failed to exchange authorization code", 500);
  }
  const tokenData = await tokenRes.json() as Record<string, string | number>;
  const musicUserToken = tokenData["music-user-token"] as string | undefined;
  if (!musicUserToken) {
    return c.text("No music-user-token in response", 500);
  }
  const expiresIn = Number(tokenData.expires_in) || 3600;
  const expiresAt = new Date(Date.now() + expiresIn * 1000);

  // Encrypt token before storing
  const encryptedToken = encryptToken(musicUserToken);
  await db.update(users)
    .set({ appleUserToken: encryptedToken, appleUserTokenExpires: expiresAt })
    .where(eq(users.id, userId));

  console.log(`[apple-oauth] user ${userId} connected Apple Music`);
  return c.redirect("/app.html?apple=connected");
});

// Protected routes
app.use("/me/*", sessionMiddleware);
app.use("/library/*", sessionMiddleware);
app.use("/admin/*", sessionMiddleware);
app.route("/", profileLinkRoutes);
app.route("/", libraryRoutes);
app.route("/intelligence", intelligenceRoutes);
app.route("/library/organise", organiseRoutes);
app.route("/", emailImportRoutes);
app.route("/gigs", gigsRoutes);
app.route("/signals", signalsRoutes);
app.route("/jobs", eventRefreshRoutes);
app.route("/", socialRoutes);

function requireAdmin(c: Context<{ Variables: HonoVariables }>): boolean {
  return permissionsFor(c.var.user).canAccessAdmin;
}

function csvCell(v: unknown): string {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

app.route("/", launchWaitlistAdminRoutes);

/* ── Admin — owner-only overview ───────────────────────────── */
app.get("/admin/overview", async (c) => {
  if (!requireAdmin(c)) return c.json({ error: "Forbidden" }, 403);
  const { db } = await import("./db/index.js");

  const totalsRes = await db.execute(sql`
    SELECT
      (SELECT COUNT(*)::int FROM users) AS users,
      (SELECT COUNT(*)::int FROM sessions WHERE expires_at > NOW()) AS active_sessions,
      (SELECT COUNT(*)::int FROM releases) AS releases,
      (SELECT COUNT(*)::int FROM watchlist_artists) AS artists,
      (SELECT COUNT(*)::int FROM library_labels) AS labels,
      (SELECT COUNT(*)::int FROM users WHERE apple_user_token IS NOT NULL AND COALESCE(apple_disconnected, false) = false) AS apple_connected
  `);
  const plansRes = await db.execute(sql`
    SELECT subscription_status AS status, COUNT(*)::int AS count
    FROM users
    GROUP BY subscription_status
    ORDER BY subscription_status
  `);
  const signupsRes = await db.execute(sql`
    SELECT created_at::date::text AS day, COUNT(*)::int AS count
    FROM users
    WHERE created_at > NOW() - INTERVAL '30 days'
    GROUP BY created_at::date
    ORDER BY created_at::date DESC
  `);
  const recentRes = await db.execute(sql`
    SELECT
      u.id, u.username, u.display_name, u.subscription_status,
      u.is_admin, u.apple_user_token IS NOT NULL AND COALESCE(u.apple_disconnected, false) = false AS apple_connected,
      u.created_at,
      (SELECT COUNT(*)::int FROM sessions s WHERE s.user_id = u.id AND s.expires_at > NOW()) AS sessions,
      (SELECT COUNT(*)::int FROM watchlist_artists a WHERE a.user_id = u.id) AS artists,
      (SELECT COUNT(*)::int FROM library_labels l WHERE l.user_id = u.id) AS labels,
      (SELECT COUNT(*)::int FROM releases r WHERE r.user_id = u.id AND COALESCE(r.dismissed, false) = false) AS releases
    FROM users u
    ORDER BY u.created_at DESC
    LIMIT 8
  `);

  return c.json({
    totals: (totalsRes as SqlRows).rows?.[0] || {},
    plans: (plansRes as SqlRows).rows || [],
    signups: (signupsRes as SqlRows).rows || [],
    recentUsers: (recentRes as SqlRows).rows || [],
  });
});

app.get("/admin/diagnostics", async (c) => {
  if (!requireAdmin(c)) return c.json({ error: "Forbidden" }, 403);
  const config = getLaunchReadinessStatus();
  let databaseOk = false;

  try {
    const { db } = await import("./db/index.js");
    await db.execute(sql`SELECT 1 AS ok`);
    databaseOk = true;
  } catch {
    // Driver error text can include database identities or connection details.
  }

  return c.json({
    ok: config.ok && databaseOk,
    generatedAt: new Date().toISOString(),
    environment: config.environment,
    config,
    checks: {
      database: databaseOk ? { ok: true } : { ok: false, error: "Database unavailable" },
    },
    matching: getReleaseMatchingMetrics(),
  }, config.ok && databaseOk ? 200 : 503);
});

/* ── Admin — user directory / CSV export ───────────────────── */
app.get("/admin/users", async (c) => {
  if (!requireAdmin(c)) return c.json({ error: "Forbidden" }, 403);
  const q = String(c.req.query("q") || "").toLowerCase().trim();
  const rawLimit = parseInt(c.req.query("limit") || "100", 10);
  const limit = Math.max(1, Math.min(500, Number.isFinite(rawLimit) ? rawLimit : 100));
  const format = c.req.query("format");
  const { db } = await import("./db/index.js");

  const res = await db.execute(sql`
    SELECT
      u.id, u.username, u.display_name, u.subscription_status,
      u.applied_discount_code, u.is_admin, u.two_factor_enabled,
      u.apple_user_token IS NOT NULL AND COALESCE(u.apple_disconnected, false) = false AS apple_connected,
      u.created_at,
      (SELECT COUNT(*)::int FROM sessions s WHERE s.user_id = u.id AND s.expires_at > NOW()) AS active_sessions,
      (SELECT COUNT(*)::int FROM watchlist_artists a WHERE a.user_id = u.id) AS artists,
      (SELECT COUNT(*)::int FROM library_labels l WHERE l.user_id = u.id) AS labels,
      (SELECT COUNT(*)::int FROM releases r WHERE r.user_id = u.id AND COALESCE(r.dismissed, false) = false) AS releases
    FROM users u
    WHERE ${q ? sql`LOWER(u.id || ' ' || u.username || ' ' || u.display_name) LIKE ${"%" + q + "%"}` : sql`TRUE`}
    ORDER BY u.created_at DESC
    LIMIT ${limit}
  `);
  const rows = ((res as SqlRows).rows || []) as ApiRecord[];

  if (format === "csv") {
    const cols = ["id", "username", "display_name", "subscription_status", "applied_discount_code", "is_admin", "two_factor_enabled", "apple_connected", "active_sessions", "artists", "labels", "releases", "created_at"];
    const csv = [cols.join(","), ...rows.map(r => cols.map(k => csvCell(r[k])).join(","))].join("\n");
    c.header("Content-Type", "text/csv; charset=utf-8");
    c.header("Content-Disposition", `attachment; filename="bandraven-users.csv"`);
    return c.body(csv);
  }

  return c.json({ users: rows });
});

app.get("/admin/users/:id", async (c) => {
  if (!requireAdmin(c)) return c.json({ error: "Forbidden" }, 403);
  const userId = c.req.param("id");
  const { db } = await import("./db/index.js");

  const detailRes = await db.execute(sql`
    SELECT
      u.id, u.username, u.display_name, u.subscription_status,
      u.applied_discount_code, u.is_admin, u.two_factor_enabled,
      u.apple_user_token IS NOT NULL AND COALESCE(u.apple_disconnected, false) = false AS apple_connected,
      u.apple_user_token_expires, u.stripe_customer_id, u.stripe_subscription_id,
      u.created_at,
      (SELECT COUNT(*)::int FROM watchlist_artists a WHERE a.user_id = u.id) AS artists,
      (SELECT COUNT(*)::int FROM library_labels l WHERE l.user_id = u.id) AS labels,
      (SELECT COUNT(*)::int FROM releases r WHERE r.user_id = u.id AND COALESCE(r.dismissed, false) = false) AS releases
    FROM users u
    WHERE u.id = ${userId}
    LIMIT 1
  `);
  const user = (detailRes as SqlRows).rows?.[0];
  if (!user) return c.json({ error: "Not found" }, 404);

  const sessionsRes = await db.execute(sql`
    SELECT id, ip, user_agent, created_at, expires_at
    FROM sessions
    WHERE user_id = ${userId}
    ORDER BY created_at DESC
    LIMIT 20
  `);
  const recentReleasesRes = await db.execute(sql`
    SELECT id, artist_name, title, label, source, release_date, created_at
    FROM releases
    WHERE user_id = ${userId}
    ORDER BY created_at DESC
    LIMIT 12
  `);

  return c.json({
    user,
    sessions: (sessionsRes as SqlRows).rows || [],
    recentReleases: (recentReleasesRes as SqlRows).rows || [],
  });
});

const adminUserPatchSchema = z.object({
  subscriptionStatus: z.enum(["free", "beta", "pro"]).optional(),
  isAdmin: z.boolean().optional(),
});

app.patch("/admin/users/:id", zValidator("json", adminUserPatchSchema), async (c) => {
  if (!requireAdmin(c)) return c.json({ error: "Forbidden" }, 403);
  const userId = c.req.param("id");
  const body = c.req.valid("json");
  const update: Record<string, unknown> = {};
  if (body.subscriptionStatus) update.subscriptionStatus = body.subscriptionStatus;
  if (typeof body.isAdmin === "boolean") update.isAdmin = body.isAdmin;
  if (!Object.keys(update).length) return c.json({ error: "No fields to update" }, 400);

  const { db } = await import("./db/index.js");
  const { users } = await import("./db/schema.js");
  const { eq } = await import("drizzle-orm");
  await db.update(users).set(update).where(eq(users.id, userId));
  return c.json({ ok: true });
});

app.post("/admin/users/:id/revoke-sessions", async (c) => {
  if (!requireAdmin(c)) return c.json({ error: "Forbidden" }, 403);
  const userId = c.req.param("id");
  const currentSessionId = c.var.sessionId;
  const { db } = await import("./db/index.js");
  const { sessions } = await import("./db/schema.js");
  const { and, eq, ne } = await import("drizzle-orm");
  await db.delete(sessions).where(and(eq(sessions.userId, userId), ne(sessions.id, currentSessionId)));
  return c.json({ ok: true });
});

app.post("/admin/users/:id/wipe-library", async (c) => {
  if (!requireAdmin(c)) return c.json({ error: "Forbidden" }, 403);
  const userId = c.req.param("id");
  if (String(c.var.user.id) === userId) return c.json({ error: "Refusing to wipe your own library from admin" }, 400);
  await clearGigs(userId);
  const { db } = await import("./db/index.js");
  const { releases, watchlistArtists, libraryLabels, purchaseItems, releaseBackfill } = await import("./db/schema.js");
  const { eq } = await import("drizzle-orm");
  await db.transaction(async tx => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`release-previous:${userId}`}))`);
    await tx.delete(releaseBackfill).where(eq(releaseBackfill.userId, userId));
    await tx.delete(purchaseItems).where(eq(purchaseItems.userId, userId));
    await tx.delete(releases).where(eq(releases.userId, userId));
    await tx.delete(watchlistArtists).where(eq(watchlistArtists.userId, userId));
    await tx.delete(libraryLabels).where(eq(libraryLabels.userId, userId));
  });
  await wipePrivateSignals(userId);
  return c.json({ ok: true });
});

app.delete("/admin/users/:id", async (c) => {
  if (!requireAdmin(c)) return c.json({ error: "Forbidden" }, 403);
  const userId = c.req.param("id");
  if (String(c.var.user.id) === userId) return c.json({ error: "Cannot delete your own account from admin" }, 400);
  const { db } = await import("./db/index.js");
  const { users } = await import("./db/schema.js");
  const { eq } = await import("drizzle-orm");
  // All related rows (sessions, releases, artists, labels, oauth_states) cascade on delete
  await db.delete(users).where(eq(users.id, userId));
  return c.json({ ok: true });
});

// Service status
app.get("/status", sessionMiddleware, async (c) => {
  const user = c.var.user;
  // Disconnecting a user token must not hide a configured reconnect option.
  const appleConfigured = !!(
    process.env.APPLE_TEAM_ID &&
    process.env.APPLE_KEY_ID &&
    (process.env.APPLE_PRIVATE_KEY || process.env.APPLE_PRIVATE_KEY_PATH)
  );
  const appleUserTokenEnc = user.appleUserToken as string | undefined;
  const appleUserTokenExpires = user.appleUserTokenExpires;
  const tokenValid = !!(appleUserTokenEnc && appleUserTokenExpires && new Date(appleUserTokenExpires) > new Date());
  // Only report connected if user hasn't disconnected AND token exists and is valid
  const appleConnected = appleConfigured && !user.appleDisconnected && tokenValid;
  return c.json({ appleMusic: appleConfigured, appleMusicConnected: appleConnected, discogsToken: !!process.env.DISCOGS_TOKEN });
});

// Session check — validates cookie without returning 401 so boot can decide what to show
app.get("/me", async (c) => {
  const cookie = c.req.header("cookie") || "";
  const match = cookie.match(/bg_session=([^;]+)/);
  if (!match) return c.json({ user: null });

  const { db } = await import("./db/index.js");
  const { sessions, users } = await import("./db/schema.js");
  const { eq, and, gt } = await import("drizzle-orm");

  const [session] = await db.select({ userId: sessions.userId })
    .from(sessions)
    .where(and(eq(sessions.id, match[1]), gt(sessions.expiresAt, new Date())))
    .limit(1);
  if (!session) return c.json({ user: null });

  const [user] = await db.select().from(users).where(eq(users.id, session.userId)).limit(1);
  if (!user) return c.json({ user: null });

  return c.json({ user: await sessionUser(user) });
});

// Delete account
app.delete("/me", sessionMiddleware, async (c) => {
  const userId = c.var.userId;
  const user = c.var.user;
  // Stop billing before the account row disappears — an orphaned Stripe
  // subscription would keep charging someone who can no longer log in.
  if (stripe && user.stripeSubscriptionId) {
    try {
      await stripe.subscriptions.cancel(user.stripeSubscriptionId);
      console.log(`[billing] cancelled subscription ${user.stripeSubscriptionId} on account deletion (user ${userId})`);
    } catch (e) {
      console.error(`[billing] failed to cancel subscription ${user.stripeSubscriptionId} on account deletion:`, e);
    }
  }
  const { db } = await import("./db/index.js");
  const { users } = await import("./db/schema.js");
  const { eq } = await import("drizzle-orm");
  await db.delete(users).where(eq(users.id, userId));
  return c.json({ ok: true });
});

// Wipe library data (keep account)
app.delete("/me/data", sessionMiddleware, async (c) => {
  const userId = c.var.userId;
  await clearGigs(userId);
  const { db } = await import("./db/index.js");
  const { releases, watchlistArtists, libraryLabels, purchaseItems, releaseBackfill } = await import("./db/schema.js");
  const { eq } = await import("drizzle-orm");
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`release-previous:${userId}`}))`);
    await tx.delete(releaseBackfill).where(eq(releaseBackfill.userId, userId));
    // Social settings own the alias, invites, friendships and listening shares.
    // Friendship and source-artist cascades remove direct and public artist shares.
    await tx.execute(sql`DELETE FROM social_settings WHERE user_id=${userId}`);
    await tx.delete(purchaseItems).where(eq(purchaseItems.userId, userId));
    await tx.delete(releases).where(eq(releases.userId, userId));
    await tx.delete(watchlistArtists).where(eq(watchlistArtists.userId, userId));
    await tx.delete(libraryLabels).where(eq(libraryLabels.userId, userId));
  });
  await wipePrivateSignals(userId);
  return c.json({ ok: true });
});

// Profile — get
app.get("/me/profile", sessionMiddleware, (c) => {
  const user = c.var.user;
  return c.json({
    id: user.id,
    email: user.email,
    username: user.username,
    displayName: user.displayName,
    avatarUrl: user.avatarUrl || null,
    subscriptionStatus: user.subscriptionStatus || "free",
    appliedDiscountCode: user.appliedDiscountCode || null,
    preferences: publicPreferences(user.preferences),
  });
});

// Profile — update
app.patch("/me/profile", sessionMiddleware, async (c) => {
  const userId = c.var.userId;
  const user = c.var.user;
  const body = await c.req.json().catch(() => ({}));
  const { db } = await import("./db/index.js");
  const { users } = await import("./db/schema.js");
  const { eq, or, and, ne } = await import("drizzle-orm");
  const crypto = await import("node:crypto");

  const upd: Record<string, unknown> = {};

  if (typeof body.displayName === "string" && body.displayName.trim()) {
    upd.displayName = body.displayName.trim().slice(0, 128);
  }
  if (typeof body.username === "string" && body.username.trim()) {
    const username = body.username.trim().toLowerCase();
    if (!/^[a-zA-Z0-9_-]{3,32}$/.test(username)) {
      return c.json({ error: "Username must be 3–32 characters (letters, numbers, _ or -)" }, 400);
    }
    upd.username = username;
  }

  let emailChanged = false;
  let newVerifyToken: string | null = null;
  if (typeof body.email === "string" && body.email.trim()) {
    const email = body.email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return c.json({ error: "Enter a valid email address" }, 400);
    }
    if (email !== String(user.email).toLowerCase()) {
      emailChanged = true;
      newVerifyToken = crypto.randomBytes(32).toString("hex");
      upd.email = email;
      // A new address must be re-verified.
      upd.emailVerified = false;
      upd.emailVerifyToken = newVerifyToken;
    }
  }

  if (Object.keys(upd).length === 0) return c.json({ error: "No fields to update" }, 400);

  // Pre-check uniqueness so we return a clean 409 instead of a DB 500.
  if (upd.username || upd.email) {
    const orParts = [];
    if (upd.email) orParts.push(eq(users.email, upd.email as string));
    if (upd.username) orParts.push(eq(users.username, upd.username as string));
    const [conflict] = await db.select({ email: users.email, username: users.username })
      .from(users)
      .where(and(ne(users.id, userId), or(...orParts)))
      .limit(1);
    if (conflict) {
      const taken = upd.email && conflict.email === upd.email ? "email_taken" : "username_taken";
      return c.json({ error: taken }, 409);
    }
  }

  const [updatedUser] = await db.update(users).set(upd).where(eq(users.id, userId)).returning();
  if (!updatedUser) return c.json({ error: "User not found" }, 404);

  if (emailChanged && newVerifyToken) {
    const proto = process.env.NODE_ENV === "production" ? "https" : "http";
    const host = process.env.PUBLIC_HOST || `localhost:${process.env.PORT || 3000}`;
    const verifyUrl = `${proto}://${host}/auth/verify-email?token=${newVerifyToken}`;
    const { sendVerificationEmail } = await import("./utils/email.js");
    sendVerificationEmail(upd.email as string, verifyUrl).catch((e) => {
      console.error("[profile] verification email failed:", e);
    });
  }

  return c.json({ ok: true, emailChanged, user: await sessionUser(updatedUser) });
});

// Profile — change password
app.post("/me/profile/password", sessionMiddleware, async (c) => {
  const userId = c.var.userId;
  const body = await c.req.json().catch(() => ({}));
  const { current, newPassword } = body;
  if (!current || !newPassword) return c.json({ error: "Missing fields" }, 400);
  if (newPassword.length < 8) return c.json({ error: "Password too short" }, 400);
  const { db } = await import("./db/index.js");
  const { users } = await import("./db/schema.js");
  const { eq } = await import("drizzle-orm");
  const bcrypt = await import("bcrypt");
  const [row] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!row) return c.json({ error: "Not found" }, 404);
  const ok = await bcrypt.compare(current, row.passwordHash);
  if (!ok) return c.json({ error: "Current password incorrect" }, 403);
  const hash = await bcrypt.hash(newPassword, 12);
  await db.update(users).set({ passwordHash: hash }).where(eq(users.id, userId));
  return c.json({ ok: true });
});

// Profile — upload avatar (base64)
app.post("/me/profile/avatar", sessionMiddleware, async (c) => {
  const userId = c.var.userId;
  const body = await c.req.json().catch(() => ({}));
  const dataUrl = body.avatar;
  if (!dataUrl || !dataUrl.startsWith("data:image/")) return c.json({ error: "Invalid image" }, 400);
  if (dataUrl.length > 500_000) return c.json({ error: "Image too large (max 500KB)" }, 400);
  const { db } = await import("./db/index.js");
  const { users } = await import("./db/schema.js");
  const { eq } = await import("drizzle-orm");
  await db.update(users).set({ avatarUrl: dataUrl }).where(eq(users.id, userId));
  return c.json({ ok: true, avatarUrl: dataUrl });
});

// Preferences — get/set (autosync, push, email, weekly, monthsBack)
app.get("/me/preferences", sessionMiddleware, (c) => {
  const user = c.var.user;
  return c.json(publicPreferences(user.preferences));
});
app.patch("/me/preferences", sessionMiddleware, async (c) => {
  const userId = c.var.userId;
  const user = c.var.user;
  const body = await c.req.json().catch(() => ({}));
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return c.json({ error: "Invalid preferences" }, 400);
  }
  const { db } = await import("./db/index.js");
  const { users } = await import("./db/schema.js");
  const { eq } = await import("drizzle-orm");
  const merged = publicPreferences({ ...publicPreferences(user.preferences), ...body });
  // Guard against unbounded storage abuse — preferences are small key/value flags.
  if (JSON.stringify(merged).length > 8192) {
    return c.json({ error: "Preferences payload too large" }, 413);
  }
  await db.update(users).set({ preferences: merged }).where(eq(users.id, userId));
  return c.json({ ok: true, preferences: merged });
});

// Digest — send a test digest to this user immediately (bypasses the schedule).
// Rate-limited per user, and the digest only ever sends to the verified account
// address, so this can't be abused as an email relay.
app.post("/me/digest/test", sessionMiddleware, async (c) => {
  const user = c.var.user;
  if (!checkRate(`digest-test:${user.id}`, 5, 60 * 60_000)) {
    return c.json({ error: "Too many test sends — try again later." }, 429);
  }
  try {
    const { sendDigestForUser } = await import("./services/digest.js");
    const { added } = await sendDigestForUser(user);
    return c.json({ ok: true, added });
  } catch (e) {
    console.error("[digest] test send failed:", e);
    return c.json({ error: "Could not send test digest" }, 500);
  }
});

// 2FA — status
app.get("/me/2fa", sessionMiddleware, (c) => {
  const user = c.var.user;
  return c.json({
    enabled: !!(user.twoFactorEnabled),
    setupSecret: user.twoFactorEnabled ? null : (user.twoFactorSecret || null),
    verifiedAt: user.twoFactorVerifiedAt || null,
  });
});

// 2FA — setup
app.post("/me/2fa/setup", sessionMiddleware, async (c) => {
  const userId = c.var.userId;
  const user = c.var.user;
  if (user.twoFactorEnabled) return c.json({ error: "2FA already enabled" }, 400);
  const secret = generateSecret();
  const { db } = await import("./db/index.js");
  const { users } = await import("./db/schema.js");
  const { eq } = await import("drizzle-orm");
  await db.update(users).set({ twoFactorSecret: secret }).where(eq(users.id, userId));
  const uri = `otpauth://totp/BandRaven:${encodeURIComponent(user.email)}?secret=${secret}&issuer=BandRaven`;
  const QRCode = await import("qrcode");
  const qr = await QRCode.toDataURL(uri, { width: 200, margin: 2, color: { dark: "#000000", light: "#ffffff" } });
  return c.json({ ok: true, secret, uri, qr });
});

// 2FA — verify and enable
app.post("/me/2fa/verify", sessionMiddleware, async (c) => {
  const userId = c.var.userId;
  const user = c.var.user;
  const body = await c.req.json().catch(() => ({}));
  const { code } = body;
  if (!code || !code.match(/^\d{6}$/)) return c.json({ error: "Invalid code" }, 400);
  if (!user.twoFactorSecret) return c.json({ error: "No 2FA setup in progress" }, 400);
  if (!(await verifyTotp(user.twoFactorSecret, code))) return c.json({ error: "Invalid code" }, 403);
  const { db } = await import("./db/index.js");
  const { users } = await import("./db/schema.js");
  const { eq } = await import("drizzle-orm");
  await db.update(users).set({ twoFactorEnabled: true, twoFactorVerifiedAt: new Date() }).where(eq(users.id, userId));
  return c.json({ ok: true, enabled: true });
});

// 2FA — disable
app.post("/me/2fa/disable", sessionMiddleware, async (c) => {
  const userId = c.var.userId;
  const { db } = await import("./db/index.js");
  const { users } = await import("./db/schema.js");
  const { eq } = await import("drizzle-orm");
  await db.update(users).set({ twoFactorEnabled: false, twoFactorSecret: null, twoFactorVerifiedAt: null }).where(eq(users.id, userId));
  return c.json({ ok: true, enabled: false });
});

// ── Passkeys (WebAuthn) ──────────────────────────────────────

// Passkeys — list
app.get("/me/passkeys", sessionMiddleware, async (c) => {
  const userId = c.var.userId;
  const { db } = await import("./db/index.js");
  const { passkeys } = await import("./db/schema.js");
  const { eq, desc } = await import("drizzle-orm");
  try {
    const rows = await db.select({
      id: passkeys.id, deviceName: passkeys.deviceName,
      createdAt: passkeys.createdAt, lastUsedAt: passkeys.lastUsedAt,
    }).from(passkeys).where(eq(passkeys.userId, userId)).orderBy(desc(passkeys.createdAt));
    return c.json({ passkeys: rows });
  } catch (err: unknown) {
    if ((err as { code?: string }).code !== "42703") throw err;
    const rows = await db.select({
      id: passkeys.id, deviceName: passkeys.deviceName,
      createdAt: passkeys.createdAt,
    }).from(passkeys).where(eq(passkeys.userId, userId)).orderBy(desc(passkeys.createdAt));
    return c.json({ passkeys: rows.map((r) => ({ ...r, lastUsedAt: null })) });
  }
});

// Passkeys — registration challenge
app.get("/me/passkeys/register-challenge", sessionMiddleware, async (c) => {
  const userId = c.var.userId;
  const user = c.var.user;
  const { rpID } = getPasskeyRP(c);
  const { db } = await import("./db/index.js");
  const { users, passkeys } = await import("./db/schema.js");
  const { eq } = await import("drizzle-orm");
  const { generateRegistrationOptions } = await import("@simplewebauthn/server");

  const existing = await db.select({ credentialId: passkeys.credentialId, transports: passkeys.transports })
    .from(passkeys).where(eq(passkeys.userId, userId));

  const options = await generateRegistrationOptions({
    rpName: "BandRaven",
    rpID,
    userName: user.email,
    userDisplayName: user.displayName || user.email,
    attestationType: "none",
    excludeCredentials: existing.map((k) => ({
      id: k.credentialId,
      transports: k.transports ? (k.transports.split(",") as AuthenticatorTransportFuture[]) : ["internal"],
    })),
    authenticatorSelection: { residentKey: "preferred", userVerification: "preferred" },
  });

  await db.update(users).set({ webauthnChallenge: options.challenge }).where(eq(users.id, userId));
  return c.json(options);
});

// Passkeys — register (verify + store)
app.post("/me/passkeys/register", sessionMiddleware, async (c) => {
  const userId = c.var.userId;
  const user = c.var.user;
  const { rpID, origin } = getPasskeyRP(c);
  const body = await c.req.json().catch(() => ({}));
  const { credential, deviceName } = body;
  if (!credential) return c.json({ error: "Missing credential" }, 400);

  const { db } = await import("./db/index.js");
  const { users, passkeys } = await import("./db/schema.js");
  const { eq } = await import("drizzle-orm");
  const { verifyRegistrationResponse } = await import("@simplewebauthn/server");
  const { isoBase64URL } = await import("@simplewebauthn/server/helpers");

  if (!user.webauthnChallenge) return c.json({ error: "No challenge in progress" }, 400);

  let verification: VerifiedRegistrationResponse;
  try {
    verification = await verifyRegistrationResponse({
      response: credential,
      expectedChallenge: user.webauthnChallenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: false,
    });
  } catch (e: unknown) {
    return c.json({ error: e instanceof Error ? e.message : "Verification failed" }, 400);
  }

  if (!verification.verified || !verification.registrationInfo) {
    return c.json({ error: "Verification failed" }, 400);
  }

  const info = verification.registrationInfo;
  const credentialId = typeof info.credential.id === "string"
    ? info.credential.id
    : isoBase64URL.fromBuffer(info.credential.id);
  const publicKey = typeof info.credential.publicKey === "string"
    ? info.credential.publicKey
    : isoBase64URL.fromBuffer(info.credential.publicKey);

  const crypto = await import("node:crypto");
  const passkeyId = crypto.randomBytes(12).toString("hex");
  await db.insert(passkeys).values({
    id: passkeyId,
    userId,
    credentialId,
    publicKey,
    counter: info.credential.counter,
    deviceName: deviceName || "Passkey",
    aaguid: info.aaguid || null,
    transports: (info.credential.transports || []).join(","),
  });

  await db.update(users).set({ webauthnChallenge: null }).where(eq(users.id, userId));
  return c.json({ ok: true, passkeyId, deviceName: deviceName || "Passkey" });
});

// Passkeys — delete
app.delete("/me/passkeys/:id", sessionMiddleware, async (c) => {
  const userId = c.var.userId;
  const passkeyId = c.req.param("id");
  const { db } = await import("./db/index.js");
  const { passkeys } = await import("./db/schema.js");
  const { eq, and } = await import("drizzle-orm");
  await db.delete(passkeys).where(and(eq(passkeys.id, passkeyId), eq(passkeys.userId, userId)));
  return c.json({ ok: true });
});

// Sessions — list
app.get("/me/sessions", sessionMiddleware, async (c) => {
  const userId = c.var.userId;
  const { db } = await import("./db/index.js");
  const { sessions } = await import("./db/schema.js");
  const { eq, desc } = await import("drizzle-orm");
  const rows = await db.select().from(sessions).where(eq(sessions.userId, userId)).orderBy(desc(sessions.createdAt));
  const currentId = c.var.sessionId;
  return c.json({ sessions: rows.map((s) => ({ id: s.id, ip: s.ip, userAgent: s.userAgent, createdAt: s.createdAt, current: s.id === currentId })) });
});

// Sessions — revoke
app.delete("/me/sessions/:id", sessionMiddleware, async (c) => {
  const userId = c.var.userId;
  const sessionId = c.req.param("id");
  const { db } = await import("./db/index.js");
  const { sessions } = await import("./db/schema.js");
  const { eq, and } = await import("drizzle-orm");
  await db.delete(sessions).where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId)));
  return c.json({ ok: true });
});

// Apple Music — disconnect (persisted to DB)
app.post("/me/apple/disconnect", sessionMiddleware, async (c) => {
  const userId = c.var.userId;
  const { db } = await import("./db/index.js");
  const { users } = await import("./db/schema.js");
  const { eq } = await import("drizzle-orm");
  await db.update(users).set({
    appleDisconnected: true,
    appleUserToken: null,
    appleUserTokenExpires: null,
  }).where(eq(users.id, userId));
  return c.json({ ok: true });
});

// ── Apple Music Playlist Sync ────────────────────────────────

async function getAppleTokensForUser(userId: string) {
  const { db } = await import("./db/index.js");
  const { users } = await import("./db/schema.js");
  const { eq } = await import("drizzle-orm");
  const { decryptToken, getAppleDevToken } = await import("./utils/apple.js");
  const [user] = await db.select({ appleUserToken: users.appleUserToken, appleDisconnected: users.appleDisconnected, preferences: users.preferences })
    .from(users).where(eq(users.id, userId)).limit(1);
  if (!user || user.appleDisconnected || !user.appleUserToken) return null;
  const musicUserToken = decryptToken(user.appleUserToken);
  if (!musicUserToken) return null;
  const devToken = await getAppleDevToken();
  if (!devToken) return null;
  return { devToken, musicUserToken, preferences: (user.preferences as Record<string, unknown>) || {} };
}

async function amApiRequest(path: string, devToken: string, musicUserToken: string, method = "GET", body?: unknown) {
  const res = await fetch(`https://api.music.apple.com${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${devToken}`,
      "Music-User-Token": musicUserToken,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return res;
}

function extractAmAlbumId(url: string): string | null {
  const match = String(url || "").match(/\/(\d{5,})(?:[?#].*)?$/);
  return match ? match[1] : null;
}

async function getAlbumTrackIds(albumId: string, devToken: string, storefront = "us"): Promise<string[]> {
  try {
    const res = await fetch(`https://api.music.apple.com/v1/catalog/${storefront}/albums/${albumId}/tracks`, {
      headers: { Authorization: `Bearer ${devToken}` },
    });
    if (!res.ok) return [];
    const data = await res.json() as AmListResponse;
    return (data.data || []).map((t) => t.id).filter((id): id is string => Boolean(id));
  } catch { return []; }
}

async function findOrCreatePlaylist(name: string, description: string, devToken: string, musicUserToken: string): Promise<string | null> {
  try {
    // List existing playlists and find matching one
    const listRes = await amApiRequest("/v1/me/library/playlists?limit=100", devToken, musicUserToken);
    if (listRes.ok) {
      const listData = await listRes.json() as AmListResponse;
      const existing = (listData.data || []).find((p) => p.attributes?.name === name);
      if (existing?.id) return existing.id;
    }
    // Create new playlist
    const createRes = await amApiRequest("/v1/me/library/playlists", devToken, musicUserToken, "POST", {
      attributes: { name, description },
    });
    if (!createRes.ok) return null;
    const createData = await createRes.json() as AmListResponse;
    return createData.data?.[0]?.id || null;
  } catch { return null; }
}

async function addTracksToPlaylist(playlistId: string, trackIds: string[], devToken: string, musicUserToken: string): Promise<boolean> {
  if (!trackIds.length) return true;
  try {
    const data = trackIds.map((id) => ({ id, type: "songs" }));
    const res = await amApiRequest(`/v1/me/library/playlists/${playlistId}/tracks`, devToken, musicUserToken, "POST", { data });
    return res.ok || res.status === 204;
  } catch { return false; }
}

async function updateUserPreferences(userId: string, patch: Record<string, unknown>) {
  const { db } = await import("./db/index.js");
  const { users } = await import("./db/schema.js");
  const { eq, sql } = await import("drizzle-orm");
  await db.update(users).set({
    preferences: sql`COALESCE(preferences, '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb`,
  }).where(eq(users.id, userId));
}

// GET /me/apple/playlists
app.get("/me/apple/playlists", sessionMiddleware, async (c) => {
  const userId = c.var.userId;
  const tokens = await getAppleTokensForUser(userId);
  if (!tokens) return c.json({ error: "Apple Music not connected" }, 403);
  try {
    const res = await amApiRequest("/v1/me/library/playlists?limit=100", tokens.devToken, tokens.musicUserToken);
    if (!res.ok) return c.json({ error: "Apple Music API error", status: res.status }, 502);
    const data = await res.json() as AmListResponse;
    const playlists = (data.data || []).map((p) => ({
      id: p.id,
      name: p.attributes?.name || "",
      description: p.attributes?.description?.standard || "",
      trackCount: p.attributes?.trackCount ?? null,
    }));
    const prefs = tokens.preferences;
    return c.json({
      playlists,
      weeklyPlaylistId: prefs.appleWeeklyPlaylistId || null,
      customPlaylistId: prefs.appleCustomPlaylistId || null,
      weeklyLastSync: prefs.appleWeeklyLastSync || null,
      customLastSync: prefs.appleCustomLastSync || null,
    });
  } catch (e: unknown) {
    return c.json({ error: "Failed to fetch playlists" }, 500);
  }
});

// POST /me/apple/playlists/weekly-sync
app.post("/me/apple/playlists/weekly-sync", sessionMiddleware, async (c) => {
  const userId = c.var.userId;
  const user = c.var.user;
  if (!getPlan(user.subscriptionStatus || "free").appleMusicWrite) {
    return c.json({ error: "pro_required" }, 403);
  }
  const tokens = await getAppleTokensForUser(userId);
  if (!tokens) return c.json({ error: "Apple Music not connected" }, 403);

  const { weeklyAppleReleases } = await import("./db/releaseQueries.js");

  // Find releases newly synced this week (Monday → now), regardless of edition date.
  const now = new Date();
  const monday = new Date(now);
  monday.setDate(now.getDate() - ((now.getDay() + 6) % 7));
  monday.setHours(0, 0, 0, 0);
  const weekStr = monday.toISOString().slice(0, 10);

  const weekReleases = await weeklyAppleReleases(userId, monday);

  if (!weekReleases.length) {
    return c.json({ ok: true, added: 0, message: "No Apple Music releases found this week" });
  }

  // Get track IDs for each release
  const allTrackIds: string[] = [];
  for (const rel of weekReleases) {
    const amUrl = (rel.amEmbedUrl || (rel.deepLinks as Record<string, string> | null)?.apple_music || "");
    const albumId = extractAmAlbumId(amUrl);
    if (!albumId) continue;
    const trackIds = await getAlbumTrackIds(albumId, tokens.devToken);
    allTrackIds.push(...trackIds);
  }

  const playlistName = `BandRaven – Week of ${weekStr}`;
  const playlistId = await findOrCreatePlaylist(playlistName, "Auto-generated weekly new releases from BandRaven", tokens.devToken, tokens.musicUserToken);
  if (!playlistId) return c.json({ error: "Failed to create playlist" }, 502);

  const ok = await addTracksToPlaylist(playlistId, allTrackIds, tokens.devToken, tokens.musicUserToken);
  await updateUserPreferences(userId, { appleWeeklyPlaylistId: playlistId, appleWeeklyLastSync: new Date().toISOString() });

  return c.json({ ok, playlistId, playlistName, added: allTrackIds.length, releases: weekReleases.length });
});

// POST /me/apple/playlists/custom-sync
app.post("/me/apple/playlists/custom-sync", sessionMiddleware, async (c) => {
  const userId = c.var.userId;
  const user = c.var.user;
  if (!getPlan(user.subscriptionStatus || "free").appleMusicWrite) {
    return c.json({ error: "pro_required" }, 403);
  }
  const tokens = await getAppleTokensForUser(userId);
  if (!tokens) return c.json({ error: "Apple Music not connected" }, 403);

  const body = await c.req.json().catch(() => ({})) as Record<string, unknown>;
  const releaseIds: string[] = Array.isArray(body.releaseIds) ? body.releaseIds : [];
  if (!releaseIds.length) return c.json({ error: "No release IDs provided" }, 400);

  const { db } = await import("./db/index.js");
  const { releases } = await import("./db/schema.js");
  const { eq, and, inArray, isNotNull } = await import("drizzle-orm");

  const queuedReleases = await db.select({ id: releases.id, title: releases.title, artistName: releases.artistName, deepLinks: releases.deepLinks, amEmbedUrl: releases.amEmbedUrl })
    .from(releases)
    .where(and(eq(releases.userId, userId), inArray(releases.id, releaseIds), isNotNull(releases.amEmbedUrl)));

  const allTrackIds: string[] = [];
  for (const rel of queuedReleases) {
    const amUrl = (rel.amEmbedUrl || (rel.deepLinks as Record<string, string> | null)?.apple_music || "");
    const albumId = extractAmAlbumId(amUrl);
    if (!albumId) continue;
    const trackIds = await getAlbumTrackIds(albumId, tokens.devToken);
    allTrackIds.push(...trackIds);
  }

  const playlistId = await findOrCreatePlaylist("BandRaven – My Queue", "Releases queued from BandRaven", tokens.devToken, tokens.musicUserToken);
  if (!playlistId) return c.json({ error: "Failed to create playlist" }, 502);

  const ok = await addTracksToPlaylist(playlistId, allTrackIds, tokens.devToken, tokens.musicUserToken);
  await updateUserPreferences(userId, { appleCustomPlaylistId: playlistId, appleCustomLastSync: new Date().toISOString() });

  return c.json({ ok, playlistId, added: allTrackIds.length, releases: queuedReleases.length });
});

// POST /me/apple/playlists/purchase-import
app.post("/me/apple/playlists/purchase-import", sessionMiddleware, async (c) => {
  const userId = c.var.userId;
  const tokens = await getAppleTokensForUser(userId);
  if (!tokens) return c.json({ error: "Apple Music not connected" }, 403);

  const body = await c.req.json().catch(() => ({})) as Record<string, unknown>;
  const playlistId = String(body.playlistId || "").trim();
  if (!playlistId) return c.json({ error: "No playlist ID provided" }, 400);

  // Fetch tracks from the Apple Music library playlist
  const tracksRes = await amApiRequest(`/v1/me/library/playlists/${playlistId}/tracks?limit=100`, tokens.devToken, tokens.musicUserToken);
  if (!tracksRes.ok) return c.json({ error: "Could not fetch playlist tracks", status: tracksRes.status }, 502);
  const tracksData = await tracksRes.json() as AmListResponse;
  const tracks: Array<{ name: string; artist: string; album: string }> = (tracksData.data || []).map((t) => {
    const attrs = (t.attributes ?? {}) as ApiRecord;
    return {
      name: String(attrs.name || ""),
      artist: String(attrs.artistName || ""),
      album: String(attrs.albumName || ""),
    };
  }).filter((t) => t.name && t.artist);

  if (!tracks.length) return c.json({ matches: [], message: "Playlist is empty" });

  // Match each track against BandRaven releases
  const { db } = await import("./db/index.js");
  const { releases } = await import("./db/schema.js");
  const { eq, ilike, and, or } = await import("drizzle-orm");

  const matches: Array<{ id: string; artistName: string; title: string; coverUrl: string | null; label: string | null; releaseDate: string | null; deepLinks: unknown }> = [];
  const seenReleaseIds = new Set<string>();

  for (const track of tracks) {
    // Search by artist + album title (case-insensitive)
    const found = await db.select({
      id: releases.id, artistName: releases.artistName, title: releases.title,
      coverUrl: releases.coverUrl, label: releases.label, releaseDate: releases.releaseDate, deepLinks: releases.deepLinks,
    })
      .from(releases)
      .where(and(
        eq(releases.userId, userId),
        ilike(releases.artistName, `%${track.artist}%`),
        or(ilike(releases.title, `%${track.album}%`), ilike(releases.title, `%${track.name}%`)),
      ))
      .limit(1);

    if (found[0] && !seenReleaseIds.has(found[0].id)) {
      seenReleaseIds.add(found[0].id);
      matches.push(found[0]);
    }
  }

  return c.json({ matches, total: tracks.length });
});

// Billing — get status
app.get("/me/billing", sessionMiddleware, (c) => {
  const user = c.var.user;
  const status = user.subscriptionStatus || "free";
  return c.json({
    status,
    appliedCode: user.appliedDiscountCode || null,
    plan: getPlanLimits(status),
  });
});

// Billing — redeem discount code
app.post("/me/billing/redeem", sessionMiddleware, async (c) => {
  const userId = c.var.userId;
  const user = c.var.user;
  const body = await c.req.json().catch(() => ({}));
  const code = (body.code || "").trim().toUpperCase();
  if (!code) return c.json({ error: "No code provided" }, 400);
  if (user.appliedDiscountCode) return c.json({ error: "You have already applied a discount code" }, 409);

  const { db } = await import("./db/index.js");
  const { users, discountCodes } = await import("./db/schema.js");
  const { eq, and, or, isNull, gt, sql } = await import("drizzle-orm");

  const [dc] = await db.select().from(discountCodes)
    .where(and(
      eq(discountCodes.code, code),
      or(isNull(discountCodes.maxUses), gt(discountCodes.maxUses, discountCodes.usedCount)),
      or(isNull(discountCodes.expiresAt), gt(discountCodes.expiresAt, new Date()))
    )).limit(1);

  if (!dc) return c.json({ error: "Invalid or expired code" }, 404);

  await db.update(discountCodes)
    .set({ usedCount: sql`used_count + 1` })
    .where(eq(discountCodes.id, dc.id));

  const newStatus = dc.percentOff >= 100 ? "beta" : user.subscriptionStatus;
  await db.update(users)
    .set({ appliedDiscountCode: code, subscriptionStatus: newStatus })
    .where(eq(users.id, userId));

  return c.json({ ok: true, status: newStatus, percentOff: dc.percentOff, description: dc.description });
});

// Password reset — request token (beta: token returned in response for manual distribution)
app.post("/auth/forgot-password", async (c) => {
  const ip = c.req.header("x-forwarded-for") || "anon";
  if (!checkRate(`forgot:${ip}`, 3, 60_000)) return c.json({ ok: true });
  const body = await c.req.json().catch(() => ({}));
  const email = (body.email || "").toLowerCase().trim();
  if (!email) return c.json({ ok: true });

  const { db } = await import("./db/index.js");
  const { users } = await import("./db/schema.js");
  const { eq } = await import("drizzle-orm");
  const crypto = await import("node:crypto");

  const [user] = await db.select({ id: users.id, email: users.email })
    .from(users).where(eq(users.email, email)).limit(1);

  if (!user) return c.json({ ok: true }); // don't reveal whether the email exists

  const token = crypto.randomBytes(32).toString("hex");
  const expires = new Date(Date.now() + 60 * 60 * 1000); // 1 hour
  await db.update(users).set({ passwordResetToken: token, passwordResetExpires: expires }).where(eq(users.id, user.id));

  const proto = process.env.NODE_ENV === "production" ? "https" : "http";
  const host = process.env.PUBLIC_HOST || `localhost:${process.env.PORT || 3000}`;
  const resetUrl = `${proto}://${host}/?reset=${token}`;

  try {
    await sendPasswordReset(user.email, resetUrl);
  } catch (e) {
    // Email failed — log the link so admin can send it manually
    console.error("[password-reset] email send failed:", e);
    console.log(`[password-reset] manual link for ${user.email}: ${resetUrl}`);
  }

  // Return token in dev so you can test without email configured
  const isDev = process.env.NODE_ENV !== "production";
  return c.json({ ok: true, ...(isDev ? { resetToken: token } : {}) });
});

// Password reset — set new password
app.post("/auth/reset-password", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const { token, newPassword } = body;
  if (!token || !newPassword) return c.json({ error: "Missing fields" }, 400);
  if (newPassword.length < 8) return c.json({ error: "Password too short" }, 400);

  const { db } = await import("./db/index.js");
  const { users } = await import("./db/schema.js");
  const { eq, and, gt } = await import("drizzle-orm");
  const bcrypt = await import("bcrypt");

  const [user] = await db.select({ id: users.id })
    .from(users)
    .where(and(eq(users.passwordResetToken, token), gt(users.passwordResetExpires!, new Date())))
    .limit(1);

  if (!user) return c.json({ error: "Invalid or expired reset token" }, 400);

  const hash = await bcrypt.hash(newPassword, 12);
  await db.update(users)
    .set({ passwordHash: hash, passwordResetToken: null, passwordResetExpires: null })
    .where(eq(users.id, user.id));

  return c.json({ ok: true });
});

// ── Stripe ───────────────────────────────────────────────────

// POST /me/billing/checkout — keep old form actions and API clients working without payments
app.post("/me/billing/checkout", (c) => {
  if (c.req.query("redirect") === "1") return c.redirect("/app.html");
  return c.json({ error: "Checkout is switched off. BandRaven is a personal project." }, 410);
});

// POST /me/billing/portal — Stripe Customer Portal (manage / cancel)
app.post("/me/billing/portal", sessionMiddleware, async (c) => {
  if (!stripe) return c.json({ error: "Payments not configured" }, 503);
  const user = c.var.user;
  if (!user.stripeCustomerId) return c.json({ error: "No billing account found" }, 404);

  const proto = process.env.NODE_ENV === "production" ? "https" : "http";
  const host = process.env.PUBLIC_HOST || `localhost:${process.env.PORT || 3000}`;

  const session = await stripe.billingPortal.sessions.create({
    customer: user.stripeCustomerId,
    return_url: `${proto}://${host}/`,
  });

  return c.json({ url: session.url });
});

// POST /webhooks/stripe — Stripe event handler (no session middleware — uses signature)
app.post("/webhooks/stripe", async (c) => {
  if (!stripe || !WEBHOOK_SECRET) return c.json({ error: "Not configured" }, 503);

  const sig = c.req.header("stripe-signature") || "";
  const rawBody = await c.req.text();

  let event;
  try {
    event = stripe.webhooks.constructEvent(rawBody, sig, WEBHOOK_SECRET);
  } catch (e: unknown) {
    console.error("[stripe] webhook signature failed:", e instanceof Error ? e.message : String(e));
    return c.json({ error: "Invalid signature" }, 400);
  }

  const { db } = await import("./db/index.js");
  const { users, stripeWebhookEvents } = await import("./db/schema.js");
  const { eq } = await import("drizzle-orm");

  // Idempotency: Stripe retries delivery, and a replayed event must never
  // re-run billing state changes. Claim each event id exactly once.
  const claimed = await db.insert(stripeWebhookEvents)
    .values({ id: event.id, type: event.type })
    .onConflictDoNothing()
    .returning({ id: stripeWebhookEvents.id });
  if (!claimed.length) {
    return c.json({ received: true, duplicate: true });
  }

  const obj = event.data.object as unknown as ApiRecord;
  const customerId = obj.customer as string | undefined;
  const metadata = obj.metadata as ApiRecord | undefined;
  let summary: string | null = null;

  async function userByCustomer(cid: string) {
    const [row] = await db.select({ id: users.id }).from(users).where(eq(users.stripeCustomerId, cid)).limit(1);
    return row;
  }

  switch (event.type) {
    case "checkout.session.completed": {
      const userId = metadata?.userId as string | undefined;
      const subId = obj.subscription as string | undefined;
      if (userId) {
        await db.update(users)
          .set({ subscriptionStatus: "pro", stripeSubscriptionId: subId || null })
          .where(eq(users.id, userId));
        summary = `user ${userId} → pro`;
        console.log(`[stripe] checkout.session.completed → user ${userId} → pro`);
      }
      break;
    }
    case "customer.subscription.deleted": {
      if (customerId) {
        const row = await userByCustomer(customerId);
        if (row) {
          await db.update(users)
            .set({ subscriptionStatus: "free", stripeSubscriptionId: null })
            .where(eq(users.id, row.id));
          summary = `user ${row.id} → free`;
          console.log(`[stripe] subscription.deleted → user ${row.id} → free`);
        }
      }
      break;
    }
    case "customer.subscription.updated": {
      if (customerId) {
        const row = await userByCustomer(customerId);
        if (row) {
          // Stripe retries failed payments for days before cancelling. Keep
          // past_due subscribers on pro until the subscription actually ends —
          // an instant downgrade over one bounced card reads as a billing bug.
          const entitled = ["active", "trialing", "past_due"].includes(String(obj.status));
          const status = entitled ? "pro" : "free";
          await db.update(users).set({ subscriptionStatus: status }).where(eq(users.id, row.id));
          summary = `user ${row.id} → ${status} (stripe status: ${String(obj.status)})`;
          console.log(`[stripe] subscription.updated → ${summary}`);
        }
      }
      break;
    }
    case "invoice.payment_failed": {
      if (customerId) {
        const row = await userByCustomer(customerId);
        if (row) {
          summary = `payment failed for user ${row.id}`;
          console.warn(`[stripe] ${summary}`);
        }
      }
      break;
    }
  }

  if (summary) {
    try {
      await db.update(stripeWebhookEvents).set({ summary }).where(eq(stripeWebhookEvents.id, event.id));
    } catch { /* audit-only — never fail the webhook over it */ }
  }

  return c.json({ received: true });
});

// Weekly digest — send to all users who have email + weekly prefs enabled.
// Trigger with: POST /admin/digest (requires an owner session and ADMIN_SECRET header)
app.post("/admin/digest", async (c) => {
  const secret = process.env.ADMIN_SECRET;
  if (!requireAdmin(c) || !secret || c.req.header("x-admin-secret") !== secret) {
    return c.json({ error: "Forbidden" }, 403);
  }
  const { runWeeklyDigest } = await import("./services/digest.js");
  const result = await runWeeklyDigest();
  console.log(`[digest] manual run — sent=${result.sent} skipped=${result.skipped} failed=${result.failed}`);
  return c.json({ ok: true, ...result });
});

// Serve frontend SPA
const publicDir = resolve(__dirname, "..");
app.use("/br/*", async (c, next) => {
  if (c.req.path.endsWith(".js") || c.req.path.startsWith("/br/demo-audio/")) c.header("Cache-Control", "no-store");
  await next();
});
app.use("/br/*", serveStatic({ root: publicDir }));

// Combine an explicit release generation with each asset's mtime. The
// generation ensures old workers and edge caches cannot match pre-privacy URLs.
function versionAssets(html: string): string {
  return html.replace(/(src|href)="(br\/[^"?]+\.(?:js|css))"/g, (match, attr, file) => {
    try {
      const v = Math.floor(statSync(resolve(publicDir, file)).mtimeMs);
      return `${attr}="${file}?v=privacy1-${v}"`;
    } catch {
      return match;
    }
  });
}

// Service worker — served from the site root so its scope can be "/" (the app
// shell lives at /app.html). Service-Worker-Allowed lifts the default
// path-restricted scope so the SW can control the whole origin.
app.get("/sw.js", (c) => {
  const js = readFileSync(resolve(publicDir, "br", "sw.js"), "utf-8");
  return c.body(js, 200, {
    "Content-Type": "application/javascript; charset=utf-8",
    "Service-Worker-Allowed": "/",
    "Cache-Control": "no-store",
  });
});

// PWA manifest — served with the correct MIME from a stable root URL.
app.get("/manifest.webmanifest", (c) => {
  const json = readFileSync(resolve(publicDir, "br", "manifest.webmanifest"), "utf-8");
  return c.body(json, 200, { "Content-Type": "application/manifest+json; charset=utf-8" });
});

app.get("/app", (c) => c.redirect("/app.html"));
app.get("/app.html", (c) => {
  const path = resolve(publicDir, "BandRaven.html");
  const html = versionAssets(readFileSync(path, "utf-8"));
  return c.html(html, 200, { "Cache-Control": "no-store" });
});
app.get("/", (c) => {
  const url = new URL(c.req.url);
  // Pass reset token through to the SPA
  if (url.searchParams.has("reset")) return c.redirect(`/app.html?reset=${url.searchParams.get("reset")}`);
  return c.redirect("/app.html");
});

// Error handling
app.onError((err, c) => {
  console.error(err);
  return c.json({ error: "Internal server error" }, 500);
});

// 404 — redirect API routes to JSON, everything else to the app
app.notFound((c) => {
  const path = new URL(c.req.url).pathname;
  if (path.startsWith("/api/") || path.startsWith("/auth/") || path.startsWith("/me/") || path.startsWith("/library/") || path.startsWith("/admin/") || path.startsWith("/webhooks/") || path === "/signals" || path.startsWith("/signals/")) {
    return c.json({ error: "Not found" }, 404);
  }
  return c.redirect("/app.html");
});

function legalPage(title: string, body: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${title} — BandRaven</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  body{background:#0d0d0f;color:#a1a1aa;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:14px;line-height:1.7;padding:40px 24px 80px}
  .wrap{max-width:680px;margin:0 auto}
  .brand{display:flex;align-items:center;gap:10px;margin-bottom:48px;text-decoration:none}
  .brand-word{font-size:18px;font-weight:700;color:#fff;letter-spacing:-0.03em}
  .brand-word i{color:#6366f1;font-style:italic}
  h1{font-size:28px;font-weight:600;color:#fff;letter-spacing:-0.03em;margin-bottom:8px}
  .meta{font-size:12px;color:#52525b;margin-bottom:40px}
  h2{font-size:15px;font-weight:600;color:#e4e4e7;letter-spacing:-0.01em;margin:32px 0 8px}
  p{margin-bottom:12px}
  ul{padding-left:20px;margin-bottom:12px}
  li{margin-bottom:4px}
  a{color:#6366f1;text-decoration:none}
  a:hover{text-decoration:underline}
  .back{display:inline-block;margin-top:48px;font-size:12px;color:#52525b}
</style>
</head>
<body>
<div class="wrap">
<a class="brand" href="/"><span class="brand-word"><b>band</b><i>Raven</i></span></a>
${body}
<a class="back" href="/">← Back to BandRaven</a>
</div>
</body>
</html>`;
}

// TODO(Brooke): Impressum, match jedipiehut.com decision
app.get("/privacy", (c) => c.html(legalPage("Privacy", `
<h1>Privacy</h1>
<div class="meta">Updated: December 2026</div>
<p>The demo uses a fictional music catalogue. Your demo library, filters, playlist queue and purchase list are stored in this browser, separately from any account. Choose Reset in the demo to start again. If your browser blocks storage, changes last only until you reload.</p>
<p>BandRaven is a personal project by Brooke Whatnall in Berlin. It runs on my own server and is not taking new sign-ups.</p>
<h2>Accounts</h2>
<p>BandRaven stores your email address, username, profile, hashed password, Library, saved releases, purchase list and settings. Sign-in records include your IP address and browser information. One BandRaven session cookie keeps you signed in. If you connect Apple Music, BandRaven stores your user token encrypted. BandRaven does not run its own analytics or ads or sell your data.</p>
<h2>Signals and Bandcamp email</h2>
<p>Signals saves release details and evidence from notices you paste, feed files you upload or email you choose to import. It also stores your Radar preferences and aliases. Publisher requests and review notes are visible to you and the designated reviewer.</p>
<p>If you connect a mailbox, BandRaven stores the server, username, chosen folder and connection settings, and encrypts the app password. Signals uses read-only IMAP over TLS to check that folder for recent Bandcamp messages. It reads sender, subject, message ID, date and message content to find release notices. It saves extracted release details, the source link, the message date when available and a deduplication fingerprint that can include a hash of the message ID. It does not keep the full message, raw message ID or sender address in Signals.</p>
<p>Release email import starts off. You can scan on request, or choose <strong>Allow scheduled scans</strong> to let a configured background job scan without opening BandRaven. BandRaven saves the scan setting, scan times and whether the last scan failed. Signals scans do not import purchase receipts or add follows. The separate Bandcamp receipt importer can run when you open the app if you enable auto-sync. It may add artists to your Library and stores receipt metadata including the subject, message ID, mailbox UID, link and dates.</p>
<p>Turning off scanning or disconnecting the mailbox does not delete notices already saved in Signals. You can delete a notice and its evidence from Signals or clear release evidence with the library wipe in Settings. Disconnecting removes the mailbox connection and receipt import records, not Library entries already added by the receipt importer.</p>
<h2>Friends and shared links</h2>
<p>If you use Friends, BandRaven stores a generated alias, friend requests and connections, sharing settings and consent, and the shares you create. Requests and connections show your alias, not your account email. Invite links expire after one day and need an explicit request and acceptance. Artist shares include the public artist name and profile. A share sent to a friend is private to that connection. Anyone with the link or QR code for an artist share can see its preview. Links expire after seven days unless you revoke them sooner. BandRaven stores hashes of invite and share codes.</p>
<p>Sharing your following list and sharing listening are separate choices, both off by default. Accepted friends can see followed artist names only if you enable following sharing. If you enable listening sharing, you can manually share a release. Friends see its artist, title and the time you shared it, not a measured play. BandRaven does not track what you play for Friends. Friends can see manual listening shares for up to seven days. Turning off listening sharing removes those saved shares.</p>
<h2>Catalogues and playback</h2>
<p>BandRaven sends search terms such as artist or label names and catalogue IDs to providers as needed. Catalogue searches and lookups use Apple Music and iTunes, Discogs and MusicBrainz. BandRaven does not scrape Bandcamp pages. Bandcamp release information can come from links or notices you supply or choose to import.</p>
<p>Opening a release or its playback chooser does not load a player from a provider. If you choose to load an available Apple Music or Bandcamp player, your browser connects to that provider. Bandcamp releases without a supported embed can link out instead. Providers can receive your IP address and browser information and use their own cookies or storage. External sites and players follow their own privacy policies. Artwork and fonts can load from outside BandRaven separately from playback.</p>
<h2>Gigs</h2>
<p>If you use Gigs, your account stores the calendars you add, their imported events, any gigs you enter, your saved area and your alert history. Gigs does not send email. In the demo, gig preferences and read alerts stay in your browser and are cleared by Reset.</p>
<h2>Your data</h2>
<p>To request a copy of your data, email <a href="mailto:info@brookewhatnall.com">info@brookewhatnall.com</a>. Deleting your account in Settings removes it and its linked records from BandRaven’s active database. It does not erase data from your mailbox, browser or external providers.</p>
<h2 id="launch-waitlist">Launch waiting list</h2>
<p>I rely on your consent under Article 6(1)(a) of the GDPR. I’ll remove your entry from the active list when you withdraw consent, when I send the launch email or if I cancel the launch, whichever comes first.</p>
<p>If you join, I store your email address, when you joined and the version of the consent notice you agreed to. Your consent covers one email when BandRaven launches. Joining does not create an account or sign you up for other messages. I use IP addresses briefly in memory to limit abuse but do not save them with the waiting list.</p>
<p>To withdraw your consent or have your address removed, email <a href="mailto:info@brookewhatnall.com?subject=BandRaven%20waiting%20list">info@brookewhatnall.com</a> and tell me which address you used. If you have a BandRaven account, deleting it does not remove a separate waiting-list entry.</p>

`)));

app.get("/terms", (c) => c.redirect("/privacy", 301));

const PORT = parseInt(process.env.PORT || "3000");

async function start() {
  const readiness = assertLaunchReady();
  for (const warning of readiness.warnings) console.warn(`[launch-readiness] ${warning}`);
  await migrate();
  serve({ fetch: app.fetch, port: PORT });
  console.log(`BandRaven API listening on port ${PORT}`);
  startDigestScheduler();
}

// Process-level safety nets. A stray rejection (e.g. from the in-process digest
// scheduler's setInterval) should be logged, not silently dropped. An uncaught
// exception leaves the process in an undefined state, so log and exit and let
// the platform restart cleanly.
process.on("unhandledRejection", (reason) => {
  console.error("[fatal] unhandledRejection:", reason);
});
process.on("uncaughtException", (err) => {
  console.error("[fatal] uncaughtException:", err);
  process.exit(1);
});

void start();
