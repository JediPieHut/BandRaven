import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import type { HonoVariables } from "../types.js";
import { sessionMiddleware } from "../middleware/session.js";
import { permissionsFor } from "../utils/accessPolicy.js";
import { categories, evidenceUrl, parsePaste, phases, validDate } from "../services/signalEvidence.js";
import { maxFeedBytes, parseFeed } from "../services/signalFeeds.js";
import { creditProfile } from "../services/creditIdentity.js";
import { getMailSignalSettings, setMailSignalMode, syncMailboxReleaseSignals } from "../services/signalMail.js";
import { decideSubmission, getFollows, getSignal, ingestEvidence, listSignals, listSubmissions, removeSignal, reviewSignal, saveFollow, submitPublisher } from "../services/signals.js";

export const signalsRoutes = new Hono<{ Variables: HonoVariables }>();
signalsRoutes.onError((error, c) => {
  if (error instanceof HTTPException && error.status === 400) return c.json({ error: "Check the form and try again." }, 400);
  // SQL and import errors can carry private values. Do not log them here.
  console.error("[signals] Request failed");
  return c.json({ error: "Could not save or load release signals. Try again." }, 500);
});
signalsRoutes.use("*", async (c, next) => {
  c.header("Cache-Control", "private, no-store");
  await next();
});
signalsRoutes.use("*", sessionMiddleware);
signalsRoutes.use("*", async (c, next) => {
  if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method)) {
    const origin = c.req.header("Origin");
    if (c.req.header("Sec-Fetch-Site") === "cross-site" || (origin && (!URL.canParse(origin) || new URL(origin).host !== new URL(c.req.url).host))) {
      return c.json({ error: "Use this form from BandRaven." }, 403);
    }
  }
  await next();
});
signalsRoutes.use("*", bodyLimit({ maxSize: 1_000_000, onError: c => c.json({ error: "This import is too large." }, 413) }));
signalsRoutes.use("/review/*", async (c, next) => {
  if (!permissionsFor(c.var.user).canAccessAdmin) return c.json({ error: "Not found" }, 404);
  await next();
});
signalsRoutes.use("/email/*", async (c, next) => {
  if (!permissionsFor(c.var.user).canImportBandcampEmail) return c.json({ error: "Not found" }, 404);
  await next();
});

const wellFormed = (s: string) => !s.includes("\0") && Buffer.from(s).toString() === s;
const short = z.string().trim().min(1).max(300).refine(wellFormed, "Remove unsupported characters.");
const note = z.string().trim().min(1).max(2000).refine(wellFormed, "Remove unsupported characters.");
const url = z.string().trim().max(2000).refine(s => !!evidenceUrl(s), "Use a valid HTTPS link.").transform(s => evidenceUrl(s)!);
const date = z.string().refine(s => !!validDate(s), "Use a valid release date.");
const kinds = z.enum(["artist", "label"]);
const statuses = z.enum(["pending", "confirmed", "dismissed"]);
const details = z.object({ title: short, artist: short.nullable(), label: short.nullable(), phase: z.enum(phases), category: z.enum(categories), releaseDate: date.nullable() });
const page = z.coerce.number().int().min(1).max(100_000).optional().default(1);
const query = z.object({ page, status: statuses.default("pending") });
const check = <Schema extends z.ZodType>(schema: Schema) => zValidator("json", schema, (result, c) => {
  if (!result.success) return c.json({ error: result.error.issues[0]?.message || "Check the form and try again." }, 400);
});

for (const view of ["inbox", "upcoming", "radar"] as const) {
  signalsRoutes.get(`/${view}`, zValidator("query", query), async c => {
    const { page, status } = c.req.valid("query");
    return c.json(await listSignals(c.var.userId, view, page, status));
  });
}

signalsRoutes.get("/items/:id", async c => {
  const result = await getSignal(c.var.userId, c.req.param("id"));
  return result ? c.json(result) : c.json({ error: "Release not found." }, 404);
});
signalsRoutes.patch("/items/:id", check(details.extend({ status: statuses }).partial().strict().refine(o => Object.keys(o).length > 0)), async c => {
  const item = await reviewSignal(c.var.userId, c.req.param("id"), c.req.valid("json"));
  return item ? c.json({ item }) : c.json({ error: "Release not found." }, 404);
});
signalsRoutes.delete("/items/:id", async c => {
  const removed = await removeSignal(c.var.userId, c.req.param("id"));
  return removed ? c.json({ ok: true }) : c.json({ error: "Release not found." }, 404);
});

