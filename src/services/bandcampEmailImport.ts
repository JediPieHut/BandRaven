import { ImapFlow, type SearchObject } from "imapflow";
import { simpleParser } from "mailparser";

export interface ImapImportConfig {
  host: string;
  port: number;
  secure: boolean;
  username: string;
  password: string;
  mailbox: string;
}

export interface BandcampEmailPurchase {
  uid: number;
  messageId: string | null;
  subject: string | null;
  artistName: string;
  releaseTitle: string | null;
  bandcampUrl: string | null;
  receivedAt: Date | null;
}

export interface BandcampEmailScanResult {
  scanned: number;
  found: number;
  purchases: BandcampEmailPurchase[];
}

export async function verifyImapConnection(config: ImapImportConfig): Promise<void> {
  const client = createClient(config);
  try {
    await client.connect();
    await client.mailboxOpen(config.mailbox || "INBOX", { readOnly: true });
  } finally {
    await safeLogout(client);
  }
}

export async function scanBandcampEmails(
  config: ImapImportConfig,
  options: { maxMessages?: number; since?: Date | null } = {},
): Promise<BandcampEmailScanResult> {
  const maxMessages = Math.max(1, Math.min(500, options.maxMessages || 100));
  const client = createClient(config);
  const purchases: BandcampEmailPurchase[] = [];
  let scanned = 0;

  try {
    await client.connect();
    await client.mailboxOpen(config.mailbox || "INBOX", { readOnly: true });

    const query = bandcampSearchQuery(options.since || null);
    const searchResult = await client.search(query, { uid: true });
    const uids = Array.isArray(searchResult) ? searchResult : [];
    const recentUids = uids.sort((a, b) => b - a).slice(0, maxMessages);
    if (!recentUids.length) return { scanned, found: 0, purchases };

    for await (const msg of client.fetch(recentUids, {
      uid: true,
      source: true,
      envelope: true,
      internalDate: true,
    }, { uid: true })) {
      scanned++;
      if (!msg.source) continue;

      const parsed = await simpleParser(msg.source);
      const extracted = extractBandcampPurchase({
        uid: msg.uid,
        messageId: parsed.messageId || null,
        subject: parsed.subject || msg.envelope?.subject || null,
        text: parsed.text || "",
        html: typeof parsed.html === "string" ? parsed.html : "",
        receivedAt: dateOrNull(parsed.date || msg.internalDate || null),
      });
      if (extracted) purchases.push(extracted);
    }
  } finally {
    await safeLogout(client);
  }

  return { scanned, found: purchases.length, purchases };
}

function createClient(config: ImapImportConfig) {
  return new ImapFlow({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: {
      user: config.username,
      pass: config.password,
    },
    clientInfo: {
      name: "BandRaven",
      vendor: "BandRaven",
    },
    logger: false,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
    verifyOnly: false,
    disableAutoIdle: true,
  });
}

async function safeLogout(client: ImapFlow) {
  try {
    await client.logout();
  } catch {
    try { client.close(); } catch { /* noop */ }
  }
}

function bandcampSearchQuery(since: Date | null): SearchObject {
  const query: SearchObject = {
    or: [
      { from: "bandcamp.com" },
      { from: "no-reply@bandcamp.com" },
      { subject: "Bandcamp" },
      { body: "bandcamp" },
    ],
  };
  if (since) query.since = since;
  return query;
}

function extractBandcampPurchase(input: {
  uid: number;
  messageId: string | null;
  subject: string | null;
  text: string;
  html: string;
  receivedAt: Date | null;
}): BandcampEmailPurchase | null {
  const subject = normalizeWhitespace(input.subject || "");
  const body = normalizeWhitespace(`${input.text || ""}\n${stripHtml(input.html || "")}`);
  const haystack = `${subject}\n${body}`;
  const url = firstBandcampUrl(haystack);
  const fromSubject = parsePurchaseLine(subject);
  const fromBody = parsePurchaseLine(body);
  const parsed = fromSubject || fromBody || parseArtistOnly(subject) || parseArtistOnly(body);
  const artistName = cleanArtistName(parsed?.artistName || artistFromBandcampUrl(url || ""));
  if (!artistName) return null;

  return {
    uid: input.uid,
    messageId: input.messageId,
    subject: subject || null,
    artistName,
    releaseTitle: cleanTitle(parsed?.releaseTitle || "") || null,
    bandcampUrl: url,
    receivedAt: input.receivedAt,
  };
}

