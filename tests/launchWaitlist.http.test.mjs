import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import bcrypt from "bcrypt";
import pg from "pg";
import { chromium } from "playwright";

const bin = process.env.BANDRAVEN_TEST_PG_BIN;
const screenshots = process.env.BANDRAVEN_WAITLIST_SCREENSHOTS;
const capture = process.env.BANDRAVEN_WAITLIST_BASELINE === "1" ? "before" : "after";

test("launch waiting list: compiled app, disposable Postgres and Chromium", { skip: !bin, timeout: 100_000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "brwl."));
  const data = join(dir, "data");
  const pgPort = 5432;
  const socket = join(dir, `.s.PGSQL.${pgPort}`);
  const execPg = (tool, args) => execFileSync(join(bin, tool), args, {
    env: { PATH: process.env.PATH, LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH, LC_ALL: "C", TZ: "UTC" },
    stdio: ["ignore", "pipe", "pipe"], timeout: 15_000,
  });
  let clusterStarted = false, app, sql, browser;
  t.after(async () => {
    try {
      await browser?.close();
      if (app && app.exitCode === null && app.signalCode === null) {
        app.kill();
        await once(app, "exit");
      }
      await sql?.end();
      if (clusterStarted) execPg("pg_ctl", ["-D", data, "-m", "immediate", "-w", "stop"]);
    } finally { await rm(dir, { force: true, recursive: true }); }
  });
  execPg("initdb", ["-D", data, "-U", "fixture", "-A", "trust", "--no-locale", "--no-sync"]);
  execPg("pg_ctl", ["-D", data, "-l", join(dir, "pg.log"), "-o", `-h '' -k '${dir}' -p ${pgPort}`, "-w", "start"]);
  clusterStarted = true;
  const listener = createServer().listen(0, "127.0.0.1");
  await once(listener, "listening");
  const { port } = listener.address();
  await new Promise((resolve) => listener.close(resolve));
  const base = `http://127.0.0.1:${port}`;
  const guard = join(dir, "guard.cjs");
  await writeFile(guard, `
    globalThis.fetch = async () => { throw Error('Fixture blocks outbound fetch'); };
    const net = require('node:net');
    const connect = net.Socket.prototype.connect;
    net.Socket.prototype.connect = function (...args) {
      const opts = Array.isArray(args[0]) ? args[0][0] : args[0];
      if (opts !== ${JSON.stringify(socket)} && opts?.path !== ${JSON.stringify(socket)}) throw Error('Fixture blocks outbound sockets');
      return connect.apply(this, args);
    };
    const listen = net.Server.prototype.listen;
    net.Server.prototype.listen = function (port, _host, callback) {
      return listen.call(this, port, '127.0.0.1', callback);
    };
  `);
  app = spawn(process.execPath, ["--require", guard, "dist/index.js"], {
    cwd: new URL("../", import.meta.url),
    env: {
      PATH: process.env.PATH, NODE_ENV: "test", PORT: String(port), PUBLIC_HOST: `127.0.0.1:${port}`,
      DOTENV_CONFIG_PATH: join(dir, "unused.env"),
      DATABASE_URL: `postgresql://fixture@localhost/postgres?host=${encodeURIComponent(dir)}&port=${pgPort}`,
      BANDRAVEN_ADMIN_EMAIL: "owner@example.test", BANDRAVEN_FEATURE_TESTER_EMAILS: "tester@example.test",
    },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let appErrors = "", ready;
  app.stderr.on("data", (chunk) => { appErrors += chunk; });
  for (let i = 0; i < 80 && app.exitCode === null; i++) {
    ready = await fetch(`${base}/ready`, { signal: AbortSignal.timeout(1000) }).catch(() => null);
    if (ready?.ok) break;
    await sleep(100);
  }
  assert.equal(ready?.status, 200, appErrors || "fixture starts and migrates");
  sql = new pg.Client({ host: dir, port: pgPort, user: "fixture", database: "postgres" });
  await sql.connect();
  browser = await chromium.launch({ args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"] });

  const contexts = [];
  async function browserContext(viewport) {
    const context = await browser.newContext({ viewport, serviceWorkers: "block", reducedMotion: "reduce", hasTouch: viewport.width < 500 });
    contexts.push(context);
    await context.route("**/*", (route) => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
    return context;
  }
  if (screenshots) await mkdir(screenshots, { recursive: true, mode: 0o700 });
  const landingPages = [];
  for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
    const context = await browserContext(viewport);
    const page = await context.newPage();
    await page.goto(base + "/");
    const hero = page.locator(".landing-hero");
    await hero.getByRole("link", { name: "Try the demo" }).waitFor();
    await page.locator(".landing-hero-art img").evaluate((image) => image.decode());
    if (screenshots) await page.screenshot({ path: join(screenshots, `${capture}-${viewport.width}.png`) });
    landingPages.push({ page, hero, viewport });
  }

  const postPath = "/api/launch-waitlist";
  const adminPath = "/admin/launch-waitlist";
  function request(path, { method = "GET", body, cookie, headers = {} } = {}) {
    return fetch(base + path, { method, headers: {
      ...(body === undefined ? {} : { "Content-Type": "application/json", Origin: base }),
      ...(cookie ? { Cookie: cookie } : {}), ...headers,
    }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(5_000) });
  }
  const post = (body, headers) => request(postPath, { method: "POST", body, headers });
  const confirm = (email, extra = {}) => ({ email, consentVersion: "launch-email-v1", ...extra });
  for (const { page, hero, viewport } of landingPages) {
    await t.test(`signed-out form at ${viewport.width}px`, async () => {
      const form = hero.locator("#launchWaitlistForm");
      const email = form.getByRole("textbox", { name: "Email address" });
      const button = form.getByRole("button", { name: "Add to waiting list" });
      await button.waitFor({ timeout: 2000 });
      assert.deepEqual(await form.locator("input:visible").count(), 1);
      assert.equal(await form.getByRole("link", { name: "Privacy" }).getAttribute("href"), "/privacy#launch-waitlist");
      const box = await form.boundingBox();
      assert.ok(box.y >= 0 && box.y + box.height <= viewport.height, `form below fold: ${JSON.stringify(box)}`);
      assert.ok(box.x >= 0 && box.x + box.width <= viewport.width);
      assert.ok(await page.locator("#authForm").count());
      let requests = 0;
      page.on("request", (r) => { if (r.url() === base + postPath) requests++; });
      await email.fill("not-an-email");
      await button.click();
      assert.equal(await email.evaluate((i) => i.validity.typeMismatch), true);
      assert.equal(requests, 0);
      await email.fill("not-valid@host"); // Browser accepts it; server requires a qualified domain.
      await button.click();
      await form.getByText("Enter a valid email address.").waitFor();
      assert.equal(await email.inputValue(), "not-valid@host");
      const value = `Launch${viewport.width}@Example.Test`;
      await email.fill(value);
      if (viewport.width === 390) {
        await page.route(`**${postPath}`, (route) => route.abort(), { times: 1 });
        await button.click();
        await form.getByText("Could not add your email. Try again.").waitFor();
      } else {
        await sql.query("ALTER TABLE launch_waitlist RENAME TO fixture_waitlist_unavailable");
        try {
          const [failedResponse] = await Promise.all([
            page.waitForResponse((response) => response.url() === base + postPath), button.click(),
          ]);
          assert.equal(failedResponse.status(), 503);
          await form.getByText("Could not add your email. Try again.").waitFor();
        } finally {
          await sql.query("ALTER TABLE fixture_waitlist_unavailable RENAME TO launch_waitlist");
        }
      }
      assert.equal(await email.inputValue(), value);
      assert.equal((await sql.query("SELECT count(*)::int AS count FROM launch_waitlist WHERE email=$1", [value.toLowerCase()])).rows[0].count, 0);
      await button.click();
      await form.getByText("Thanks. We’ll use this address for the launch email only.").waitFor();
      assert.equal(await email.inputValue(), "");
      const { rows } = await sql.query("SELECT email, consented_at, consent_version FROM launch_waitlist WHERE email=$1", [value.toLowerCase()]);
      assert.equal(rows.length, 1);
      assert.equal(rows[0].consent_version, "launch-email-v1");
      assert.ok(Math.abs(Date.now() - rows[0].consented_at.getTime()) < 60_000);
      await page.locator(".landing-nav").getByRole("button", { name: "Sign in" }).click();
      assert.equal(await page.locator("#afEmail").evaluate((el) => el === document.activeElement), true);
      await hero.getByRole("link", { name: "Try the demo" }).click();
      await page.waitForURL(/\?demo=1/);
      await page.locator("#appStage:not(.hidden)").waitFor({ timeout: 5000 });
      assert.equal(await page.locator("#launchWaitlistForm:visible").count(), 0);
    });
  }
  await t.test("validation, honeypot, case-insensitive concurrent dedup and no public reads", async () => {
    for (const body of [confirm("missing@host"), confirm("blank..dots@example.test"), { email: "unconsented@example.test" }, confirm("stale@example.test", { consentVersion: "old" })]) {
      assert.equal((await post(body)).status, 400);
    }
    assert.equal((await post(confirm("cross-site@example.test"), { Origin: "https://elsewhere.invalid" })).status, 403);
    assert.equal((await post(confirm("form@example.test"), { "Content-Type": "text/plain" })).status, 415);
    assert.equal((await post(confirm("long@example.test", { extra: "x".repeat(5000) }))).status, 413);
    const [a, b] = await Promise.all([post(confirm(" +tag@EXAMPLE.TEST ")), post(confirm("+TAG@example.test"))]);
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    const accepted = await a.text();
    assert.equal(await b.text(), accepted);
    assert.equal(await (await post(confirm("bot@example.test", { website: "bot" }))).text(), accepted);
    assert.match(a.headers.get("cache-control"), /no-store/);
    const before = (await sql.query("SELECT * FROM launch_waitlist WHERE email='+tag@example.test'")).rows;
    assert.equal(before.length, 1);
    assert.equal((await post(confirm("+tag@example.test"))).status, 200);
    assert.deepEqual((await sql.query("SELECT * FROM launch_waitlist WHERE email='+tag@example.test'")).rows, before);
    assert.equal((await sql.query("SELECT count(*)::int AS n FROM launch_waitlist")).rows[0].n, 3);
    const publicGet = await request(postPath);
    assert.equal(publicGet.status, 404);
    assert.doesNotMatch(await publicGet.text(), /@example\.test|count/);
    const notice = await (await request("/privacy")).text();
    assert.match(notice, /id="launch-waitlist"/);
    assert.ok(notice.includes('Article 6(1)(a)'));
    assert.match(notice, /withdraw consent, when I send the launch email or if I cancel the launch/);
  });
  await t.test("only a verified owner can count, export and remove", async () => {
    const password = "fixture-password";
    const hash = await bcrypt.hash(password, 4);
    for (const [id, verified, legacyAdmin] of [["owner", true, false], ["tester", true, false], ["member", true, true]]) {
      await sql.query("INSERT INTO users (id,email,username,display_name,password_hash,email_verified,is_admin) VALUES ($1,$2,$1::text,$1::text,$3,$4,$5)", [id, `${id}@example.test`, hash, verified, legacyAdmin]);
    }
    async function login(id) {
      const r = await request("/auth/login", { method: "POST", body: { emailOrUsername: id, password } });
      assert.equal(r.status, 200);
      return r.headers.getSetCookie()[0].split(";")[0];
    }
    const owner = await login("owner");
    const tester = await login("tester");
    const member = await login("member");
    for (const cookie of [undefined, tester, member]) {
      for (const path of [adminPath, adminPath + ".csv", adminPath + "/remove"]) {
        const removal = path.endsWith("/remove");
        const r = await request(path, { cookie, ...(removal ? { method: "POST", body: { email: "+tag@example.test" } } : {}) });
        assert.equal(r.status, cookie ? 403 : 401);
        assert.doesNotMatch(await r.text(), /@example\.test|count/);
      }
    }
    const context = await browserContext({ width: 1440, height: 900 });
    await context.addCookies([{ name: owner.split("=")[0], value: owner.substring(owner.indexOf("=") + 1), url: base }]);
    const page = await context.newPage();
    await page.goto(base + "/app.html?admin=1");
    const panel = page.getByRole("region", { name: "Launch waiting list" });
    await panel.getByText("3 addresses").waitFor({ timeout: 10_000 });
    const [download] = await Promise.all([page.waitForEvent("download"), panel.getByRole("link", { name: "Download CSV" }).click()]);
    assert.equal(download.suggestedFilename(), "bandraven-launch-waiting-list.csv");
    const chunks = [];
    for await (const chunk of await download.createReadStream()) chunks.push(chunk);
    const csv = Buffer.concat(chunks).toString();
    assert.match(csv, /^email,consented_at,consent_version\r\n/);
    assert.match(csv, /(?:^|\r\n)"'\+tag@example\.test",/);
    assert.match(csv, /"launch390@example\.test",/);
    assert.equal(csv.trimEnd().split("\r\n").length, 4);
    const exportResponse = await request(adminPath + ".csv", { cookie: owner });
    assert.match(exportResponse.headers.get("cache-control"), /private, no-store/);
    assert.equal((await request(adminPath + "/remove", { method: "POST", cookie: owner, body: { email: "+tag@example.test" }, headers: { Origin: "https://elsewhere.invalid" } })).status, 403);
    await panel.getByRole("textbox", { name: "Email to remove" }).fill(" +TAG@Example.Test ");
    page.once("dialog", (dialog) => dialog.accept());
    await panel.getByRole("button", { name: "Remove address" }).click();
    await panel.getByText("2 addresses").waitFor();
    assert.equal((await sql.query("SELECT count(*)::int AS n FROM launch_waitlist WHERE email='+tag@example.test'")).rows[0].n, 0);
    assert.doesNotMatch(await (await request(adminPath + ".csv", { cookie: owner })).text(), /\+tag@example\.test/);
    await sql.query("UPDATE users SET email_verified=false WHERE id='owner'");
    assert.equal((await request(adminPath, { cookie: owner })).status, 403);
  });
  await t.test("rate limits do not trust caller-supplied forwarding headers", async () => {
    const results = [];
    for (let i = 1; i <= 30; i++) {
      const r = await post(confirm("ignored@example.test", { website: "trap" }), { "X-Forwarded-For": `192.0.2.${i}`, "CF-Connecting-IP": `192.0.2.${i}` });
      results.push(r.status);
      if (r.status === 429) assert.match(r.headers.get("retry-after"), /^\d+$/);
    }
    assert.ok(results.includes(429));
    assert.equal((await sql.query("SELECT count(*)::int AS n FROM launch_waitlist")).rows[0].n, 2);
  });
  for (const context of contexts) await context.close();
});
