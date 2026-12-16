import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { pool } from '../db/index.js';
import { gigKey, GigInputError, parseGigCalendar, MAX_CALENDAR_EVENTS } from './gigCalendar.js';
import type { CalendarEvent, Gig } from './gigCalendar.js';
import { configuredGigFeeds, fetchGigFeed } from './gigFeed.js';
import type { ConfiguredGigFeed } from './gigFeed.js';
import { creditProfile, savedCreditId } from './creditIdentity.js';
import { discoverGigs } from './gigDiscovery.js';

export type GigPreferences = { enabled: boolean; city: string; areas: string[] };
type SourceDetails = { kind: 'artist' | 'label' | 'venue'; name: string; artist: string; city: string; area: string; zone: string };
type Source = { id: string; user_id: string; source_key: string; mode: 'manual' | 'file' | 'feed'; details: SourceDetails };
type Entry = { id: string; sourceId: string; mode: Source['mode']; gig: Gig | null; cancelled: boolean; upcoming: boolean };
type Alert = { id: string; event_id: string; kind: 'new' | 'updated' | 'cancelled'; gig: Gig };
const defaultPreferences: GigPreferences = { enabled: false, city: '', areas: [] };
const MAX_SOURCES = 10;
const MAX_DIRECT = 250;
const feedDetails = ({ kind, name, artist, city, area, zone }: SourceDetails): SourceDetails => ({ kind, name, artist, city, area, zone });

async function transaction<T>(user: string, action: (client: pg.PoolClient) => Promise<T>) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const userRow = await client.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [user]);
    if (!userRow.rowCount) throw new GigInputError('Account unavailable.');
    const result = await action(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}

// UID is authoritative within a source. Identical event metadata across sources
// is deduped without guessing from a partial title, close time or nearby venue.
function fingerprint(gig: Gig) {
  return JSON.stringify([gig.start, gig.allDay, gigKey(gig.title), gigKey(gig.city), gigKey(gig.venue)]);
}
function signature(gig: Gig) {
  return JSON.stringify([gig.title, gig.start, gig.end, gig.zone, gig.allDay, gig.date,
    gig.city, gig.area, gig.venue, gig.url, gig.artistProfile, [...gig.artists].sort()]);
}
async function snapshot(client: pg.PoolClient, user: string) {
  const prefs = (await client.query<GigPreferences>('SELECT enabled,city,areas FROM gig_preferences WHERE user_id=$1', [user])).rows[0] || defaultPreferences;
  const artists = (await client.query<{id: string; name: string; matchedName: string | null; matchedLinks: Record<string, string> | null;
    matchedProvider: string | null; matchedProviderId: string | null; discogsId: number | null; confirmed: boolean}>(`SELECT id,name,
    matched_name AS "matchedName", matched_links AS "matchedLinks", matched_provider AS "matchedProvider",
    matched_provider_id AS "matchedProviderId", discogs_id AS "discogsId", locked_identity AND match_status='matched' AS confirmed
    FROM watchlist_artists WHERE user_id=$1`, [user])).rows;
  const identities = new Map<string, Set<string>>();
  for (const artist of artists) {
    for (const name of [artist.name, artist.matchedName]) {
      if (!name) continue;
      const key = gigKey(name);
      if (!identities.has(key)) identities.set(key, new Set());
      identities.get(key)!.add(artist.id);
    }
  }
  const resolved = new WeakMap<Gig, { certainty: 'confirmed' | 'possible' | 'ambiguous' | 'none'; followId?: string }>();
  const resolveArtist = (gig: Gig): NonNullable<ReturnType<typeof resolved.get>> => {
    const profile = gig.artists.length === 1 && gig.artistProfile && creditProfile('artist', gig.artistProfile);
    if (profile) {
      const candidates = artists.filter(artist => savedCreditId('artist', profile.provider, artist) === profile.id);
      if (!candidates.length) return { certainty: 'none' };
      if (candidates.length > 1 || !identities.get(gigKey(gig.artists[0]))?.has(candidates[0].id)) return { certainty: 'ambiguous' };
      return candidates[0].confirmed ? { certainty: 'confirmed', followId: candidates[0].id } : { certainty: 'possible' };
    }
    const sizes = gig.artists.map(name => identities.get(gigKey(name))?.size || 0);
    return { certainty: sizes.some(size => size > 1) ? 'ambiguous' : sizes.includes(1) ? 'possible' : 'none' };
  };
  const artistMatch = (gig: Gig) => {
    const saved = resolved.get(gig);
    if (saved) return saved;
    const match = resolveArtist(gig);
    resolved.set(gig, match);
    return match;
  };
  const follows = (gig: Gig) => artistMatch(gig).certainty === 'confirmed';
  const areaKeys = new Set(prefs.areas.map(gigKey));
  const matches = (gig: Gig) => follows(gig) && !!prefs.city && gigKey(prefs.city) === gigKey(gig.city) &&
    (!areaKeys.size || areaKeys.has(gigKey(gig.area)));
  const entries = (await client.query<Entry>(`SELECT e.id,e.source_id AS "sourceId",s.mode,e.gig,e.cancelled,
    COALESCE(e.expires_at > NOW(), false) AS upcoming FROM gig_events e JOIN gig_sources s ON s.id=e.source_id
    WHERE s.user_id=$1 AND (e.expires_at > NOW() OR EXISTS (SELECT 1 FROM gig_alerts a WHERE a.event_id=e.id AND a.user_id=$1))
    ORDER BY e.expires_at,e.id`, [user])).rows;
  return { prefs, follows, matches, entries, artistMatch };
}

