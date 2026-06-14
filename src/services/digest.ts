/**
 * Weekly release digest — builds and sends each opted-in user a summary of the
 * releases that dropped in the last 7 days from the artists and labels they
 * follow, and a self-contained scheduler that runs it weekly.
 *
 * The scheduler is in-process and DB-backed (digest_runs): it claims each
 * scheduled occurrence exactly once, so it survives restarts and never
 * double-sends, with no external cron required. A single Railway web service is
 * enough. The /admin/digest HTTP endpoint can still trigger a run manually.
 *
 * Timing is per-user: each user picks a weekday + hour (UTC) stored under
 * preferences.digest. The scheduler ticks hourly and, for each user whose
 * configured slot matches the current hour, claims a per-user occurrence key
 * and sends. Users with no preferences.digest fall back to the legacy
 * preferences.weekly opt-in at the global DIGEST_DAY/DIGEST_HOUR default, so
 * existing subscribers keep receiving digests unchanged.
 */
import { db } from "../db/index.js";
import { users, releases, digestRuns } from "../db/schema.js";
import { eq, and, gte, lte, desc } from "drizzle-orm";
import type { InferSelectModel } from "drizzle-orm";
import { sendWeeklyDigest, type DigestRelease } from "../utils/email.js";

export interface DigestResult { sent: number; skipped: number; failed: number; }

type UserRow = InferSelectModel<typeof users>;

/** Per-user digest configuration, resolved from preferences with legacy fallback. */
export interface DigestConfig {
  enabled: boolean;
  dayOfWeek: number; // 0=Sun … 6=Sat (UTC)
  hour: number;      // 0–23 (UTC)
  email: string;     // address the digest is sent to
}

const DIGEST_DAY = clampInt(process.env.DIGEST_DAY, 1, 0, 6);   // 0=Sun … 6=Sat, default Monday
const DIGEST_HOUR = clampInt(process.env.DIGEST_HOUR, 9, 0, 23); // UTC hour, default 09:00

function clampInt(raw: unknown, dflt: number, min: number, max: number): number {
  const n = parseInt(String(raw ?? ""), 10);
  if (!Number.isFinite(n)) return dflt;
  return Math.max(min, Math.min(max, n));
}

/**
 * Resolve a user's effective digest config. New `preferences.digest` takes
 * precedence; when absent we honour the legacy `preferences.weekly` opt-in at
 * the global default slot so existing subscribers are never silently dropped.
 */
export function getDigestConfig(u: Pick<UserRow, "email" | "preferences">): DigestConfig {
  const prefs = (u.preferences as Record<string, unknown>) || {};
  const d = (prefs.digest as Record<string, unknown>) || null;
  if (d) {
    return {
      enabled: !!d.enabled,
      dayOfWeek: clampInt(d.dayOfWeek, DIGEST_DAY, 0, 6),
      hour: clampInt(d.hour, DIGEST_HOUR, 0, 23),
      email: typeof d.email === "string" && d.email ? d.email : u.email,
    };
  }
  // Legacy fallback — `preferences.weekly` is the old boolean opt-in.
  return {
    enabled: !!prefs.weekly,
    dayOfWeek: DIGEST_DAY,
    hour: DIGEST_HOUR,
    email: u.email,
  };
}

/**
 * Build and send one user's digest. Returns the number of releases included
 * (0 = nothing to send / skipped). Throws on send failure so callers can count
 * failures. Does not check the day/hour slot — callers gate on that.
 */
