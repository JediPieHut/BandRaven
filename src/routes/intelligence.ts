import { Hono } from "hono";
import { sessionMiddleware } from "../middleware/session.js";
import { MUSICBRAINZ_ID, MusicBrainzError, musicBrainzIntelligence } from "../services/musicbrainz.js";
import type { HonoVariables } from "../types.js";
import { checkRate } from "../utils/rateLimit.js";
import { expandFollowProfiles, HISTORY_MAX_PAGE } from "../services/entityHistory.js";

export function createIntelligenceRoutes(service: typeof musicBrainzIntelligence = musicBrainzIntelligence) {
  const routes = new Hono<{ Variables: HonoVariables }>();
  routes.onError((error, c) => {
    if (error instanceof MusicBrainzError) return error.status === 404
      ? c.json({ error: "MusicBrainz entry not found." }, 404)
      : c.json({ error: "MusicBrainz is unavailable. Try again later." }, 503);
    return c.json({ error: "Could not load discovery data." }, 500);
  });
  routes.get("/search", sessionMiddleware, async c => {
    const raw = c.req.query("q") ?? "";
    const q = raw.trim();
    if (q.length < 2 || raw.length > 120 || /\p{Cc}/u.test(raw)) return c.json({ error: "Enter 2 to 120 characters." }, 400);
    if (!checkRate(`intelligence:search:${c.var.userId}`, 15, 60_000)) {
      c.header("Retry-After", "60");
      return c.json({ error: "Too many searches. Try again in a minute." }, 429);
    }
    const data = await service.search(q);
    return c.json(c.req.query("profiles") === "1" && !data.partial
      ? { ...data, results: await expandFollowProfiles(q, data.results, service) } : data);
  });
  routes.get("/history", sessionMiddleware, async c => {
    const kind = c.req.query("kind");
    const mbid = c.req.query("mbid");
    if ((kind !== "artist" && kind !== "label") || !mbid || !MUSICBRAINZ_ID.test(mbid)) {
      return c.json({ error: "Enter an artist or label MusicBrainz ID." }, 400);
    }
    const range = c.req.query("range") ?? "year";
    const page = c.req.query("page") ?? "1";
    if ((range !== "year" && range !== "all") || !/^[1-9]\d?$/.test(page) || Number(page) > HISTORY_MAX_PAGE || (range === "year" && page !== "1")) {
      return c.json({ error: "Invalid release history page." }, 400);
    }
    if (!checkRate(`intelligence:history:${c.var.userId}`, 8, 60_000)) {
      c.header("Retry-After", "60");
      return c.json({ error: "Too many history requests. Try again in a minute." }, 429);
    }
    return c.json(await service.history(kind, mbid.toLowerCase(), range === "all" ? { all: true, page: Number(page) } : undefined));
  });
  return routes;
}

export const intelligenceRoutes = createIntelligenceRoutes();
