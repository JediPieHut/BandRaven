import { check, foreignKey, index, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import type { Category, Evidence, Phase } from "../services/signalEvidence.js";

export type ReviewStatus = "pending" | "confirmed" | "dismissed";
export type SubmissionStatus = "pending" | "accepted" | "declined";
export type FollowKind = "artist" | "label";
export type FollowPreferences = { aliases: string[]; enabled: boolean; remixes: boolean; compilations: boolean; unknown: boolean };

export function defineSignalsSchema(users: { id: import("drizzle-orm/pg-core").AnyPgColumn }) {
  const signalReleases = pgTable("signal_releases", {
    id: text("id").notNull(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    identity: text("identity"),
    title: text("title").notNull(),
    artist: text("artist"),
    label: text("label"),
    url: text("url"),
    releaseDate: text("release_date"),
    phase: text("phase").$type<Phase>().notNull(),
    category: text("category").$type<Category>().notNull(),
    confidence: text("confidence").$type<Evidence["confidence"]>().notNull(),
    status: text("status").$type<ReviewStatus>().notNull().default("pending"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  }, t => [
    primaryKey({ columns: [t.userId, t.id] }),
    uniqueIndex("idx_signal_identity").on(t.userId, t.identity),
    index("idx_signal_status").on(t.userId, t.status, t.updatedAt),
    check("signal_release_status", sql`${t.status} IN ('pending','confirmed','dismissed')`),
  ]);
  const signalEvidence = pgTable("signal_evidence", {
    userId: text("user_id").notNull(),
    releaseId: text("release_id").notNull(),
    fingerprint: text("fingerprint").notNull(),
    detail: jsonb("detail").$type<Evidence>().notNull(),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
  }, t => [
    primaryKey({ columns: [t.userId, t.fingerprint] }),
    foreignKey({ name: "signal_evidence_release", columns: [t.userId, t.releaseId], foreignColumns: [signalReleases.userId, signalReleases.id] }).onDelete("cascade"),
    index("idx_signal_evidence_release").on(t.userId, t.releaseId, t.addedAt),
  ]);
  const signalFollowPrefs = pgTable("signal_follow_prefs", {
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").$type<FollowKind>().notNull(),
    followId: text("follow_id").notNull(),
    settings: jsonb("settings").$type<FollowPreferences>().notNull(),
  }, t => [primaryKey({ columns: [t.userId, t.kind, t.followId] }), check("signal_follow_kind", sql`${t.kind} IN ('artist','label')`)]);
  const signalSubmissions = pgTable("signal_submissions", {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").$type<FollowKind>().notNull(),
    type: text("type").$type<"submission" | "claim">().notNull(),
    name: text("name").notNull(),
    url: text("url").notNull(),
    note: text("note").notNull(),
    status: text("status").$type<SubmissionStatus>().notNull().default("pending"),
    reviewNote: text("review_note"),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  }, t => [
    index("idx_signal_submission_user").on(t.userId, t.createdAt),
    index("idx_signal_submission_queue").on(t.status, t.createdAt),
    check("signal_submission_status", sql`${t.status} IN ('pending','accepted','declined')`),
    check("signal_submission_kind", sql`${t.kind} IN ('artist','label')`),
    check("signal_submission_type", sql`${t.type} IN ('submission','claim')`),
  ]);
  return { signalReleases, signalEvidence, signalFollowPrefs, signalSubmissions };
}
