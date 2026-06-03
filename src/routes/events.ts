import { Hono } from "hono";
import { z } from "zod";
import { zValidator } from "@hono/zod-validator";
import crypto from "node:crypto";
import { and, asc, desc, eq, gte, inArray, isNull, lte, or } from "drizzle-orm";
import type { HonoVariables } from "../types.js";
import { db } from "../db/index.js";
import {
  eventAreas,
  eventArtistMatches,
  eventLineupArtists,
  eventSourcePayloads,
  eventSourceRuns,
  events,
  eventVenues,
  userEventActions,
  userEventPreferences,
  watchlistArtists,
} from "../db/schema.js";
import { createEventSourceAdapter, type EventAreaSeed, type SourceEvent } from "../services/eventSources.js";
import { normalizeEventArtistName, refreshUserEventMatches, splitLineupArtistString } from "../services/eventMatching.js";

export const eventsRoutes = new Hono<{ Variables: HonoVariables }>();

const OWNER_EMAIL = "brookewhatnall@icloud.com";

function isOwner(c: { var: HonoVariables }) {
  return String(c.var.user?.email || "").toLowerCase() === OWNER_EMAIL;
}

function normalizeAreaName(s: string): string {
  return normalizeEventArtistName(s).replace(/&/g, "and");
}

function clampDays(raw: unknown): number {
  const n = parseInt(String(raw ?? ""), 10);
  if (!Number.isFinite(n) || n < 1) return 180;
  return Math.min(365, n);
}

function parseEnvAreas(): EventAreaSeed[] {
  const raw = process.env.EVENT_AREA_URLS || process.env.RA_EVENT_AREAS || "";
  return raw.split(",").map(part => {
    const bits = part.split("|").map(s => s.trim()).filter(Boolean);
    if (!bits.length) return null;
    if (bits.length === 1) return { name: bits[0], sourceUrl: bits[0].startsWith("http") ? bits[0] : undefined, sourceAreaId: bits[0].startsWith("http") ? undefined : bits[0] };
    return { name: bits[0], sourceUrl: bits[1], country: bits[2], region: bits[3] };
  }).filter(Boolean) as EventAreaSeed[];
}

async function upsertArea(area: EventAreaSeed) {
  const normalizedName = normalizeAreaName(area.name);
  const [row] = await db.insert(eventAreas).values({
    id: crypto.randomUUID(),
    name: area.name,
    normalizedName,
    country: area.country || null,
    region: area.region || null,
    source: "resident_advisor",
    sourceAreaId: area.sourceAreaId || null,
    sourceUrl: area.sourceUrl || null,
    updatedAt: new Date(),
  }).onConflictDoUpdate({
    target: eventAreas.normalizedName,
    set: {
      name: area.name,
      country: area.country || null,
      region: area.region || null,
      source: "resident_advisor",
      sourceAreaId: area.sourceAreaId || null,
      sourceUrl: area.sourceUrl || null,
      updatedAt: new Date(),
    },
  }).returning();
  return row;
}

async function upsertVenue(event: SourceEvent, areaId: string) {
  if (!event.venue?.name) return null;
  const normalizedName = normalizeEventArtistName(event.venue.name);
  const [row] = await db.insert(eventVenues).values({
    id: crypto.randomUUID(),
    name: event.venue.name,
    normalizedName,
    areaId,
    address: event.venue.address || null,
    source: event.source,
    sourceVenueId: event.venue.sourceVenueId || null,
    sourceUrl: event.venue.sourceUrl || null,
    updatedAt: new Date(),
  }).onConflictDoUpdate({
    target: [eventVenues.areaId, eventVenues.normalizedName],
    set: {
      name: event.venue.name,
      address: event.venue.address || null,
      source: event.source,
      sourceVenueId: event.venue.sourceVenueId || null,
      sourceUrl: event.venue.sourceUrl || null,
      updatedAt: new Date(),
    },
  }).returning();
  return row;
}