type GigSnapshot = Awaited<ReturnType<typeof snapshot>>;
async function reconcile(client: pg.PoolClient, user: string, { prefs, artistMatch, matches, entries }: GigSnapshot) {
  const alerts = (await client.query<Alert>('SELECT id,event_id,kind,gig FROM gig_alerts WHERE user_id=$1', [user])).rows;
  const now = new Date().toISOString();
  const eventsById = new Map(entries.map(e => [e.id, e]));
  const alertsByEvent = new Map(alerts.map(a => [a.event_id, a]));
  const groups = new Map<string, Entry[]>();
  const alertKey = (gig: Gig) => JSON.stringify([fingerprint(gig), artistMatch(gig).followId]);
  for (const e of entries) {
    if (!e.gig || !e.upcoming || e.cancelled || !matches(e.gig)) continue;
    const key = alertKey(e.gig);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(e);
  }
  for (const alert of alerts) {
    const e = eventsById.get(alert.event_id);
    const followId = artistMatch(alert.gig).followId;
    // Drop legacy name-only alerts and stop a stale verified alert if the
    // calendar credit or its Library identity can no longer be resolved.
    if (!followId || (e?.gig && artistMatch(e.gig).followId !== followId)) {
      await client.query('DELETE FROM gig_alerts WHERE id=$1', [alert.id]);
      alertsByEvent.delete(alert.event_id);
      continue;
    }
    if (!prefs.enabled) continue;
    if (!e?.gig) continue;
    if (e.cancelled && alert.kind !== 'cancelled') {
      const alternate = groups.get(alertKey(alert.gig))?.find(candidate => !alertsByEvent.has(candidate.id));
      if (alternate) {
        await client.query('UPDATE gig_alerts SET event_id=$2 WHERE id=$1', [alert.id, alternate.id]);
        alertsByEvent.delete(e.id);
        alertsByEvent.set(alternate.id, alert);
        continue;
      }
    }
    if (alert.gig.end <= now && (!e.upcoming || !matches(e.gig))) continue;
    if (!matches(alert.gig) && !matches(e.gig)) continue;
    const changed = signature(alert.gig) !== signature(e.gig);
    const kind = e.cancelled ? 'cancelled' : alert.kind === 'cancelled' || changed ? 'updated' : alert.kind;
    if (kind !== alert.kind || (changed && !e.cancelled)) {
      await client.query(`UPDATE gig_alerts SET kind=$2,gig=$3,revision=revision+1,seen=false,occurred_at=NOW() WHERE id=$1`,
        [alert.id, kind, e.gig]);
    }
  }
  if (!prefs.enabled) return;
  for (const group of groups.values()) {
    if (group.some(e => alertsByEvent.has(e.id))) continue;
    const match = group[0];
    await client.query(`INSERT INTO gig_alerts (id,user_id,event_id,kind,gig) VALUES ($1,$2,$3,'new',$4)`,
      [randomUUID(), user, match.id, match.gig]);
  }
}

export async function gigBadge(user: string) {
  return (await pool.query<{unseen: number}>('SELECT count(*)::int AS unseen FROM gig_alerts WHERE user_id=$1 AND NOT seen', [user])).rows[0];
}

export async function refreshGigBadge(user: string) {
  const { rowCount } = await pool.query('SELECT 1 FROM gig_sources WHERE user_id=$1 LIMIT 1', [user]);
  if (rowCount) await transaction(user, async client => reconcile(client,user,await snapshot(client,user)));
  return gigBadge(user);
}

