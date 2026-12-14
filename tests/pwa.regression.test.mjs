import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const manifestRaw = await readFile(resolve(root, "br/manifest.webmanifest"), "utf8");
const swSource = await readFile(resolve(root, "br/sw.js"), "utf8");
const indexSource = await readFile(resolve(root, "src/index.ts"), "utf8");
const htmlSource = await readFile(resolve(root, "BandRaven.html"), "utf8");
const appSource = await readFile(resolve(root, "br/app.js"), "utf8");

test("manifest is valid and scoped to the real shell URL", () => {
  const m = JSON.parse(manifestRaw);
  assert.equal(m.start_url, "/app.html", "start_url targets the served shell, not /");
  assert.equal(m.scope, "/", "scope covers the whole origin");
  assert.equal(m.display, "standalone");
  assert.equal(m.theme_color, "#050505");
  const sizes = m.icons.map((i) => i.sizes);
  assert.ok(sizes.includes("192x192") && sizes.includes("512x512"), "192 and 512 icons declared");
  assert.ok(m.icons.every((i) => i.src.startsWith("/br/icons/")), "icons served from /br/icons");
});

test("service worker uses a network-first shell, refreshes other assets and handles offline APIs", () => {
  assert.ok(swSource.includes('req.mode === "navigate"'), "navigations handled (network-first shell)");
  assert.ok(swSource.includes('cache.match("/app.html")'), "falls back to the current shell cache offline");
  assert.ok(swSource.includes("offline") && swSource.includes("true"), "API failures return an offline JSON payload");
  assert.ok(swSource.includes('url.pathname.startsWith("/br/")'), "assets handled separately");
  assert.ok(swSource.includes("cache.put(req, res.clone())"), "stale-while-revalidate refreshes the cache (survives ?v= versioning)");
});

test("server serves sw.js from root with Service-Worker-Allowed", () => {
  assert.ok(indexSource.includes('app.get("/sw.js"'), "sw.js served from root scope");
  assert.ok(indexSource.includes('"Service-Worker-Allowed": "/"'), "scope is lifted to the whole origin");
  assert.ok(indexSource.includes('app.get("/manifest.webmanifest"'), "manifest served with correct MIME");
  assert.ok(indexSource.includes("application/manifest+json"), "manifest content type set");
});

test("html links the manifest, icons and registers the SW at root scope", () => {
  assert.ok(htmlSource.includes('rel="manifest"'), "manifest linked");
  assert.ok(htmlSource.includes('name="theme-color"'), "theme-color meta present");
  assert.ok(htmlSource.includes('rel="apple-touch-icon"'), "apple touch icon present");
  assert.ok(htmlSource.includes('navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" })'), "SW registered at root scope without using the HTTP cache for updates");
  assert.ok(htmlSource.includes('id="installBanner"'), "install banner markup present");
});

test("install banner gates on session count + dismissal and has an iOS branch", () => {
  assert.ok(appSource.includes("initInstallBanner"), "install banner initialiser exists");
  assert.ok(appSource.includes("beforeinstallprompt"), "captures the Chromium install prompt");
  assert.ok(appSource.includes("br_sessions"), "tracks sessions so the banner waits for the 2nd visit");
  assert.ok(appSource.includes("br_install_dismissed"), "persists dismissal");
  assert.ok(appSource.includes("/iPad|iPhone|iPod/"), "iOS gets the Add-to-Home-Screen hint instead");
});