async function upsertSourceEvent(event: SourceEvent, runId: string) {
  const area = await upsertArea(event.area);
  const venue = await upsertVenue(event, area.id);
  const [eventRow] = await db.insert(events).values({
    id: crypto.randomUUID(),
    title: event.title,
    normalizedTitle: normalizeEventArtistName(event.title),
    areaId: area.id,
    venueId: venue?.id || null,
    startsAt: event.startsAt,
    endsAt: event.endsAt || null,
    timezone: event.timezone || null,
    eventUrl: event.eventUrl,
    ticketUrl: event.ticketUrl || null,
    imageUrl: event.imageUrl || null,
    description: event.description || null,
    genre: event.genre || null,
    attendance: event.attendance || null,
    source: event.source,
    sourceEventId: event.sourceEventId,
    updatedAt: new Date(),
  }).onConflictDoUpdate({
    target: [events.source, events.sourceEventId],
    set: {
      title: event.title,
      normalizedTitle: normalizeEventArtistName(event.title),
      areaId: area.id,
      venueId: venue?.id || null,
      startsAt: event.startsAt,
      endsAt: event.endsAt || null,
      timezone: event.timezone || null,
      eventUrl: event.eventUrl,
      ticketUrl: event.ticketUrl || null,
      imageUrl: event.imageUrl || null,
      description: event.description || null,
      genre: event.genre || null,
      attendance: event.attendance || null,
      updatedAt: new Date(),
    },
  }).returning();

  await db.delete(eventLineupArtists).where(eq(eventLineupArtists.eventId, eventRow.id));
  const lineup = event.lineup.flatMap(splitLineupArtistString);
  const seen = new Set<string>();
  let pos = 0;
  for (const artistName of lineup) {
    const normalizedName = normalizeEventArtistName(artistName);
    if (!normalizedName || seen.has(normalizedName)) continue;
    seen.add(normalizedName);
    await db.insert(eventLineupArtists).values({
      id: crypto.randomUUID(),
      eventId: eventRow.id,
      artistName,
      normalizedName,
      sourcePosition: pos++,
    }).onConflictDoNothing();
  }

  await db.insert(eventSourcePayloads).values({
    id: crypto.randomUUID(),
    source: event.source,
    sourceEventId: event.sourceEventId,
    eventId: eventRow.id,
    runId,
    url: event.eventUrl,
    payload: event.raw,
    rawText: event.rawText || null,
  });

  return eventRow;
}

const preferenceSchema = z.object({
  homeAreaId: z.string().optional().nullable(),
  homeAreaName: z.string().max(120).optional().nullable(),
  radiusKm: z.number().int().min(1).max(500).optional(),
});

eventsRoutes.get("/events/areas", async (c) => {
  const rows = await db.select().from(eventAreas).orderBy(asc(eventAreas.name)).limit(250);
  return c.json({ areas: rows });
});

eventsRoutes.get("/events/preferences", async (c) => {
  const userId = c.var.userId;
  const [prefs] = await db.select().from(userEventPreferences).where(eq(userEventPreferences.userId, userId)).limit(1);
  return c.json({ preferences: prefs || null });
});

eventsRoutes.patch("/events/preferences", zValidator("json", preferenceSchema), async (c) => {
  const userId = c.var.userId;
  const body = c.req.valid("json");
  let homeAreaId = body.homeAreaId || null;
  let homeAreaName = body.homeAreaName || null;

  if (!homeAreaId && homeAreaName) {
    const [area] = await db.select().from(eventAreas)
      .where(eq(eventAreas.normalizedName, normalizeAreaName(homeAreaName)))
      .limit(1);
    homeAreaId = area?.id || null;
    homeAreaName = area?.name || homeAreaName;
  }

  const [prefs] = await db.insert(userEventPreferences).values({
    userId,
    homeAreaId,
    homeAreaName,
    radiusKm: body.radiusKm || 80,
    updatedAt: new Date(),
  }).onConflictDoUpdate({
    target: userEventPreferences.userId,
    set: {
      homeAreaId,
      homeAreaName,
      radiusKm: body.radiusKm || 80,
      updatedAt: new Date(),
    },
  }).returning();

  return c.json({ ok: true, preferences: prefs });
});

