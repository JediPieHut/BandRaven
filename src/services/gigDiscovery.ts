import { gigDate, gigKey, type Gig } from './gigCalendar.js';

const endpoint = 'https://festivalbeats.de/api/v1/public/festivals';
const pageSize = 100;
const maxPages = 10;
const maxBytes = 4 * 1024 * 1024;
const day = 86_400_000;
const minute = 60_000;
const zone = 'Europe/Berlin';
const berlinDate = new Intl.DateTimeFormat('en', { timeZone:zone, year:'numeric', month:'2-digit', day:'2-digit' });
function dateInBerlin(instant: number) {
  const { year, month, day } = Object.fromEntries(berlinDate.formatToParts(instant).map(part => [part.type, part.value]));
  return `${year}-${month}-${day}`;
}

type Row = Record<string, unknown>;
type Act = { id: number; name: string };
type Listing = Omit<Gig, 'artists'> & { id: string; acts: Act[]; lastDay: string };
type Catalogue = { listings: Listing[]; status: 'ready' | 'partial' | 'unavailable'; stale: boolean };
const row = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {};
const integer = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const display = (value: unknown) => typeof value === 'string' ? value.replace(/[\p{Cc}\s]+/gu, ' ').trim().slice(0, 240) : '';
// Preserve accents, punctuation and compatibility characters in artist names.
const nameKey = (name: string) => name.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase();
function dateOnly(value: unknown): string {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return '';
  const instant = new Date(value + 'T00:00:00.000Z');
  return Number.isFinite(+instant) && instant.toISOString().slice(0,10) === value ? value : '';
}
function eventUrl(value: unknown) {
  return typeof value === 'string' && value.length < 2048 && /^https:\/\/festivalbeats\.de\/festival\/[a-z\d-]+\/?$/.test(value)
    ? value.replace(/\/$/, '') : '';
}

function listing(item: Row): Listing | null {
  if (!['scheduled','rescheduled'].includes(String(item.event_status))) return null;
  const title = display(item.name), date = dateOnly(item.date_start), url = eventUrl(item.url);
  if (!title || !date || !url || !integer(item.id) || !item.id) return null;
  const endDate = dateOnly(item.date_end);
  const lastDay = endDate >= date ? endDate : date;
  const acts = (Array.isArray(item.artists) ? item.artists : []).flatMap(value => {
    const { id, name } = row(value);
    // Never truncate an artist name into an apparent match.
    return integer(id) && id > 0 && typeof name === 'string' && name.length <= 240 && display(name)
      ? [{ id, name: display(name).normalize('NFC') }] : [];
  });
  const nextDay = new Date(Date.parse(lastDay) + day).toISOString().slice(0,10);
  if (!dateOnly(nextDay)) return null;
  return { id:`festivalbeats:${item.id}`, title, date, lastDay, allDay:true, zone, start:gigDate(date.replaceAll('-',''), zone).start,
    end:gigDate(nextDay.replaceAll('-',''), zone).start, venue:display(item.venue_name),
    city:display(item.city), area:'', url, acts };
}

async function json(response: Response) {
  if (!response.body || Number(response.headers.get('content-length')) > maxBytes) {
    void response.body?.cancel().catch(() => undefined);
    throw new Error('Unusable festival response');
  }
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let length = 0, body = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return row(JSON.parse(body + decoder.decode()));
      if ((length += value.byteLength) > maxBytes) throw new Error('Festival response too large');
      body += decoder.decode(value, { stream:true });
    }
  } finally { void reader.cancel().catch(() => undefined); reader.releaseLock(); }
}

