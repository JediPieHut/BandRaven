import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const core = await readFile(resolve(root, "br/core.css"), "utf8");
const screens = await readFile(resolve(root, "br/screens.css"), "utf8");
const app = await readFile(resolve(root, "br/app.js"), "utf8");
const settings = await readFile(resolve(root, "br/settings.js"), "utf8");
const auth = await readFile(resolve(root, "br/auth.js"), "utf8");
const html = await readFile(resolve(root, "BandRaven.html"), "utf8");
const releases = await readFile(resolve(root, "br/releases.js"), "utf8");

test("§4 teal and amber accent themes are defined with all accent vars", () => {
  ["teal", "amber"].forEach((name) => {
    const block = core.match(new RegExp(`\\[data-accent="${name}"\\]\\s*\\{[^}]*\\}`))?.[0] || "";
    assert.ok(block, `${name} theme block exists`);
    ["--accent:", "--accent-h:", "--accent-d:", "--accent-line:"].forEach((v) => {
      assert.ok(block.includes(v), `${name} defines ${v}`);
    });
  });
  assert.ok(app.includes('"teal"') && app.includes('"amber"'), "setAccent knows teal + amber");
  assert.ok(settings.includes("accent-swatch") && settings.includes("Appearance"), "settings has an accent picker");
});

test("§5 keyboard shortcuts + modal are wired", () => {
  assert.ok(app.includes("openKbModal") && app.includes("SHORTCUTS"), "shortcut modal + map exist");
  assert.ok(app.includes("kbFocus"), "j/k card focus helper exists");
  assert.ok(app.includes('rel-card--focused'), "focused-card class used");
  assert.ok(screens.includes(".rel-card--focused"), "focused-card styled");
  assert.ok(app.includes('nav = {') || app.includes('"releases"'), "g-sequence navigation map present");
  assert.match(html, /<dialog id="kbShortcutsModal"/);
  assert.doesNotMatch(html, /kbHelpBtn|rail-help/);
  assert.match(settings, /id="kbHelpBtn"[^>]*>Keyboard shortcuts<\/button>/);
  assert.ok(core.includes(".kb-modal"), "modal styled");
});

test("§6 onboarding wizard remains available for preview but does not run on sign-in", () => {
  assert.ok(auth.includes("BR.showOnboarding = function"), "onboarding entrypoint exists");
  // Four-step wizard (not the old blank-slate stub).
  ["step0", "step1", "step2", "step3"].forEach((s) => assert.ok(auth.includes(s), `${s} present`));
  assert.equal(auth.includes("New users skip onboarding and go straight into the app"), false, "blank-slate stub removed");
  assert.ok(app.includes('else if (b.dataset.r === "onb") BR.showOnboarding()'), "explicit preview still opens the wizard");
  assert.doesNotMatch(auth, /BR\.showOnboarding\(\)|data-m="register"|\bafConfirm\b|API\.register\(/, "auth cannot start onboarding or register");
  assert.ok(auth.includes("BR.follow.mount(") && auth.includes("startReleaseSync"), "reuses confirmed follow and release sync");
  assert.doesNotMatch(auth, /window\.API\.(?:ingestArtists|syncArtists)\b/, "onboarding must not fall back to name-only matching");
  assert.ok(app.includes("onboarded: state.onboarded"), "onboarded flag is persisted");
});

test("an active release search survives a grid re-render", () => {
  assert.ok(releases.includes("function applyRelSearch"), "search filter is reusable");
  // renderGrid must re-apply the active search after rebuilding the grid.
  const rg = releases.indexOf("function renderGrid");
  const apply = releases.indexOf("applyRelSearch(scope)", rg);
  assert.ok(rg > -1 && apply > rg, "renderGrid re-applies the search filter");
});

test("motion polish adds reduced-motion-guarded tactile feedback", () => {
  assert.ok(core.includes(".rel-card-action:active") || core.includes(".rel-act:active"), "press feedback on actions");
  assert.ok(core.includes(".rel-fpill:active"), "press feedback on filter pills");
  // Guarded so reduced-motion users opt out.
  const idx = core.indexOf("prefers-reduced-motion");
  assert.ok(idx > -1, "reduced-motion guard present");
});
