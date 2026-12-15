import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import bcrypt from "bcrypt";
import pg from "pg";

// Opt in with the directory containing initdb and pg_ctl. Always create a new
// cluster and scrub the app environment rather than using any existing PG URL.
const bin = process.env.BANDRAVEN_TEST_PG_BIN;

test("privacy boundaries on HTTP with a disposable Postgres cluster", { skip: !bin, timeout: 45_000 }, async (t) => {
  // Use a short socket path even when TMPDIR is a long scratch path.
  const dir = await mkdtemp(join(tmpdir(), "brp."));
  const data = join(dir, "data");
  const username = "fixture";
  const pgPort = 5432;
  const execPg = (tool, args) => execFileSync(join(bin, tool), args, {
    env: { PATH: process.env.PATH, LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH, LC_ALL: "C", TZ: "UTC" },
    stdio: ["ignore", "pipe", "pipe"], timeout: 15_000,
  });
  let clusterStarted = false;
  let app;
  let client;
  t.after(async () => {
    try {
      if (app && app.exitCode === null && app.signalCode === null) {
        app.kill();
        await once(app, "exit");
      }
      if (client) await client.end();
      if (clusterStarted) execPg("pg_ctl", ["-D", data, "-m", "immediate", "-w", "stop"]);
    } finally { await rm(dir, { force: true, recursive: true }); }
  });
  execPg("initdb", ["-D", data, "-U", username, "-A", "trust", "--no-locale", "--no-sync"]);
  execPg("pg_ctl", ["-D", data, "-l", join(dir, "pg.log"), "-o", `-h '' -k '${dir}' -p ${pgPort}`, "-w", "start"]);
  clusterStarted = true;
  const socket = join(dir, `.s.PGSQL.${pgPort}`);
  const listener = createServer().listen(0, "127.0.0.1");
  await once(listener, "listening");
  const { port } = listener.address();
  await new Promise((resolve) => listener.close(resolve));
  const base = `http://127.0.0.1:${port}`;
  const guard = join(dir, "guard.cjs");
  await writeFile(guard, `
    const net = require('node:net');
    globalThis.fetch = async () => { throw Error('Fixture blocks provider fetch'); };
    const connect = net.Socket.prototype.connect;
    net.Socket.prototype.connect = function (...args) {
      const opts = Array.isArray(args[0]) ? args[0][0] : args[0];
      if (opts !== ${JSON.stringify(socket)} && opts?.path !== ${JSON.stringify(socket)}) throw Error('Fixture blocks provider sockets');
      return connect.apply(this, args);
    };
    const listen = net.Server.prototype.listen;
    net.Server.prototype.listen = function (port, _host, callback) {
      return listen.call(this, port, '127.0.0.1', callback);
    };
  `);
  const ownerEmail = "owner@example.test";
  const testerEmail = "tester@example.test";
  const memberEmail = "member@example.test";
  const otherEmail = "different@example.test";
  const digestSecret = "fixture-digest-token";
  app = spawn(process.execPath, ["--require", guard, "dist/index.js"], {
    cwd: new URL("../", import.meta.url),
    env: {
      PATH: process.env.PATH, NODE_ENV: "test", PORT: String(port), PUBLIC_HOST: `127.0.0.1:${port}`,
      DOTENV_CONFIG_PATH: join(dir, "unused.env"),
      DATABASE_URL: `postgresql://${username}@localhost/postgres?host=${encodeURIComponent(dir)}&port=${pgPort}`,
      BANDRAVEN_ADMIN_EMAIL: " OWNER@EXAMPLE.TEST ",
      BANDRAVEN_FEATURE_TESTER_EMAILS: " Tester@Example.Test, UNVERIFIED@EXAMPLE.TEST, ",
      ADMIN_SECRET: digestSecret,
    },
    stdio: "ignore",
  });
  let ready;
  for (let i = 0; i < 80 && app.exitCode === null; i++) {
    ready = await fetch(`${base}/ready`, { signal: AbortSignal.timeout(1000) }).catch(() => null);
    if (ready?.ok) break;
    await sleep(100);
  }
  assert.equal(ready?.status, 200, "disposable app starts and migrates the fixture database");
  client = new pg.Client({ host: dir, port: pgPort, user: username, database: "postgres" });
  await client.connect();
  const password = "synthetic-password";
  const hash = await bcrypt.hash(password, 4);
  for (const [id, email, verified, legacyAdmin] of [
    ["owner", ownerEmail, true, false], ["tester", testerEmail, true, false],
    ["member", memberEmail, true, true], ["unverified", "unverified@example.test", false, false],
  ]) {
    await client.query(`INSERT INTO users (id, email, username, display_name, password_hash, email_verified, is_admin, preferences)
      VALUES ($1,$2,$1::text,$3,$4,$5,$6,$7)`,
    [id, email, `${id} fixture`, hash, verified, legacyAdmin, { digest: { email: otherEmail, enabled: false, hour: 8 } }]);
  }
  await client.query(`INSERT INTO imap_connections (id,user_id,host,username,password_encrypted,last_error)
    VALUES ('imap','tester','imap.example.test',$1,'fake',$2)`, [testerEmail, `provider rejected ${otherEmail}`]);
  await client.query(`INSERT INTO bandcamp_email_imports (id,user_id,message_uid,message_id,subject,artist_name,normalized_artist_name,release_title)
    VALUES ('receipt','tester',1,$1,$2,'Fixture Artist','fixture artist','Fixture Release')`,
  [`<${otherEmail}>`, `A receipt addressed to ${otherEmail}`]);

  function request(path, { cookie, method = "GET", body, headers = {} } = {}) {
    if (cookie) headers.cookie = cookie;
    if (body !== undefined) headers["content-type"] = "application/json";
    return fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(5_000) });
  }
  async function login(id) {
    const response = await request("/auth/login", { method: "POST", body: { emailOrUsername: id, password } });
    assert.equal(response.status, 200);
    return { user: (await response.json()).user, cookie: response.headers.getSetCookie()[0].split(";")[0] };
  }
  const owner = await login("owner");
  const tester = await login("tester");
  const member = await login("member");
  const unverified = await login("unverified");

  await t.test("parallel artist adds persist once across sessions and remove cleanly", async () => {
    const path = "/library/artists";
    const add = names => request(path + "/ingest", { ...member, method: "POST", body: { names } });
    const results = await Promise.all([add("Night Relay"), add(" NIGHT RELAY ")]);
    const counts = await Promise.all(results.map(async r => { assert.equal(r.status, 200); return (await r.json()).added; }));
    assert.deepEqual(counts.sort(), [0, 1]);
    const rows = async user => (await (await request(path, user)).json()).artists;
    const returning = await login("member");
    const saved = await rows(returning);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].name.toLowerCase(), "night relay");
    assert.deepEqual(await rows(tester), []);
    assert.deepEqual(await (await request(`${path}/${saved[0].id}/releases`, member)).json(), { releases: [] });
    assert.equal((await request(path, { ...returning, method: "DELETE", body: { ids: [saved[0].id] } })).status, 200);
    assert.deepEqual(await rows(member), []);
  });

  await t.test("literal artist names, interrupted matching and manual correction on PostgreSQL", async () => {
    const root = "/library/artists";
    const post = (path, body) => request(root + path, { ...member, method: "POST", body });
    const read = async () => (await (await request(root, member)).json()).artists;
    const names = ["Unit, Zero", "夜の海"];
    const result = await (await post("/ingest", { names })).json();
    assert.equal(result.added, 2);
    assert.deepEqual(result.results.map(row => row.name), names);
    const ids = result.results.map(row => row.id);
    await client.query("UPDATE watchlist_artists SET match_status='matching', last_checked=now()-interval '10 minutes' WHERE id=$1", [ids[0]]);
    await client.query("UPDATE watchlist_artists SET match_status='matching', last_checked=now() WHERE id=$1", [ids[1]]);
    assert.equal((await (await post("/sync", {})).json()).total, 1);
    for (let i=0;i<60 && (await read()).find(row=>row.id===ids[0]).matchStatus==='matching';i++) await sleep(50);
    const rows = await read();
    assert.notEqual(rows.find(row=>row.id===ids[0]).matchStatus,'matching');
    assert.equal(rows.find(row=>row.id===ids[1]).matchStatus,'matching');
    const correct = matchedLinks => request(root + '/' + ids[0], { ...member, method: 'PATCH', body: { matchedLinks } });
    const discogs = 'https://www.discogs.com/artist/123-Unit';
    assert.equal((await correct({discogs})).status,200);
    assert.equal((await correct({bandcamp:'https://unit-zero.bandcamp.com/'})).status,200);
    const fixed = (await read()).find(row=>row.id===ids[0]);
    assert.equal(fixed.matchedLinks.discogs,discogs);
    assert.equal(fixed.lockedIdentity,true);
    assert.equal((await (await post('/sync', {})).json()).total,0);
    assert.equal((await request(root, {...member, method:'DELETE',body:{ids}})).status,200);
    assert.deepEqual(await read(),[]);
  });

  await t.test("upgraded shell and JavaScript have fresh URLs and no-store origin headers", async () => {
    const shell = await request("/app.html");
    assert.equal(shell.status, 200);
    assert.equal(shell.headers.get("cache-control"), "no-store");
    const html = await shell.text();
    for (const asset of ["app", "admin", "settings"]) {
      const url = html.match(new RegExp(`src="(br/${asset}\\.js\\?v=[^"]+)"`))?.[1];
      assert.match(url || "", /\?v=privacy1-\d+$/);
      const js = await request(`/${url}`);
      assert.equal(js.status, 200);
      assert.equal(js.headers.get("cache-control"), "no-store");
    }
    assert.equal((await request("/sw.js")).headers.get("cache-control"), "no-store");
  });

  await t.test("login and session projections expose only the current user and computed permissions", async () => {
    const anonymous = await request("/me");
    assert.equal(anonymous.status, 401);
    assert.equal((await anonymous.json()).user, undefined);
    for (const [account, expected] of [[owner, [true, false]], [tester, [false, true]], [member, [false, false]], [unverified, [false, false]]]) {
      const response = await request("/me", account);
      assert.equal(response.headers.get("cache-control"), "private, no-store");
      assert.deepEqual((await response.json()).user, account.user);
      assert.deepEqual([account.user.canAccessAdmin, account.user.canImportBandcampEmail], expected);
      assert.equal("isAdmin" in account.user || "passwordHash" in account.user, false);
      const accountEmails = JSON.stringify(account.user).match(/[\w.+%-]+@[\w.-]+\.[a-z]+/gi);
      assert.deepEqual(accountEmails, [account.user.email]);
    }
  });

  await t.test("a verified passkey returns the same permissions as password login", async () => {
    // Install a fixture authenticator key, then sign the server's real challenge
    // using the standard WebAuthn assertion format. No browser or provider needed.
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const { x, y } = publicKey.export({ format: "jwk" });
    const cose = isoCBOR.encode(new Map([[1, 2], [3, -7], [-1, 1],
      [-2, Buffer.from(x, "base64url")], [-3, Buffer.from(y, "base64url")]]));
    const id = randomBytes(32).toString("base64url");
    await client.query(`INSERT INTO passkeys (id,user_id,credential_id,public_key) VALUES ('passkey','tester',$1,$2)`,
      [id, Buffer.from(cose).toString("base64url")]);
    const { challenge, rpId } = await (await request("/auth/passkey/auth-options", {
      method: "POST", body: { emailOrUsername: "tester" },
    })).json();
    const hash = (value) => createHash("sha256").update(value).digest();
    const clientDataJSON = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge, origin: base }));
    const authenticatorData = Buffer.concat([hash(rpId), Buffer.from([0x01, 0, 0, 0, 1])]);
    const signature = sign("sha256", Buffer.concat([authenticatorData, hash(clientDataJSON)]), privateKey);
    const response = await request("/auth/passkey/verify", { method: "POST", body: {
      challenge, credential: { id, rawId: id, type: "public-key", clientExtensionResults: {}, response: {
        clientDataJSON: clientDataJSON.toString("base64url"),
        authenticatorData: authenticatorData.toString("base64url"),
        signature: signature.toString("base64url"),
      } },
    } });
    assert.equal(response.status, 200);
    const { user } = await response.json();
    assert.deepEqual(user, tester.user);
    assert.equal(user.canImportBandcampEmail, true);
    const cookie = response.headers.getSetCookie()[0].split(";")[0];
    assert.deepEqual((await (await request("/me", { cookie })).json()).user, tester.user);
  });

  await t.test("authenticated admin surfaces no account addresses while keeping ID and username operations", async () => {
    assert.equal((await request("/admin/users", tester)).status, 403);
    assert.equal((await request("/admin/users", member)).status, 403);
    for (const path of ["/admin/overview", "/admin/users", "/admin/users/member", "/admin/users?format=csv", "/admin/diagnostics"]) {
      const response = await request(path, owner);
      assert.equal(response.status, 200, path);
      const text = await response.text();
      assert.doesNotMatch(text, /@example\.test/i, path);
      if (path.includes("format=csv")) assert.doesNotMatch(text.split("\n")[0], /\bemail\b/i);
    }
    assert.equal((await (await request("/admin/users?q=member%40example.test", owner)).json()).users.length, 0);
    assert.equal((await (await request("/admin/users?q=member", owner)).json()).users[0].id, "member");
    assert.equal((await request("/admin/users/member", { ...owner, method: "PATCH", body: { subscriptionStatus: "beta" } })).status, 200);
    assert.equal((await (await request("/admin/users/member", owner)).json()).user.subscription_status, "beta");
  });

  await t.test("Bandcamp API gates by tester permission and omits receipt headers and provider diagnostics", async () => {
    const path = "/me/email-import/bandcamp";
    assert.equal((await request(path, owner)).status, 404);
    assert.equal((await request(path, member)).status, 404);
    assert.equal((await request(path, unverified)).status, 404);
    assert.equal((await request(`${path}/connect`, { ...unverified, method: "POST" })).status, 404);
    assert.equal((await request(`${path}/sync`, { ...member, method: "POST", body: {} })).status, 404);
    assert.equal((await request(path, { ...member, method: "DELETE" })).status, 404);
    const response = await request(path, tester);
    assert.equal(response.status, 200);
    const status = await response.json();
    assert.equal(status.username, testerEmail);
    assert.equal(status.recentImports[0].releaseTitle, "Fixture Release");
    assert.doesNotMatch(JSON.stringify(status), /different@example\.test/i);
    assert.equal("subject" in status.recentImports[0], false);
  });

  await t.test("manual digest requires an owner session and only returns delivery counts", async () => {
    const path = "/admin/digest";
    const trigger = { method: "POST", headers: { "x-admin-secret": digestSecret } };
    assert.equal((await request(path, { ...member, ...trigger })).status, 403);
    assert.equal((await request(path, { ...owner, method: "POST" })).status, 403);
    const response = await request(path, { ...owner, ...trigger });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, sent: 0, skipped: 4, failed: 0 });
  });

  await t.test("ignored legacy digest recipient does not appear in profile or preference payloads", async () => {
    const profile = await (await request("/me/profile", member)).json();
    assert.equal(profile.email, memberEmail);
    assert.deepEqual(profile.preferences.digest, { enabled: false, hour: 8 });
    const prefs = await (await request("/me/preferences", member)).json();
    assert.deepEqual(prefs.digest, { enabled: false, hour: 8 });
    const next = await (await request("/me/preferences", { ...member, method: "PATCH", body: { digest: { email: otherEmail, enabled: false, hour: 10 } } })).json();
    assert.deepEqual(next.preferences.digest, { enabled: false, hour: 10 });
    assert.deepEqual((await client.query("SELECT preferences FROM users WHERE id = 'member'")).rows[0].preferences.digest, { enabled: false, hour: 10 });
  });

  await t.test("changing account email refreshes the session projection immediately", async () => {
    const response = await request("/me/profile", { ...tester, method: "PATCH", body: { email: "updated@example.test" } });
    assert.equal(response.status, 200);
    const { user, emailChanged } = await response.json();
    assert.equal(emailChanged, true);
    assert.equal(user?.email, "updated@example.test");
    assert.equal(user.emailVerified, false);
    assert.equal(user.canImportBandcampEmail, false);
    assert.deepEqual((await (await request("/me", tester)).json()).user, user);
  });
});