eventsRoutes.get("/events/feed", async (c) => {
  const userId = c.var.userId;
  const days = clampDays(c.req.query("days"));
  const savedOnly = c.req.query("saved") === "1";
  const to = new Date(Date.now() + days * 24 * 3600 * 1000);

  await refreshUserEventMatches(userId);
  const [prefs] = await db.select().from(userEventPreferences).where(eq(userEventPreferences.userId, userId)).limit(1);

  const filters = [
    eq(eventArtistMatches.userId, userId),
    gte(events.startsAt, new Date()),
    lte(events.startsAt, to),
    or(isNull(userEventActions.hidden), eq(userEventActions.hidden, false)),
  ];
  if (prefs?.homeAreaId) filters.push(eq(events.areaId, prefs.homeAreaId));
  if (savedOnly) filters.push(eq(userEventActions.saved, true));

  const rows = await db.select({
    eventId: events.id,
    title: events.title,
    startsAt: events.startsAt,
    eventUrl: events.eventUrl,
    ticketUrl: events.ticketUrl,
    imageUrl: events.imageUrl,
    genre: events.genre,
    areaName: eventAreas.name,
    venueName: eventVenues.name,
    matchedName: eventArtistMatches.matchedName,
    matchMethod: eventArtistMatches.matchMethod,
    confidence: eventArtistMatches.confidence,
    watchlistArtistId: watchlistArtists.id,
    watchlistArtistName: watchlistArtists.name,
    saved: userEventActions.saved,
    hidden: userEventActions.hidden,
  })
    .from(eventArtistMatches)
    .innerJoin(events, eq(events.id, eventArtistMatches.eventId))
    .innerJoin(watchlistArtists, eq(watchlistArtists.id, eventArtistMatches.watchlistArtistId))
    .leftJoin(eventAreas, eq(eventAreas.id, events.areaId))
    .leftJoin(eventVenues, eq(eventVenues.id, events.venueId))
    .leftJoin(userEventActions, and(eq(userEventActions.userId, userId), eq(userEventActions.eventId, events.id)))
    .where(and(...filters))
    .orderBy(asc(events.startsAt))
    .limit(200);

  const ids = [...new Set(rows.map(r => r.eventId))];
  const lineupRows = ids.length
    ? await db.select().from(eventLineupArtists).where(inArray(eventLineupArtists.eventId, ids)).orderBy(asc(eventLineupArtists.sourcePosition))
    : [];
  const lineupByEvent = new Map<string, string[]>();
  for (const row of lineupRows) {
    const arr = lineupByEvent.get(row.eventId) || [];
    arr.push(row.artistName);
    lineupByEvent.set(row.eventId, arr);
  }

  const byEvent = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    const existing = byEvent.get(row.eventId);
    const match = {
      id: row.watchlistArtistId,
      name: row.watchlistArtistName,
      matchedName: row.matchedName,
      method: row.matchMethod,
      confidence: row.confidence,
    };
    if (existing) {
      (existing.matches as unknown[]).push(match);
      continue;
    }
    byEvent.set(row.eventId, {
      id: row.eventId,
      title: row.title,
      startsAt: row.startsAt,
      eventUrl: row.eventUrl,
      ticketUrl: row.ticketUrl,
      imageUrl: row.imageUrl,
      genre: row.genre,
      areaName: row.areaName,
      venueName: row.venueName,
      saved: !!row.saved,
      lineup: lineupByEvent.get(row.eventId) || [],
      matches: [match],
    });
  }

  return c.json({
    events: [...byEvent.values()],
    preferences: prefs || null,
    needsArea: !prefs?.homeAreaId && !prefs?.homeAreaName,
  });
});

