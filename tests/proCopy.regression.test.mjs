import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const appSource = await readFile(resolve(root, "br/app.js"), "utf8");
const authSource = await readFile(resolve(root, "br/auth.js"), "utf8");
const settingsSource = await readFile(resolve(root, "br/settings.js"), "utf8");

test("Pro copy frames payment as support for independent scene tooling", () => {
  assert.ok(appSource.includes("Support the scene"), "upgrade page leads with support framing");
  assert.ok(appSource.includes("fairer discovery"), "upgrade page names the platform mission");
  assert.ok(appSource.includes("more exposure for producers"), "upgrade page names producer exposure");
  assert.ok(appSource.includes("Support monthly"), "checkout button uses support language");
  assert.ok(settingsSource.includes("supporting independent release discovery"), "billing status thanks Pro users");
  assert.ok(authSource.includes("fairer discovery platform"), "public pricing explains the mission");
});
