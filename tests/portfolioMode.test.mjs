import assert from "node:assert/strict";
import test from "node:test";
import { getPlanLimits, maxMonthsBack, releasesQueryLimit } from "../dist/utils/plans.js";
import { authRoutes } from "../dist/routes/auth.js";

test("portfolio access gives every billing status the full plan", () => {
  for (const status of ["free", "beta", "pro", "unknown"]) {
    assert.deepEqual(getPlanLimits(status), {
      maxArtists: null,
      maxLabels: null,
      maxPurchaseItems: null,
      releaseLookbackDays: 365,
      maxReleasesShown: null,
      autoSync: true,
      appleMusicWrite: true,
      bulkExport: true,
    });
    assert.equal(maxMonthsBack(status), 12);
    assert.equal(releasesQueryLimit(status), 200);
  }
});

test("registration returns the same rejection regardless of request body", async () => {
  for (const body of [undefined, "{", "{}", JSON.stringify({
    email: "test@example.test", username: "tester", password: "test-password",
  })]) {
    const response = await authRoutes.request("/register", {
      method: "POST", headers: { "Content-Type": "application/json" }, body,
    });
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { error: "BandRaven is not taking new sign-ups." });
    assert.equal(response.headers.get("set-cookie"), null);
  }
});
