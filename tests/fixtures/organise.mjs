import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";

export async function testOrganise(t, { base, client, request, owner, tester }) {
  const path = "/library/organise";
  const read = async (account) => {
    const response = await request(path, account);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    return (await response.json()).items;
  };
  const save = (account, body) => request(path, { ...account, method: "PATCH", body });
  const artist = { kind: "artist", id: "org-artist" };
  const label = { kind: "label", id: "org-artist" }; // same ID in a different table
  const other = { kind: "artist", id: "org-other" };

  await t.test("organisation persists against owned artist and label rows", async (sub) => {
    await client.query(`INSERT INTO watchlist_artists (id,user_id,name,normalized_name) VALUES
      ('org-artist','owner','Zulu Fixture','zulu fixture'), ('org-other','tester','Zulu Fixture','zulu fixture'),
      ('org-alpha','owner','Alpha Fixture','alpha fixture')`);
    await client.query(`INSERT INTO library_labels (id,user_id,name,normalized_name) VALUES
      ('org-artist','owner','Fixture Imprint','fixture imprint')`);
    try {
      assert.equal((await request(path)).status, 401);
      assert.equal((await save({}, { items: [artist], starred: true })).status, 401);
      assert.deepEqual(await read(owner), []);
      assert.deepEqual((await Promise.all([
        save(owner, { items: [artist], starred: true }),
        save(owner, { items: [artist], tags: ["  Late   Night  ", "Vinyl", " VINYL "] }),
      ])).map(response => response.status), [200, 200]);
      assert.deepEqual(await read(owner), [{ ...artist, starred: true, tags: ["Late Night", "Vinyl"] }]);
      assert.deepEqual(await read(tester), []);
      assert.equal((await save(tester, { items: [artist], starred: false })).status, 404);
      assert.equal((await save(owner, { items: [label, other], addTag: "Rejected" })).status, 404);
      assert.equal((await save(owner, { items: [artist], tags: ["x".repeat(41)] })).status, 400);
      assert.equal((await save(owner, { items: [artist], tags: ["bad\u0000tag"] })).status, 400);
      assert.equal((await save(owner, { items: [artist], userId: "tester", starred: false })).status, 400);
      assert.equal((await save(owner, { items: [artist, label], addTag: "Vinyl" })).status, 200);
      assert.deepEqual(await read(owner), [
        { ...artist, starred: true, tags: ["Late Night", "Vinyl"] }, { ...label, starred: false, tags: ["Vinyl"] },
      ]);
      const full = Array.from({ length: 20 }, (_, i) => `Tag ${i + 1}`);
      assert.equal((await save(owner, { items: [label], tags: full })).status, 200);
      assert.equal((await save(owner, { items: [artist, label], addTag: "Must not be written" })).status, 409);
      assert.deepEqual(await read(owner), [
        { ...artist, starred: true, tags: ["Late Night", "Vinyl"] }, { ...label, starred: false, tags: full },
      ]);
      assert.equal((await save(owner, { items: [label], tags: ["Vinyl"] })).status, 200);
      assert.equal((await save(owner, { items: [artist], starred: false })).status, 200);
      assert.equal((await save(owner, { items: [artist], tags: [] })).status, 200);
      assert.deepEqual(await read(owner), [{ ...label, starred: false, tags: ["Vinyl"] }]);
      await client.query(`UPDATE library_labels SET name = 'Renamed Imprint' WHERE id = 'org-artist'`);
      assert.deepEqual(await read(owner), [{ ...label, starred: false, tags: ["Vinyl"] }]);
      await client.query(`DELETE FROM library_labels WHERE id = 'org-artist'`);
      assert.deepEqual(await read(owner), []);
      await client.query(`INSERT INTO library_labels (id,user_id,name,normalized_name) VALUES
        ('org-artist','owner','Fixture Imprint','fixture imprint')`);
      assert.deepEqual(await read(owner), []);
      if (process.env.BANDRAVEN_TEST_ORGANISE_BROWSER === "1") {
        await sub.test("desktop and phone keyboard, reload, errors and demo isolation", { timeout: 35_000 }, async () => {
          const browser = await chromium.launch({ args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"] });
          try {
            for (const width of [1440, 390]) {
              const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width < 500, serviceWorkers: "block" });
              const [name, value] = owner.cookie.split("=");
              await context.addCookies([{ name, value, url: base }]);
              await context.route("**/*", route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
              const page = await context.newPage();
              page.setDefaultTimeout(5000);
              const errors = [];
              page.on("pageerror", error => errors.push(error.message));
              const library = async () => {
                await page.goto(base + "/app.html");
                await page.locator(`[data-route="library"]:visible`).first().click();
              };
              await page.route("**/library/organise", route => route.fulfill({ status: 503, json: { error: "fixture_unavailable" } }), { times: 1 });
              await library();
              const star = page.getByRole("button", { name: "Star Zulu Fixture", exact: true });
              await expect(page.getByText("Couldn’t load stars or tags.")).toBeVisible();
              await expect(star).toHaveAttribute("aria-disabled", "true");
              await page.getByRole("button", { name: "Try again", exact: true }).click();
              await expect(star).toHaveAttribute("aria-pressed", "false", { timeout: 2000 });
              await expect(star).toHaveAttribute("aria-disabled", "false");
              await star.focus();
              await star.press("Space");
              await expect(star).toHaveAttribute("aria-pressed", "true");
              await expect(star).toBeFocused();
              const starLabel = page.getByRole("button", { name: "Star Fixture Imprint", exact: true });
              if (width < 500) await starLabel.tap(); else await starLabel.click();
              await expect(starLabel).toHaveAttribute("aria-pressed", "true");
              const row = page.locator(".lib-row").filter({ has: star });
              await expect(row).not.toHaveClass(/expanded/);
              const labelRow = page.locator(".lib-row").filter({ has: starLabel });
              await labelRow.locator(".lib-name").click();
              const providerDraft = page.getByRole("textbox", { name: "Discogs label URL" });
              await providerDraft.fill("https://www.discogs.com/label/42");
              const tags = page.getByRole("button", { name: "Edit tags for Fixture Imprint" });
              await tags.click();
              const dialog = page.getByRole("dialog", { name: "Tags for Fixture Imprint" });
              const draft = dialog.getByLabel("Tags, one per line");
              await draft.fill("Late Night\nVinyl");
              await page.route("**/library/organise", route => route.request().method() === "PATCH"
                ? route.fulfill({ status: 503, json: { error: "fixture_unavailable" } }) : route.fallback(), { times: 1 });
              await dialog.getByRole("button", { name: "Save tags" }).click();
              await expect(dialog.getByRole("alert")).toHaveText("Couldn’t save tags. Try again.");
              await expect(draft).toHaveValue("Late Night\nVinyl");
              await dialog.getByRole("button", { name: "Save tags" }).click();
              await expect(dialog).toBeHidden();
              await expect(tags).toBeFocused();
              await expect(providerDraft).toHaveValue("https://www.discogs.com/label/42");
              await page.getByRole("checkbox", { name: "Favourites first" }).check();
              await expect(page.locator('.lib-list[data-kind="artist"] .lib-row').first()).toHaveAttribute("data-id", artist.id);
              await page.getByRole("checkbox", { name: "Favourites first" }).uncheck();
              await expect(page.locator('.lib-list[data-kind="artist"] .lib-row').first()).toHaveAttribute("data-id", "org-alpha");
              for (const item of ["Zulu Fixture", "Fixture Imprint"]) await page.getByRole("checkbox", { name: "Select " + item }).press("Space");
              await page.getByRole("button", { name: "Tag selected" }).click();
              const bulk = page.getByRole("dialog", { name: "Tag selected items" });
              await bulk.getByLabel("Tag").fill("Archive");
              await bulk.getByRole("button", { name: "Apply tag" }).click();
              await expect(bulk).toBeHidden();
              await page.getByRole("checkbox", { name: "Starred only" }).check();
              await expect(page.locator('[data-id="org-alpha"].lib-row')).toBeHidden();
              await page.getByLabel("Filter by tag").selectOption("vinyl");
              await expect(row).toBeHidden();
              await expect(labelRow).toBeVisible();
              await page.getByLabel("Filter by tag").selectOption("archive");
              const search = page.getByRole("textbox", { name: "Search or add to library" });
              await search.fill("zulu");
              await expect(row).toBeVisible();
              await expect(labelRow).toBeHidden();
              await search.fill("fixture");
              await expect(labelRow).toBeVisible();
              await expect(page.locator('[data-id="org-alpha"].lib-row')).toBeHidden();
              await library();
              await expect(star).toHaveAttribute("aria-pressed", "true");
              await expect(starLabel).toHaveAttribute("aria-pressed", "true");
              await tags.click();
              await expect(draft).toHaveValue("Late Night\nVinyl\nArchive");
              await page.keyboard.press("Escape");
              await expect(dialog).toBeHidden();
              await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
              await tags.click();
              await draft.fill("Late Night\nArchive");
              await dialog.getByRole("button", { name: "Save tags" }).click();
              await expect(dialog).toBeHidden();
              assert.deepEqual((await read(owner)).find(item => item.kind === "label").tags, ["Late Night", "Archive"]);
              const before = await read(owner);
              const accountStorage = await page.evaluate(() => localStorage.getItem("br_state_v1"));
              const realRequests = [];
              page.on("request", req => { if (/\/library\/|\/me(?:\/|$)/.test(new URL(req.url()).pathname)) realRequests.push(req.url()); });
              await page.goto(base + "/app.html?demo=1#library");
              const demoStar = page.getByRole("button", { name: "Star Mira Static" });
              await demoStar.click();
              await expect(demoStar).toHaveAttribute("aria-pressed", "true");
              await page.getByRole("button", { name: "Edit tags for Mira Static" }).click();
              await page.getByLabel("Tags, one per line").fill("Demo tag");
              await page.getByRole("button", { name: "Save tags" }).click();
              const demoTag = page.locator(".org-tags li").getByText("Demo tag", { exact: true });
              await expect(demoTag).toBeVisible();
              await page.reload();
              await expect(demoStar).toHaveAttribute("aria-pressed", "true");
              await expect(demoTag).toBeVisible();
              page.once("dialog", confirm => confirm.accept());
              await Promise.all([page.waitForEvent("load"), page.locator("#demoReset").click()]);
              await page.locator(`[data-route="library"]:visible`).first().click();
              await expect(demoStar).toHaveAttribute("aria-pressed", "false");
              await expect(demoTag).toHaveCount(0);
              assert.deepEqual(realRequests, []);
              assert.equal(await page.evaluate(() => localStorage.getItem("br_state_v1")), accountStorage);
              assert.deepEqual(await read(owner), before);
              assert.deepEqual(await read(tester), []);
              await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
              await library();
              page.once("dialog", confirm => confirm.accept());
              await labelRow.getByRole("button", { name: "Remove Fixture Imprint" }).click();
              await expect(labelRow).toHaveCount(0);
              assert.equal((await client.query("SELECT id FROM library_labels WHERE id = 'org-artist'")).rowCount, 0);
              assert.equal((await read(owner)).some(item => item.kind === "label"), false);
              assert.equal((await read(owner)).some(item => item.kind === "artist" && item.starred), true);
              assert.deepEqual(errors, []);
              await context.close();
              assert.equal((await save(owner, { items: [artist], starred: false, tags: [] })).status, 200);
              await client.query(`INSERT INTO library_labels (id,user_id,name,normalized_name) VALUES
                ('org-artist','owner','Fixture Imprint','fixture imprint')`);
            }
          } finally { await browser.close(); }
        });
      }
    } finally {
      await client.query(`DELETE FROM watchlist_artists WHERE id IN ('org-artist', 'org-other', 'org-alpha')`);
      await client.query(`DELETE FROM library_labels WHERE id = 'org-artist'`);
    }
  });
}