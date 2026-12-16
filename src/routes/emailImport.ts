import { Hono } from "hono";
import { z } from "zod";
import { zValidator } from "@hono/zod-validator";
import crypto from "node:crypto";
import type { HonoVariables } from "../types.js";
import { db } from "../db/index.js";
import { bandcampEmailImports, imapConnections, watchlistArtists } from "../db/schema.js";
import { and, desc, eq, sql } from "drizzle-orm";
import { decryptToken, encryptToken } from "../utils/apple.js";
import { permissionsFor } from "../utils/accessPolicy.js";
import { getPlan } from "../utils/plans.js";
import { scanBandcampEmails, verifyImapConnection, type ImapImportConfig } from "../services/bandcampEmailImport.js";

export const emailImportRoutes = new Hono<{ Variables: HonoVariables }>();

emailImportRoutes.use("/me/email-import/bandcamp/*", async (c, next) => {
  if (!permissionsFor(c.var.user).canImportBandcampEmail) return c.json({ error: "Not found" }, 404);
  await next();
});

const connectSchema = z.object({
  provider: z.string().trim().max(64).default("custom"),
  host: z.string().trim().min(3).max(255),
  port: z.number().int().min(1).max(65535).default(993),
  secure: z.boolean().default(true),
  username: z.string().trim().min(1).max(320),
  password: z.string().min(1).max(2048),
  mailbox: z.string().trim().min(1).max(255).default("INBOX"),
  autoSync: z.boolean().default(false),
});

const syncSchema = z.object({
  maxMessages: z.number().int().min(1).max(500).optional(),
  sinceDays: z.number().int().min(1).max(3650).optional(),
}).optional();

function normalizedName(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9\s]/g, "").replace(/\s+/g, " ").trim();
}