signalsRoutes.post("/paste", check(details.omit({ label: true, artist: true, releaseDate: true }).partial().extend({
  text: z.string().trim().max(20_000).default(""), artist: short.optional(), label: short.optional(), releaseDate: date.optional(), url: url.optional(),
  artistProfile: z.string().trim().max(2000).optional(),
}).strict()), async c => {
  const { artistProfile, ...input } = c.req.valid("json");
  const entry = parsePaste(input);
  if (!entry) return c.json({ error: "Paste a release notice, add a title or paste a release link with a title." }, 400);
  if (artistProfile) {
    const profile = creditProfile("artist", artistProfile);
    if (!input.artist || !profile) return c.json({ error: "Enter the credited artist name and a Discogs, Apple Music or MusicBrainz artist profile link." }, 400);
    entry.artistProfile = profile.url;
  }
  return c.json(await ingestEvidence(c.var.userId, [entry]));
});
signalsRoutes.post("/feeds/import", check(z.object({ xml: z.string().min(1).max(maxFeedBytes), label: short.optional() }).strict()), async c => {
  const { xml, label } = c.req.valid("json");
  let entries;
  try { entries = parseFeed(xml, label); }
  catch (error) { return c.json({ error: (error as Error).message }, 400); }
  return c.json(await ingestEvidence(c.var.userId, entries));
});

signalsRoutes.get("/email", async c => c.json(await getMailSignalSettings(c.var.userId)));
signalsRoutes.patch("/email", check(z.object({ mode: z.enum(["off", "manual", "scheduled"]) }).strict()), async c => {
  const settings = await setMailSignalMode(c.var.userId, c.req.valid("json").mode);
  return settings ? c.json(settings) : c.json({ error: "Connect a supported TLS mailbox in Bandcamp first." }, 409);
});
signalsRoutes.post("/email/sync", async c => {
  const run = await syncMailboxReleaseSignals(c.var.userId);
  if (run.status === "failed") return c.json({ error: "Could not scan this mailbox. Check the connection in Bandcamp." }, 502);
  if (run.status === "unavailable") return c.json({ error: "Enable release email first. If you just ran a scan, wait a minute and try again." }, 409);
  return c.json(run);
});

signalsRoutes.get("/preferences", async c => c.json({ follows: await getFollows(c.var.userId) }));
signalsRoutes.put("/preferences/:kind/:id", check(z.object({ aliases: z.array(short).max(20), enabled: z.boolean(), remixes: z.boolean(), compilations: z.boolean(), unknown: z.boolean() }).partial().strict()), async c => {
  const kind = kinds.safeParse(c.req.param("kind"));
  if (!kind.success) return c.json({ error: "Follow not found." }, 404);
  const follow = await saveFollow(c.var.userId, kind.data, c.req.param("id"), c.req.valid("json"));
  return follow ? c.json({ follow }) : c.json({ error: "Follow not found." }, 404);
});

signalsRoutes.get("/submissions", zValidator("query", z.object({ page })), async c => c.json(await listSubmissions(c.var.userId, c.req.valid("query").page)));
signalsRoutes.post("/submissions", check(z.object({ kind: kinds, type: z.enum(["submission", "claim"]), name: short, url, note }).strict()), async c => {
  const result = await submitPublisher(c.var.userId, c.req.valid("json"));
  return result.error ? c.json({ error: result.error }, 409) : c.json({ item: result.item }, 201);
});
signalsRoutes.get("/review", zValidator("query", z.object({ page })), async c => c.json(await listSubmissions(c.var.userId, c.req.valid("query").page, true)));
signalsRoutes.patch("/review/:id", check(z.object({ status: z.enum(["accepted", "declined"]), reviewNote: note.optional() }).strict()), async c => {
  const { status, reviewNote } = c.req.valid("json");
  const item = await decideSubmission(c.var.userId, c.req.param("id"), status, reviewNote);
  return item ? c.json({ item }) : c.json({ error: "This request is not available for review." }, 404);
});
