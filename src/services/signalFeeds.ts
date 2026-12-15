import { decodeEntities, evidenceUrl, eventTime, hash, parsePaste, type EvidenceInput } from "./signalEvidence.js";

export const maxFeedBytes = 512_000;
type Xml = { tag: string; attributes: Map<string, string>; parts: (Xml | string)[] };
const local = (tag: string) => tag.split(":").at(-1)?.toLowerCase();
const children = (node: Xml, tag: string) => node.parts.filter((p): p is Xml => typeof p !== "string" && local(p.tag) === tag);
const text = (node: Xml): string => node.parts.map(p => typeof p === "string" ? p : text(p)).join("");
const first = (node: Xml, ...tags: string[]) => tags.flatMap(tag => children(node, tag)).map(text).find(s => s.trim());

// A bounded, non-resolving XML reader for the RSS/Atom subset. No DTD,
// entity expansion, external resolution, XInclude or HTML interpretation.
function document(source: string): Xml {
  if (Buffer.byteLength(source) > maxFeedBytes) throw new Error("Feed file is too large.");
  source = source.replace(/^\uFEFF/, "");
  const root: Xml = { tag: "", attributes: new Map(), parts: [] };
  const stack = [root];
  const tokens = /<!--[^]*?-->|<!\[CDATA\[[^]*?\]\]>|<\?xml\s[^]*?\?>|<\/[\w.:-]+\s*>|<[\w.:-]+(?:\s+[\w.:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*\s*\/?>|[^<]+/gy;
  let count = 0;
  let offset = 0;
  while (offset < source.length) {
    const item = tokens.exec(source)?.[0];
    if (!item || ++count > 50_000 || stack.length > 32) throw new Error("Read a valid RSS or Atom file without a document type.");
    const here = stack[stack.length - 1];
    if (item.startsWith("<?xml")) {
      if (offset !== 0) throw new Error("Invalid XML declaration.");
    } else if (item.startsWith("<!--")) { /* ignore comments */ }
    else if (item.startsWith("<![CDATA[")) here.parts.push(item.slice(9, -3));
    else if (item.startsWith("</")) {
      if (here.tag !== item.slice(2, -1).trim()) throw new Error("Mismatched tags in the feed file.");
      stack.pop();
    } else if (item.startsWith("<")) {
      const tag = item.match(/^<([\w.:-]+)/)![1];
      const attributes = new Map<string, string>();
      for (const [, key, quoted] of item.slice(tag.length + 1).matchAll(/([\w.:-]+)\s*=\s*("[^"]*"|'[^']*')/g)) {
        attributes.set(key, decodeEntities(quoted.slice(1, -1)));
      }
      const node = { tag, attributes, parts: [] };
      here.parts.push(node);
      if (!item.endsWith("/>")) stack.push(node);
    } else here.parts.push(decodeEntities(item));
    offset = tokens.lastIndex;
  }
  const elements = root.parts.filter((p): p is Xml => typeof p !== "string");
  if (stack.length !== 1 || elements.length !== 1 || root.parts.some(p => typeof p === "string" && p.trim())) {
    throw new Error("Read a complete RSS or Atom file.");
  }
  return elements[0];
}

export function parseFeed(xml: string, label?: string): EvidenceInput[] {
  const root = document(xml);
  const type = local(root.tag);
  const channel = children(root, "channel")[0];
  const entries = type === "rss" && channel ? children(channel, "item") : type === "rdf" ? children(root, "item")
    : type === "feed" ? children(root, "entry") : null;
  if (!entries) throw new Error("Choose an RSS or Atom file.");
  if (entries.length > 200) throw new Error("Choose a feed file with 200 entries or fewer.");
  return entries.flatMap(entry => {
    const title = first(entry, "title");
    if (!title) return [];
    const alternate = children(entry, "link").find(node => node.attributes.has("href") && (!node.attributes.has("rel") || node.attributes.get("rel") === "alternate"));
    const url = evidenceUrl(alternate?.attributes.get("href") || first(entry, "link"));
    const summary = first(entry, "description", "summary", "encoded", "content")?.replace(/<[^<>]*>/g, " ") || "";
    // Feed authors are the writers of the entries, not necessarily release artists.
    const parsed = parsePaste({ text: `${title}\n${summary.slice(0, 5000)}`, label, url: url || undefined });
    return parsed ? [{ ...parsed, source: "feed", url,
      occurredAt: eventTime(first(entry, "pubdate", "published", "date", "updated")), confidence: parsed.artist && url ? "medium" : "low",
      sourceSalt: hash(JSON.stringify([first(entry, "guid", "id"), title, summary])),
    }] : [];
  });
}
