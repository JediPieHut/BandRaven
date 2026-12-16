import { pgTable, text, varchar, timestamp, boolean, integer, jsonb, uniqueIndex, index, primaryKey } from "drizzle-orm/pg-core";
import { defineSignalsSchema } from "./signalsSchema.js";
export { gigPreferences, gigSources, gigEvents, gigAlerts } from "./gigsSchema.js";

/* ══ users ════════════════════════════════════ */
export const users = pgTable("users", {
  id: text("id").primaryKey(),
  email: varchar("email", { length: 320 }).notNull().unique(),
  username: varchar("username", { length: 64 }).notNull().unique(),
  displayName: varchar("display_name", { length: 128 }).notNull(),
  passwordHash: text("password_hash").notNull(),
  isAdmin: boolean("is_admin").notNull().default(false),
  avatarUrl: text("avatar_url"),
  twoFactorSecret: text("two_factor_secret"),
  twoFactorEnabled: boolean("two_factor_enabled").notNull().default(false),
  twoFactorVerifiedAt: timestamp("two_factor_verified_at"),
  webauthnChallenge: text("webauthn_challenge"),
  appleDisconnected: boolean("apple_disconnected").notNull().default(false),
  appleUserToken: text("apple_user_token"),
  appleUserTokenExpires: timestamp("apple_user_token_expires"),
  subscriptionStatus: text("subscription_status").notNull().default("free"),
  appliedDiscountCode: text("applied_discount_code"),
  preferences: jsonb("preferences").$type<Record<string, unknown>>(),
  passwordResetToken: text("password_reset_token"),
  passwordResetExpires: timestamp("password_reset_expires"),
  emailVerified: boolean("email_verified").notNull().default(false),
  emailVerifyToken: text("email_verify_token"),
  stripeCustomerId: text("stripe_customer_id"),
  stripeSubscriptionId: text("stripe_subscription_id"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("idx_users_email_lower").on(t.email),
  uniqueIndex("idx_users_username_lower").on(t.username),
]);

/* ══ discount_codes ═══════════════════════════ */
export const discountCodes = pgTable("discount_codes", {
  id: text("id").primaryKey(),
  code: varchar("code", { length: 64 }).notNull().unique(),
  description: text("description"),
  percentOff: integer("percent_off").notNull().default(100),
  maxUses: integer("max_uses"),
  usedCount: integer("used_count").notNull().default(0),
  expiresAt: timestamp("expires_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("idx_discount_codes_code").on(t.code),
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
  matchStatus: text("match_status").notNull().default("unmatched"),
  matchedProvider: text("matched_provider"),
  matchedProviderId: text("matched_provider_id"),
  matchedName: text("matched_name"),
  matchedArtwork: text("matched_artwork"),
  matchedGenre: text("matched_genre"),
  matchedLinks: jsonb("matched_links").$type<Record<string, string>>(),
  matchConfidence: integer("match_confidence"),
  ambiguousCandidates: jsonb("ambiguous_candidates").$type<unknown[]>(),
  lockedIdentity: boolean("locked_identity").notNull().default(false),
  explicitFollow: boolean("explicit_follow"),
  libraryGenre: text("library_genre"),
  discogsId: integer("discogs_id"),
  lastChecked: timestamp("last_checked"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("idx_wl_artists_user_name").on(t.userId, t.normalizedName),
  index("idx_wl_artists_user").on(t.userId),
  index("idx_wl_artists_match").on(t.userId, t.matchStatus),
]);

/* ══ releases ═════════════════════════════════ */
export const releases = pgTable("releases", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  artistId: text("artist_id").references(() => watchlistArtists.id, { onDelete: "set null" }),
  artistName: text("artist_name").notNull(),
  title: text("title").notNull(),
  releaseDate: text("release_date"),
  releaseType: text("release_type").default("Album"),
  source: text("source").default("discogs"),
  coverUrl: text("cover_url"),
  label: text("label"),
  genre: text("genre"),
  deepLinks: jsonb("deep_links").$type<Record<string, string>>(),
  tracks: jsonb("tracks").$type<Array<{ n: number; name: string; dur?: string; previewUrl?: string }>>(),
  amEmbedUrl: text("am_embed_url"),
  isNew: boolean("is_new").default(false),
  backfillOnly: boolean("backfill_only").notNull().default(false),
  dismissed: boolean("dismissed").default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [
  index("idx_releases_user").on(t.userId),
  index("idx_releases_artist").on(t.artistId),
  index("idx_releases_user_feed").on(t.userId, t.releaseDate, t.id),
]);

/* ══ previous release windows ═════════════════ */
export const releaseBackfill = pgTable("release_backfill", {
  userId: text("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  anchor: text("anchor").notNull(),
  until: text("until_day").notNull(),
  targets: text("targets").array().notNull(),
  bridgeBefore: text("bridge_before"),
  bridgeStarts: jsonb("bridge_starts").$type<Record<string, string>>().notNull().default({}),
  resumeOlder: boolean("resume_older").notNull().default(false),
});

export const releaseBackfillJobs = pgTable("release_backfill_jobs", {
  userId: text("user_id").notNull().references(() => releaseBackfill.userId, { onDelete: "cascade" }),
  until: text("until_day").notNull(),
  target: text("target").notNull(),
  cursor: jsonb("cursor").$type<{ page: number; entry: number }>(), // null = complete
  failures: integer("failures").notNull().default(0),
  skipped: boolean("skipped").notNull().default(false),
}, t => [primaryKey({ columns: [t.userId, t.until, t.target] })]);

export const releaseBackfillMembership = pgTable("release_backfill_membership", {
  releaseId: text("release_id").notNull().references(() => releases.id, { onDelete: "cascade" }),
  target: text("target").notNull(),
}, t => [primaryKey({ columns: [t.releaseId, t.target] }), index("idx_release_backfill_target").on(t.target)]);

/* ══ library_labels ═══════════════════════════ */
export const libraryLabels = pgTable("library_labels", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  normalizedName: text("normalized_name").notNull(),
  trackCount: integer("track_count").notNull().default(0),
  syncEnabled: boolean("sync_enabled").notNull().default(true),
  matchStatus: text("match_status").notNull().default("unmatched"),
  matchedProvider: text("matched_provider"),
  matchedProviderId: text("matched_provider_id"),
  matchedName: text("matched_name"),
  matchedArtwork: text("matched_artwork"),
  matchedLinks: jsonb("matched_links").$type<Record<string, string>>(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("idx_lbl_user_name").on(t.userId, t.normalizedName),
  index("idx_lbl_user").on(t.userId),
]);

export const artistOrganisation = pgTable("artist_organisation", {
  followId: text("follow_id").primaryKey().references(() => watchlistArtists.id, { onDelete: "cascade" }),
  starred: boolean("starred").notNull().default(false),
  tags: text("tags").array().notNull().default([]),
});

export const labelOrganisation = pgTable("label_organisation", {
  followId: text("follow_id").primaryKey().references(() => libraryLabels.id, { onDelete: "cascade" }),
  starred: boolean("starred").notNull().default(false),
  tags: text("tags").array().notNull().default([]),
});

/* ══ purchase_items ═══════════════════════════ */
export const purchaseItems = pgTable("purchase_items", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  releaseId: text("release_id").references(() => releases.id, { onDelete: "set null" }),
  artistName: text("artist_name").notNull(),
  title: text("title").notNull(),
  artistNormalized: text("artist_normalized").notNull(),
  titleNormalized: text("title_normalized").notNull(),
  coverUrl: text("cover_url"),
  label: text("label"),
  genre: text("genre"),
  releaseDate: text("release_date"),
  bandcampUrl: text("bandcamp_url"),
  discogsUrl: text("discogs_url"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("idx_purchase_user_release").on(t.userId, t.releaseId),
  uniqueIndex("idx_purchase_user_title").on(t.userId, t.artistNormalized, t.titleNormalized),
  index("idx_purchase_user").on(t.userId),
]);

/* ══ oauth_states (Apple Music OAuth, survives restarts) ═══ */
export const oauthStates = pgTable("oauth_states", {
  state: text("state").primaryKey(),
  kind: text("kind").notNull().default("apple_music"),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [
  index("idx_oauth_states_created").on(t.createdAt),
]);

/* ══ release_catalog (shared global cache) ════ */
export const releaseCatalog = pgTable("release_catalog", {
  id: text("id").primaryKey(),
  artistName: text("artist_name").notNull(),
  artistNormalized: text("artist_normalized").notNull(),
  title: text("title").notNull(),
  titleNormalized: text("title_normalized").notNull(),
  releaseDate: text("release_date"),
  releaseType: text("release_type").default("Album"),
  source: text("source").default("discogs"),
  coverUrl: text("cover_url"),
  label: text("label"),
  genre: text("genre"),
  deepLinks: jsonb("deep_links").$type<Record<string, string>>(),
  tracks: jsonb("tracks").$type<Array<{ n: number; name: string; dur?: string; previewUrl?: string }>>(),
  amEmbedUrl: text("am_embed_url"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [
  index("idx_catalog_artist_norm").on(t.artistNormalized),
  index("idx_catalog_title_norm").on(t.titleNormalized),
  uniqueIndex("idx_catalog_artist_title").on(t.artistNormalized, t.titleNormalized),
]);

/* ══ stripe_webhook_events (idempotency + billing audit) ══ */
export const stripeWebhookEvents = pgTable("stripe_webhook_events", {
  id: text("id").primaryKey(), // Stripe event id (evt_…)
  type: text("type").notNull(),
  summary: text("summary"),
  receivedAt: timestamp("received_at").notNull().defaultNow(),
});

/* ══ digest_runs (weekly digest scheduler dedup) ══ */
export const digestRuns = pgTable("digest_runs", {
  runKey: text("run_key").primaryKey(),
  ranAt: timestamp("ran_at").notNull().defaultNow(),
  sent: integer("sent").notNull().default(0),
  skipped: integer("skipped").notNull().default(0),
});

/* ══ passkeys (WebAuthn credentials) ══════════ */
export const passkeys = pgTable("passkeys", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  credentialId: text("credential_id").notNull(),
  publicKey: text("public_key").notNull(),
  counter: integer("counter").notNull().default(0),
  deviceName: text("device_name"),
  aaguid: text("aaguid"),
  transports: text("transports"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  lastUsedAt: timestamp("last_used_at"),
}, (t) => [
  uniqueIndex("idx_passkeys_cred_id").on(t.credentialId),
  index("idx_passkeys_user").on(t.userId),
]);

/* ══ imap_connections (email imports) ═════════ */
export const imapConnections = pgTable("imap_connections", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  provider: text("provider").notNull().default("custom"),
  host: text("host").notNull(),
  port: integer("port").notNull().default(993),
  secure: boolean("secure").notNull().default(true),
  username: text("username").notNull(),
  passwordEncrypted: text("password_encrypted").notNull(),
  mailbox: text("mailbox").notNull().default("INBOX"),
  enabled: boolean("enabled").notNull().default(true),
  autoSync: boolean("auto_sync").notNull().default(false),
  signalMode: text("signal_mode").$type<"off" | "manual" | "scheduled">().notNull().default("off"),
  signalAttemptAt: timestamp("signal_attempt_at", { withTimezone: true }),
  signalSyncedAt: timestamp("signal_synced_at", { withTimezone: true }),
  signalError: boolean("signal_error").notNull().default(false),
  lastSyncedAt: timestamp("last_synced_at"),
  lastError: text("last_error"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("idx_imap_connections_user").on(t.userId),
  index("idx_imap_connections_enabled").on(t.enabled, t.autoSync),
]);

/* ══ bandcamp_email_imports (dedupe + audit) ══ */
export const bandcampEmailImports = pgTable("bandcamp_email_imports", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  connectionId: text("connection_id").references(() => imapConnections.id, { onDelete: "set null" }),
  mailbox: text("mailbox").notNull().default("INBOX"),
  messageUid: integer("message_uid").notNull(),
  messageId: text("message_id"),
  subject: text("subject"),
  artistName: text("artist_name").notNull(),
  normalizedArtistName: text("normalized_artist_name").notNull(),
  releaseTitle: text("release_title"),
  bandcampUrl: text("bandcamp_url"),
  receivedAt: timestamp("received_at"),
  importedAt: timestamp("imported_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("idx_bc_email_user_msg").on(t.userId, t.mailbox, t.messageUid),
  index("idx_bc_email_user_artist").on(t.userId, t.normalizedArtistName),
]);

export const { signalReleases, signalEvidence, signalFollowPrefs, signalSubmissions } = defineSignalsSchema(users);
