import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db/index.js";
import { artistOrganisation, labelOrganisation, libraryLabels, watchlistArtists } from "../db/schema.js";
import type { HonoVariables } from "../types.js";

const MAX_TAGS = 20;
const tables = {
  artist: [watchlistArtists, artistOrganisation],
  label: [libraryLabels, labelOrganisation],
} as const;
const kinds = ["artist", "label"] as const;
type Item = { kind: typeof kinds[number]; id: string; starred: boolean; tags: string[] };

const tag = z.string().max(200).transform(s => s.normalize("NFC").trim().replace(/\s+/gu, " "))
  .pipe(z.string().min(1).max(40).regex(/^[^\p{Cc}\p{Cs}]+$/u));
const patch = z.object({
  items: z.array(z.object({ kind: z.enum(kinds), id: z.string().min(1).max(256) }).strict()).min(1).max(500),
  starred: z.boolean().optional(),
  tags: z.array(tag).max(MAX_TAGS).optional(),
  addTag: tag.optional(),
}).strict().refine(value => {
  const { items, starred, tags, addTag } = value;
  return addTag !== undefined ? starred === undefined && tags === undefined
    : items.length === 1 && (starred !== undefined || tags !== undefined);
});

function uniqueTags(tags: string[]) {
  const seen = new Set<string>();
  return tags.filter(tag => {
    const key = tag.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const routes = new Hono<{ Variables: HonoVariables }>();
routes.use("*", async (c, next) => {
  c.header("Cache-Control", "private, no-store");
  await next();
});

routes.get("/", async c => {
  const account = c.var.userId;
  const groups = await Promise.all(kinds.map(async kind => {
    const [follow, organisation] = tables[kind];
    const rows = await db.select({ id: follow.id, starred: organisation.starred, tags: organisation.tags })
      .from(follow).innerJoin(organisation, eq(follow.id, organisation.followId)).where(eq(follow.userId, account)).orderBy(follow.id);
    return rows.map(row => ({ kind, ...row }));
  }));
  return c.json({ items: groups.flat() });
});

routes.patch("/", bodyLimit({ maxSize: 160_000, onError: c => c.json({ error: "too_large" }, 413) }), async c => {
  if (!/^application\/json(?:\s*;|$)/i.test(c.req.header("content-type") || "")) {
    return c.json({ error: "invalid_organisation" }, 400);
  }
  const parsed = patch.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid_organisation" }, 400);
  const change = parsed.data;
  const account = c.var.userId;
  const result = await db.transaction(async tx => {
    const updates: Item[] = [];
    // Lock the parent follow, even before its first metadata write. This also
    // serializes independent star/tag edits with one another and with unfollow.
    for (const kind of kinds) {
      const ids = [...new Set(change.items.filter(item => item.kind === kind).map(item => item.id))];
      if (!ids.length) continue;
      const [follow, organisation] = tables[kind];
      const owned = await tx.select({ id: follow.id }).from(follow)
        .where(and(eq(follow.userId, account), inArray(follow.id, ids))).orderBy(follow.id).for("no key update");
      if (owned.length !== ids.length) return { error: "not_followed" } as const;
      const existing = new Map((await tx.select().from(organisation).where(inArray(organisation.followId, ids)))
        .map(row => [row.followId, row]));
      for (const { id } of owned) {
        const previous = existing.get(id);
        const starred = change.starred ?? previous?.starred ?? false;
        const tags = uniqueTags(change.tags ?? [...(previous?.tags ?? []), ...(change.addTag ? [change.addTag] : [])]);
        if (tags.length > MAX_TAGS) return { error: "tag_limit" } as const;
        updates.push({ kind, id, starred, tags });
      }
    }
    // Validate the entire selection before writing any rows (including mixed kinds).
    for (const kind of kinds) {
      const [, organisation] = tables[kind];
      const changed = updates.filter(item => item.kind === kind);
      const empty = changed.filter(item => !item.starred && !item.tags.length).map(item => item.id);
      if (empty.length) await tx.delete(organisation).where(inArray(organisation.followId, empty));
      for (const { id, starred, tags } of changed.filter(item => item.starred || item.tags.length)) {
        await tx.insert(organisation).values({ followId: id, starred, tags })
          .onConflictDoUpdate({ target: organisation.followId, set: { starred, tags } });
      }
    }
    return { items: updates };
  });
  if (result.error) return c.json({ error: result.error }, result.error === "not_followed" ? 404 : 409);
  return c.json(result);
});

export const organiseRoutes = routes;