export async function listDiscoveredGigs(user: string) {
  // sync_enabled is not follow intent: legacy explicit follows and receipt rows
  // both defaulted to true. For legacy unlocked rows with receipt evidence, only
  // a subsequent explicit follow or confirmed identity can settle that intent.
  const { rows } = await pool.query<{ name: string; matchedName: string | null }>(`SELECT name,
    CASE WHEN locked_identity AND match_status='matched' THEN matched_name END AS "matchedName"
    FROM watchlist_artists artist WHERE user_id=$1 AND (
      (locked_identity AND match_status='matched') OR explicit_follow IS TRUE OR
      (explicit_follow IS NULL AND NOT EXISTS (
        SELECT 1 FROM bandcamp_email_imports receipt WHERE receipt.user_id=artist.user_id
          AND receipt.normalized_artist_name=artist.normalized_name AND receipt.imported_at>=artist.created_at
      ))
    )`, [user]);
  return discoverGigs(rows);
}

export async function listGigs(user: string) {
  return transaction(user, async client => {
    const state = await snapshot(client, user);
    await reconcile(client, user, state);
    const groups = new Map<string, Entry>();
    for (const entry of state.entries) {
      if (!entry.gig || entry.cancelled || !entry.upcoming) continue;
      const key = fingerprint(entry.gig);
      const existing = groups.get(key);
      if (!existing || (!state.follows(existing.gig!) && state.follows(entry.gig)) ||
        (state.follows(existing.gig!) === state.follows(entry.gig) && entry.mode === 'manual' && existing.mode !== 'manual')) groups.set(key, entry);
    }
    const events = [...groups.values()].sort((a,b) => a.gig!.start.localeCompare(b.gig!.start));
    const alerts = (await client.query(`SELECT id,kind,gig,revision,seen,occurred_at AS "occurredAt",
      count(*) FILTER (WHERE NOT seen) OVER ()::int AS unseen FROM gig_alerts WHERE user_id=$1
      ORDER BY seen,occurred_at DESC,id LIMIT 100`, [user])).rows;
    const sources = (await client.query(`SELECT id,mode,details,source_key AS "sourceKey",refreshed_at AS "refreshedAt",
      attempted_at AS "attemptedAt", last_error AS "lastError", skipped FROM gig_sources WHERE user_id=$1 AND mode!='manual'
      ORDER BY details->>'name',id`, [user])).rows;
    return { preferences: state.prefs, unseen: Number(alerts[0]?.unseen || 0), alerts: alerts.map(({ unseen: _unseen, ...alert }) => alert),
      events: events.slice(0,250).map(({ id, sourceId, mode, gig }) => ({ id, sourceId, mode, ...gig!, artistMatch: state.artistMatch(gig!).certainty,
        followed: state.follows(gig!), inArea: state.matches(gig!) })),
      moreEvents: events.length > 250, sources,
      approved: configuredGigFeeds().map(({ key, name, kind }) => ({ key, name, kind })) };
  });
}

export async function saveGigPreferences(user: string, prefs: GigPreferences) {
  return transaction(user, async client => {
    await client.query(`INSERT INTO gig_preferences (user_id,enabled,city,areas) VALUES ($1,$2,$3,$4)
      ON CONFLICT (user_id) DO UPDATE SET enabled=EXCLUDED.enabled,city=EXCLUDED.city,areas=EXCLUDED.areas`,
    [user, prefs.enabled, prefs.city, prefs.areas]);
    await reconcile(client, user, await snapshot(client, user));
  });
}

export async function markGigAlertsSeen(user: string, alerts: {id: string; revision: number}[]) {
  await pool.query(`UPDATE gig_alerts AS a SET seen=true FROM unnest($2::uuid[],$3::int[]) AS r(id,revision)
    WHERE a.user_id=$1 AND a.id=r.id AND a.revision=r.revision`, [user, alerts.map(a => a.id), alerts.map(a => a.revision)]);
  return refreshGigBadge(user);
}

async function source(client: pg.PoolClient, user: string, key: string, mode: Source['mode'], details: SourceDetails | Record<string, never>) {
  const existing = (await client.query<Source>('SELECT * FROM gig_sources WHERE user_id=$1 AND source_key=$2', [user, key])).rows[0];
  if (existing) return existing.id;
  if (mode !== 'manual') {
    const total = (await client.query('SELECT count(*)::int AS n FROM gig_sources WHERE user_id=$1 AND mode!=\'manual\'', [user])).rows[0].n;
    if (total >= MAX_SOURCES) throw new GigInputError('Remove a calendar before adding another.');
  }
  const id = randomUUID();
  await client.query('INSERT INTO gig_sources (id,user_id,source_key,mode,details) VALUES ($1,$2,$3,$4,$5)', [id, user, key, mode, details]);
  return id;
}

