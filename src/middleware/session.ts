import { createMiddleware } from "hono/factory";
import type { HonoVariables } from "../types.js";
import { db } from "../db/index.js";
import { sessions, users } from "../db/schema.js";
import { eq, and, gt } from "drizzle-orm";

export const sessionMiddleware = createMiddleware<{ Variables: HonoVariables }>(async (c, next) => {
  const cookie = c.req.header("cookie") || "";
  const match = cookie.match(/bg_session=([^;]+)/);
  if (!match) return c.json({ error: "Unauthorized" }, 401);

  const sessionId = match[1];
  const [session] = await db
    .select({ userId: sessions.userId })
    .from(sessions)
    .where(and(eq(sessions.id, sessionId), gt(sessions.expiresAt, new Date())))
    .limit(1);

  if (!session) return c.json({ error: "Session expired" }, 401);

  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.id, session.userId))
    .limit(1);

  if (!user) return c.json({ error: "User not found" }, 401);

  c.set("user", user);
  c.set("userId", user.id);
  c.set("sessionId", sessionId);
  await next();
});
