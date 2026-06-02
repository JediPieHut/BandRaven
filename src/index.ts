import "dotenv/config";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { z } from "zod";
import { zValidator } from "@hono/zod-validator";
import { serveStatic } from "@hono/node-server/serve-static";
import { serve } from "@hono/node-server";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import type { HonoVariables } from "./types.js";
import { migrate } from "./db/migrate.js";
import { authRoutes } from "./routes/auth.js";
import { libraryRoutes } from "./routes/library.js";
import { sessionMiddleware } from "./middleware/session.js";
import { checkRate } from "./utils/rateLimit.js";
import { sendPasswordReset, sendWeeklyDigest } from "./utils/email.js";
import { stripe, PRICE_ID, WEBHOOK_SECRET, getOrCreateCustomer } from "./utils/stripe.js";
import { sql } from "drizzle-orm";

const __dirname = dirname(fileURLToPath(import.meta.url));

const app = new Hono<{ Variables: HonoVariables }>();
const ADMIN_EMAIL = "brookewhatnall@icloud.com";

// ── CORS ─────────────────────────────────────────────────────
// Reflect request origin so credentialed requests work.
// In production, lock down via ALLOWED_ORIGINS env var.
app.use("*", cors({
  origin: (origin) => {
    if (!origin) return "";
    const allowed = (process.env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean);
    if (allowed.includes(origin)) return origin;
    if (process.env.NODE_ENV !== "production" && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return origin;
    return allowed[0] || origin;
  },
  credentials: true,
}));

// Health
app.get("/health", (c) => c.json({ ok: true }));

// Auth routes (no session required — rate limiting applied inside auth.ts)
app.route("/auth", authRoutes);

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
  const tokenData = await tokenRes.json() as any;
  const musicUserToken = tokenData["music-user-token"] as string | undefined;
  if (!musicUserToken) {
    return c.text("No music-user-token in response", 500);
  }
  const expiresIn = (tokenData.expires_in as number) || 3600;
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
app.route("/", libraryRoutes);

function requireAdmin(c: any): boolean {
  const user = c.var.user as any;
  return String(user?.email || "").toLowerCase() === ADMIN_EMAIL;
}

function csvCell(v: unknown): string {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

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
      u.id, u.email, u.username, u.display_name, u.subscription_status,
      u.is_admin, u.apple_user_token IS NOT NULL AND COALESCE(u.apple_disconnected, false) = false AS apple_connected,
      u.created_at,
      COUNT(DISTINCT s.id)::int AS sessions,
      COUNT(DISTINCT a.id)::int AS artists,
      COUNT(DISTINCT l.id)::int AS labels,
      COUNT(DISTINCT r.id)::int AS releases
    FROM users u
    LEFT JOIN sessions s ON s.user_id = u.id AND s.expires_at > NOW()
    LEFT JOIN watchlist_artists a ON a.user_id = u.id
    LEFT JOIN library_labels l ON l.user_id = u.id
    LEFT JOIN releases r ON r.user_id = u.id AND COALESCE(r.dismissed, false) = false
    GROUP BY u.id
    ORDER BY u.created_at DESC
    LIMIT 8
  `);

  return c.json({
    totals: (totalsRes as any).rows?.[0] || {},
    plans: (plansRes as any).rows || [],
    signups: (signupsRes as any).rows || [],
    recentUsers: (recentRes as any).rows || [],
  });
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
      u.id, u.email, u.username, u.display_name, u.subscription_status,
      u.applied_discount_code, u.is_admin, u.two_factor_enabled,
      u.apple_user_token IS NOT NULL AND COALESCE(u.apple_disconnected, false) = false AS apple_connected,
      u.created_at,
      COUNT(DISTINCT s.id)::int AS active_sessions,
      COUNT(DISTINCT a.id)::int AS artists,
      COUNT(DISTINCT l.id)::int AS labels,
      COUNT(DISTINCT r.id)::int AS releases
    FROM users u
    LEFT JOIN sessions s ON s.user_id = u.id AND s.expires_at > NOW()
    LEFT JOIN watchlist_artists a ON a.user_id = u.id
    LEFT JOIN library_labels l ON l.user_id = u.id
    LEFT JOIN releases r ON r.user_id = u.id AND COALESCE(r.dismissed, false) = false
    WHERE ${q ? sql`LOWER(u.email || ' ' || u.username || ' ' || u.display_name) LIKE ${"%" + q + "%"}` : sql`TRUE`}
    GROUP BY u.id
    ORDER BY u.created_at DESC
    LIMIT ${limit}
  `);
  const rows = ((res as any).rows || []) as any[];

  if (format === "csv") {
    const cols = ["id", "email", "username", "display_name", "subscription_status", "applied_discount_code", "is_admin", "two_factor_enabled", "apple_connected", "active_sessions", "artists", "labels", "releases", "created_at"];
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
      u.id, u.email, u.username, u.display_name, u.subscription_status,
      u.applied_discount_code, u.is_admin, u.two_factor_enabled,
      u.apple_user_token IS NOT NULL AND COALESCE(u.apple_disconnected, false) = false AS apple_connected,
      u.apple_user_token_expires, u.stripe_customer_id, u.stripe_subscription_id,
      u.created_at,
      COUNT(DISTINCT a.id)::int AS artists,
      COUNT(DISTINCT l.id)::int AS labels,
      COUNT(DISTINCT r.id)::int AS releases
    FROM users u
    LEFT JOIN watchlist_artists a ON a.user_id = u.id
    LEFT JOIN library_labels l ON l.user_id = u.id
    LEFT JOIN releases r ON r.user_id = u.id AND COALESCE(r.dismissed, false) = false
    WHERE u.id = ${userId}
    GROUP BY u.id
    LIMIT 1
  `);
  const user = (detailRes as any).rows?.[0];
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
    sessions: (sessionsRes as any).rows || [],
    recentReleases: (recentReleasesRes as any).rows || [],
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
  const update: Record<string, any> = {};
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
  if (String((c.var.user as any).id) === userId) return c.json({ error: "Refusing to wipe your own library from admin" }, 400);
  const { db } = await import("./db/index.js");
  const { releases, watchlistArtists, libraryLabels } = await import("./db/schema.js");
  const { eq } = await import("drizzle-orm");
  await db.delete(releases).where(eq(releases.userId, userId));
  await db.delete(watchlistArtists).where(eq(watchlistArtists.userId, userId));
  await db.delete(libraryLabels).where(eq(libraryLabels.userId, userId));
  return c.json({ ok: true });
});

// Service status
app.get("/status", sessionMiddleware, async (c) => {
  const user = c.var.user as any;
  const appleConfigured = !!(user.appleDisconnected ? false : (
    process.env.APPLE_TEAM_ID &&
    process.env.APPLE_KEY_ID &&
    (process.env.APPLE_PRIVATE_KEY || process.env.APPLE_PRIVATE_KEY_PATH)
  ));
  const appleUserTokenEnc = user.appleUserToken as string | undefined;
  const appleUserTokenExpires = user.appleUserTokenExpires as string | undefined;
  const tokenValid = !!(appleUserTokenEnc && appleUserTokenExpires && new Date(appleUserTokenExpires) > new Date());
  // Only report connected if user hasn't disconnected AND token exists and is valid
  const appleConnected = !user.appleDisconnected && tokenValid;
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

  return c.json({
    user: {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      username: user.username,
      isAdmin: user.isAdmin,
      avatarUrl: user.avatarUrl || null,
    },
  });
});

// Delete account
app.delete("/me", sessionMiddleware, async (c) => {
  const userId = c.var.userId;
  const { db } = await import("./db/index.js");
  const { users } = await import("./db/schema.js");
  const { eq } = await import("drizzle-orm");
  await db.delete(users).where(eq(users.id, userId));
  return c.json({ ok: true });
});

// Wipe library data (keep account)
app.delete("/me/data", sessionMiddleware, async (c) => {
  const userId = c.var.userId;
  const { db } = await import("./db/index.js");
  const { releases, watchlistArtists, libraryLabels } = await import("./db/schema.js");
  const { eq } = await import("drizzle-orm");
  await db.delete(releases).where(eq(releases.userId, userId));
  await db.delete(watchlistArtists).where(eq(watchlistArtists.userId, userId));
  await db.delete(libraryLabels).where(eq(libraryLabels.userId, userId));
  return c.json({ ok: true });
});

// Profile — get
app.get("/me/profile", sessionMiddleware, (c) => {
  const user = c.var.user as any;
  return c.json({
    id: user.id,
    email: user.email,
    username: user.username,
    displayName: user.displayName,
    avatarUrl: user.avatarUrl || null,
    subscriptionStatus: user.subscriptionStatus || "free",
    appliedDiscountCode: user.appliedDiscountCode || null,
    preferences: user.preferences || {},
  });
});

// Profile — update
app.patch("/me/profile", sessionMiddleware, async (c) => {
  const userId = c.var.userId;
  const body = await c.req.json().catch(() => ({}));
  const { db } = await import("./db/index.js");
  const { users } = await import("./db/schema.js");
  const { eq } = await import("drizzle-orm");
  const upd: Record<string, any> = {};
  if (body.username) upd.username = body.username;
  if (body.displayName) upd.displayName = body.displayName;
  if (body.email) upd.email = body.email;
  if (Object.keys(upd).length === 0) return c.json({ error: "No fields to update" }, 400);
  await db.update(users).set(upd).where(eq(users.id, userId));
  return c.json({ ok: true });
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
  const user = c.var.user as any;
  return c.json(user.preferences || {});
});
app.patch("/me/preferences", sessionMiddleware, async (c) => {
  const userId = c.var.userId;
  const user = c.var.user as any;
  const body = await c.req.json().catch(() => ({}));
  const { db } = await import("./db/index.js");
  const { users } = await import("./db/schema.js");
  const { eq } = await import("drizzle-orm");
  const merged = { ...(user.preferences || {}), ...body };
  await db.update(users).set({ preferences: merged }).where(eq(users.id, userId));
  return c.json({ ok: true, preferences: merged });
});

// 2FA — status
app.get("/me/2fa", sessionMiddleware, (c) => {
  const user = c.var.user as any;
  return c.json({
    enabled: !!(user.twoFactorEnabled),
    setupSecret: user.twoFactorEnabled ? null : (user.twoFactorSecret || null),
    verifiedAt: user.twoFactorVerifiedAt || null,
  });
});

function encodeBase32(bytes: Buffer): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0, value = 0, output = "";
  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      output += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += alphabet[(value << (5 - bits)) & 31];
  return output;
}

function decodeBase32(secret: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0, value = 0;
  const bytes: number[] = [];
  for (const ch of secret.toUpperCase().replace(/=+$/g, "")) {
    const idx = alphabet.indexOf(ch);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

// 2FA — setup
app.post("/me/2fa/setup", sessionMiddleware, async (c) => {
  const userId = c.var.userId;
  const user = c.var.user as any;
  if (user.twoFactorEnabled) return c.json({ error: "2FA already enabled" }, 400);
  const crypto = await import("node:crypto");
  const secret = encodeBase32(crypto.randomBytes(20));
  const { db } = await import("./db/index.js");
  const { users } = await import("./db/schema.js");
  const { eq } = await import("drizzle-orm");
  await db.update(users).set({ twoFactorSecret: secret }).where(eq(users.id, userId));
  const uri = `otpauth://totp/BandRaven:${encodeURIComponent(user.email)}?secret=${secret}&issuer=BandRaven`;
  return c.json({ ok: true, secret, uri });
});

