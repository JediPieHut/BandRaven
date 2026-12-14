import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const perms = async (email, emailVerified, env) => {
  const policy = await import("../dist/utils/accessPolicy.js").catch(() => null);
  return policy?.permissionsFor({ email, emailVerified }, env);
};

test("private permissions normalize addresses without treating admin and tester as the same role", async () => {
  const env = {
    BANDRAVEN_ADMIN_EMAIL: " OWNER@EXAMPLE.TEST ",
    BANDRAVEN_FEATURE_TESTER_EMAILS: " , Tester@Example.Test , Second@example.test, , ",
  };
  assert.deepEqual(await perms(" owner@example.test ", true, env), { canAccessAdmin: true, canImportBandcampEmail: false });
  assert.deepEqual(await perms("tester@example.test", true, env), { canAccessAdmin: false, canImportBandcampEmail: true });
  assert.deepEqual(await perms("SECOND@EXAMPLE.TEST", true, env), { canAccessAdmin: false, canImportBandcampEmail: true });
  assert.deepEqual(await perms("owner@example.test", false, env), { canAccessAdmin: false, canImportBandcampEmail: false });
  assert.deepEqual(await perms("tester@example.test", false, env), { canAccessAdmin: false, canImportBandcampEmail: false });
  assert.deepEqual(await perms("owner@example.test", true, {}), { canAccessAdmin: false, canImportBandcampEmail: false });
  assert.deepEqual(await perms("", true, { BANDRAVEN_ADMIN_EMAIL: " ", BANDRAVEN_FEATURE_TESTER_EMAILS: ", ," }), { canAccessAdmin: false, canImportBandcampEmail: false });
});

test("the upgraded worker evicts old BandRaven caches and does not prefer cached JavaScript online", async () => {
  const listeners = {};
  const origin = "https://example.test";
  const request = { url: `${origin}/br/app.js?v=fixture`, method: "GET", mode: "no-cors" };
  const current = { status: 200, clone() { return this; } };
  const stale = { status: 200 };
  let online = true;
  const removed = [];
  const installs = [];
  const fetchOptions = [];
  let saved;
  const caches = {
    open: async (key) => ({
      addAll: async (reqs) => installs.push(...reqs),
      match: async () => key === "br-runtime-v2" ? stale : saved,
      put: async (_, response) => { saved = response; },
    }),
    keys: async () => ["br-shell-v2", "br-runtime-v2", "unrelated"],
    delete: async (key) => removed.push(key),
  };
  vm.runInNewContext(await readFile(new URL("../br/sw.js", import.meta.url), "utf8"), {
    URL, Request, Response, caches,
    fetch: async (_, options) => {
      fetchOptions.push(options);
      if (!online) throw new Error("offline");
      return current;
    },
    self: { location: { origin }, addEventListener: (name, fn) => { listeners[name] = fn; },
      skipWaiting: async () => {}, clients: { claim: async () => {} } },
  });
  await new Promise((resolve) => listeners.activate({ waitUntil: resolve }));
  assert.deepEqual(removed, ["br-shell-v2", "br-runtime-v2"]);
  await new Promise((resolve) => listeners.install({ waitUntil: resolve }));
  assert.ok(installs.some((req) => req.cache === "reload" && new URL(req.url).pathname === "/app.html"));
  assert.equal(await new Promise((resolve) => listeners.fetch({ request, respondWith: resolve })), current);
  assert.equal(fetchOptions[0].cache, "no-store");
  assert.equal(saved, current);
  online = false;
  assert.equal(await new Promise((resolve) => listeners.fetch({ request, respondWith: resolve })), current);
});
