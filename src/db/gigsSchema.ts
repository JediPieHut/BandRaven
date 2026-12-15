import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, jsonb, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { users } from './schema.js';
import type { Gig } from '../services/gigCalendar.js';

// Keep schema tooling aware of tables created by the runtime migration.
export const gigPreferences = pgTable('gig_preferences', {
  userId: text('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  enabled: boolean('enabled').notNull(),
  city: text('city').notNull(),
  areas: text('areas').array().notNull(),
});

export const gigSources = pgTable('gig_sources', {
  id: uuid('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  sourceKey: text('source_key').notNull(),
  mode: text('mode').notNull(),
  details: jsonb('details').notNull(),
  attemptedAt: timestamp('attempted_at', { withTimezone: true }),
  refreshedAt: timestamp('refreshed_at', { withTimezone: true }),
  lastError: text('last_error'),
  skipped: integer('skipped').notNull().default(0),
}, t => [
  check('gig_sources_mode_check', sql`${t.mode} IN ('manual','file','feed')`),
  unique('gig_sources_user_id_source_key_key').on(t.userId, t.sourceKey),
  index('gig_sources_due').on(t.attemptedAt).where(sql`${t.mode}='feed'`),
]);

export const gigEvents = pgTable('gig_events', {
  id: uuid('id').primaryKey(),
  sourceId: uuid('source_id').notNull().references(() => gigSources.id, { onDelete: 'cascade' }),
  externalId: text('external_id').notNull(),
  sequence: integer('sequence').notNull(),
  stamp: text('stamp').notNull(),
  gig: jsonb('gig').$type<Gig>(),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  cancelled: boolean('cancelled').notNull(),
}, t => [unique('gig_events_source_id_external_id_key').on(t.sourceId, t.externalId)]);

export const gigAlerts = pgTable('gig_alerts', {
  id: uuid('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  eventId: uuid('event_id').notNull().references(() => gigEvents.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  gig: jsonb('gig').$type<Gig>().notNull(),
  revision: integer('revision').notNull().default(1),
  seen: boolean('seen').notNull().default(false),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  check('gig_alerts_kind_check', sql`${t.kind} IN ('new','updated','cancelled')`),
  unique('gig_alerts_user_id_event_id_key').on(t.userId, t.eventId),
  index('gig_alerts_user_time').on(t.userId, t.occurredAt.desc()),
]);
