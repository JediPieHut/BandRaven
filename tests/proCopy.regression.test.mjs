import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const appSource = await readFile(resolve(root, "br/app.js"), "utf8");
const authSource = await readFile(resolve(root, "br/auth.js"), "utf8");
const settingsSource = await readFile(resolve(root, "br/settings.js"), "utf8");
const htmlSource = await readFile(resolve(root, "BandRaven.html"), "utf8");

test("portfolio mode replaces checkout and pricing with a personal-project notice", () => {
  assert.match(settingsSource, /BandRaven is a personal project, so there is nothing to pay for\. Every feature is switched on for existing accounts\./);
  assert.doesNotMatch(appSource + settingsSource + authSource, /Go Pro|Support monthly|Support yearly|\$6|Start free|Start following|id="pricing"/);
  assert.doesNotMatch(appSource, /pages\.upgrade|showUpgradeModal|billing_error|Subscribed!/);
  assert.doesNotMatch(htmlSource + authSource + settingsSource, /gtag|googletagmanager|cookieBanner|brOpenCookieSettings/);
});

test("landing copy targets artists + labels, not broad music-lover positioning", () => {
  assert.ok(authSource.includes("artists and labels you actually follow"), "hero eyebrow leads with artists + labels");
  assert.ok(authSource.includes("boring checking"), "lede frames the product as automated checking");
  assert.ok(authSource.includes("Source links"), "proof points name source links");
  assert.equal(authSource.includes("for music lovers"), false, "no broad music-lover positioning");
  assert.equal(authSource.includes("fairer discovery platform"), false, "no platform-mission overpromise on landing");
  assert.match(authSource, /href="https:\/\/jedipiehut\.com\/#bandraven-case">Read the case study<\/a>/);
  assert.match(authSource, /I built BandRaven as a DJ, to keep up with new music from the artists and labels I follow\. It is a personal project and I am not taking new sign-ups\. If you already have an account, you can still sign in here\./);
});

test("landing copy avoids banned hype vocabulary", () => {
  for (const banned of ["AI-powered", "revolutionary", "game-changing", "personalized discovery", "never miss"]) {
    assert.equal(authSource.toLowerCase().includes(banned.toLowerCase()), false, `landing avoids "${banned}"`);
  }
});