async function saveCalendar(client: pg.PoolClient, sourceId: string, events: CalendarEvent[], skipped: number, details: SourceDetails) {
  // Retain explicit cancellation tombstones long enough to reject stale files.
  await client.query(`DELETE FROM gig_events WHERE source_id=$1 AND expires_at < NOW()-interval '90 days'`, [sourceId]);
  if (events.length) await client.query(`INSERT INTO gig_events (id,source_id,external_id,sequence,stamp,gig,expires_at,cancelled)
    SELECT n.id,$1,n.uid,n.sequence,n.stamp,n.gig,(n.gig->>'end')::timestamptz,n.cancelled
    FROM jsonb_to_recordset($2::jsonb) n(id uuid,uid text,sequence int,stamp text,gig jsonb,cancelled boolean)
    ON CONFLICT (source_id,external_id) DO UPDATE SET sequence=EXCLUDED.sequence,
      stamp=CASE WHEN EXCLUDED.sequence=gig_events.sequence THEN GREATEST(gig_events.stamp,EXCLUDED.stamp) ELSE EXCLUDED.stamp END,
      gig=COALESCE(EXCLUDED.gig,gig_events.gig),expires_at=COALESCE(EXCLUDED.expires_at,gig_events.expires_at),cancelled=EXCLUDED.cancelled
    WHERE EXCLUDED.sequence > gig_events.sequence OR (EXCLUDED.sequence=gig_events.sequence
      AND EXCLUDED.stamp>=gig_events.stamp AND (NOT gig_events.cancelled OR EXCLUDED.cancelled OR EXCLUDED.stamp>gig_events.stamp))`,
    [sourceId, JSON.stringify(latestEntries(events))]);
  const count = (await client.query('SELECT count(*)::int AS n FROM gig_events WHERE source_id=$1', [sourceId])).rows[0].n;
  if (count > MAX_CALENDAR_EVENTS * 2) throw new GigInputError('This calendar has too many saved entries.');
  await client.query('UPDATE gig_sources SET details=$2,refreshed_at=NOW(),last_error=NULL,skipped=$3 WHERE id=$1',
    [sourceId, details, skipped]);
}

function latestEntries(events: CalendarEvent[]) {
  const latest = new Map<string, CalendarEvent>();
  for (const event of events) {
    const last = latest.get(event.uid);
    if (!last || event.sequence > last.sequence || (event.sequence === last.sequence &&
      (event.stamp > last.stamp || (event.stamp === last.stamp && (event.cancelled || !last.cancelled))))) {
      latest.set(event.uid, event);
    }
  }
  return [...latest.values()].map(e => ({ ...e, id: randomUUID() }));
}

export async function importGigCalendar(user: string, options: SourceDetails, raw: string) {
  const details = { ...options, artist: options.kind === 'artist' ? options.artist || options.name : '' };
  const { events, skipped } = parseGigCalendar(raw, details);
  return transaction(user, async client => {
    const id = await source(client, user, `file:${options.kind}:${gigKey(options.name)}`, 'file', details);
    await saveCalendar(client, id, events, skipped, details);
    await reconcile(client, user, await snapshot(client, user));
    return { sourceId: id, entries: events.length, skipped };
  });
}

export async function saveDirectGig(user: string, gig: Gig, eventId?: string) {
  if (gig.start <= new Date().toISOString()) throw new GigInputError('Choose a future date and time.');
  return transaction(user, async client => {
    const id = eventId || randomUUID();
    if (eventId) {
      const r = await client.query(`UPDATE gig_events e SET gig=$3,expires_at=$4,sequence=sequence+1,cancelled=false FROM gig_sources s
        WHERE e.id=$1 AND s.user_id=$2 AND s.mode='manual' AND s.id=e.source_id AND NOT e.cancelled`, [id, user, gig, gig.end]);
      if (!r.rowCount) return null;
    } else {
      const sourceId = await source(client, user, 'manual', 'manual', {});
      await client.query(`DELETE FROM gig_events WHERE source_id=$1 AND expires_at < NOW()-interval '90 days'`, [sourceId]);
      const count = (await client.query('SELECT count(*)::int AS n FROM gig_events WHERE source_id=$1', [sourceId])).rows[0].n;
      if (count >= MAX_DIRECT) throw new GigInputError('The manual gig list is full.');
      await client.query(`INSERT INTO gig_events (id,source_id,external_id,sequence,stamp,gig,expires_at,cancelled)
        VALUES ($1::uuid,$2,$1::uuid::text,0,'',$3,$4,false)`, [id, sourceId, gig, gig.end]);
    }
    await reconcile(client,user,await snapshot(client,user));
    return { id };
  });
}

