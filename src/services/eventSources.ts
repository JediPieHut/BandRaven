import { splitLineupArtistString } from "./eventMatching.js";

export type EventAreaSeed = {
  name: string;
  country?: string;
  region?: string;
  sourceAreaId?: string;
  sourceUrl?: string;
};

export type SourceEventVenue = {
  name: string;
  address?: string | null;
  sourceVenueId?: string | null;
  sourceUrl?: string | null;
};

export type SourceEvent = {
  source: string;
  sourceEventId: string;
  title: string;
  startsAt: Date;
  endsAt?: Date | null;
  timezone?: string | null;
  eventUrl: string;
  ticketUrl?: string | null;
  imageUrl?: string | null;
  description?: string | null;
  genre?: string | null;
  attendance?: number | null;
  area: EventAreaSeed;
  venue?: SourceEventVenue | null;
  lineup: string[];
  raw: Record<string, unknown>;
  rawText?: string | null;
};

export interface EventSourceAdapter {
  source: string;
  discover(area: EventAreaSeed, opts: { from: Date; to: Date }): Promise<SourceEvent[]>;
}

function asString(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function absoluteRaUrl(url: string): string {
  if (!url) return "https://ra.co";
  if (url.startsWith("http")) return url;
  return "https://ra.co" + (url.startsWith("/") ? url : "/" + url);
}

function extractJsonLd(html: string): Record<string, unknown>[] {
  const blocks = [...html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  return blocks.flatMap(m => {
    try {
      const parsed = JSON.parse(m[1].trim()) as unknown;
      return Array.isArray(parsed) ? parsed as Record<string, unknown>[] : [parsed as Record<string, unknown>];
    } catch {
      return [];
    }
  });
}

function extractNextData(html: string): Record<string, unknown> | null {
  const m = html.match(/<script[^>]+id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
  if (!m) return null;
  try {
    return JSON.parse(m[1]) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function walk(value: unknown, visit: (obj: Record<string, unknown>) => void) {
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) {
    value.forEach(v => walk(v, visit));
    return;
  }
  const obj = value as Record<string, unknown>;
  visit(obj);
  Object.values(obj).forEach(v => walk(v, visit));
}

function textMeta(html: string, prop: string): string {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]+content=["']([^"']+)["'][^>]*>`, "i");
  return (html.match(re)?.[1] || "").replace(/&amp;/g, "&").trim();
}

function parseDate(value: unknown): Date | null {
  const s = asString(value);
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

function eventIdFromUrl(url: string): string | null {
  return url.match(/\/events\/(\d+)/)?.[1] || null;
}

function collectLineup(html: string, nextData: Record<string, unknown> | null): string[] {
  const names = new Set<string>();
  const add = (s: unknown) => {
    const value = asString(s).trim();
    if (!value || value.length > 100) return;
    splitLineupArtistString(value).forEach(part => names.add(part));
  };

  if (nextData) {
    walk(nextData, (obj) => {
      const name = obj.name || obj.artistName || obj.title;
      const type = asString(obj.type || obj.__typename || obj.category).toLowerCase();
      if (name && /artist|lineup|performer/.test(type)) add(name);
      if (Array.isArray(obj.lineUp)) obj.lineUp.forEach(add);
      if (Array.isArray(obj.lineup)) obj.lineup.forEach(add);
      if (Array.isArray(obj.artists)) obj.artists.forEach(a => typeof a === "string" ? add(a) : add((a as Record<string, unknown>)?.name));
    });
  }

  const labelMatches = html.match(/(?:Line[- ]?up|Artists?)[\s\S]{0,1800}/gi) || [];
  for (const chunk of labelMatches) {
    const stripped = chunk
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, "\n")
      .replace(/&amp;/g, "&");
    stripped.split(/\n+/).map(s => s.trim()).filter(Boolean).forEach(add);
  }

  return [...names].slice(0, 80);
}

function findVenue(html: string, jsonLd: Record<string, unknown>[], nextData: Record<string, unknown> | null): SourceEventVenue | null {
  for (const block of jsonLd) {
    const location = block.location as Record<string, unknown> | undefined;
    if (location?.name) {
      const address = location.address;
      return {
        name: asString(location.name),
        address: typeof address === "string" ? address : asString((address as Record<string, unknown> | undefined)?.streetAddress),
        sourceUrl: asString(location.url) || null,
      };
    }
  }
  let venue: SourceEventVenue | null = null;
  if (nextData) {
    walk(nextData, (obj) => {
      if (venue) return;
      const type = asString(obj.type || obj.__typename || obj.category).toLowerCase();
      if (/venue/.test(type) && obj.name) {
        venue = {
          name: asString(obj.name),
          address: asString(obj.address) || null,
          sourceVenueId: asString(obj.id) || null,
          sourceUrl: asString(obj.url) || null,
        };
      }
    });
  }
  if (venue) return venue;
  const venueMeta = textMeta(html, "og:site_name");
  return venueMeta ? { name: venueMeta } : null;
}

export class ResidentAdvisorEventAdapter implements EventSourceAdapter {
  source = "resident_advisor";

  async discover(area: EventAreaSeed, opts: { from: Date; to: Date }): Promise<SourceEvent[]> {
    const sourceUrl = area.sourceUrl || `https://ra.co/events/${area.sourceAreaId || ""}`;
    const html = await fetch(absoluteRaUrl(sourceUrl), {
      headers: { "User-Agent": "BandRaven/2.0 (+https://bandraven.com)" },
    }).then(async r => {
      if (!r.ok) throw new Error(`RA area fetch failed: ${r.status}`);
      return r.text();
    });

    const links = new Set<string>();
    for (const m of html.matchAll(/href=["']([^"']*\/events\/\d+[^"']*)["']/gi)) {
      links.add(absoluteRaUrl(m[1].split("?")[0]));
    }
    for (const m of html.matchAll(/["'](\/events\/\d+)["']/gi)) {
      links.add(absoluteRaUrl(m[1]));
    }

    const results: SourceEvent[] = [];
    for (const url of [...links].slice(0, 80)) {
      try {
        const event = await this.fetchDetail(url, area);
        if (event.startsAt >= opts.from && event.startsAt <= opts.to) results.push(event);
      } catch {
        // Individual detail pages fail independently so one stale listing does not kill a sync.
      }
      await new Promise(r => setTimeout(r, 250));
    }
    return results;
  }

  private async fetchDetail(url: string, area: EventAreaSeed): Promise<SourceEvent> {
    const html = await fetch(url, {
      headers: { "User-Agent": "BandRaven/2.0 (+https://bandraven.com)" },
    }).then(async r => {
      if (!r.ok) throw new Error(`RA event fetch failed: ${r.status}`);
      return r.text();
    });
    const sourceEventId = eventIdFromUrl(url);
    if (!sourceEventId) throw new Error("Missing event id");

    const jsonLd = extractJsonLd(html);
    const nextData = extractNextData(html);
    const eventLd = jsonLd.find(b => /event/i.test(asString(b["@type"]))) || jsonLd[0] || {};
    const startsAt = parseDate(eventLd.startDate) || parseDate(textMeta(html, "event:start_time"));
    if (!startsAt) throw new Error("Missing event date");

    const title = asString(eventLd.name)
      || textMeta(html, "og:title").replace(/\s*\|\s*RA.*$/i, "")
      || html.match(/<title[^>]*>([^<]+)/i)?.[1]?.replace(/\s*\|\s*RA.*$/i, "").trim()
      || "Untitled event";
    const image = asString(eventLd.image) || textMeta(html, "og:image") || null;
    const ticketUrl = asString(eventLd.offers && (eventLd.offers as Record<string, unknown>).url) || null;
    const lineup = collectLineup(html, nextData);

    return {
      source: this.source,
      sourceEventId,
      title,
      startsAt,
      endsAt: parseDate(eventLd.endDate),
      eventUrl: url,
      ticketUrl,
      imageUrl: image,
      description: asString(eventLd.description) || textMeta(html, "description") || null,
      area,
      venue: findVenue(html, jsonLd, nextData),
      lineup,
      raw: {
        jsonLd,
        nextData,
        parsedAt: new Date().toISOString(),
      },
      rawText: html.slice(0, 200_000),
    };
  }
}

export function createEventSourceAdapter(source: string): EventSourceAdapter {
  if (source === "resident_advisor") return new ResidentAdvisorEventAdapter();
  throw new Error(`Unsupported event source: ${source}`);
}
