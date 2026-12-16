import { and, eq, gte, isNotNull } from "drizzle-orm";
import { db } from "./index.js";
import { releases } from "./schema.js";

// Weekly playlists are based on ordinary discovery time, not publication time.
export function weeklyAppleReleases(userId: string, monday: Date) {
  return db.select({ amEmbedUrl: releases.amEmbedUrl, deepLinks: releases.deepLinks }).from(releases)
    .where(and(eq(releases.userId, userId), gte(releases.createdAt, monday), eq(releases.backfillOnly, false), isNotNull(releases.amEmbedUrl)));
}
