// An older client saved a custom digest recipient. Delivery has always used
// only the account email since that option was removed; don't retain or echo
// the obsolete field. Keep unrelated user-defined preferences unchanged.
export function publicPreferences(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const preferences = { ...value } as Record<string, unknown>;
  const digest = preferences.digest;
  if (digest && typeof digest === "object" && !Array.isArray(digest)) {
    const settings = { ...digest } as Record<string, unknown>;
    delete settings.email;
    preferences.digest = settings;
  }
  return preferences;
}