const actionSchema = z.object({
  saved: z.boolean().optional(),
  hidden: z.boolean().optional(),
});

eventsRoutes.post("/events/:id/action", zValidator("json", actionSchema), async (c) => {
  const userId = c.var.userId;
  const eventId = c.req.param("id");
  const body = c.req.valid("json");
  const [event] = await db.select({ id: events.id }).from(events).where(eq(events.id, eventId)).limit(1);
  if (!event) return c.json({ error: "Event not found" }, 404);

  const [row] = await db.insert(userEventActions).values({
    id: crypto.randomUUID(),
    userId,
    eventId,
    saved: !!body.saved,
    hidden: !!body.hidden,
    dismissedAt: body.hidden ? new Date() : null,
    updatedAt: new Date(),
  }).onConflictDoUpdate({
    target: [userEventActions.userId, userEventActions.eventId],
    set: {
      ...(typeof body.saved === "boolean" ? { saved: body.saved } : {}),
      ...(typeof body.hidden === "boolean" ? { hidden: body.hidden, dismissedAt: body.hidden ? new Date() : null } : {}),
      updatedAt: new Date(),
    },
  }).returning();

  return c.json({ ok: true, action: row });
});

const syncSchema = z.object({
  source: z.literal("resident_advisor").default("resident_advisor"),
  days: z.number().int().min(1).max(365).default(90),
  areas: z.array(z.object({
    name: z.string().min(1),
    country: z.string().optional(),
    region: z.string().optional(),
    sourceAreaId: z.string().optional(),
    sourceUrl: z.string().url().optional(),
  })).optional(),
});

eventsRoutes.post("/admin/events/sync", zValidator("json", syncSchema), async (c) => {
  if (!isOwner(c)) return c.json({ error: "Forbidden" }, 403);
  const body = c.req.valid("json");
  const areas = body.areas?.length ? body.areas : parseEnvAreas();
  if (!areas.length) return c.json({ error: "No event areas configured" }, 400);

  const adapter = createEventSourceAdapter(body.source);
  const from = new Date();
  const to = new Date(Date.now() + body.days * 24 * 3600 * 1000);
  const summary: Array<Record<string, unknown>> = [];

  for (const seed of areas) {
    const areaRow = await upsertArea(seed);
    const [run] = await db.insert(eventSourceRuns).values({
      id: crypto.randomUUID(),
      source: adapter.source,
      areaId: areaRow.id,
      areaName: areaRow.name,
      meta: { from: from.toISOString(), to: to.toISOString() },
    }).returning();

    try {
      const found = await adapter.discover({ ...seed, name: areaRow.name }, { from, to });
      let upserted = 0;
      for (const event of found) {
        await upsertSourceEvent(event, run.id);
        upserted++;
      }
      await db.update(eventSourceRuns).set({
        status: "ok",
        finishedAt: new Date(),
        eventsDiscovered: found.length,
        eventsUpserted: upserted,
      }).where(eq(eventSourceRuns.id, run.id));
      summary.push({ area: areaRow.name, runId: run.id, discovered: found.length, upserted });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await db.update(eventSourceRuns).set({ status: "error", finishedAt: new Date(), error: message }).where(eq(eventSourceRuns.id, run.id));
      summary.push({ area: areaRow.name, runId: run.id, error: message });
    }
  }

  return c.json({ ok: true, source: adapter.source, summary });
});

eventsRoutes.get("/admin/events/runs", async (c) => {
  if (!isOwner(c)) return c.json({ error: "Forbidden" }, 403);
  const rows = await db.select().from(eventSourceRuns).orderBy(desc(eventSourceRuns.startedAt)).limit(50);
  return c.json({ runs: rows });
});