/** A public catalogue cache shared across accounts. Library names never go to the provider. */
export function createGigDiscovery({ fetcher, now = Date.now }: { fetcher?: typeof fetch; now?: () => number } = {}) {
  let cache: { result: Catalogue; expires: number } | undefined;
  let lastReadable: { listings: Listing[]; until: number } | undefined;
  let inFlight: Promise<Catalogue> | undefined;

  async function load(): Promise<Catalogue> {
    const listings: Listing[] = [];
    const seen = new Set<string>(), withdrawn = new Set<string>();
    let lastPage = 1, total = -1, partial = false, pagesRead = 0, cooldown = minute;
    const scanDeadline = AbortSignal.timeout(12_000);
    // `von` includes events whose last day is today or later, even if they started earlier.
    const from = dateInBerlin(now());
    try {
      for (let page = 1; page <= Math.min(lastPage, maxPages); page++) {
        const url = new URL(endpoint);
        url.search = new URLSearchParams({ page:String(page), per_page:String(pageSize), include_past:'1', von:from }).toString();
        const response = await (fetcher ?? fetch)(url, { credentials:'omit', redirect:'error',
          headers:{ Accept:'application/json', 'User-Agent':'BandRaven/2.0 (+https://bandraven.com)' },
          signal:AbortSignal.any([scanDeadline, AbortSignal.timeout(4500)]) });
        if (!response.ok) {
          void response.body?.cancel().catch(() => undefined);
          const retry = response.headers.get('retry-after');
          const delay = retry && /^\d+$/.test(retry) ? Number(retry) * 1000 : retry ? Date.parse(retry) - now() : 0;
          if (Number.isFinite(delay)) cooldown = Math.max(cooldown, delay);
          throw new Error('Festival catalogue unavailable');
        }
        const { data, meta: rawMeta } = await json(response), meta = row(rawMeta);
        const { current_page: current, last_page: last, per_page: perPage, total: count } = meta;
        if (!Array.isArray(data) || current !== page || perPage !== pageSize || !integer(last) || !integer(count) ||
            last !== Math.max(1, Math.ceil(count / pageSize)) || data.length !== Math.max(0, Math.min(pageSize, count - (page - 1) * pageSize))) {
          throw new Error('Invalid festival pagination');
        }
        if (total !== -1 && total !== count) partial = true;
        total = count;
        lastPage = last;
        pagesRead++;
        for (const raw of data) {
          const entry = row(raw);
          if (!['scheduled','rescheduled','cancelled','postponed'].includes(String(entry.event_status))) partial = true;
          if (!integer(entry.id) || !entry.id) { partial = true; continue; }
          const key = String(entry.id);
          if (seen.has(key)) partial = true;
          seen.add(key);
          // Retain every observation of the ID until the scan ends; an explicit
          // cancellation wins if shifting pages briefly repeat a listing.
          const event = listing(entry);
          if (event) listings.push(event);
          else if (['scheduled','rescheduled'].includes(String(entry.event_status))) partial = true;
          else if (['cancelled','postponed'].includes(String(entry.event_status))) withdrawn.add(`festivalbeats:${key}`);
        }
      }
      partial ||= lastPage > maxPages;
    } catch { partial = true; }
    const readable = listings.filter(event => !withdrawn.has(event.id));
    const stale = pagesRead === 0 && !!lastReadable && now() < lastReadable.until;
    const result: Catalogue = pagesRead > 0 ? { status:partial ? 'partial' : 'ready', listings:readable, stale:false } :
      { status:'unavailable', listings:stale ? lastReadable!.listings : [], stale };
    if (pagesRead > 0) lastReadable = { listings:readable, until:now() + 2 * day };
    cache = { result, expires:now() + (pagesRead === 0 || (partial && pagesRead < Math.min(lastPage, maxPages)) ? cooldown : day) };
    return result;
  }

  return async function discover(followed: { name: string; matchedName: string | null }[]) {
    if (!followed.length) return { status:'no-follows' as const, events:[], stale:false };
    if (!cache || now() >= cache.expires) {
      inFlight ??= load().finally(() => { inFlight = undefined; });
    }
    const result = inFlight ? await inFlight : cache!.result;
    const today = dateInBerlin(now());
    // Discard ambiguous keys when two library rows or two provider acts own them.
    const owners = new Map<string, number | null>();
    followed.forEach((act, index) => {
      for (const value of [act.name, act.matchedName]) {
        if (!value) continue;
        const key = nameKey(value);
        owners.set(key, owners.has(key) && owners.get(key) !== index ? null : index);
      }
    });
    const providerActs = new Map<string, number | null>();
    for (const event of result.listings) for (const act of event.acts) {
      const key = nameKey(act.name);
      providerActs.set(key, providerActs.has(key) && providerActs.get(key) !== act.id ? null : act.id);
    }
    const ids = new Set<string>(), urls = new Set<string>(), fingerprints = new Set<string>();
    const events = [];
    for (const { acts, lastDay, ...event } of [...result.listings].sort((a,b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title))) {
      if (lastDay < today || ids.has(event.id) || urls.has(event.url)) continue;
      const artists = [...new Map(acts.filter(act => {
        const key = nameKey(act.name);
        return owners.get(key) != null && providerActs.get(key) === act.id;
      }).map(act => [act.id, act.name])).values()];
      if (!artists.length) continue;
      const fingerprint = JSON.stringify([event.date,event.end,gigKey(event.title),gigKey(event.city),gigKey(event.venue),acts.map(act => act.id).sort((a,b)=>a-b)]);
      if (event.venue && event.city && fingerprints.has(fingerprint)) continue;
      ids.add(event.id); urls.add(event.url); fingerprints.add(fingerprint);
      events.push({ ...event, mode:'discovery' as const, artists, artistMatch:'possible' as const, followed:false, inArea:false });
    }
    return { status:result.status, events, stale:result.stale };
  };
}

export const discoverGigs = createGigDiscovery();
