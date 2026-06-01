import "dotenv/config";
import { Hono } from "hono";
import { cors } from "hono/cors";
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

const __dirname = dirname(fileURLToPath(import.meta.url));
const isProduction = process.env.NODE_ENV === "production";

const app = new Hono<{ Variables: HonoVariables }>();

// CORS
app.use("*", cors({ origin: "*", credentials: true }));

// Health
app.get("/health", (c) => c.json({ ok: true }));

// Auth routes (no session required)
app.route("/auth", authRoutes);

// Protected routes
app.use("/me/*", sessionMiddleware);
app.use("/library/*", sessionMiddleware);
app.route("/", libraryRoutes);

// Service status — which integrations are configured server-side
app.get("/status", sessionMiddleware, async (c) => {
  const userId = (c.var as any).userId;
  const disconnected = (globalThis as any)._appleDisconnected as Set<string> | undefined;
  const appleConfigured = !!(disconnected?.has(userId) ? false : (
    process.env.APPLE_TEAM_ID &&
    process.env.APPLE_KEY_ID &&
    (process.env.APPLE_PRIVATE_KEY || process.env.APPLE_PRIVATE_KEY_PATH)
  ));
  const discogsToken = !!process.env.DISCOGS_TOKEN;
  return c.json({ appleMusic: appleConfigured, discogsToken });
});

// Session check
app.get("/me", (c) => {
  const user = (c.var as any).user;
  if (!user) return c.json({ user: null });
  return c.json({
    user: {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      username: user.username,
      isAdmin: user.isAdmin,
    },
  });
});

// Wipe all user data
app.delete("/me/data", sessionMiddleware, async (c) => {
  const userId = (c.var as any).userId;
  const { db } = await import("./db/index.js");
  const { releases, watchlistArtists, libraryLabels } = await import("./db/schema.js");
  const { eq } = await import("drizzle-orm");
  await db.delete(releases).where(eq(releases.userId, userId));
  await db.delete(watchlistArtists).where(eq(watchlistArtists.userId, userId));
  await db.delete(libraryLabels).where(eq(libraryLabels.userId, userId));
  return c.json({ ok: true });
});

// Profile — get current user
app.get("/me/profile", sessionMiddleware, (c) => {
  const user = (c.var as any).user;
  if (!user) return c.json({ error: "Unauthorized" }, 401);
  return c.json({
    id: user.id,
    email: user.email,
    username: user.username,
    displayName: user.displayName,
    avatarUrl: user.avatarUrl || null,
  });
});

// Profile — update
app.patch("/me/profile", sessionMiddleware, async (c) => {
  const userId = (c.var as any).userId;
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
  const userId = (c.var as any).userId;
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
  const userId = (c.var as any).userId;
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

// 2FA — status
app.get("/me/2fa", sessionMiddleware, async (c) => {
  const userId = (c.var as any).userId;
  const user = (c.var as any).user;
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

// 2FA — setup (generate secret)
app.post("/me/2fa/setup", sessionMiddleware, async (c) => {
  const userId = (c.var as any).userId;
  const user = (c.var as any).user;
  if (user.twoFactorEnabled) return c.json({ error: "2FA already enabled" }, 400);
  const crypto = await import("node:crypto");
  const secretBytes = crypto.randomBytes(20);
  const secret = encodeBase32(secretBytes);
  const { db } = await import("./db/index.js");
  const { users } = await import("./db/schema.js");
  const { eq } = await import("drizzle-orm");
  await db.update(users).set({ twoFactorSecret: secret }).where(eq(users.id, userId));
  const uri = "otpauth://totp/BandRaven:" + encodeURIComponent(user.email) + "?secret=" + secret + "&issuer=BandRaven";
  return c.json({ ok: true, secret: secret, uri: uri });
});

async function verifyTotp(secret: string, token: string): Promise<boolean> {
  const crypto = await import("node:crypto");
  const now = Math.floor(Date.now() / 30000);
  for (let i = -1; i <= 1; i++) {
    const counter = now + i;
    const buf = Buffer.alloc(8);
    buf.writeBigInt64BE(BigInt(counter));
    const hmac = crypto.createHmac("sha1", Buffer.from(secret, "utf-8")).update(buf).digest();
    const offset = hmac[hmac.length - 1] & 0x0f;
    const code = ((hmac[offset] & 0x7f) << 24 | hmac[offset + 1] << 16 | hmac[offset + 2] << 8 | hmac[offset + 3]) % 1_000_000;
    if (String(code).padStart(6, "0") === token) return true;
  }
  return false;
}

// 2FA — verify and enable
app.post("/me/2fa/verify", sessionMiddleware, async (c) => {
  const userId = (c.var as any).userId;
  const user = (c.var as any).user;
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
  const userId = (c.var as any).userId;
  const { db } = await import("./db/index.js");
  const { users } = await import("./db/schema.js");
  const { eq } = await import("drizzle-orm");
  await db.update(users).set({ twoFactorEnabled: false, twoFactorSecret: null, twoFactorVerifiedAt: null }).where(eq(users.id, userId));
  return c.json({ ok: true, enabled: false });
});

// Sessions — list
app.get("/me/sessions", sessionMiddleware, async (c) => {
  const userId = (c.var as any).userId;
  const { db } = await import("./db/index.js");
  const { sessions } = await import("./db/schema.js");
  const { eq, desc } = await import("drizzle-orm");
  const rows = await db.select().from(sessions).where(eq(sessions.userId, userId)).orderBy(desc(sessions.createdAt));
  const currentId = (c.var as any).sessionId;
  return c.json({ sessions: rows.map(function(s: any) { return { id: s.id, ip: s.ip, userAgent: s.userAgent, createdAt: s.createdAt, current: s.id === currentId }; }) });
});

// Sessions — revoke
app.delete("/me/sessions/:id", sessionMiddleware, async (c) => {
  const userId = (c.var as any).userId;
  const sessionId = c.req.param("id");
  const { db } = await import("./db/index.js");
  const { sessions } = await import("./db/schema.js");
  const { eq, and } = await import("drizzle-orm");
  await db.delete(sessions).where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId)));
  return c.json({ ok: true });
});

// Apple Music — disconnect (per-session in-memory flag)
app.post("/me/apple/disconnect", sessionMiddleware, async (c) => {
  const userId = (c.var as any).userId;
  (globalThis as any)._appleDisconnected = (globalThis as any)._appleDisconnected || new Set<string>();
  ((globalThis as any)._appleDisconnected as Set<string>).add(userId);
  return c.json({ ok: true });
});

// Serve frontend SPA.
// Both src/ (tsx dev) and dist/ (compiled prod) sit one level under the project
// root, where BandRaven.html and br/ live — so the path is the same in both modes.
// (The old dev path resolve(__dirname,"..","..") pointed above the project root,
//  which 404'd every static asset under `npm run dev`.)
const publicDir = resolve(__dirname, "..");
app.use("/br/*", serveStatic({ root: publicDir }));
app.get("/app", (c) => c.redirect("/app.html"));
app.get("/app.html", (c) => {
  const path = resolve(publicDir, "BandRaven.html");
  const html = readFileSync(path, "utf-8");
  return c.html(html);
});
app.get("/", (c) => c.redirect("/app.html"));

// Error handling
app.onError((err, c) => {
  console.error(err);
  return c.json({ error: "Internal server error" }, 500);
});

// Start
const PORT = parseInt(process.env.PORT || "3000");

async function start() {
  await migrate();
  serve({ fetch: app.fetch, port: PORT });
  console.log(`BandRaven API listening on port ${PORT}`);
}

start();