function connectionPayload(row: typeof imapConnections.$inferSelect | null) {
  if (!row) return { connected: false };
  return {
    connected: true,
    provider: row.provider,
    host: row.host,
    port: row.port,
    secure: row.secure,
    username: row.username,
    mailbox: row.mailbox,
    enabled: row.enabled,
    autoSync: row.autoSync,
    lastSyncedAt: row.lastSyncedAt,
    lastError: row.lastError === "artist_limit_reached" ? row.lastError
      : row.lastError ? "Bandcamp email import failed" : null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function importPayload(row: Pick<typeof bandcampEmailImports.$inferSelect,
  "id" | "mailbox" | "artistName" | "releaseTitle" | "bandcampUrl" | "receivedAt" | "importedAt"
>) {
  return {
    id: row.id,
    mailbox: row.mailbox,
    artistName: row.artistName,
    releaseTitle: row.releaseTitle,
    bandcampUrl: row.bandcampUrl,
    receivedAt: row.receivedAt,
    importedAt: row.importedAt,
  };
}

async function getConnection(userId: string) {
  const [row] = await db.select().from(imapConnections)
    .where(eq(imapConnections.userId, userId))
    .limit(1);
  return row || null;
}

function configFromConnection(row: typeof imapConnections.$inferSelect): ImapImportConfig | null {
  const password = decryptToken(row.passwordEncrypted);
  if (!password) return null;
  return {
    host: row.host,
    port: row.port,
    secure: row.secure,
    username: row.username,
    password,
    mailbox: row.mailbox || "INBOX",
  };
}

/* ── GET /me/email-import/bandcamp ───────────── */
emailImportRoutes.get("/me/email-import/bandcamp", async (c) => {
  const userId = c.var.userId;
  const row = await getConnection(userId);
  const [stats] = await db.select({
    imports: sql<number>`count(*)::int`.as("imports"),
    uniqueArtists: sql<number>`count(distinct ${bandcampEmailImports.normalizedArtistName})::int`.as("unique_artists"),
    lastImportedAt: sql<Date | null>`max(${bandcampEmailImports.importedAt})`.as("last_imported_at"),
  }).from(bandcampEmailImports).where(eq(bandcampEmailImports.userId, userId));
  const recentRows = await db.select({
    id: bandcampEmailImports.id,
    mailbox: bandcampEmailImports.mailbox,
    artistName: bandcampEmailImports.artistName,
    releaseTitle: bandcampEmailImports.releaseTitle,
    bandcampUrl: bandcampEmailImports.bandcampUrl,
    receivedAt: bandcampEmailImports.receivedAt,
    importedAt: bandcampEmailImports.importedAt,
  }).from(bandcampEmailImports)
    .where(eq(bandcampEmailImports.userId, userId))
    .orderBy(desc(bandcampEmailImports.importedAt))
    .limit(25);
  return c.json({
    ...connectionPayload(row),
    imports: Number(stats?.imports || 0),
    stats: {
      imports: Number(stats?.imports || 0),
      uniqueArtists: Number(stats?.uniqueArtists || 0),
      lastImportedAt: stats?.lastImportedAt || null,
    },
    recentImports: recentRows.map(importPayload),
  });
});

/* ── POST /me/email-import/bandcamp/connect ─── */
emailImportRoutes.post("/me/email-import/bandcamp/connect", zValidator("json", connectSchema), async (c) => {
  const userId = c.var.userId;
  const body = c.req.valid("json");
  const config: ImapImportConfig = {
    host: body.host,
    port: body.port,
    secure: body.secure,
    username: body.username,
    password: body.password,
    mailbox: body.mailbox,
  };

  try {
    await verifyImapConnection(config);
  } catch {
    return c.json({ ok: false, error: "imap_connect_failed", message: "Could not connect to IMAP. Check the mailbox and credentials." }, 400);
  }

  const now = new Date();
  const [existing] = await db.select({ id: imapConnections.id })
    .from(imapConnections)
    .where(eq(imapConnections.userId, userId))
    .limit(1);

  if (existing) {
    await db.update(imapConnections).set({
      provider: body.provider || "custom",
      host: body.host,
      port: body.port,
      secure: body.secure,
      username: body.username,
      passwordEncrypted: encryptToken(body.password),
      mailbox: body.mailbox,
      enabled: true,
      autoSync: body.autoSync,
      signalMode: "off",
      signalAttemptAt: null,
      signalSyncedAt: null,
      signalError: false,
      lastError: null,
      updatedAt: now,
    }).where(eq(imapConnections.id, existing.id));
  } else {
    await db.insert(imapConnections).values({
      id: crypto.randomUUID(),
      userId,
      provider: body.provider || "custom",
      host: body.host,
      port: body.port,
      secure: body.secure,
      username: body.username,
      passwordEncrypted: encryptToken(body.password),
      mailbox: body.mailbox,
      enabled: true,
      autoSync: body.autoSync,
      updatedAt: now,
    });
  }

  const row = await getConnection(userId);
  return c.json({ ok: true, ...connectionPayload(row) });
});

/* ── POST /me/email-import/bandcamp/sync ────── */
emailImportRoutes.post("/me/email-import/bandcamp/sync", zValidator("json", syncSchema), async (c) => {
  const userId = c.var.userId;
  const user = c.var.user;
  const body = c.req.valid("json") || {};
  const connection = await getConnection(userId);
  if (!connection || !connection.enabled) return c.json({ error: "IMAP is not connected" }, 404);
  const config = configFromConnection(connection);
  if (!config) return c.json({ error: "Could not decrypt IMAP credentials" }, 500);

  const sinceDays = body.sinceDays || (connection.lastSyncedAt ? 30 : 365);
  const since = new Date(Date.now() - sinceDays * 24 * 3600 * 1000);
  let scan;
  try {
    scan = await scanBandcampEmails(config, {
      maxMessages: body.maxMessages || 100,
      since,
    });
  } catch {
    const message = "Bandcamp email import failed";
    await db.update(imapConnections).set({
      lastError: message,
      updatedAt: new Date(),
    }).where(eq(imapConnections.id, connection.id));
    return c.json({ ok: false, error: "imap_sync_failed", message }, 502);
  }

  const plan = getPlan(user.subscriptionStatus || "free");
  let imported = 0;
  let addedArtists = 0;
  let duplicates = 0;
  let limitHit = false;
  const importedItems: ReturnType<typeof importPayload>[] = [];

  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`bandcamp-email:${userId}`}))`);
    const currentRes = await tx.select({ count: sql<number>`count(*)`.as("count") })
      .from(watchlistArtists)
      .where(eq(watchlistArtists.userId, userId));
    let artistCount = Number(currentRes[0]?.count || 0);

    for (const item of scan.purchases) {
      const artistNorm = normalizedName(item.artistName);
      if (!artistNorm) continue;

      const [alreadyImported] = await tx.select({ id: bandcampEmailImports.id })
        .from(bandcampEmailImports)
        .where(and(
          eq(bandcampEmailImports.userId, userId),
          eq(bandcampEmailImports.mailbox, connection.mailbox),
          eq(bandcampEmailImports.messageUid, item.uid),
        ))
        .limit(1);
      if (alreadyImported) {
        duplicates++;
        continue;
      }

      const [existingArtist] = await tx.select({ id: watchlistArtists.id })
        .from(watchlistArtists)
        .where(and(eq(watchlistArtists.userId, userId), eq(watchlistArtists.normalizedName, artistNorm)))
        .limit(1);

      if (!existingArtist) {
        if (plan.maxArtists !== Infinity && artistCount >= plan.maxArtists) {
          limitHit = true;
          continue;
        }
        await tx.insert(watchlistArtists).values({
          id: crypto.randomUUID(),
          userId,
          name: item.artistName,
          normalizedName: artistNorm,
          // A receipt links to a purchase, not necessarily the artist's store.
          explicitFollow: false,
          matchedProvider: null,
          matchedLinks: null,
        });
        artistCount++;
        addedArtists++;
      }

      const importRow = {
        id: crypto.randomUUID(),
        userId,
        connectionId: connection.id,
        mailbox: connection.mailbox,
        messageUid: item.uid,
        messageId: item.messageId,
        subject: item.subject,
        artistName: item.artistName,
        normalizedArtistName: artistNorm,
        releaseTitle: item.releaseTitle,
        bandcampUrl: item.bandcampUrl,
        receivedAt: item.receivedAt,
        importedAt: new Date(),
      };
      await tx.insert(bandcampEmailImports).values(importRow);
      importedItems.push(importPayload(importRow));
      imported++;
    }
  });

  await db.update(imapConnections).set({
    lastSyncedAt: new Date(),
    lastError: limitHit ? "artist_limit_reached" : null,
    updatedAt: new Date(),
  }).where(eq(imapConnections.id, connection.id));

  return c.json({
    ok: true,
    scanned: scan.scanned,
    found: scan.found,
    imported,
    addedArtists,
    duplicates,
    limitHit,
    maxArtists: plan.maxArtists === Infinity ? null : plan.maxArtists,
    items: scan.purchases.slice(0, 100).map((item) => ({
      uid: item.uid,
      mailbox: connection.mailbox,
      artistName: item.artistName,
      releaseTitle: item.releaseTitle,
      bandcampUrl: item.bandcampUrl,
      receivedAt: item.receivedAt,
    })),
    importedItems,
  }, limitHit ? 207 : 200);
});

/* ── DELETE /me/email-import/bandcamp ───────── */
emailImportRoutes.delete("/me/email-import/bandcamp", async (c) => {
  const userId = c.var.userId;
  await db.delete(imapConnections).where(eq(imapConnections.userId, userId));
  await db.delete(bandcampEmailImports).where(eq(bandcampEmailImports.userId, userId));
  return c.json({ ok: true });
});