function parsePurchaseLine(s: string): { artistName: string; releaseTitle: string | null } | null {
  const patterns = [
    /\b(?:purchase|pre-order|preorder|order)\s+of\s+["“]?(.+?)["”]?\s+by\s+(.+?)(?:[.!?]|$|\s+-\s+)/i,
    /\b(?:bought|purchased)\s+["“]?(.+?)["”]?\s+by\s+(.+?)(?:[.!?]|$|\s+-\s+)/i,
    /\b["“]?(.+?)["”]?\s+by\s+(.+?)\s+(?:is now available|has been added|is ready)/i,
  ];
  for (const re of patterns) {
    const m = s.match(re);
    if (!m) continue;
    const title = cleanTitle(m[1] || "");
    const artist = cleanArtistName(m[2] || "");
    if (artist) return { artistName: artist, releaseTitle: title || null };
  }
  return null;
}

function parseArtistOnly(s: string): { artistName: string; releaseTitle: null } | null {
  const patterns = [
    /\byour\s+(?:purchase|order)\s+from\s+(.+?)(?:[.!?]|$|\s+-\s+)/i,
    /\bthanks\s+for\s+(?:buying|supporting)\s+(.+?)(?:[.!?]|$|\s+-\s+)/i,
  ];
  for (const re of patterns) {
    const m = s.match(re);
    const artist = cleanArtistName(m?.[1] || "");
    if (artist) return { artistName: artist, releaseTitle: null };
  }
  return null;
}

function firstBandcampUrl(s: string): string | null {
  const urls = s.match(/https?:\/\/[^\s"'<>]+bandcamp\.com\/(?:album|track|music|releases|merch|community)[^\s"'<>]*/ig) || [];
  const preferred = urls.find((u) => /\/(?:album|track)\//i.test(u)) || urls[0];
  return preferred ? preferred.replace(/[),.;]+$/, "") : null;
}

function artistFromBandcampUrl(url: string): string {
  if (!url) return "";
  try {
    const host = new URL(url).hostname.toLowerCase();
    const slug = host.split(".bandcamp.com")[0];
    if (!slug || slug === "bandcamp" || slug === "www") return "";
    return slug.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  } catch {
    return "";
  }
}

function stripHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|td|tr|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'");
}

function normalizeWhitespace(s: string): string {
  return s.replace(/\r/g, "\n").replace(/[ \t]+/g, " ").replace(/\n{2,}/g, "\n").trim();
}

function cleanTitle(s: string): string {
  return cleanupExtracted(s).replace(/\s+from\s+Bandcamp$/i, "");
}

function cleanArtistName(s: string): string {
  const cleaned = cleanupExtracted(s)
    .replace(/\s+(?:on|from)\s+Bandcamp$/i, "")
    .replace(/\s+via\s+Bandcamp$/i, "");
  if (/^(bandcamp|your collection|fan account)$/i.test(cleaned)) return "";
  return cleaned;
}

function cleanupExtracted(s: string): string {
  return normalizeWhitespace(s)
    .replace(/^["“”'`]+|["“”'`]+$/g, "")
    .replace(/\s*[-|]\s*(?:Bandcamp|Download|Receipt).*$/i, "")
    .slice(0, 300)
    .trim();
}

function dateOrNull(v: Date | string | null): Date | null {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isFinite(d.getTime()) ? d : null;
}

export const __bandcampEmailImportTestInternals = {
  extractBandcampPurchase,
};
