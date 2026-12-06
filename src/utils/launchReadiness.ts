type Env = Record<string, string | undefined>;

export interface LaunchReadinessStatus {
  ok: boolean;
  environment: string;
  errors: string[];
  warnings: string[];
  services: {
    database: boolean;
    cors: boolean;
    email: boolean;
    stripe: boolean;
    appleMusic: boolean;
    discogs: boolean;
  };
}

function envName(env: Env): string {
  return env.NODE_ENV || "development";
}

function hasAny(env: Env, keys: string[]): boolean {
  return keys.some((key) => Boolean(env[key]?.trim()));
}

function hasAll(env: Env, keys: string[]): boolean {
  return keys.every((key) => Boolean(env[key]?.trim()));
}

function hasValidHexKey(value: string | undefined, bytes: number): boolean {
  return Boolean(value && new RegExp(`^[a-fA-F0-9]{${bytes * 2}}$`).test(value.trim()));
}

export function allowedOrigins(env: Env = process.env): string[] {
  return (env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function corsOriginForRequest(origin: string | undefined, env: Env = process.env): string {
  if (!origin) return "";

  const allowed = allowedOrigins(env);
  if (allowed.includes(origin)) return origin;

  const isProd = envName(env) === "production";
  if (!isProd && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return origin;

  // Production must fail closed. Reflecting credentialed origins without an
  // allow-list turns a missing deploy variable into an auth boundary bug.
  if (isProd) return "";

  return allowed[0] || origin;
}

export function getLaunchReadinessStatus(env: Env = process.env): LaunchReadinessStatus {
  const errors: string[] = [];
  const warnings: string[] = [];
  const isProd = envName(env) === "production";
  const origins = allowedOrigins(env);

  if (!env.DATABASE_URL?.trim()) errors.push("DATABASE_URL is required.");

  if (isProd) {
    if (!env.PUBLIC_HOST?.trim()) errors.push("PUBLIC_HOST is required in production.");
    if (!origins.length) errors.push("ALLOWED_ORIGINS is required in production.");
    if (!env.RESEND_API_KEY?.trim()) errors.push("RESEND_API_KEY is required in production for auth and digest email.");
    if (!env.FROM_EMAIL?.trim()) errors.push("FROM_EMAIL is required in production for auth and digest email.");
    if (!env.STRIPE_SECRET_KEY?.trim()) errors.push("STRIPE_SECRET_KEY is required in production for paid plans.");
    if (!env.STRIPE_WEBHOOK_SECRET?.trim()) errors.push("STRIPE_WEBHOOK_SECRET is required in production for subscription state.");
    if (!hasAny(env, ["STRIPE_PRICE_ID_MONTHLY", "STRIPE_PRICE_ID"])) {
      errors.push("STRIPE_PRICE_ID_MONTHLY or STRIPE_PRICE_ID is required in production.");
    }
    // Stored Apple tokens and IMAP passwords are AES-256-GCM encrypted with a key
    // that falls back to a built-in, publicly-known value when neither an explicit
    // key nor an Apple private key is configured. Refuse to boot prod in that case.
    if (!env.APPLE_TOKEN_ENCRYPTION_KEY?.trim() && !hasAny(env, ["APPLE_PRIVATE_KEY", "APPLE_PRIVATE_KEY_PATH"])) {
      errors.push("APPLE_TOKEN_ENCRYPTION_KEY is required in production — otherwise stored credentials are encrypted with a built-in fallback key.");
    }
  }

  const emailConfigured = hasAll(env, ["RESEND_API_KEY", "FROM_EMAIL"]);
  const stripeConfigured = Boolean(
    env.STRIPE_SECRET_KEY?.trim()
      && env.STRIPE_WEBHOOK_SECRET?.trim()
      && hasAny(env, ["STRIPE_PRICE_ID_MONTHLY", "STRIPE_PRICE_ID"])
  );
  const appleConfigured = Boolean(
    env.APPLE_TEAM_ID?.trim()
      && env.APPLE_KEY_ID?.trim()
      && hasAny(env, ["APPLE_PRIVATE_KEY", "APPLE_PRIVATE_KEY_PATH"])
  );
  const discogsConfigured = Boolean(env.DISCOGS_TOKEN?.trim());

  if (env.RESEND_API_KEY?.trim() && !env.FROM_EMAIL?.trim()) {
    errors.push("FROM_EMAIL is required when RESEND_API_KEY is set.");
  }
  if (env.STRIPE_SECRET_KEY?.trim() && !env.STRIPE_WEBHOOK_SECRET?.trim()) {
    warnings.push("Stripe checkout is configured but webhook handling is not; subscriptions may not stay in sync.");
  }
  if (env.STRIPE_SECRET_KEY?.trim() && !hasAny(env, ["STRIPE_PRICE_ID_MONTHLY", "STRIPE_PRICE_ID"])) {
    warnings.push("Stripe is configured without a monthly price ID; checkout will be unavailable.");
  }
  if (isProd && !appleConfigured) {
    warnings.push("Apple Music catalog integration is not fully configured; release coverage will be degraded.");
  }
  if (isProd && !discogsConfigured) {
    warnings.push("DISCOGS_TOKEN is not configured; Discogs matching and artwork coverage will be degraded.");
  }
  if (isProd && appleConfigured && !env.APPLE_TOKEN_ENCRYPTION_KEY?.trim()) {
    warnings.push("APPLE_TOKEN_ENCRYPTION_KEY is not set; Apple user tokens depend on the private-key fallback.");
  }
  if (env.APPLE_TOKEN_ENCRYPTION_KEY?.trim() && !hasValidHexKey(env.APPLE_TOKEN_ENCRYPTION_KEY, 32)) {
    errors.push("APPLE_TOKEN_ENCRYPTION_KEY must be a 64-character hex string for AES-256-GCM.");
  }

  return {
    ok: errors.length === 0,
    environment: envName(env),
    errors,
    warnings,
    services: {
      database: Boolean(env.DATABASE_URL?.trim()),
      cors: !isProd || origins.length > 0,
      email: emailConfigured,
      stripe: stripeConfigured,
      appleMusic: appleConfigured,
      discogs: discogsConfigured,
    },
  };
}

export function assertLaunchReady(env: Env = process.env): LaunchReadinessStatus {
  const status = getLaunchReadinessStatus(env);
  if (!status.ok) {
    throw new Error(`Launch readiness check failed: ${status.errors.join(" ")}`);
  }
  return status;
}
