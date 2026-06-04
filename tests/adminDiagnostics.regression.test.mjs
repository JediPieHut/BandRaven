import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const indexSource = await readFile(resolve(root, "src/index.ts"), "utf8");
const adminSource = await readFile(resolve(root, "br/admin.js"), "utf8");
const apiSource = await readFile(resolve(root, "br/api.js"), "utf8");
const screensSource = await readFile(resolve(root, "br/screens.css"), "utf8");

test("owner diagnostics endpoint reports launch readiness, database, and matching counters", () => {
  assert.ok(indexSource.includes('app.get("/admin/diagnostics"'), "admin diagnostics route is registered");
  assert.ok(indexSource.includes("requireAdmin(c)"), "admin diagnostics remains owner-gated");
  assert.ok(indexSource.includes("getLaunchReadinessStatus()"), "launch readiness status is included");
  assert.ok(indexSource.includes("SELECT 1 AS ok"), "database readiness probe is included");
  assert.ok(indexSource.includes("getReleaseMatchingMetrics()"), "matching telemetry is included");
});

test("admin frontend loads and renders launch diagnostics", () => {
  assert.ok(apiSource.includes("adminDiagnostics"), "API helper exists");
  assert.ok(apiSource.includes('fetch("/admin/diagnostics"'), "API helper calls the owner endpoint");
  assert.ok(adminSource.includes("renderDiagnostics"), "admin diagnostics renderer exists");
  assert.ok(adminSource.includes("Launch Diagnostics"), "admin panel labels the diagnostics section");
  assert.ok(adminSource.includes("adminDiagnostics()"), "admin load requests diagnostics");
  assert.ok(adminSource.includes("totalLookups"), "matching counters are rendered");
});

test("admin diagnostics has dedicated layout styles", () => {
  assert.ok(screensSource.includes(".admin-diagnostics"), "diagnostics container is styled");
  assert.ok(screensSource.includes(".admin-diagnostic-services"), "service chips are styled");
  assert.ok(screensSource.includes(".admin-note.warn"), "warning notes are styled");
});
