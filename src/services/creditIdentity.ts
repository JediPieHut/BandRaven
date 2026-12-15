import { followIdentity } from "./entityHistory.js";
import type { ProfileKind } from "../utils/profileLinks.js";

const providers = ["discogs", "apple_music", "musicbrainz"] as const;
type Provider = typeof providers[number];
type Saved = {
  matchedLinks: Record<string, string> | null;
  matchedProvider: string | null;
  matchedProviderId: string | null;
  discogsId?: number | null;
};

// Only typed catalogue profiles identify a credit. A release URL (including a
// Bandcamp release hosted by a label) or a storefront hostname does not.
export function creditProfile(kind: ProfileKind, value: string) {
  for (const provider of providers) {
    const profile = followIdentity(kind, provider, value);
    if (profile) return { ...profile, provider };
  }
  return null;
}

export function savedCreditId(kind: ProfileKind, provider: Provider, row: Saved) {
  const link = row.matchedLinks?.[provider];
  if (link) return followIdentity(kind, provider, link)?.id;
  return (row.matchedProvider === provider ? row.matchedProviderId : null) ||
    (provider === "discogs" && row.discogsId ? String(row.discogsId) : undefined);
}