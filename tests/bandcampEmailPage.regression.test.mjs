import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const html = await readFile(resolve(root, "BandRaven.html"), "utf8");
const appSource = await readFile(resolve(root, "br/app.js"), "utf8");
const pageSource = await readFile(resolve(root, "br/bandcamp-email.js"), "utf8");
const settingsSource = await readFile(resolve(root, "br/settings.js"), "utf8");
const routeSource = await readFile(resolve(root, "src/routes/emailImport.ts"), "utf8");

test("Bandcamp email import is loaded but owner-gated in navigation", () => {
  assert.ok(html.includes('src="br/bandcamp-email.js"'), "page module is loaded by the app shell");
  assert.ok(appSource.includes('id: "bandcamp-email"'), "Bandcamp route exists for private testing");
  assert.ok(appSource.includes('ownerOnly: true'), "Bandcamp route is hidden from non-owner users");
  assert.ok(appSource.includes('isFeatureOwner'), "navigation and route access use the owner gate");
  assert.ok(appSource.includes("marcos.alonso@me.com"), "Marcos can access the private page");
  assert.ok(pageSource.includes('BR.pages["bandcamp-email"]'), "page registers with the SPA router");
});

test("Settings links to the Bandcamp page only through the gated card", () => {
  assert.ok(settingsSource.includes("BR.isFeatureOwner"), "Settings card is hidden for non-owner users");
  assert.ok(settingsSource.includes('BR.goTo("bandcamp-email")'), "Settings card opens the dedicated page");
  assert.equal(settingsSource.includes('id="bcEmailHost"'), false, "Settings no longer renders the IMAP connection form");
});

test("Bandcamp email API is owner-gated during private testing", () => {
  assert.ok(routeSource.includes("BANDCAMP_EMAIL_TESTERS"), "backend gate uses a tester allowlist");
  assert.ok(routeSource.includes("marcos.alonso@me.com"), "Marcos can access the private API");
  assert.ok(routeSource.includes('return c.json({ error: "Not found" }, 404)'), "non-testers do not see the private API");
});

test("Bandcamp email form uses provider presets and app-password links", () => {
  assert.ok(pageSource.includes("PROVIDERS"), "provider presets are defined");
  assert.ok(pageSource.includes('id="bcPageProvider"'), "provider dropdown is rendered");
  assert.ok(pageSource.includes("imap.gmail.com"), "Gmail preset fills the IMAP host");
  assert.ok(pageSource.includes("imap.mail.me.com"), "iCloud preset fills the IMAP host");
  assert.ok(pageSource.includes("outlook.office365.com"), "Outlook preset fills the IMAP host");
  assert.ok(pageSource.includes("imap.mail.yahoo.com"), "Yahoo preset fills the IMAP host");
  assert.ok(pageSource.includes("myaccount.google.com/apppasswords"), "Gmail app-password link is present");
  assert.ok(pageSource.includes("applyProvider"), "dropdown changes update server settings");
});

test("Bandcamp email page explains mailbox scope and shows import details", () => {
  assert.ok(pageSource.includes("Mailbox / folder to scan"), "mailbox field explains folders");
  assert.ok(pageSource.includes("INBOX scans only your inbox"), "page clarifies INBOX scope");
  assert.ok(pageSource.includes("renderScanScope"), "scan scope summary is rendered");
  assert.ok(pageSource.includes("renderStoredStats"), "stored import stats are rendered");
  assert.ok(pageSource.includes("renderRecentImports"), "recent imported emails are rendered");
  assert.ok(pageSource.includes("renderImportDetails"), "last-run import details are rendered");
});

test("Bandcamp email API returns stats and recent imports for the dashboard", () => {
  assert.ok(routeSource.includes("uniqueArtists"), "API returns unique artist count");
  assert.ok(routeSource.includes("lastImportedAt"), "API returns last imported timestamp");
  assert.ok(routeSource.includes("recentImports"), "API returns recent import rows");
  assert.ok(routeSource.includes("importedItems"), "sync returns newly saved receipt rows");
});
