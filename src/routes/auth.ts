import { Hono } from "hono";
import type { Context } from "hono";
import { z } from "zod";
import { zValidator } from "@hono/zod-validator";
import bcrypt from "bcrypt";
import crypto from "node:crypto";
import type { AuthenticatorTransportFuture, VerifiedAuthenticationResponse } from "@simplewebauthn/server";
import type { HonoVariables } from "../types.js";
import { db } from "../db/index.js";
import { users, sessions, passkeys } from "../db/schema.js";
import { eq, or, and } from "drizzle-orm";
import { getPasskeyRP } from "../utils/webauthn.js";
import { checkRate } from "../utils/rateLimit.js";
import { verifyTotp } from "../utils/twoFactor.js";
import { sendVerificationEmail } from "../utils/email.js";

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
  code: z.string().optional(),
});

const SESSION_DAYS = 30;
const SESSION_MS = SESSION_DAYS * 24 * 60 * 60 * 1000;

async function createSession(userId: string, userAgent: string | null, ip: string | null) {
  const sessionId = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + SESSION_MS);
  await db.insert(sessions).values({ id: sessionId, userId, userAgent, ip, expiresAt });
  return { sessionId, expiresAt };
}

function setSessionCookie(c: Context<{ Variables: HonoVariables }>, sessionId: string, expiresAt: Date) {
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
  const emailVerifyToken = crypto.randomBytes(32).toString("hex");

  await db.insert(users).values({ id, email, username, displayName, passwordHash, emailVerifyToken });

  // Send verification email (non-blocking — don't fail registration if email fails)
  const proto = process.env.NODE_ENV === "production" ? "https" : "http";
  const host = process.env.PUBLIC_HOST || `localhost:${process.env.PORT || 3000}`;
  const verifyUrl = `${proto}://${host}/auth/verify-email?token=${emailVerifyToken}`;
  sendVerificationEmail(email, verifyUrl).catch((e) => {
    console.error("[register] verification email failed:", e);
  });

  const { sessionId, expiresAt } = await createSession(id, c.req.header("User-Agent") || null, null);
  setSessionCookie(c, sessionId, expiresAt);

  return c.json({ user: { id, email, displayName, subscriptionStatus: "free" } }, 201);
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

  // 2FA step-up if enabled
  if (user.twoFactorEnabled) {
    const code = data.code;
    if (!code || !/^\d{6}$/.test(code)) {
      return c.json({ error: "two_factor_required", requiresTwoFactor: true });
    }
    if (!user.twoFactorSecret || !(await verifyTotp(user.twoFactorSecret, code))) {
      return c.json({ error: "invalid_2fa_code" }, 401);
    }
  }

  const { sessionId, expiresAt } = await createSession(user.id, c.req.header("User-Agent") || null, null);
  setSessionCookie(c, sessionId, expiresAt);

  return c.json({ user: { id: user.id, email: user.email, displayName: user.displayName, username: user.username, avatarUrl: user.avatarUrl || null, subscriptionStatus: user.subscriptionStatus || "free" } });
});

/* ── Passkey (WebAuthn) login ───────────────── */
auth.post("/passkey/auth-options", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const emailOrUsername = (body.emailOrUsername || "").toLowerCase().trim();
  const { rpID } = getPasskeyRP(c);
  const { generateAuthenticationOptions } = await import("@simplewebauthn/server");
  const { isoBase64URL } = await import("@simplewebauthn/server/helpers");

  let allowCredentials: { id: string; transports?: AuthenticatorTransportFuture[] }[] | undefined;
  let user: { id: string; email: string; displayName: string; username: string; avatarUrl: string | null; subscriptionStatus: string } | null = null;

  if (emailOrUsername) {
    const [u] = await db.select().from(users).where(or(eq(users.email, emailOrUsername), eq(users.username, emailOrUsername))).limit(1);
    if (u) {
      user = u;
      const rows = await db.select({ credentialId: passkeys.credentialId, transports: passkeys.transports })
        .from(passkeys).where(eq(passkeys.userId, u.id));
      allowCredentials = rows.map((r) => ({
        id: r.credentialId,
        transports: r.transports ? (r.transports.split(",") as AuthenticatorTransportFuture[]) : undefined,
      }));
    }
  }

  const options = await generateAuthenticationOptions({
    rpID,
    allowCredentials,
    userVerification: "preferred",
  });

  // For verify, client will echo the challenge back; no server-side storage needed for login
  return c.json(options);
});

