import { Hono } from "hono";
import { z } from "zod";
import { zValidator } from "@hono/zod-validator";
import crypto from "node:crypto";
import type { HonoVariables } from "../types.js";
import { db } from "../db/index.js";
import { watchlistArtists } from "../db/schema.js";
import { eq, and } from "drizzle-orm";

const library = new Hono<{ Variables: HonoVariables }>();

/* ── POST /library/artists/ingest ─────────────── */
const ingestSchema = z.object({ names: z.string().min(1).max(50000) });

library.post("/library/artists/ingest", zValidator("json", ingestSchema), async (c) => {
  const userId = c.var.userId;
  const { names } = c.req.valid("json");
  const rawNames = names.split(/[\n,]+/).map((s: string) => s.trim()).filter(Boolean);

  let added = 0;
  for (const name of rawNames) {
    const normalized = name.toLowerCase().replace(/[^a-z0-9\s]/g, "").replace(/\s+/g, " ").trim();
    if (!normalized) continue;

    const [existing] = await db.select({ id: watchlistArtists.id })
      .from(watchlistArtists)
      .where(and(eq(watchlistArtists.userId, userId), eq(watchlistArtists.normalizedName, normalized)))
      .limit(1);

    if (existing) continue;

    await db.insert(watchlistArtists).values({
      id: crypto.randomUUID(),
      userId,
      name,
      normalizedName: normalized,
    });
    added++;
  }

  return c.json({ ok: true, added });
});

/* ── GET /library/artists ────────────────────── */
library.get("/library/artists", async (c) => {
  const userId = c.var.userId;
  const result = await db.select().from(watchlistArtists)
    .where(eq(watchlistArtists.userId, userId))
    .orderBy(watchlistArtists.name);
  return c.json({ artists: result });
});

/* ── PATCH /library/artists/:id ──────────────── */
const updateArtistSchema = z.object({
  matchedLinks: z.record(z.string(), z.string()).optional(),
  bandcampUrl: z.string().max(2048).optional(),
  matchedName: z.string().max(256).optional(),
});

library.patch("/library/artists/:id", zValidator("json", updateArtistSchema), async (c) => {
  const userId = c.var.userId;
  const artistId = c.req.param("id");
  const { matchedLinks, bandcampUrl, matchedName } = c.req.valid("json");

  const [artist] = await db.select({ id: watchlistArtists.id, matchedLinks: watchlistArtists.matchedLinks })
    .from(watchlistArtists)
    .where(and(eq(watchlistArtists.id, artistId), eq(watchlistArtists.userId, userId)))
    .limit(1);

  if (!artist) return c.json({ error: "Artist not found" }, 404);

  const update: Record<string, any> = {};
  let links: Record<string, string> = (artist.matchedLinks || {}) as Record<string, string>;
  if (matchedLinks) links = { ...links, ...matchedLinks };
  if (bandcampUrl) links.bandcamp = bandcampUrl;
  update.matchedLinks = links;
  if (matchedName) update.matchedName = matchedName;

  await db.update(watchlistArtists).set(update).where(eq(watchlistArtists.id, artistId));
  return c.json({ ok: true });
});

/* ── DELETE /library/artists ─────────────────── */
const deleteSchema = z.object({ ids: z.array(z.string()).min(1).max(500) });

library.delete("/library/artists", zValidator("json", deleteSchema), async (c) => {
  const userId = c.var.userId;
  const { ids } = c.req.valid("json");
  for (const id of ids) {
    await db.delete(watchlistArtists).where(and(eq(watchlistArtists.id, id), eq(watchlistArtists.userId, userId)));
  }
  return c.json({ ok: true });
});

export { library as libraryRoutes };
