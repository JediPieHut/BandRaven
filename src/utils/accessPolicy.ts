import type { UserRow } from "../types.js";
import { pool } from "../db/index.js";

type Env = Record<string, string | undefined>;

function normalizedEmail(email: string | null | undefined): string {
  return (email || "").trim().toLowerCase();
}

// The runtime address lists are never part of a browser payload. Require a
// verified address so a profile edit cannot claim an unoccupied allowlist entry.
export function permissionsFor(user: Pick<UserRow, "email" | "emailVerified"> | undefined, env: Env = process.env) {
  const email = user?.emailVerified === true ? normalizedEmail(user.email) : "";
  return {
    canAccessAdmin: !!email && email === normalizedEmail(env.BANDRAVEN_ADMIN_EMAIL),
    canImportBandcampEmail: !!email && (env.BANDRAVEN_FEATURE_TESTER_EMAILS || "")
      .split(",").some((address) => normalizedEmail(address) === email),
  };
}

export async function sessionUser(user: UserRow) {
  // Piggyback on the existing authenticated session projection. Opening a
  // release (including its player) never polls listening consent.
  const { rows: [settings] } = await pool.query<{ listening_consent: string | null }>(
    "SELECT listening_consent FROM social_settings WHERE user_id=$1", [user.id]);
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    username: user.username,
    avatarUrl: user.avatarUrl || null,
    subscriptionStatus: user.subscriptionStatus || "free",
    emailVerified: user.emailVerified ?? false,
    listeningConsent: settings?.listening_consent ?? null,
    ...permissionsFor(user),
  };
}
