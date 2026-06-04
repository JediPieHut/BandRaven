import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const authSource = await readFile(resolve(root, "br/auth.js"), "utf8");

test("forgot password copy is self-serve and enumeration-safe", () => {
  assert.ok(authSource.includes("Check your inbox"), "reset confirmation points users to email");
  assert.ok(authSource.includes("If that email has a BandRaven account"), "reset confirmation does not reveal account existence");
  assert.equal(authSource.includes("Check with your admin"), false, "beta admin reset copy is not shown");
});