async function verifyTotp(secret: string, token: string): Promise<boolean> {
  const crypto = await import("node:crypto");
  const now = Math.floor(Date.now() / 30000);
  const key = decodeBase32(secret);
  for (let i = -1; i <= 1; i++) {
    const buf = Buffer.alloc(8);
    buf.writeBigInt64BE(BigInt(now + i));
    const hmac = crypto.createHmac("sha1", key).update(buf).digest();
    const offset = hmac[hmac.length - 1] & 0x0f;
    const code = ((hmac[offset] & 0x7f) << 24 | hmac[offset + 1] << 16 | hmac[offset + 2] << 8 | hmac[offset + 3]) % 1_000_000;
    if (String(code).padStart(6, "0") === token) return true;
  }
  return false;
}

// 2FA — verify and enable
app.post("/me/2fa/verify", sessionMiddleware, async (c) => {
  const userId = c.var.userId;
  const user = c.var.user as any;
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

// Sessions — list
app.get("/me/sessions", sessionMiddleware, async (c) => {
  const userId = c.var.userId;
  const { db } = await import("./db/index.js");
  const { sessions } = await import("./db/schema.js");
  const { eq, desc } = await import("drizzle-orm");
  const rows = await db.select().from(sessions).where(eq(sessions.userId, userId)).orderBy(desc(sessions.createdAt));
  const currentId = c.var.sessionId;
  return c.json({ sessions: rows.map((s: any) => ({ id: s.id, ip: s.ip, userAgent: s.userAgent, createdAt: s.createdAt, current: s.id === currentId })) });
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

// Billing — get status
app.get("/me/billing", sessionMiddleware, (c) => {
  const user = c.var.user as any;
  return c.json({
    status: user.subscriptionStatus || "free",
    appliedCode: user.appliedDiscountCode || null,
  });
});

// Billing — redeem discount code
app.post("/me/billing/redeem", sessionMiddleware, async (c) => {
  const userId = c.var.userId;
  const user = c.var.user as any;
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

// POST /me/billing/checkout — create a Stripe Checkout session
app.post("/me/billing/checkout", sessionMiddleware, async (c) => {
  if (!stripe || !PRICE_ID) return c.json({ error: "Payments not configured" }, 503);
  const user = c.var.user as any;
  const userId = c.var.userId;
  const { db } = await import("./db/index.js");
  const { users } = await import("./db/schema.js");
  const { eq } = await import("drizzle-orm");

  const customerId = await getOrCreateCustomer(userId, user.email, user.stripeCustomerId);
  if (!user.stripeCustomerId) {
    await db.update(users).set({ stripeCustomerId: customerId }).where(eq(users.id, userId));
  }

  const proto = process.env.NODE_ENV === "production" ? "https" : "http";
  const host = process.env.PUBLIC_HOST || `localhost:${process.env.PORT || 3000}`;
  const baseUrl = `${proto}://${host}`;

  const session = await stripe.checkout.sessions.create({
    customer: customerId,
    mode: "subscription",
    line_items: [{ price: PRICE_ID, quantity: 1 }],
    success_url: `${baseUrl}/?subscribed=true`,
    cancel_url: `${baseUrl}/?subscribed=cancelled`,
    allow_promotion_codes: true,
    metadata: { userId },
  });

  return c.json({ url: session.url });
});

// POST /me/billing/portal — Stripe Customer Portal (manage / cancel)
app.post("/me/billing/portal", sessionMiddleware, async (c) => {
  if (!stripe) return c.json({ error: "Payments not configured" }, 503);
  const user = c.var.user as any;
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
  } catch (e: any) {
    console.error("[stripe] webhook signature failed:", e.message);
    return c.json({ error: "Invalid signature" }, 400);
  }

  const { db } = await import("./db/index.js");
  const { users } = await import("./db/schema.js");
  const { eq } = await import("drizzle-orm");

  const obj = event.data.object as any;
  const customerId = obj.customer as string | undefined;

  async function userByCustomer(cid: string) {
    const [row] = await db.select({ id: users.id }).from(users).where(eq(users.stripeCustomerId, cid)).limit(1);
    return row;
  }

  switch (event.type) {
    case "checkout.session.completed": {
      const userId = obj.metadata?.userId;
      const subId = obj.subscription as string | undefined;
      if (userId) {
        await db.update(users)
          .set({ subscriptionStatus: "pro", stripeSubscriptionId: subId || null })
          .where(eq(users.id, userId));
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
          console.log(`[stripe] subscription.deleted → user ${row.id} → free`);
        }
      }
      break;
    }
    case "customer.subscription.updated": {
      if (customerId) {
        const row = await userByCustomer(customerId);
        if (row) {
          const status = obj.status === "active" ? "pro" : "free";
          await db.update(users).set({ subscriptionStatus: status }).where(eq(users.id, row.id));
          console.log(`[stripe] subscription.updated → user ${row.id} → ${status}`);
        }
      }
      break;
    }
    case "invoice.payment_failed": {
      if (customerId) {
        const row = await userByCustomer(customerId);
        if (row) console.warn(`[stripe] payment failed for user ${row.id}`);
      }
      break;
    }
  }

  return c.json({ received: true });
});

// Weekly digest — send to all users who have email + weekly prefs enabled.
// Trigger with: POST /admin/digest  (requires ADMIN_SECRET header)
app.post("/admin/digest", async (c) => {
  const secret = process.env.ADMIN_SECRET;
  if (!secret || c.req.header("x-admin-secret") !== secret) {
    return c.json({ error: "Forbidden" }, 403);
  }
  const { db } = await import("./db/index.js");
  const { users, releases } = await import("./db/schema.js");
  const { eq, and, gte, desc } = await import("drizzle-orm");

  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - 7);
  const cutoffStr = cutoff.toISOString().slice(0, 10);

  const allUsers = await db.select().from(users);
  let sent = 0, skipped = 0;

  for (const u of allUsers) {
    const prefs = (u.preferences as Record<string, any>) || {};
    if (!prefs.email || !prefs.weekly) { skipped++; continue; }
    try {
      const newReleases = await db.select().from(releases)
        .where(and(eq(releases.userId, u.id), eq(releases.dismissed, false), gte(releases.releaseDate, cutoffStr)))
        .orderBy(desc(releases.releaseDate))
        .limit(20);
      if (!newReleases.length) { skipped++; continue; }
      await sendWeeklyDigest(u.email, u.displayName, newReleases.map(r => ({
        artistName: r.artistName, title: r.title,
        releaseDate: r.releaseDate || "", releaseType: r.releaseType || "Album",
        deepLinks: (r.deepLinks as Record<string, string>) || {},
      })));
      sent++;
    } catch (e) {
      console.error(`[digest] failed for ${u.email}:`, e);
    }
    await new Promise(r => setTimeout(r, 200));
  }

  console.log(`[digest] sent=${sent} skipped=${skipped}`);
  return c.json({ ok: true, sent, skipped });
});

// Serve frontend SPA
const publicDir = resolve(__dirname, "..");
app.use("/br/*", serveStatic({ root: publicDir }));
app.get("/app", (c) => c.redirect("/app.html"));
app.get("/app.html", (c) => {
  const path = resolve(publicDir, "BandRaven.html");
  const html = readFileSync(path, "utf-8");
  return c.html(html);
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

const PORT = parseInt(process.env.PORT || "3000");

async function start() {
  await migrate();
  serve({ fetch: app.fetch, port: PORT });
  console.log(`BandRaven API listening on port ${PORT}`);
}

start();
