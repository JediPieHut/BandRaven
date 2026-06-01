import { Hono } from "hono";
import { z } from "zod";
import { zValidator } from "@hono/zod-validator";
import bcrypt from "bcrypt";
import crypto from "node:crypto";
import type { HonoVariables } from "../types.js";
import { db } from "../db/index.js";
import { users, sessions } from "../db/schema.js";
import { eq, or } from "drizzle-orm";
import { checkRate } from "../utils/rateLimit.js";

const auth = new Hono<{ Variables: HonoVariables }>();

// Schemas (must be before usage)
const registerSchema = z.object({
  email: z.string().email(),
  username: z.string().min(3).max(32).regex(/^[a-zA-Z0-9_-]+$/),
  password: z.string().min(8),
  displayName: z.string().min(1).max(64).optional(),
  inviteCode: z.string().optional(),
});

const loginSchema = z.object({
  emailOrUsername: z.string().min(1),
  password: z.string().min(1),
});

const SESSION_DAYS = 30;
const SESSION_MS = SESSION_DAYS * 24 * 60 * 60 * 1000;

async function createSession(userId: string, userAgent: string | null, ip: string | null) {
  const sessionId = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + SESSION_MS);
  await db.insert(sessions).values({ id: sessionId, userId, userAgent, ip, expiresAt });
  return { sessionId, expiresAt };
}

function setSessionCookie(c: any, sessionId: string, expiresAt: Date) {
  c.header("Set-Cookie", `bg_session=${sessionId}; HttpOnly; Path=/; SameSite=Lax; Expires=${expiresAt.toUTCString()}${process.env.NODE_ENV === "production" ? "; Secure" : ""}`);
}

/* ── POST /auth/register ─────────────────────── */
auth.post("/register", zValidator("json", registerSchema), async (c) => {
  const ip = c.req.header("x-forwarded-for") || "anon";
  if (!checkRate(`reg:${ip}`, 5, 60_000)) return c.json({ error: "Too many requests" }, 429);
  const data = c.req.valid("json");
  const email = data.email.toLowerCase().trim();
  const username = data.username.toLowerCase().trim();
  const password = data.password;
  const displayName = data.displayName || username;
  const inviteCode = data.inviteCode;

  // Invite code check
  const rawCodes = process.env.INVITE_CODES || process.env.INVITE_CODE || "";
  if (rawCodes.trim()) {
    const validCodes = new Set(rawCodes.split(",").map((c: string) => c.trim()).filter(Boolean));
    if (!validCodes.has(inviteCode || "")) {
      return c.json({ error: "invalid_invite_code" }, 403);
    }
  }

  // Check duplicates
  const [existing] = await db.select({ id: users.id, email: users.email }).from(users)
    .where(or(eq(users.email, email), eq(users.username, username))).limit(1);
  if (existing) {
    return c.json({ error: existing.email === email ? "email_taken" : "username_taken" }, 409);
  }

  const id = crypto.randomUUID();
  const passwordHash = await bcrypt.hash(password, 12);

  await db.insert(users).values({ id, email, username, displayName, passwordHash });

  const { sessionId, expiresAt } = await createSession(id, c.req.header("User-Agent") || null, null);
  setSessionCookie(c, sessionId, expiresAt);

  return c.json({ user: { id, email, displayName } }, 201);
});

/* ── POST /auth/login ───────────────────────── */
auth.post("/login", zValidator("json", loginSchema), async (c) => {
  const ip = c.req.header("x-forwarded-for") || "anon";
  if (!checkRate(`login:${ip}`, 10, 60_000)) return c.json({ error: "Too many requests" }, 429);
  const data = c.req.valid("json");
  const emailOrUsername = data.emailOrUsername.toLowerCase().trim();
  const password = data.password;

  const [user] = await db.select().from(users)
    .where(or(eq(users.email, emailOrUsername), eq(users.username, emailOrUsername)))
    .limit(1);

  if (!user) return c.json({ error: "invalid_credentials" }, 401);

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) return c.json({ error: "invalid_credentials" }, 401);

  const { sessionId, expiresAt } = await createSession(user.id, c.req.header("User-Agent") || null, null);
  setSessionCookie(c, sessionId, expiresAt);

  return c.json({ user: { id: user.id, email: user.email, displayName: user.displayName, username: user.username, avatarUrl: user.avatarUrl || null } });
});

/* ── POST /auth/logout ──────────────────────── */
auth.post("/logout", async (c) => {
  const cookie = c.req.header("cookie") || "";
  const match = cookie.match(/bg_session=([^;]+)/);
  if (match) {
    await db.delete(sessions).where(eq(sessions.id, match[1]));
  }
  return c.json({ ok: true });
});

export { auth as authRoutes };
