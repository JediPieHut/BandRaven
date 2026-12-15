import { and, asc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import { imapConnections, users } from "../db/schema.js";
import { permissionsFor } from "../utils/accessPolicy.js";
import { decryptToken } from "../utils/apple.js";
import { scanBandcampEmails } from "./bandcampEmailImport.js";
import { ingestEvidence } from "./signals.js";
import type { EvidenceInput } from "./signalEvidence.js";

type Connection = typeof imapConnections.$inferSelect;
type Mode = Connection["signalMode"];
type Read = (connection: Connection, now: Date) => Promise<{ scanned: number; notices: EvidenceInput[] }>;
const supportedHosts = ["imap.gmail.com", "imap.mail.me.com", "outlook.office365.com", "imap.mail.yahoo.com"];
const usable = (row: Pick<Connection, "secure" | "port" | "host" | "enabled">) => row.enabled && row.secure && row.port === 993 && supportedHosts.includes(row.host.toLowerCase());
const mailFields = {
  secure: imapConnections.secure, port: imapConnections.port, host: imapConnections.host, enabled: imapConnections.enabled,
  signalMode: imapConnections.signalMode, signalSyncedAt: imapConnections.signalSyncedAt, signalError: imapConnections.signalError,
};
const supported = and(eq(imapConnections.enabled, true), eq(imapConnections.secure, true), eq(imapConnections.port, 993),
  inArray(sql`lower(${imapConnections.host})`, supportedHosts));
const projection = (row?: Pick<Connection, "secure" | "port" | "host" | "enabled" | "signalMode" | "signalSyncedAt" | "signalError">) => ({
  connected: !!row?.enabled, supported: !!row && usable(row), mode: row?.signalMode || "off",
  syncedAt: row?.signalSyncedAt || null, failed: row?.signalError || false,
});
export async function getMailSignalSettings(userId: string) {
  const [row] = await db.select(mailFields).from(imapConnections).where(eq(imapConnections.userId, userId)).limit(1);
  return projection(row);
}
export async function setMailSignalMode(userId: string, mode: Mode) {
  const [row] = await db.update(imapConnections).set({ signalMode: mode,
    ...(mode === "off" ? { signalAttemptAt: null, signalError: false } : {}),
  }).where(and(eq(imapConnections.userId, userId), mode !== "off" ? supported : undefined)).returning(mailFields);
  return row ? projection(row) : null;
}

const readNotices: Read = async (row, now) => {
  const password = decryptToken(row.passwordEncrypted);
  if (!password) throw new Error("Cannot access mailbox");
  return scanBandcampEmails({ host: row.host, password, port: row.port, secure: row.secure, username: row.username, mailbox: row.mailbox }, {
    since: new Date(+now - 30 * 86400_000), maxMessages: 100, noticesOnly: true,
  });
};

const sixHours = 6 * 3600_000;
const due = (now: Date, ms: number) => or(isNull(imapConnections.signalAttemptAt), lt(imapConnections.signalAttemptAt, new Date(+now - ms)));
export async function syncMailboxReleaseSignals(userId: string, { scheduled = false, now = new Date(), read = readNotices } = {}) {
  const testers = (process.env.BANDRAVEN_FEATURE_TESTER_EMAILS || "").toLowerCase().split(",").map(s => s.trim()).filter(Boolean);
  if (!testers.length) return { status: "unavailable" } as const;
  const [row] = await db.update(imapConnections).set({ signalAttemptAt: now }).where(and(
    eq(imapConnections.userId, userId), supported,
    inArray(imapConnections.signalMode, scheduled ? ["scheduled"] : ["scheduled", "manual"]),
    due(now, scheduled ? sixHours : 60_000),
    sql`EXISTS (SELECT 1 FROM ${users} WHERE ${users.id} = ${userId} AND ${users.emailVerified} AND ${inArray(sql`lower(trim(${users.email}))`, testers)})`,
  )).returning();
  if (!row) return { status: "unavailable" } as const;
  const sameAttempt = and(eq(imapConnections.id, row.id), eq(imapConnections.userId, userId), eq(imapConnections.signalAttemptAt, now),
    eq(imapConnections.signalMode, row.signalMode), supported);
  try {
    const scan = await read(row, now);
    let saved = false;
    const counts = await ingestEvidence(userId, scan.notices, async tx => {
      const [current] = await tx.select({ email: users.email, emailVerified: users.emailVerified }).from(imapConnections)
        .innerJoin(users, eq(users.id, imapConnections.userId)).where(sameAttempt).for("update", { of: imapConnections });
      if (!current || !permissionsFor(current).canImportBandcampEmail) return false;
      await tx.update(imapConnections).set({ signalSyncedAt: now, signalError: false }).where(sameAttempt);
      saved = true;
      return true;
    });
    return saved ? { status: "ok", scanned: scan.scanned, ...counts } as const : { status: "unavailable" } as const;
  } catch {
    await db.update(imapConnections).set({ signalError: true }).where(sameAttempt);
    return { status: "failed" } as const;
  }
}

/** Run one bounded pass. Nothing registers a timer or scans on boot. */
export async function syncScheduledReleaseSignals({ now = new Date(), limit = 5, read = readNotices }: { now?: Date; limit?: number; read?: Read } = {}) {
  const result = { attempted: 0, added: 0, duplicates: 0, skipped: 0, failed: 0 };
  const testers = (process.env.BANDRAVEN_FEATURE_TESTER_EMAILS || "").toLowerCase().split(",").map(s => s.trim()).filter(Boolean);
  if (!testers.length) return result;
  const rows = await db.select({ id: users.id }).from(imapConnections).innerJoin(users, eq(users.id, imapConnections.userId))
    .where(and(supported, eq(imapConnections.signalMode, "scheduled"), eq(users.emailVerified, true),
      inArray(sql`lower(trim(${users.email}))`, testers), due(now, sixHours)))
    .orderBy(sql`${imapConnections.signalAttemptAt} ASC NULLS FIRST`, asc(users.id)).limit(Math.max(1, Math.min(10, Math.trunc(limit) || 5)));
  for (const { id } of rows) {
    try {
      const run = await syncMailboxReleaseSignals(id, { scheduled: true, now, read });
      if (run.status === "unavailable") continue;
      result.attempted++;
      if (run.status === "failed") { result.failed++; continue; }
      result.added += run.added;
      result.duplicates += run.duplicates;
      result.skipped += run.skipped;
    } catch {
      result.attempted++;
      result.failed++;
    }
  }
  return result;
}
