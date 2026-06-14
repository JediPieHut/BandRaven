// Pure-logic unit tests for the digest config + scheduler timing (no DB needed —
// these functions don't touch the connection). Runs against compiled output, so
// it depends on `npm run build` having produced dist/ (which `npm test` does).
import assert from "node:assert/strict";
import test from "node:test";

import { getDigestConfig, mostRecentSlot } from "../dist/services/digest.js";

test("getDigestConfig: explicit config is respected, custom recipient ignored", () => {
  const u = {
    email: "owner@account.com",
    preferences: { digest: { enabled: true, dayOfWeek: 3, hour: 10, email: "attacker@evil.com" } },
  };
  const cfg = getDigestConfig(u);
  assert.equal(cfg.enabled, true);
  assert.equal(cfg.dayOfWeek, 3);
  assert.equal(cfg.hour, 10);
  assert.equal(cfg.email, "owner@account.com", "always sends to the verified account email");
});

test("getDigestConfig: legacy weekly opt-in honours the email master switch", () => {
  const base = "a@b.com";
  assert.equal(getDigestConfig({ email: base, preferences: { weekly: true } }).enabled, true);
  assert.equal(
    getDigestConfig({ email: base, preferences: { weekly: true, email: false } }).enabled,
    false,
    "disabling all email also disables the digest",
  );
  assert.equal(getDigestConfig({ email: base, preferences: {} }).enabled, false);
});

test("getDigestConfig: digest.enabled=false wins over a legacy weekly flag", () => {
  const cfg = getDigestConfig({ email: "a@b.com", preferences: { weekly: true, digest: { enabled: false } } });
  assert.equal(cfg.enabled, false);
});

test("getDigestConfig: out-of-range day/hour are clamped", () => {
  const cfg = getDigestConfig({ email: "a@b.com", preferences: { digest: { enabled: true, dayOfWeek: 99, hour: -3 } } });
  assert.ok(cfg.dayOfWeek >= 0 && cfg.dayOfWeek <= 6);
  assert.ok(cfg.hour >= 0 && cfg.hour <= 23);
});

test("mostRecentSlot: returns the matching slot at or before now, within a week", () => {
  const now = new Date(Date.UTC(2026, 5, 17, 12, 0, 0));
  const slot = mostRecentSlot(1, 8, now);
  assert.ok(slot, "a slot is found");
  assert.equal(slot.getUTCDay(), 1);
  assert.equal(slot.getUTCHours(), 8);
  assert.ok(slot.getTime() <= now.getTime());
  assert.ok(now.getTime() - slot.getTime() < 8 * 24 * 3600 * 1000);
});

test("mostRecentSlot: an earlier-today slot is due (downtime catch-up)", () => {
  const now = new Date(Date.UTC(2026, 5, 15, 14, 0, 0)); // 14:00 UTC
  const slot = mostRecentSlot(now.getUTCDay(), 8, now);   // today @ 08:00 < now
  assert.equal(slot.toISOString().slice(0, 10), now.toISOString().slice(0, 10), "same calendar day");
  assert.equal(slot.getUTCHours(), 8);
});

test("mostRecentSlot: a slot later today is not yet due (rolls back a week)", () => {
  const now = new Date(Date.UTC(2026, 5, 15, 6, 0, 0)); // 06:00 UTC, slot @ 08:00 is future
  const slot = mostRecentSlot(now.getUTCDay(), 8, now);
  assert.ok(slot.getTime() < now.getTime());
  assert.equal(slot.getUTCHours(), 8);
  assert.equal(slot.getUTCDay(), now.getUTCDay());
  const diffDays = (now.getTime() - slot.getTime()) / (24 * 3600 * 1000);
  assert.ok(diffDays >= 6 && diffDays <= 7, "rolled back about a week");
});
