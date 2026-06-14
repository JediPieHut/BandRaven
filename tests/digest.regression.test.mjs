import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const digestSource = await readFile(resolve(root, "src/services/digest.ts"), "utf8");
const indexSource = await readFile(resolve(root, "src/index.ts"), "utf8");
const settingsSource = await readFile(resolve(root, "br/settings.js"), "utf8");
const apiSource = await readFile(resolve(root, "br/api.js"), "utf8");

test("digest service exposes per-user send + config helpers", () => {
  assert.ok(digestSource.includes("export function getDigestConfig"), "getDigestConfig is exported");
  assert.ok(digestSource.includes("export async function sendDigestForUser"), "sendDigestForUser is exported");
  assert.ok(digestSource.includes("export async function runWeeklyDigest"), "runWeeklyDigest remains for manual/admin runs");
  assert.ok(digestSource.includes("export function startDigestScheduler"), "scheduler entrypoint is preserved");
});

test("digest config reads preferences.digest with a legacy weekly fallback", () => {
  assert.ok(digestSource.includes("prefs.digest"), "new settings live under preferences.digest");
  assert.ok(digestSource.includes("prefs.weekly"), "legacy preferences.weekly is still honoured as a fallback");
});

test("scheduler claims a per-user occurrence key (no global single-claim)", () => {
  assert.ok(digestSource.includes("digest:${u.id}:"), "per-user occurrence claim key is used");
  assert.ok(digestSource.includes("cfg.dayOfWeek !== day") && digestSource.includes("cfg.hour !== hour"),
    "scheduler gates each user on their own day/hour slot");
});

test("test-send route is registered and protected", () => {
  assert.ok(indexSource.includes('app.post("/me/digest/test"'), "POST /me/digest/test exists");
  const routeIdx = indexSource.indexOf('"/me/digest/test"');
  const mwIdx = indexSource.indexOf("sessionMiddleware", routeIdx);
  assert.ok(routeIdx > -1 && mwIdx > -1 && mwIdx - routeIdx < 120, "route is guarded by sessionMiddleware");
  assert.ok(indexSource.includes("sendDigestForUser"), "test route delegates to sendDigestForUser");
});

test("settings renders a weekly digest block wired to the API", () => {
  assert.ok(settingsSource.includes("digestBlock"), "digest block render helper exists");
  assert.ok(settingsSource.includes("Weekly digest"), "section is labelled");
  ["digestEnabled", "digestDay", "digestHour", "digestEmail", "digestSave", "digestTest"].forEach((id) => {
    assert.ok(settingsSource.includes(id), `${id} control is present`);
  });
  assert.ok(settingsSource.includes("savePreferences({ digest: digest"), "digest settings persist under preferences.digest");
  assert.ok(settingsSource.includes("sendDigestTest"), "test button calls the API wrapper");
});

test("api client exposes the test-send wrapper", () => {
  assert.ok(apiSource.includes("sendDigestTest"), "API.sendDigestTest is defined");
  assert.ok(apiSource.includes('"/me/digest/test"'), "wrapper targets the test-send route");
});
