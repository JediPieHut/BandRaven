import { pgTable, text, varchar, timestamp, boolean, integer, jsonb, uniqueIndex, index } from "drizzle-orm/pg-core";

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
  dismissed: boolean("dismissed").default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [
  index("idx_releases_user").on(t.userId),
  index("idx_releases_artist").on(t.artistId),
]);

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

/* ══ events — global live-event catalog ═══════ */
export const eventAreas = pgTable("event_areas", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  normalizedName: text("normalized_name").notNull(),
  country: text("country"),
  region: text("region"),
  source: text("source"),
  sourceAreaId: text("source_area_id"),
  sourceUrl: text("source_url"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("idx_event_areas_norm").on(t.normalizedName),
  index("idx_event_areas_source").on(t.source, t.sourceAreaId),
]);

export const eventVenues = pgTable("event_venues", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  normalizedName: text("normalized_name").notNull(),
  areaId: text("area_id").references(() => eventAreas.id, { onDelete: "set null" }),
  address: text("address"),
  latitude: text("latitude"),
  longitude: text("longitude"),
  source: text("source"),
  sourceVenueId: text("source_venue_id"),
  sourceUrl: text("source_url"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("idx_event_venues_area_norm").on(t.areaId, t.normalizedName),
  index("idx_event_venues_source").on(t.source, t.sourceVenueId),
]);

export const eventSourceRuns = pgTable("event_source_runs", {
  id: text("id").primaryKey(),
  source: text("source").notNull(),
  status: text("status").notNull().default("running"),
  areaId: text("area_id").references(() => eventAreas.id, { onDelete: "set null" }),
  areaName: text("area_name"),
  startedAt: timestamp("started_at").notNull().defaultNow(),
  finishedAt: timestamp("finished_at"),
  eventsDiscovered: integer("events_discovered").notNull().default(0),
  eventsUpserted: integer("events_upserted").notNull().default(0),
  error: text("error"),
  meta: jsonb("meta").$type<Record<string, unknown>>(),
}, (t) => [
  index("idx_event_source_runs_source").on(t.source, t.startedAt),
  index("idx_event_source_runs_area").on(t.areaId),
]);

export const events = pgTable("events", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  normalizedTitle: text("normalized_title").notNull(),
  areaId: text("area_id").references(() => eventAreas.id, { onDelete: "set null" }),
  venueId: text("venue_id").references(() => eventVenues.id, { onDelete: "set null" }),
  startsAt: timestamp("starts_at").notNull(),
  endsAt: timestamp("ends_at"),
  timezone: text("timezone"),
  eventUrl: text("event_url"),
  ticketUrl: text("ticket_url"),
  imageUrl: text("image_url"),
  description: text("description"),
  genre: text("genre"),
  attendance: integer("attendance"),
  source: text("source").notNull(),
  sourceEventId: text("source_event_id").notNull(),
  sourceUpdatedAt: timestamp("source_updated_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("idx_events_source_event").on(t.source, t.sourceEventId),
  index("idx_events_area_date").on(t.areaId, t.startsAt),
  index("idx_events_date").on(t.startsAt),
]);

export const eventLineupArtists = pgTable("event_lineup_artists", {
  id: text("id").primaryKey(),
  eventId: text("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
  artistName: text("artist_name").notNull(),
  normalizedName: text("normalized_name").notNull(),
  sourcePosition: integer("source_position"),
  billing: text("billing"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("idx_event_lineup_unique").on(t.eventId, t.normalizedName),
  index("idx_event_lineup_event").on(t.eventId),
  index("idx_event_lineup_norm").on(t.normalizedName),
]);

export const eventArtistMatches = pgTable("event_artist_matches", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  eventId: text("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
  lineupArtistId: text("lineup_artist_id").notNull().references(() => eventLineupArtists.id, { onDelete: "cascade" }),
  watchlistArtistId: text("watchlist_artist_id").notNull().references(() => watchlistArtists.id, { onDelete: "cascade" }),
  matchedName: text("matched_name").notNull(),
  matchMethod: text("match_method").notNull(),
  confidence: integer("confidence").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("idx_event_artist_matches_unique").on(t.userId, t.lineupArtistId, t.watchlistArtistId),
  index("idx_event_artist_matches_user_event").on(t.userId, t.eventId),
  index("idx_event_artist_matches_artist").on(t.watchlistArtistId),
]);

export const userEventPreferences = pgTable("user_event_preferences", {
  userId: text("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  homeAreaId: text("home_area_id").references(() => eventAreas.id, { onDelete: "set null" }),
  homeAreaName: text("home_area_name"),
  radiusKm: integer("radius_km").notNull().default(80),
  secondaryAreaIds: jsonb("secondary_area_ids").$type<string[]>(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => [
  index("idx_user_event_prefs_area").on(t.homeAreaId),
]);

export const userEventActions = pgTable("user_event_actions", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  eventId: text("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
  saved: boolean("saved").notNull().default(false),
  hidden: boolean("hidden").notNull().default(false),
  dismissedAt: timestamp("dismissed_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("idx_user_event_actions_unique").on(t.userId, t.eventId),
  index("idx_user_event_actions_user").on(t.userId),
]);

export const eventSourcePayloads = pgTable("event_source_payloads", {
  id: text("id").primaryKey(),
  source: text("source").notNull(),
  sourceEventId: text("source_event_id"),
  eventId: text("event_id").references(() => events.id, { onDelete: "cascade" }),
  runId: text("run_id").references(() => eventSourceRuns.id, { onDelete: "set null" }),
  url: text("url"),
  payload: jsonb("payload").$type<Record<string, unknown>>(),
  rawText: text("raw_text"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [
  index("idx_event_payloads_event").on(t.eventId),
  index("idx_event_payloads_run").on(t.runId),
  index("idx_event_payloads_source").on(t.source, t.sourceEventId),
]);
