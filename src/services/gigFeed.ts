import { Resolver } from 'node:dns/promises';
import { request } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { z } from 'zod';
import { GigInputError, MAX_CALENDAR_BYTES, validGigZone } from './gigCalendar.js';

export const calendarOptions = z.object({
  kind: z.enum(['artist', 'label', 'venue']), name: z.string().trim().min(1).max(100),
  artist: z.string().trim().max(180).default(''), city: z.string().trim().max(100).default(''),
  area: z.string().trim().max(100).default(''), zone: z.string().max(80).refine(validGigZone).default('UTC'),
}).refine(v => !v.area || !!v.city, 'Enter a city for this area.');

const approvedSchema = calendarOptions.and(z.object({
  key: z.string().regex(/^[a-z0-9][a-z0-9-]{0,59}$/), url: z.string().max(2048),
}));
export type ConfiguredGigFeed = z.infer<typeof approvedSchema>;

function approvedUrl(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.port ||
      isIP(url.hostname) || !/^[a-z0-9][a-z0-9.-]*\.[a-z][a-z0-9-]*$/.test(url.hostname)) return null;
    return url;
  } catch { return null; }
}

// Only operator-supplied exact URLs, never a request parameter, event link, or redirect.
export function configuredGigFeeds(config = process.env.BANDRAVEN_GIG_FEEDS) {
  let entries: unknown;
  try { entries = JSON.parse(config || '[]'); } catch { return []; }
  if (!Array.isArray(entries) || entries.length > 50) return [];
  const feeds = new Map<string, ConfiguredGigFeed>();
  const duplicates = new Set<string>();
  for (const entry of entries) {
    const parsed = approvedSchema.safeParse(entry);
    if (!parsed.success || !approvedUrl(parsed.data.url)) continue;
    const feed = parsed.data;
    if (feeds.has(feed.key)) duplicates.add(feed.key);
    feeds.set(feed.key, { ...feed, artist: feed.kind === 'artist' ? feed.artist || feed.name : '' });
  }
  return [...feeds.values()].filter(feed => !duplicates.has(feed.key));
}

const blocked = new BlockList();
for (const [prefix, bits] of [ ['0.0.0.0',8], ['10.0.0.0',8], ['100.64.0.0',10], ['127.0.0.0',8],
  ['169.254.0.0',16], ['172.16.0.0',12], ['192.0.0.0',24], ['192.0.2.0',24], ['192.88.99.0',24],
  ['192.168.0.0',16], ['198.18.0.0',15], ['198.51.100.0',24], ['203.0.113.0',24], ['224.0.0.0',3],
] as const) blocked.addSubnet(prefix, bits);
export const publicGigAddress = (address: string) => isIP(address) === 4 && !blocked.check(address);

export async function fetchGigFeed(feed: ConfiguredGigFeed) {
  const url = approvedUrl(feed.url);
  if (!url) throw new GigInputError('This calendar is not approved.');
  const unavailable = () => new GigInputError('Could not read the public calendar. Saved gigs were kept.');
  const resolver = new Resolver({ timeout: 1500, tries: 1 });
  const deadline = AbortSignal.timeout(6000);
  const cancel = () => resolver.cancel();
  deadline.addEventListener('abort', cancel, { once: true });
  let address: string;
  try {
    const results = await resolver.resolve4(url.hostname + '.');
    if (!results.length || results.some(ip => !publicGigAddress(ip))) throw unavailable();
    address = results[0];
  } catch { throw unavailable(); }
  finally { deadline.removeEventListener('abort', cancel); }
  return await new Promise<string>((resolve, reject) => {
    // Pin the validated address and retain hostname certificate validation/SNI.
    // No agent reuse, external proxy, cookies, redirect following or decompression.
    const req = request({ hostname: address, servername: url.hostname, path: url.pathname,
      port: 443, method: 'GET', agent: false, rejectUnauthorized: true, signal: deadline, maxHeaderSize: 16384,
      headers: { Host: url.hostname, Accept: 'text/calendar, application/octet-stream;q=0.5', 'Accept-Encoding': 'identity' } }, res => {
      if (res.statusCode !== 200 || !['', 'identity'].includes(String(res.headers['content-encoding'] || '')) ||
        Number(res.headers['content-length']) > MAX_CALENDAR_BYTES) {
        res.destroy(); reject(unavailable()); return;
      }
      let size = 0;
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_CALENDAR_BYTES) { res.destroy(); reject(unavailable()); }
        else chunks.push(chunk);
      });
      res.on('error', () => reject(unavailable()));
      res.on('close', () => { if (!res.complete) reject(unavailable()); });
      res.on('end', () => {
        try { resolve(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))); }
        catch { reject(unavailable()); }
      });
    });
    req.on('error', () => reject(unavailable()));
    req.end();
  });
}
