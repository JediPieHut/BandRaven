import { createHash } from "node:crypto";

export const phases = ["announcement", "preorder", "release"] as const;
export const categories = ["original", "remix", "compilation", "unknown"] as const;
export type Phase = typeof phases[number];
export type Category = typeof categories[number];
export type Evidence = {
  source: "paste" | "feed" | "bandcamp-email";
  title: string;
  artist: string | null;
  artistProfile?: string;
  label: string | null;
  url: string | null;
  phase: Phase;
  category: Category;
  releaseDate: string | null;
  occurredAt: string | null;
  confidence: "low" | "medium" | "high";
};
export type EvidenceInput = Evidence & { sourceSalt?: string };

export const clean = (s?: string | null) => s ? Buffer.from(s.replaceAll("\0", "").replace(/\s+/g, " ").trim().slice(0, 300)).toString() || null : null;
export const hash = (s: string) => createHash("sha256").update(s).digest("hex");
export const nameKey = (s: string) => s.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
function bandcampRelease(u: URL): boolean {
  return /^[a-z0-9-]+\.bandcamp\.com$/.test(u.hostname) && /^\/(album|track)\/[^/]+\/?$/.test(u.pathname) && !u.port;
}
export function evidenceUrl(raw?: string | null): string | null {
  if (!raw || raw.length > 2000) return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "https:" || u.username || u.password) return null;
    if (bandcampRelease(u)) return u.origin + u.pathname.replace(/\/$/, "");
    // Preserve identity-bearing query parameters and fragments on other sites.
    return u.href;
  } catch { return null; }
}
export function identityFor(e: Evidence): string | null {
  if (!e.url) return null;
  if (bandcampRelease(new URL(e.url))) return e.url;
  // A publisher may post different releases at the same landing link.
  return e.artist ? JSON.stringify([e.url, nameKey(e.artist), nameKey(e.title)]) : null;
}
export function evidenceKey(e: EvidenceInput): string {
  return hash(JSON.stringify([e.source, e.url, e.title, e.artist, e.label, e.phase, e.category, e.releaseDate, e.occurredAt, e.sourceSalt,
    ...(e.artistProfile ? [e.artistProfile] : [])]));
}
export function validDate(s?: string | null): string | null {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s) || s.startsWith("0000")) return null;
  const d = new Date(s);
  return Number.isFinite(+d) && d.toISOString().slice(0, 10) === s ? s : null;
}
export function eventTime(s?: string | Date | null): string | null {
  if (!s) return null;
  const d = new Date(s);
  return Number.isFinite(+d) ? d.toISOString() : null;
}

export function decodeEntities(s: string): string {
  const common: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  return s.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (whole, code: string) => {
    if (!code.startsWith("#")) return common[code] ?? whole;
    const n = code[1].toLowerCase() === "x" ? Number.parseInt(code.slice(2), 16) : Number(code.slice(1));
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : "\uFFFD";
  });
}

const phaseOf = (s: string): Phase => /\b(?:pre[- ]?order|pre[- ]?sale)\w*\b/i.test(s) ? "preorder"
  : /\b(?:out now|released|now available|is out)\b/i.test(s) ? "release" : "announcement";
const categoryOf = (s: string): Category => /\b(?:compilation|various artists)\b/i.test(s) ? "compilation"
  : /\b(?:remix|remixes|rework)\b/i.test(s) ? "remix" : "unknown";
