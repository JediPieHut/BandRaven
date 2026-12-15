import { creditProfile } from './creditIdentity.js';

export const MAX_CALENDAR_BYTES = 512 * 1024;
export const MAX_CALENDAR_EVENTS = 500;
export type CalendarDefaults = { artist: string; city: string; area: string; zone: string };
export type Gig = {
  title: string; artists: string[]; city: string; area: string; venue: string;
  start: string; end: string; zone: string; allDay: boolean; date: string; url: string; artistProfile?: string;
};
export type CalendarEvent = { uid: string; sequence: number; stamp: string; cancelled: boolean; gig?: Gig };
export class GigInputError extends Error {}

export const gigKey = (value: string) => value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
const clean = (value = '', limit = 180) => value.replace(/\s+/gu, ' ').trim().slice(0, limit);
const text = (value = '') => value.replace(/\\([nN,;\\])/g, (_, c: string) => /^[nN]$/.test(c) ? ' ' : c);
export function gigUrl(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password && url.href.length <= 2048) return url.href;
  } catch { /* No link. */ }
  return '';
}

const zones = new Map<string, Intl.DateTimeFormat>();
function zoneFormatter(zone: string) {
  if (!zones.has(zone)) {
    if (zones.size >= 128) zones.clear();
    zones.set(zone, new Intl.DateTimeFormat('en-GB', {
      timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit',
      minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    }));
  }
  return zones.get(zone)!;
}
export function validGigZone(zone: string) {
  if (!zone || !/^[a-zA-Z0-9_+/-]+$/.test(zone)) return false;
  try { zoneFormatter(zone); return true; } catch { return false; }
}

export function gigDate(value: string, defaultZone: string) {
  const match = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)(Z)?)?$/.exec(value);
  if (!match) throw new GigInputError('Use a valid calendar date and time.');
  const [,y,m,d,h='00',min='00',s='00',utc] = match;
  const target = Date.UTC(+y,+m-1,+d,+h,+min,+s);
  if (new Date(target).toISOString().slice(0,19) !== `${y}-${m}-${d}T${h}:${min}:${s}`) {
    throw new GigInputError('Use a valid calendar date and time.');
  }
  const zone = utc ? 'UTC' : defaultZone;
  if (!validGigZone(zone)) throw new GigInputError('Use a named time zone such as Europe/Berlin.');
  const formatter = zoneFormatter(zone);
  const wallTime = (instant: number) => {
    const p = Object.fromEntries(formatter.formatToParts(instant).map(x => [x.type, Number(x.value)]));
    return Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute,p.second);
  };
  // RFC 5545 uses the earlier instant for repeated wall times. Reject gaps rather than
  // silently moving a published show, and sample either side of the wall-time change.
  const candidates = [target - 864e5, target, target + 864e5]
    .map(instant => target - (wallTime(instant) - instant)).filter(instant => wallTime(instant) === target);
  if (!candidates.length) throw new GigInputError('This local time does not exist in the selected time zone.');
  return { start: new Date(Math.min(...candidates)).toISOString(), zone, allDay: !match[4], date: `${y}-${m}-${d}` };
}

export type DirectGig = { title: string; artist: string; start: string; city: string; area: string; venue: string; zone: string; url: string; artistProfile?: string };
export function directGig(input: DirectGig): Gig {
  const value = input.start.replace(/[-:]/g, '');
  const date = gigDate(value.length === 13 ? `${value}00` : value, input.zone);
  const url = gigUrl(input.url);
  if (input.url && !url) throw new GigInputError('Use an HTTPS event link.');
  const profile = input.artistProfile && creditProfile('artist', input.artistProfile);
  if (input.artistProfile && !profile) throw new GigInputError('Use a Discogs, Apple Music or MusicBrainz artist profile link.');
  return { ...date, end: date.start, title: input.title, artists: [input.artist], city: input.city,
    area: input.area, venue: input.venue, url, ...(profile ? { artistProfile: profile.url } : {}) };
}

