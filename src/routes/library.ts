import { Hono } from "hono";
import { z } from "zod";
import { zValidator } from "@hono/zod-validator";
import crypto from "node:crypto";
import type { HonoVariables } from "../types.js";
import { db } from "../db/index.js";
import { watchlistArtists, releases } from "../db/schema.js";
import { eq, and, desc } from "drizzle-orm";
import { searchAllReleases } from "../services/releaseSearch.js";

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

/* ── GET /library/releases ──────────────────── */
library.get("/library/releases", async (c) => {
  const userId = c.var.userId;
  const result = await db.select().from(releases)
    .where(and(eq(releases.userId, userId), eq(releases.dismissed, false)))
    .orderBy(desc(releases.releaseDate))
    .limit(200);
  return c.json({ releases: result });
});

/* ── POST /library/releases/sync ────────────── */
library.post("/library/releases/sync", async (c) => {
  const userId = c.var.userId;

  // Get all artists for this user
  const artists = await db.select().from(watchlistArtists)
    .where(eq(watchlistArtists.userId, userId));

  if (!artists.length) {
    return c.json({ ok: true, total: 0, matched: 0, added: 0 });
  }

  // Respond immediately, process in background
  c.json({ ok: true, total: artists.length, matched: 0, added: 0 });

  // Process each artist
  let addedCount = 0;
  for (const artist of artists) {
    try {
      const results = await searchAllReleases(artist.name);
      for (const r of results) {
        // Check if release already exists for this user+artist+title
        const [existing] = await db.select({ id: releases.id })
          .from(releases)
          .where(and(
            eq(releases.userId, userId),
            eq(releases.artistName, r.artistName),
            eq(releases.title, r.title)
          ))
          .limit(1);

        if (existing) continue;

        await db.insert(releases).values({
          id: crypto.randomUUID(),
          userId,
          artistId: artist.id,
          artistName: r.artistName,
          title: r.title,
          releaseDate: r.releaseDate,
          releaseType: r.releaseType,
          source: r.source,
          coverUrl: r.coverUrl,
          label: r.label,
          genre: r.genre,
          deepLinks: r.deepLinks,
          tracks: r.tracks,
          isNew: true,
        });
        addedCount++;
      }
    } catch (e) {
      console.warn("[sync] error for artist:", artist.name, e);
    }
    // Small delay between artists
    await new Promise(r => setTimeout(r, 200));
  }

  console.log(`[sync] User ${userId}: added ${addedCount} releases from ${artists.length} artists`);
});

export { library as libraryRoutes };
