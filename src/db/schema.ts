import { pgTable, text, varchar, timestamp, boolean, integer, jsonb, uniqueIndex, index } from "drizzle-orm/pg-core";

/* ══ users ════════════════════════════════════ */
export const users = pgTable("users", {
  id: text("id").primaryKey(),
  email: varchar("email", { length: 320 }).notNull().unique(),
  username: varchar("username", { length: 64 }).notNull().unique(),
  displayName: varchar("display_name", { length: 128 }).notNull(),
  passwordHash: text("password_hash").notNull(),
  isAdmin: boolean("is_admin").notNull().default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("idx_users_email_lower").on(t.email),
  uniqueIndex("idx_users_username_lower").on(t.username),
]);

/* ══ sessions ═════════════════════════════════ */
export const sessions = pgTable("sessions", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  userAgent: text("user_agent"),
  ip: varchar("ip", { length: 64 }),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [
  index("idx_sessions_user").on(t.userId),
]);

/* ══ watchlist_artists ════════════════════════ */
export const watchlistArtists = pgTable("watchlist_artists", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  normalizedName: text("normalized_name").notNull(),
  trackCount: integer("track_count").notNull().default(0),
  syncEnabled: boolean("sync_enabled").notNull().default(true),
  // matching
  matchStatus: text("match_status").notNull().default("unmatched"),
  matchedProvider: text("matched_provider"),
  matchedProviderId: text("matched_provider_id"),
  matchedName: text("matched_name"),
  matchedArtwork: text("matched_artwork"),
  matchedGenre: text("matched_genre"),
  matchedLinks: jsonb("matched_links").$type<Record<string, string>>(),
  matchConfidence: integer("match_confidence"),
  ambiguousCandidates: jsonb("ambiguous_candidates").$type<any[]>(),
  lockedIdentity: boolean("locked_identity").notNull().default(false),
  libraryGenre: text("library_genre"),
  discogsId: integer("discogs_id"),
  lastChecked: timestamp("last_checked"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("idx_wl_artists_user_name").on(t.userId, t.normalizedName),
  index("idx_wl_artists_user").on(t.userId),
  index("idx_wl_artists_match").on(t.userId, t.matchStatus),
]);
