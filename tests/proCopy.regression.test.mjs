import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const appSource = await readFile(resolve(root, "br/app.js"), "utf8");
const authSource = await readFile(resolve(root, "br/auth.js"), "utf8");
const settingsSource = await readFile(resolve(root, "br/settings.js"), "utf8");

test("Pro copy is honest founder-support framing with concrete plan gates", () => {
  assert.ok(appSource.includes("built and run by one person"), "upgrade page leads with founder context");
  assert.ok(appSource.includes("Support monthly"), "checkout button uses support language");
  assert.ok(appSource.includes("Unlimited artists and labels") || appSource.includes("unlimited artists and labels"), "upgrade page names concrete gates");
  assert.ok(appSource.includes("Lookback window"), "comparison table includes the lookback gate");
  assert.equal(appSource.includes("fairer discovery"), false, "no platform-mission overpromise on upgrade page");
  assert.ok(settingsSource.includes("one-person project"), "billing status thanks Pro users in founder terms");
});

test("landing copy targets artists + labels, not broad music-lover positioning", () => {
  assert.ok(authSource.includes("artists and labels you actually follow"), "hero eyebrow leads with artists + labels");
  assert.ok(authSource.includes("boring checking"), "lede frames the product as automated checking");
  assert.ok(authSource.includes("Source links"), "proof points name source links");
  assert.equal(authSource.includes("for music lovers"), false, "no broad music-lover positioning");
  assert.equal(authSource.includes("fairer discovery platform"), false, "no platform-mission overpromise on landing");
  assert.ok(authSource.includes("$60/year"), "yearly price is visible on the landing page");
  assert.ok(authSource.includes("10 artists and 2 labels"), "free tier limits are stated honestly");
});

test("landing copy avoids banned hype vocabulary", () => {
  for (const banned of ["AI-powered", "revolutionary", "game-changing", "personalized discovery", "never miss"]) {
    assert.equal(authSource.toLowerCase().includes(banned.toLowerCase()), false, `landing avoids "${banned}"`);
  }
});
