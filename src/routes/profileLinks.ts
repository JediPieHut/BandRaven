import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { sessionMiddleware } from "../middleware/session.js";
import type { HonoVariables } from "../types.js";
import { rec } from "../utils/apiRecord.js";
import { ProfileLinkError, resolveProfileLink } from "../utils/profileLinks.js";
import { checkRate } from "../utils/rateLimit.js";

export const profileLinkRoutes = new Hono<{ Variables: HonoVariables }>();

profileLinkRoutes.onError((_error, c) => c.json({ error: "Could not resolve this link. Try again later." }, 500));

profileLinkRoutes.post(
  "/library/resolve-link",
  sessionMiddleware,
  bodyLimit({ maxSize: 8192, onError: (c) => c.json({ error: "The request is too large." }, 413) }),
  async (c) => {
    if (!checkRate(`profile-link:${c.get("userId")}`, 30, 60_000)) {
      return c.json({ error: "Too many link lookups. Try again in a minute." }, 429);
    }
    if (!/^application\/json(?:\s*;|$)/i.test(c.req.header("Content-Type") ?? "")) {
      return c.json({ error: "Send the link as JSON." }, 415);
    }
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "The request contains invalid JSON." }, 400);
    }
    const { url } = rec(body);
    if (typeof url !== "string") return c.json({ error: "Enter a Discogs or Bandcamp link." }, 400);
    try {
      return c.json({ candidates: await resolveProfileLink(url) });
    } catch (error) {
      if (error instanceof ProfileLinkError) return c.json({ error: error.message }, error.status);
      throw error;
    }
  },
);
