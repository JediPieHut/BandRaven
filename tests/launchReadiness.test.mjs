import assert from "node:assert/strict";
import test from "node:test";

import {
  corsOriginForRequest,
  getLaunchReadinessStatus,
} from "../dist/utils/launchReadiness.js";

test("production CORS fails closed without an allow-list", () => {
  assert.equal(
    corsOriginForRequest("https://evil.example", { NODE_ENV: "production" }),
    ""
  );
});

test("production CORS allows only configured origins", () => {
  const env = {
    NODE_ENV: "production",
    ALLOWED_ORIGINS: "https://bandraven.com,https://www.bandraven.com",
  };
  assert.equal(corsOriginForRequest("https://bandraven.com", env), "https://bandraven.com");
  assert.equal(corsOriginForRequest("https://evil.example", env), "");
});

test("launch readiness reports missing production requirements", () => {
  const status = getLaunchReadinessStatus({ NODE_ENV: "production" });
  assert.equal(status.ok, false);
  assert.match(status.errors.join("\n"), /DATABASE_URL/);
  assert.match(status.errors.join("\n"), /ALLOWED_ORIGINS/);
  assert.match(status.errors.join("\n"), /STRIPE_WEBHOOK_SECRET/);
});

test("launch readiness accepts complete production essentials", () => {
  const status = getLaunchReadinessStatus({
    NODE_ENV: "production",
    DATABASE_URL: "postgresql://example",
    PUBLIC_HOST: "bandraven.com",
    ALLOWED_ORIGINS: "https://bandraven.com",
    RESEND_API_KEY: "re_example",
    FROM_EMAIL: "BandRaven <hello@bandraven.com>",
    STRIPE_SECRET_KEY: "sk_live_example",
    STRIPE_WEBHOOK_SECRET: "whsec_example",
    STRIPE_PRICE_ID_MONTHLY: "price_monthly",
    APPLE_TEAM_ID: "TEAMID",
    APPLE_KEY_ID: "KEYID",
    APPLE_PRIVATE_KEY: "-----BEGIN PRIVATE KEY-----\\nexample\\n-----END PRIVATE KEY-----",
    APPLE_TOKEN_ENCRYPTION_KEY: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    DISCOGS_TOKEN: "discogs_example",
  });
  assert.equal(status.ok, true);
  assert.deepEqual(status.errors, []);
  assert.equal(status.services.cors, true);
  assert.equal(status.services.email, true);
  assert.equal(status.services.stripe, true);
  assert.equal(status.services.appleMusic, true);
  assert.equal(status.services.discogs, true);
});

test("launch readiness rejects malformed Apple token encryption keys", () => {
  const status = getLaunchReadinessStatus({
    NODE_ENV: "production",
    DATABASE_URL: "postgresql://example",
    PUBLIC_HOST: "bandraven.com",
    ALLOWED_ORIGINS: "https://bandraven.com",
    RESEND_API_KEY: "re_example",
    FROM_EMAIL: "BandRaven <hello@bandraven.com>",
    STRIPE_SECRET_KEY: "sk_live_example",
    STRIPE_WEBHOOK_SECRET: "whsec_example",
    STRIPE_PRICE_ID_MONTHLY: "price_monthly",
    APPLE_TEAM_ID: "TEAMID",
    APPLE_KEY_ID: "KEYID",
    APPLE_PRIVATE_KEY: "-----BEGIN PRIVATE KEY-----\\nexample\\n-----END PRIVATE KEY-----",
    APPLE_TOKEN_ENCRYPTION_KEY: "too-short",
  });

  assert.equal(status.ok, false);
  assert.match(status.errors.join("\n"), /APPLE_TOKEN_ENCRYPTION_KEY/);
});