export function parseGigCalendar(raw: string, defaults: CalendarDefaults) {
  if (Buffer.byteLength(raw) > MAX_CALENDAR_BYTES) throw new GigInputError('The calendar is larger than 512 KB.');
  const lines = raw.replace(/^\uFEFF/, '').replace(/\r?\n[\t ]/g, '').trimEnd().split(/\r?\n/);
  if (lines[0]?.toUpperCase() !== 'BEGIN:VCALENDAR' || lines.at(-1)?.toUpperCase() !== 'END:VCALENDAR') {
    throw new GigInputError('Choose a valid .ics calendar.');
  }
  const stack = ['VCALENDAR'];
  let fields: Map<string, {value: string; zone?: string}[]> | undefined;
  const entries: NonNullable<typeof fields>[] = [];
  let method = '';
  for (const line of lines.slice(1,-1)) {
    const property = /^([\w-]+)((?:;[^:\r\n]*)?):(.*)$/.exec(line);
    if (!property) continue;
    const key = property[1].toUpperCase(), value = property[3];
    if (key === 'BEGIN') {
      if (value.toUpperCase() === 'VEVENT' && stack.length === 1) fields = new Map();
      stack.push(value.toUpperCase());
      if (stack.length > 10) throw new GigInputError('The calendar has invalid nesting.');
    } else if (key === 'END') {
      if (stack.length <= 1 || stack.pop() !== value.toUpperCase()) throw new GigInputError('The calendar is incomplete.');
      if (stack.length === 1 && fields) {
        entries.push(fields);
        if (entries.length > MAX_CALENDAR_EVENTS) throw new GigInputError('Use a calendar with at most 500 entries.');
        fields = undefined;
      }
    } else if (stack.length === 1 && key === 'METHOD') method = value.toUpperCase();
    else if (fields && stack.length === 2 && ['UID','SUMMARY','DTSTART','DTEND','STATUS','LOCATION','URL','SEQUENCE','LAST-MODIFIED','DTSTAMP','RRULE','RDATE','EXDATE','RECURRENCE-ID','X-ARTIST','X-ARTIST-URL','X-CITY','X-AREA'].includes(key)) {
      const val = { value, zone: /;TZID=(?:"([^"]+)"|([^;]+))/i.exec(property[2])?.slice(1).find(Boolean) };
      const existing = fields.get(key);
      if (!existing) fields.set(key, [val]);
      else if ((key === 'X-ARTIST' || key === 'X-ARTIST-URL') && existing.length < 20) existing.push(val);
    }
  }
  if (stack.length !== 1) throw new GigInputError('The calendar is incomplete.');
  const events: CalendarEvent[] = [];
  let skipped = 0;
  for (const entry of entries) {
    const prop = (k: string) => entry.get(k)?.[0];
    const get = (k: string) => prop(k)?.value || '';
    try {
      const uid = get('UID').trim();
      if (!uid || uid.length > 512 || ['RRULE','RDATE','EXDATE','RECURRENCE-ID'].some(k => entry.has(k))) { skipped++; continue; }
      const seq = get('SEQUENCE');
      const sequence = /^\d{1,9}$/.test(seq) ? Number(seq) : 0;
      const rawStamp = get('LAST-MODIFIED') || get('DTSTAMP');
      const stamp = /^\d{8}T\d{6}Z$/.test(rawStamp) ? rawStamp : '';
      const cancelled = method === 'CANCEL' || get('STATUS').toUpperCase() === 'CANCELLED';
      if (cancelled) { events.push({ uid, sequence, stamp, cancelled }); continue; }
      const title = clean(text(get('SUMMARY')));
      if (!title) { skipped++; continue; }
      const start = gigDate(get('DTSTART'), prop('DTSTART')?.zone || defaults.zone);
      const zone = get('DTSTART').endsWith('Z') && validGigZone(defaults.zone) ? defaults.zone : start.zone;
      const end = get('DTEND') ? gigDate(get('DTEND'), prop('DTEND')?.zone || start.zone).start : start.allDay ?
        gigDate(new Date(Date.parse(`${start.date}T00:00:00Z`) + 864e5).toISOString().slice(0,10).replace(/-/g,''), start.zone).start : start.start;
      if (end < start.start) { skipped++; continue; }
      const artists = [...new Set([defaults.artist, ...(entry.get('X-ARTIST') || [])
        .flatMap(a => a.value.split(/(?<!\\),/).map(x => clean(text(x))))].filter(Boolean))];
      const profile = artists.length === 1 && entry.get('X-ARTIST-URL')?.length === 1 &&
        creditProfile('artist', get('X-ARTIST-URL').trim());
      events.push({ uid, sequence, stamp, cancelled, gig: { ...start, zone, end, title, artists,
        ...(profile ? { artistProfile: profile.url } : {}),
        venue: clean(text(get('LOCATION'))), city: clean(text(get('X-CITY'))) || defaults.city,
        area: clean(text(get('X-AREA'))) || defaults.area, url: gigUrl(get('URL')) } });
    } catch (error) {
      if (!(error instanceof GigInputError)) throw error;
      skipped++;
    }
  }
  return { events, skipped };
}