const trimQuote = (s: string) => clean(s.replace(/^[\s“”"‘']+|[\s“”"’']+$/g, ""));
function titleCredit(s: string) {
  const from = /^new (?:release|pre[- ]?order) from (.+?):\s*(.+)$/i.exec(s);
  if (from) return { artist: trimQuote(from[1]), title: trimQuote(from[2]) };
  const plain = s.replace(/^\s*(?:new release|announcement|out now|release announcement)\s*:\s*/i, "");
  const posted = /^(.+?)\s+(?:just\s+)?(?:announced|released)\s+(.+)$/i.exec(plain);
  if (posted) return { artist: trimQuote(posted[1]), title: trimQuote(posted[2]) };
  const by = /^(?:pre[- ]?order\s+)?(.+?)\s+by\s+(.+?)(?:\s+(?:is (?:now available|out(?: now)?)|has released|for pre[- ]?order))?$/i.exec(plain);
  if (by) return { title: trimQuote(by[1]), artist: trimQuote(by[2]) };
  return { title: clean(plain), artist: null };
}
function pickUrl(s: string, bandcampOnly = false) {
  const links = [...new Set((s.match(/https:\/\/[^\s"'<>]+/gi) || [])
    .map(u => evidenceUrl(u.replace(/[),.;]+$/, ""))).filter((u): u is string => !!u))];
  const strong = links.filter(u => bandcampRelease(new URL(u)));
  if (strong.length) return strong.length === 1 ? strong[0] : null;
  return !bandcampOnly && links.length === 1 ? links[0] : null;
}

export type Paste = { text: string; title?: string; artist?: string; label?: string; phase?: Phase; category?: Category; releaseDate?: string; url?: string };
export function parsePaste(p: Paste): EvidenceInput | null {
  const firstLine = p.text.split(/\r?\n/).map(s => s.trim()).find(s => s && !/^https:\/\//i.test(s)) ?? "";
  const parsed = titleCredit(firstLine.slice(0, 600));
  const url = p.url ? evidenceUrl(p.url) : pickUrl(p.text);
  let slug = url ? new URL(url).pathname.split("/").filter(Boolean).at(-1) : null;
  if (slug) {
    try { slug = decodeURIComponent(slug); } catch { /* use the literal segment */ }
  }
  const title = clean(p.title) || parsed.title || clean(slug?.replace(/[-_]+/g, " "));
  const artist = clean(p.artist) || parsed.artist;
  if (!title) return null;
  return {
    source: "paste", title, artist, label: clean(p.label), url,
    phase: p.phase || phaseOf(p.text.slice(0, 2000)), category: p.category || categoryOf(`${title} ${artist || ""}`),
    releaseDate: validDate(p.releaseDate || /\brelease(?:s| date)?\s*(?::|on)?\s*(\d{4}-\d{2}-\d{2})\b/i.exec(p.text)?.[1]),
    occurredAt: null, confidence: (clean(p.title) && clean(p.artist)) ? "high" : artist || url ? "medium" : "low",
    sourceSalt: hash(!firstLine && url ? url : p.text.trim().replace(/\r\n/g, "\n")),
  };
}

const receiptSubject = /\b(?:receipts?|invoice|order confirmation|your (?:Bandcamp )?(?:purchase|order|pre[- ]?order|download)|payment confirmation|thanks for (?:your purchase|buying|supporting)|purchase of|has been added to your collection)\b/i;
const receiptBody = /\b(?:order (?:number|total)|payment (?:method|received)|tax invoice|purchase receipt|thanks for (?:your purchase|buying|supporting)|your pre[- ]?order (?:is ready|has been released))\b/i;
export function isReceipt(input: { subject?: string | null; text?: string; html?: string }): boolean {
  return receiptSubject.test(input.subject || "") || receiptBody.test((input.text || "") + " " + (input.html || ""));
}
export const isBandcampSender = (address: string) => /^[^\s@]+@(?:[a-z0-9-]+\.)*bandcamp\.com$/i.test(address);
export function parseBandcampNotice(input: { from: string; subject?: string | null; text: string; html: string; receivedAt?: Date | null }): EvidenceInput | null {
  // The parsed From domain is a filter, not an assertion of sender authentication.
  if (!isBandcampSender(input.from) || isReceipt(input)) return null;
  const subject = clean(input.subject);
  if (!subject || !/\b(?:release|released|releases|announced|out now|now available|is out|pre[- ]?order)\b/i.test(subject)) return null;
  const text = `${input.text}\n${decodeEntities(input.html)}`.slice(0, 120_000);
  const url = pickUrl(text, true);
  if (!url) return null;
  const result = parsePaste({ text: `${subject}\n${input.text.slice(0, 5000)}`, url, phase: phaseOf(subject) });
  if (!result) return null;
  return { ...result, source: "bandcamp-email", occurredAt: eventTime(input.receivedAt), confidence: result.artist ? "medium" : "low" };
}