auth.post("/passkey/verify", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const { credential, challenge } = body;
  if (!credential || !challenge) return c.json({ error: "Missing credential or challenge" }, 400);

  const { rpID, origin } = getPasskeyRP(c);
  const { verifyAuthenticationResponse } = await import("@simplewebauthn/server");
  const { isoBase64URL } = await import("@simplewebauthn/server/helpers");

  // Find the passkey by the id in the response (base64url or raw)
  const credId = credential.id || (credential.rawId ? isoBase64URL.fromBuffer(Buffer.from(credential.rawId, 'base64')) : null);
  if (!credId) return c.json({ error: "No credential id" }, 400);

  const [pk] = await db.select().from(passkeys).where(eq(passkeys.credentialId, credId)).limit(1);
  if (!pk) return c.json({ error: "unknown_passkey" }, 401);

  const [userRow] = await db.select().from(users).where(eq(users.id, pk.userId)).limit(1);
  if (!userRow) return c.json({ error: "user_not_found" }, 401);

  let verification: VerifiedAuthenticationResponse;
  try {
    verification = await verifyAuthenticationResponse({
      response: credential,
      expectedChallenge: challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      credential: {
        id: pk.credentialId,
        publicKey: isoBase64URL.toBuffer(pk.publicKey),
        counter: pk.counter || 0,
        transports: pk.transports ? (pk.transports.split(",") as AuthenticatorTransportFuture[]) : undefined,
      },
      requireUserVerification: false,
    });
  } catch (e: unknown) {
    return c.json({ error: e instanceof Error ? e.message : "Verification failed" }, 400);
  }

  if (!verification.verified) {
    return c.json({ error: "Verification failed" }, 401);
  }

  const counter = verification.authenticationInfo.newCounter;
  try {
    await db.update(passkeys)
      .set({ counter, lastUsedAt: new Date() })
      .where(eq(passkeys.id, pk.id));
  } catch (err: unknown) {
    if ((err as { code?: string })?.code !== "42703") throw err;
    await db.update(passkeys).set({ counter }).where(eq(passkeys.id, pk.id));
  }

  // Create real session
  const { sessionId, expiresAt } = await createSession(userRow.id, c.req.header("User-Agent") || null, null);
  setSessionCookie(c, sessionId, expiresAt);

  return c.json({ ok: true, user: { id: userRow.id, email: userRow.email, displayName: userRow.displayName, username: userRow.username, avatarUrl: userRow.avatarUrl || null, subscriptionStatus: userRow.subscriptionStatus || "free" } });
});

/* ── POST /auth/logout ──────────────────────── */
auth.post("/logout", async (c) => {
  const cookie = c.req.header("cookie") || "";
  const match = cookie.match(/bg_session=([^;]+)/);
  if (match) {
    await db.delete(sessions).where(eq(sessions.id, match[1]));
  }
  c.header("Set-Cookie", `bg_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${process.env.NODE_ENV === "production" ? "; Secure" : ""}`);
  return c.json({ ok: true });
});

/* ── GET /auth/verify-email ─────────────────── */
auth.get("/verify-email", async (c) => {
  const token = c.req.query("token") || "";
  if (!token) return c.redirect("/app.html?verify=invalid");

  const [user] = await db.select({ id: users.id })
    .from(users)
    .where(and(eq(users.emailVerifyToken, token), eq(users.emailVerified, false)))
    .limit(1);

  if (!user) return c.redirect("/app.html?verify=invalid");

  await db.update(users)
    .set({ emailVerified: true, emailVerifyToken: null })
    .where(eq(users.id, user.id));

  return c.redirect("/app.html?verify=ok");
});

/* ── POST /auth/resend-verification ─────────── */
auth.post("/resend-verification", async (c) => {
  const ip = c.req.header("x-forwarded-for") || "anon";
  if (!checkRate(`resend-verify:${ip}`, 3, 60_000)) return c.json({ ok: true });

  const cookie = c.req.header("cookie") || "";
  const match = cookie.match(/bg_session=([^;]+)/);
  if (!match) return c.json({ ok: true });

  const [session] = await db.select({ userId: sessions.userId })
    .from(sessions)
    .where(eq(sessions.id, match[1]))
    .limit(1);
  if (!session) return c.json({ ok: true });

  const [user] = await db.select({ id: users.id, email: users.email, emailVerified: users.emailVerified })
    .from(users).where(eq(users.id, session.userId)).limit(1);
  if (!user || user.emailVerified) return c.json({ ok: true });

  const newToken = crypto.randomBytes(32).toString("hex");
  await db.update(users).set({ emailVerifyToken: newToken }).where(eq(users.id, user.id));

  const proto = process.env.NODE_ENV === "production" ? "https" : "http";
  const host = process.env.PUBLIC_HOST || `localhost:${process.env.PORT || 3000}`;
  const verifyUrl = `${proto}://${host}/auth/verify-email?token=${newToken}`;
  sendVerificationEmail(user.email, verifyUrl).catch((e) => {
    console.error("[resend-verify] email failed:", e);
  });

  return c.json({ ok: true });
});

export { auth as authRoutes };