export async function cancelDirectGig(user: string, id: string) {
  return transaction(user, async client => {
    const r = await client.query(`UPDATE gig_events e SET cancelled=true FROM gig_sources s
      WHERE e.id=$1 AND s.user_id=$2 AND s.mode='manual' AND s.id=e.source_id`, [id, user]);
    if (r.rowCount) await reconcile(client,user,await snapshot(client,user));
    return !!r.rowCount;
  });
}

export async function removeGigSource(user: string, id: string) {
  return transaction(user, async client => !!(await client.query('DELETE FROM gig_sources WHERE id=$1 AND user_id=$2 AND mode!=\'manual\'', [id, user])).rowCount);
}

export async function clearGigs(user: string) {
  await pool.query(`WITH account AS MATERIALIZED (SELECT id FROM users WHERE id=$1 FOR UPDATE),
    removed AS (DELETE FROM gig_sources WHERE user_id=(SELECT id FROM account))
    DELETE FROM gig_preferences WHERE user_id=(SELECT id FROM account)`, [user]);
}

export async function addGigFeed(user: string, feed: ConfiguredGigFeed) {
  const id = await transaction(user, client => source(client, user, `feed:${feed.key}`, 'feed', feedDetails(feed)));
  return { sourceId: id, ...await refreshGigFeed(user, id, feed) };
}

export async function refreshGigFeed(user: string, id: string, feed?: ConfiguredGigFeed, automatic = false) {
  const existing = (await pool.query<Source>('SELECT * FROM gig_sources WHERE id=$1 AND user_id=$2 AND mode=\'feed\'', [id, user])).rows[0];
  if (!existing) return { status: 'missing' } as const;
  const config = feed || configuredGigFeeds().find(f => existing.source_key === `feed:${f.key}`);
  if (!config || existing.source_key !== `feed:${config.key}`) return { status: 'unavailable' } as const;
  const interval = automatic ? '6 hours' : '5 minutes';
  const claimed = (await pool.query(`UPDATE gig_sources SET attempted_at=clock_timestamp()
    WHERE id=$1 AND user_id=$2 AND (attempted_at IS NULL OR attempted_at<NOW()-$3::interval)
    RETURNING attempted_at::text AS attempt`, [id, user, interval])).rows[0];
  if (!claimed) return { status: 'cooldown' } as const;
  const details = feedDetails(config);
  try {
    const result = parseGigCalendar(await fetchGigFeed(config), details);
    await transaction(user, async client => {
      const active = await client.query('SELECT 1 FROM gig_sources WHERE id=$1 AND user_id=$2 AND attempted_at=$3::timestamptz FOR UPDATE', [id,user,claimed.attempt]);
      if (!active.rowCount) return;
      await saveCalendar(client,id,result.events,result.skipped,details);
      await reconcile(client,user,await snapshot(client,user));
    });
    return { status: 'refreshed', entries: result.events.length, skipped: result.skipped } as const;
  } catch (error) {
    if (!(error instanceof GigInputError)) throw error;
    await pool.query('UPDATE gig_sources SET last_error=$3 WHERE id=$1 AND user_id=$2 AND attempted_at=$4::timestamptz', [id,user,error.message,claimed.attempt]);
    return { status: 'failed' } as const;
  }
}

// One bounded pass, safe for a timer/CLI. No browser session or email client.
// A DB claim throttles overlapping workers; a failed check retries on the next due pass.
export async function refreshGigs() {
  const feeds = configuredGigFeeds();
  if (!feeds.length) return { due: 0, refreshed: 0, failed: 0 };
  const keys = new Map(feeds.map(feed => [`feed:${feed.key}`,feed]));
  const due = (await pool.query<Source>(`SELECT id,user_id,source_key FROM gig_sources WHERE mode='feed' AND source_key=ANY($1)
    AND (attempted_at IS NULL OR attempted_at<NOW()-interval '6 hours') ORDER BY attempted_at NULLS FIRST,id LIMIT 10`, [[...keys.keys()]])).rows;
  let refreshed = 0, failed = 0;
  for (const item of due) {
    try {
      const result = await refreshGigFeed(item.user_id,item.id,keys.get(item.source_key),true);
      if (result.status === 'refreshed') refreshed++;
      if (result.status === 'failed') failed++;
    } catch { failed++; }
  }
  return { due: due.length, refreshed, failed };
}
