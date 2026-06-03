/**
 * Weekly release digest — builds and sends each opted-in user a summary of the
 * releases that dropped in the last 7 days from the artists and labels they
 * follow, and a self-contained scheduler that runs it weekly.
 *
 * The scheduler is in-process and DB-backed (digest_runs): it claims each
 * scheduled occurrence exactly once, so it survives restarts and never
 * double-sends, with no external cron required. A single Railway web service is
 * enough. The /admin/digest HTTP endpoint can still trigger a run manually.
 */
import { db } from "../db/index.js";
import { users, releases, digestRuns } from "../db/schema.js";
import { eq, and, gte, lte, desc } from "drizzle-orm";
import { sendWeeklyDigest, type DigestRelease } from "../utils/email.js";

export interface DigestResult { sent: number; skipped: number; failed: number; }

/** Build and send the weekly digest to every opted-in, verified user. */
export async function runWeeklyDigest(): Promise<DigestResult> {
  const cutoff = new Date();
  cutoff.setUTCDate(cutoff.getUTCDate() - 7);
  const cutoffStr = cutoff.toISOString().slice(0, 10);
  const todayStr = new Date().toISOString().slice(0, 10);

  const allUsers = await db.select().from(users);
  let sent = 0, skipped = 0, failed = 0;

  for (const u of allUsers) {
    const prefs = (u.preferences as Record<string, unknown>) || {};
    // Opt-in only, and never email an unverified address.
    if (!prefs.email || !prefs.weekly) { skipped++; continue; }
    if (u.emailVerified === false) { skipped++; continue; }

    try {
      // Releases dated within the last 7 days, from this user's radar (covers
      // both artist-followed and label-followed releases — both live in the
      // releases table scoped by userId). Future-dated entries are excluded.
      const rows = await db.select().from(releases)
        .where(and(
          eq(releases.userId, u.id),
          eq(releases.dismissed, false),
          gte(releases.releaseDate, cutoffStr),
          lte(releases.releaseDate, todayStr),
        ))
        .orderBy(desc(releases.releaseDate))
        .limit(80);

      // Dedupe by artist + title (artist and label syncs can both surface the
      // same release).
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

      if (!items.length) { skipped++; continue; }
      await sendWeeklyDigest(u.email, u.displayName, items);
      sent++;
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

const DIGEST_DAY = clampInt(process.env.DIGEST_DAY, 1, 0, 6);   // 0=Sun … 6=Sat, default Monday
const DIGEST_HOUR = clampInt(process.env.DIGEST_HOUR, 9, 0, 23); // UTC hour, default 09:00

function clampInt(raw: string | undefined, dflt: number, min: number, max: number): number {
  const n = parseInt(String(raw ?? ""), 10);
  if (!Number.isFinite(n)) return dflt;
  return Math.max(min, Math.min(max, n));
}

/** The most recent DIGEST_DAY @ DIGEST_HOUR (UTC) at or before `now`. */
function lastScheduledOccurrence(now: Date): Date {
  const d = new Date(now);
  d.setUTCHours(DIGEST_HOUR, 0, 0, 0);
  // Walk back at most 7 days until the weekday matches and it's not in the future.
  for (let i = 0; i < 8; i++) {
    if (d.getUTCDay() === DIGEST_DAY && d.getTime() <= now.getTime()) return d;
    d.setUTCDate(d.getUTCDate() - 1);
    d.setUTCHours(DIGEST_HOUR, 0, 0, 0);
  }
  return d;
}

/** Atomically claim a run key. Returns true only for the caller that inserts it. */
async function claimRun(runKey: string): Promise<boolean> {
  const claimed = await db.insert(digestRuns)
    .values({ runKey, ranAt: new Date() })
    .onConflictDoNothing()
    .returning({ runKey: digestRuns.runKey });
  return claimed.length > 0;
}

async function tick(): Promise<void> {
  try {
    const occurrence = lastScheduledOccurrence(new Date());
    // Key by the occurrence instant — a new key each scheduled run; restarts
    // within the same window resolve to the same key and so never re-send.
    const runKey = `digest:${occurrence.toISOString().slice(0, 13)}`; // YYYY-MM-DDTHH
    if (!(await claimRun(runKey))) return;
    console.log(`[digest] starting scheduled run ${runKey}`);
    const res = await runWeeklyDigest();
    await db.update(digestRuns)
      .set({ sent: res.sent, skipped: res.skipped })
      .where(eq(digestRuns.runKey, runKey));
    console.log(`[digest] run ${runKey} complete — sent=${res.sent} skipped=${res.skipped} failed=${res.failed}`);
  } catch (e) {
    console.error("[digest] scheduler tick error:", e);
  }
}

/** Start the weekly digest scheduler (hourly tick + a check at boot for catch-up). */
export function startDigestScheduler(): void {
  // Check shortly after boot so a missed window (server was down) still sends.
  setTimeout(() => { void tick(); }, 30_000);
  setInterval(() => { void tick(); }, 60 * 60 * 1000).unref();
  console.log(`[digest] scheduler armed — weekly on day ${DIGEST_DAY} at ${String(DIGEST_HOUR).padStart(2, "0")}:00 UTC`);
}