export async function sendDigestForUser(u: UserRow): Promise<{ added: number }> {
  const cfg = getDigestConfig(u);
  // Never email an unverified address.
  if (u.emailVerified === false) return { added: 0 };

  const cutoff = new Date();
  cutoff.setUTCDate(cutoff.getUTCDate() - 7);
  const cutoffStr = cutoff.toISOString().slice(0, 10);
  const todayStr = new Date().toISOString().slice(0, 10);

  // Releases dated within the last 7 days, from this user's radar (covers both
  // artist-followed and label-followed releases — both live in the releases
  // table scoped by userId). Future-dated entries are excluded.
  const rows = await db.select().from(releases)
    .where(and(
      eq(releases.userId, u.id),
      eq(releases.dismissed, false),
      gte(releases.releaseDate, cutoffStr),
      lte(releases.releaseDate, todayStr),
    ))
    .orderBy(desc(releases.releaseDate))
    .limit(80);

  // Dedupe by artist + title (artist and label syncs can both surface the same
  // release).
  const seen = new Set<string>();
  const items: DigestRelease[] = [];
  for (const r of rows) {
    const key = (r.artistName + "|" + r.title).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({
      artistName: r.artistName,
      title: r.title,
      releaseDate: r.releaseDate || "",
      releaseType: r.releaseType || "Album",
      label: r.label || "",
      coverUrl: r.coverUrl || "",
      deepLinks: (r.deepLinks as Record<string, string>) || {},
    });
    if (items.length >= 30) break;
  }

  if (!items.length) return { added: 0 };
  await sendWeeklyDigest(cfg.email, u.displayName, items);
  return { added: items.length };
}

/** Build and send the weekly digest to every opted-in, verified user (manual/admin run — ignores the day/hour slot). */
export async function runWeeklyDigest(): Promise<DigestResult> {
  const allUsers = await db.select().from(users);
  let sent = 0, skipped = 0, failed = 0;

  for (const u of allUsers) {
    if (!getDigestConfig(u).enabled) { skipped++; continue; }
    try {
      const { added } = await sendDigestForUser(u);
      if (added > 0) sent++; else skipped++;
    } catch (e) {
      failed++;
      console.error(`[digest] failed for ${u.email}:`, e);
    }
    // Gentle pacing so we stay well under Resend's rate limits.
    await new Promise((r) => setTimeout(r, 200));
  }

  return { sent, skipped, failed };
}

// ── Scheduler ────────────────────────────────────────────────────────────────

/** Atomically claim a run key. Returns true only for the caller that inserts it. */
async function claimRun(runKey: string): Promise<boolean> {
  const claimed = await db.insert(digestRuns)
    .values({ runKey, ranAt: new Date() })
    .onConflictDoNothing()
    .returning({ runKey: digestRuns.runKey });
  return claimed.length > 0;
}

/**
 * Hourly tick: for every user whose configured digest slot matches the current
 * UTC weekday + hour, claim a per-user occurrence key (so each user is sent at
 * most once per scheduled occurrence, surviving restarts) and send.
 */
async function tick(): Promise<void> {
  try {
    const now = new Date();
    const day = now.getUTCDay();
    const hour = now.getUTCHours();
    const occurrence = now.toISOString().slice(0, 10); // YYYY-MM-DD of this slot
    const allUsers = await db.select().from(users);
    let sent = 0, skipped = 0;
    for (const u of allUsers) {
      const cfg = getDigestConfig(u);
      if (!cfg.enabled || cfg.dayOfWeek !== day || cfg.hour !== hour) continue;
      // One claim per user per occurrence date — idempotent across restarts.
      const runKey = `digest:${u.id}:${occurrence}`;
      if (!(await claimRun(runKey))) { skipped++; continue; }
      try {
        const { added } = await sendDigestForUser(u);
        if (added > 0) sent++;
        await db.update(digestRuns).set({ sent: added }).where(eq(digestRuns.runKey, runKey));
      } catch (e) {
        console.error(`[digest] scheduled send failed for ${u.email}:`, e);
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    if (sent > 0 || skipped > 0) {
      console.log(`[digest] tick ${occurrence} ${String(hour).padStart(2, "0")}:00 UTC — sent=${sent} alreadyClaimed=${skipped}`);
    }
  } catch (e) {
    console.error("[digest] scheduler tick error:", e);
  }
}

/** Start the weekly digest scheduler (hourly tick + a check at boot for catch-up). */
export function startDigestScheduler(): void {
  // Check shortly after boot so a missed window (server was down) still sends.
  setTimeout(() => { void tick(); }, 30_000);
  setInterval(() => { void tick(); }, 60 * 60 * 1000).unref();
  console.log(`[digest] scheduler armed — hourly tick, per-user slots (default day ${DIGEST_DAY} at ${String(DIGEST_HOUR).padStart(2, "0")}:00 UTC)`);
}
