import type { UserRow } from "../types.js";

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

export function sessionUser(user: UserRow) {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    username: user.username,
    avatarUrl: user.avatarUrl || null,
    subscriptionStatus: user.subscriptionStatus || "free",
    emailVerified: user.emailVerified ?? false,
    ...permissionsFor(user),
  };
}
