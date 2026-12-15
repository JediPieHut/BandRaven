const UA = "BandRaven/2.0 (+https://bandraven.com)";
import { rec, type ApiRecord } from "./apiRecord.js";

export type ProfileKind = "artist" | "label";

type DiscogsLink = { provider: "discogs"; type: ProfileKind | "release" | "master"; id: string };
type BandcampLink = { provider: "bandcamp"; root: string; path: string; isRelease: boolean };

const MAX_URL_LENGTH = 2048;
const DISCOGS_ID = /^[1-9][0-9]{0,14}$/;
const BANDCAMP_HOST = /^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.bandcamp\.com$/;
const BANDCAMP_SERVICE_HOSTS = new Set([
  "api", "blog", "daily", "discover", "get", "help", "m", "mail", "merch", "status", "support", "www",
]);

function parseLink(value: string): DiscogsLink | BandcampLink | null {
  if (typeof value !== "string" || value.length > MAX_URL_LENGTH) return null;
  const raw = value.trim();
  if (/[\p{Cc}\s\\]/u.test(raw)) return null;
  // Match the raw authority and path so URL normalization cannot hide a port,
  // userinfo, or dot segment. Rebuild every fetch destination from typed parts.
  const url = /^https?:\/\/([a-z0-9.-]+)(\/[^?#]*)?(?:[?#].*)?$/i.exec(raw);
  if (!url) return null;
  const host = url[1].toLowerCase();
  const path = url[2] || "/";
  if (host === "discogs.com" || host === "www.discogs.com") {
    const match = /^\/(?:[a-z]{2}(?:[-_][a-z]{2})?\/)?(artist|label|release|master)\/([1-9][0-9]{0,14})(?:-([^/]+))?\/?$/i.exec(path);
    if (!match) return null;
    if (match[3]) {
      try {
        if (/[/\\\p{Cc}]/u.test(decodeURIComponent(match[3]))) return null;
      } catch { return null; }
    }
    return { provider: "discogs", type: match[1].toLowerCase() as DiscogsLink["type"], id: match[2] };
  }
  const band = BANDCAMP_HOST.exec(host);
  if (!band || BANDCAMP_SERVICE_HOSTS.has(band[1])) return null;
  const root = `https://${host}/`;
  if (path === "/" || /^\/music\/?$/.test(path)) {
    return { provider: "bandcamp", root, path: path === "/" ? "/" : "/music", isRelease: false };
  }
  const release = /^\/(album|track)\/([^/]+)\/?$/.exec(path);
  if (!release) return null;
  try {
    const slug = decodeURIComponent(release[2]);
    if (!/^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N}-]*$/u.test(slug)) return null;
    return { provider: "bandcamp", root, path: `/${release[1]}/${encodeURIComponent(slug)}`, isRelease: true };
  } catch { return null; }
}

function discogsProfile(kind: ProfileKind, id: string): string {
  return `https://www.discogs.com/${kind}/${id}`;
}

export function canonicalProfile(url: string, kind: ProfileKind): string | null {
  const link = parseLink(url);
  if (!link) return null;
  if (link.provider === "bandcamp") return link.root;
  return link.type === kind ? discogsProfile(kind, link.id) : null;
}

export type ProfileCandidate = { url: string; name: string; kind: ProfileKind; ambiguous?: boolean };

export class ProfileLinkError extends Error {
  constructor(public readonly status: 400 | 404 | 422 | 502, message: string) {
    super(message);
  }
}

const MAX_UPSTREAM_BYTES = 2 * 1024 * 1024;
const MAX_PER_KIND = 8;

function upstreamUnavailable(): ProfileLinkError {
  return new ProfileLinkError(502, "The provider did not respond as expected. Try again later.");
}

async function providerText(url: string, headers: Headers, signal: AbortSignal): Promise<string> {
  const res = await fetch(url, { headers, signal, redirect: "error" });
  if (!res.ok || !res.body || Number(res.headers.get("content-length")) > MAX_UPSTREAM_BYTES) {
    void res.body?.cancel().catch(() => undefined);
    if (res.status === 404 || res.status === 410) {
      throw new ProfileLinkError(404, "This page no longer exists on the provider.");
    }
    throw upstreamUnavailable();
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let length = 0;
  let text = "";
  let complete = false;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_UPSTREAM_BYTES) throw upstreamUnavailable();
      text += decoder.decode(value, { stream: true });
    }
    complete = true;
    return text + decoder.decode();
  } finally {
    if (!complete) void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

function cleanName(value: unknown): string {
  return typeof value === "string" ? value.replace(/[\p{Cc}\s]+/gu, " ").trim().slice(0, 250) : "";
}

function discogsId(value: unknown): string | null {
  const id = typeof value === "string" || typeof value === "number" ? String(value) : "";
  return DISCOGS_ID.test(id) ? id : null;
}

async function discogsData(type: DiscogsLink["type"], id: string, signal: AbortSignal): Promise<ApiRecord> {
  const headers = new Headers({ "User-Agent": UA, Accept: "application/json" });
  const token = process.env.DISCOGS_TOKEN?.trim();
  if (token) headers.set("Authorization", `Discogs token=${token}`);
  return rec(JSON.parse(await providerText(`https://api.discogs.com/${type}s/${id}`, headers, signal)));
}

function discogsCredits(data: ApiRecord, kind: ProfileKind): ProfileCandidate[] {
  const credits = data[`${kind}s`];
  if (!Array.isArray(credits)) return [];
  const result: ProfileCandidate[] = [];
  const seen = new Set<string>();
  for (const raw of credits) {
    const credit = rec(raw);
    const id = discogsId(credit.id);
    const name = cleanName(credit.name);
    if (!id || !name || seen.has(id) || (kind === "artist" && id === "194")) continue;
    seen.add(id);
    result.push({ url: discogsProfile(kind, id), name, kind });
    if (result.length === MAX_PER_KIND) break;
  }
  return result;
}

async function resolveDiscogs(link: DiscogsLink, signal: AbortSignal): Promise<ProfileCandidate[]> {
  const { type, id } = link;
  const data = await discogsData(type, id, signal);
  if (type === "artist" || type === "label") {
    const name = cleanName(data.name);
    return name && discogsId(data.id) === id ? [{ url: discogsProfile(type, id), name, kind: type }] : [];
  }
  let artists = discogsCredits(data, "artist");
  let labels = discogsCredits(data, "label");
  const mainId = type === "master" ? discogsId(data.main_release) : null;
  if (mainId && (!artists.length || !labels.length)) {
    try {
      const main = await discogsData("release", mainId, signal);
      if (!artists.length) artists = discogsCredits(main, "artist");
      if (!labels.length) labels = discogsCredits(main, "label");
    } catch (error) {
      if (!artists.length && !labels.length) throw error;
    }
  }
  return [...artists, ...labels];
}

export async function resolveProfileLink(url: string): Promise<ProfileCandidate[]> {
  const link = parseLink(url);
  if (!link) throw new ProfileLinkError(400, "Enter a Discogs or Bandcamp profile or release link.");
  if (link.provider === "bandcamp") {
    throw new ProfileLinkError(422, link.isRelease
      ? "Open the Bandcamp artist or label profile, then copy its link."
      : "Enter the Bandcamp profile name and type to confirm the link.");
  }
  const signal = AbortSignal.timeout(6000);
  try {
    const candidates = await resolveDiscogs(link, signal);
    if (!candidates.length) throw new ProfileLinkError(404, "No artist or label was found for this link.");
    return candidates;
  } catch (error) {
    throw error instanceof ProfileLinkError ? error : upstreamUnavailable();
  }
}
