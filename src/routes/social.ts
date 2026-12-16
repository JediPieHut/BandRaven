import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import QRCode from 'qrcode';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { pool } from '../db/index.js';
import { sessionMiddleware } from '../middleware/session.js';
import type { HonoVariables } from '../types.js';
import { getPlan } from '../utils/plans.js';
import { canonicalProfile } from '../utils/profileLinks.js';
import { followIdentity } from '../services/entityHistory.js';
import { checkRate } from '../utils/rateLimit.js';

export const socialRoutes = new Hono<{ Variables: HonoVariables }>();
const api = '/api/social';
type C = Context<{ Variables: HonoVariables }>;
const uuid = z.string().regex(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/);
const codeSchema = z.string().regex(/^[a-zA-Z0-9_-]{32}$/);
const artistId = z.string().min(1).max(128).refine(id => !id.includes('\0'));
const token = () => randomBytes(24).toString('base64url');
const hash = (code: string) => createHash('sha256').update(code).digest('hex');

function origin(c: C) {
  const request = new URL(c.req.url);
  const host = process.env.PUBLIC_HOST?.trim();
  if (!host) return request.origin;
  const protocol = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ? 'http:' : 'https:';
  return new URL(`${protocol}//${host}`).origin;
}
function missing(c: C) { return c.json({ error: 'This item is not available.' }, 404); }
function invalid(c: C) { return c.json({ error: 'Check the details and try again.' }, 400); }
async function parse<S extends z.ZodTypeAny>(c: C, schema: S): Promise<z.output<S> | undefined> {
  const result = schema.safeParse(await c.req.json().catch(() => undefined));
  return result.success ? result.data : undefined;
}
async function transaction<T>(work: (tx: PoolClient) => Promise<T>): Promise<T> {
  const tx = await pool.connect();
  try {
    await tx.query('BEGIN');
    const result = await work(tx);
    await tx.query('COMMIT');
    return result;
  } catch (error) {
    await tx.query('ROLLBACK');
    throw error;
  } finally { tx.release(); }
}
async function ensureSettings(tx: PoolClient, user: string) {
  await tx.query(`INSERT INTO social_settings (user_id,alias) VALUES ($1,$2) ON CONFLICT (user_id) DO NOTHING`,
    [user, `Friend ${randomBytes(8).toString('hex')}`]);
}

socialRoutes.onError((_e, c) => c.json({ error: 'Friends is unavailable. Try again.' }, 500));
socialRoutes.use(`${api}/*`, async (c, next) => {
  c.header('Cache-Control', 'private, no-store');
  c.header('Referrer-Policy', 'no-referrer');
  c.header('X-Content-Type-Options', 'nosniff');
  if (c.req.header('Sec-Fetch-Site') === 'cross-site' || (c.req.header('Origin') && c.req.header('Origin') !== origin(c))) {
    return c.json({ error: 'Use BandRaven to open this item.' }, 403);
  }
  if (c.req.method === 'POST' && c.req.header('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return c.json({ error: 'Send JSON.' }, 415);
  }
  await next();
});
socialRoutes.use(`${api}/*`, bodyLimit({ maxSize: 4096, onError: c => c.json({ error: 'Request is too large.' }, 413) }));

// Standalone preview has no account shell, third-party assets, analytics, or token in the request URL.
socialRoutes.get('/share/artist', c => c.html(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>Shared artist · BandRaven</title>
<link rel="stylesheet" href="/br/core.css"><link rel="stylesheet" href="/br/social.css"><script src="/br/social.js" defer></script></head>
<body><main id="socialPreview" class="social-preview"><p class="eyebrow">BandRaven</p><h1>Shared artist</h1><p role="status">Loading artist…</p></main></body></html>`, 200, {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
}));

async function publicShare(c: C, db: PoolClient | typeof pool, lock = false) {
  const code = codeSchema.safeParse(c.req.header('X-BR-Share'));
  if (!code.success) return undefined;
  const result = await db.query<{ artist: PublicArtist }>(`SELECT artist FROM social_shares
    WHERE code_hash=$1 AND recipient IS NULL AND expires_at>clock_timestamp()${lock ? ' FOR SHARE' : ''}`, [hash(code.data)]);
  return result.rows[0]?.artist;
}
socialRoutes.get(`${api}/preview`, async c => {
  const artist = await publicShare(c, pool);
  return artist ? c.json({ artist }) : missing(c);
});

// Remaining routes all require the real account session. No GET creates state.
socialRoutes.use(`${api}/*`, sessionMiddleware);
socialRoutes.use(`${api}/*`, async (c, next) => {
  if (c.req.method === 'POST' && !checkRate(`social:${c.var.userId}`, 90, 60_000)) {
    return c.json({ error: 'Too many changes. Try again in a minute.' }, 429);
  }
  await next();
});
socialRoutes.get(`${api}/session`, c => c.json({ signedIn: true }));

socialRoutes.get(`${api}/friends`, async c => {
  const me = c.var.userId;
  const { rows: [view] } = await pool.query(`SELECT
    (SELECT alias FROM social_settings WHERE user_id=$1) AS alias,
    COALESCE((SELECT share_following FROM social_settings WHERE user_id=$1),false) AS following,
    (SELECT listening_consent FROM social_settings WHERE user_id=$1) AS listening_consent,
    ARRAY(SELECT json_build_object('id', f.id, 'name', s.alias, 'state',
      CASE WHEN f.accepted_at IS NOT NULL THEN 'accepted' WHEN f.recipient=$1 THEN 'incoming' ELSE 'outgoing' END)
      FROM social_friends f JOIN social_settings s ON s.user_id=CASE WHEN f.requester=$1 THEN f.recipient ELSE f.requester END
      WHERE $1 IN (f.recipient,f.requester) ORDER BY f.created_at DESC) AS connections,
    ARRAY(SELECT json_build_object('id', sh.id,'artist',sh.artist) FROM social_shares sh
      JOIN social_friends f ON f.id=sh.friendship AND f.accepted_at IS NOT NULL
      WHERE sh.recipient=$1 AND sh.expires_at>clock_timestamp() ORDER BY sh.expires_at DESC LIMIT 50) AS inbox,
    ARRAY(SELECT json_build_object('id', id,'name',artist->>'name','expiresAt',expires_at) FROM social_shares
      WHERE sender=$1 AND recipient IS NULL AND expires_at>clock_timestamp() ORDER BY expires_at DESC LIMIT 50) AS links`, [me]);
  return c.json({ alias: view.alias, settings: { following: view.following, listening: !!view.listening_consent }, listeningConsent: view.listening_consent,
    connections: view.connections, inbox: view.inbox, links: view.links });
});

socialRoutes.post(`${api}/invites`, async c => {
  const code = token();
  await transaction(async tx => {
    await ensureSettings(tx, c.var.userId);
    await tx.query(`INSERT INTO social_invites (user_id,code_hash,expires_at) VALUES ($1,$2,NOW()+INTERVAL '1 day')
      ON CONFLICT (user_id) DO UPDATE SET code_hash=EXCLUDED.code_hash, expires_at=EXCLUDED.expires_at`, [c.var.userId,hash(code)]);
  });
  return c.json({ code, url: `${origin(c)}/app.html#friend=${code}` });
});
socialRoutes.post(`${api}/invites/revoke`, async c => {
  await pool.query('DELETE FROM social_invites WHERE user_id=$1', [c.var.userId]);
  return c.json({ ok: true });
});
socialRoutes.post(`${api}/requests`, async c => {
  const input = await parse(c,z.object({ code: codeSchema }).strict());
  if (!input) return invalid(c);
  const me = c.var.userId;
  return transaction(async tx => {
    // Serialize redemption with rotation and revocation without consuming the
    // invite on a duplicate relationship. Check expiry after obtaining the lock.
    const digest = hash(input.code);
    // Take the parent lock first, in the same order as account-data deletion.
    const { rowCount: owner } = await tx.query(`SELECT s.user_id FROM social_settings s JOIN social_invites i USING (user_id)
      WHERE i.code_hash=$1 AND s.user_id<>$2 FOR KEY SHARE OF s`, [digest,me]);
    if (!owner) return missing(c);
    const { rows: [invite] } = await tx.query(`SELECT user_id FROM social_invites WHERE code_hash=$1 AND user_id<>$2 FOR UPDATE`, [digest,me]);
    if (!invite) return missing(c);
    const { rowCount: active } = await tx.query('SELECT 1 FROM social_invites WHERE code_hash=$1 AND expires_at>clock_timestamp()', [digest]);
    if (!active) return missing(c);
    await ensureSettings(tx, me);
    const { rows: [edge] } = await tx.query(`INSERT INTO social_friends (id,requester,recipient) VALUES ($1,$2,$3)
      ON CONFLICT DO NOTHING RETURNING id`, [randomUUID(),me,invite.user_id]);
    if (!edge) return c.json({ error: 'You already have a connection or request.' }, 409);
    await tx.query('DELETE FROM social_invites WHERE code_hash=$1', [digest]);
    return c.json({ id: edge.id });
  });
});
socialRoutes.post(`${api}/friends/:id/:action`, async c => {
  const { id, action } = c.req.param();
  if (!uuid.safeParse(id).success) return missing(c);
  const me = c.var.userId;
  const query = {
    accept: `UPDATE social_friends SET accepted_at=clock_timestamp() WHERE id=$1 AND recipient=$2 AND accepted_at IS NULL`,
    decline: `DELETE FROM social_friends WHERE id=$1 AND recipient=$2 AND accepted_at IS NULL`,
    cancel: `DELETE FROM social_friends WHERE id=$1 AND requester=$2 AND accepted_at IS NULL`,
    remove: `DELETE FROM social_friends WHERE id=$1 AND $2 IN (requester,recipient) AND accepted_at IS NOT NULL`,
  }[action as 'accept' | 'decline' | 'cancel' | 'remove'];
  if (!['accept','decline','cancel','remove'].includes(action)) return missing(c);
  return (await pool.query(query, [id,me])).rowCount ? c.json({ ok: true }) : missing(c);
});

socialRoutes.post(`${api}/settings`, async c => {
  const input = await parse(c,z.object({ following: z.boolean().optional(), listening: z.boolean().optional() }).strict());
  if (!input || Object.keys(input).length !== 1) return invalid(c);
  const me = c.var.userId;
  const updated = await transaction(async tx => {
    await ensureSettings(tx,me);
    if (input.listening === undefined) {
      await tx.query('UPDATE social_settings SET share_following=$2 WHERE user_id=$1', [me,input.following]);
      return { ok: true };
    }
    const { rows: [row] } = await tx.query(`UPDATE social_settings
      SET listening_consent=CASE WHEN $2 THEN COALESCE(listening_consent,$3) ELSE NULL END
      WHERE user_id=$1 RETURNING listening_consent`, [me,input.listening,randomUUID()]);
    if (!input.listening) await tx.query('DELETE FROM social_listening_shares WHERE user_id=$1', [me]);
    return { ok: true, listeningConsent: row.listening_consent };
  });
  return c.json(updated);
});
socialRoutes.get(`${api}/friends/:id/activity`, async c => {
  const id = c.req.param('id');
  if (!uuid.safeParse(id).success) return missing(c);
  const { rows: [activity] } = await pool.query(`SELECT s.alias AS name,
    CASE WHEN s.share_following THEN ARRAY(SELECT a.name FROM watchlist_artists a WHERE a.user_id=s.user_id
      ORDER BY a.created_at DESC LIMIT 100) END AS following,
    CASE WHEN s.listening_consent IS NOT NULL THEN ARRAY(
      SELECT json_build_object('artist',r.artist_name,'release',r.title,'kind','user-shared','sharedAt',l.shared_at)
      FROM social_listening_shares l JOIN releases r ON r.id=l.release_id AND r.user_id=l.user_id
      WHERE l.user_id=s.user_id AND l.shared_at>=f.accepted_at AND l.shared_at>clock_timestamp()-INTERVAL '7 days'
      ORDER BY l.shared_at DESC LIMIT 20) END AS listening
    FROM social_friends f JOIN social_settings s ON s.user_id=CASE WHEN f.requester=$2 THEN f.recipient ELSE f.requester END
    WHERE f.id=$1 AND $2 IN (f.requester,f.recipient) AND f.accepted_at IS NOT NULL`, [id,c.var.userId]);
  return activity ? c.json(activity) : missing(c);
});

socialRoutes.post(`${api}/listening-shares`, async c => {
  const input = await parse(c,z.object({ consent: uuid, release: artistId }).strict());
  if (!input) return invalid(c);
  const me = c.var.userId;
  return transaction(async tx => {
    const { rowCount: enabled } = await tx.query('SELECT 1 FROM social_settings WHERE user_id=$1 AND listening_consent=$2 FOR UPDATE', [me,input.consent]);
    if (!enabled) return c.json({ error: 'Listening sharing is off or changed.' }, 403);
    const { rowCount: shared } = await tx.query(`INSERT INTO social_listening_shares (user_id,release_id)
      SELECT user_id,id FROM releases WHERE id=$1 AND user_id=$2
      ON CONFLICT (user_id,release_id) DO UPDATE SET shared_at=clock_timestamp()`, [input.release,me]);
    if (!shared) return missing(c);
    await tx.query(`DELETE FROM social_listening_shares WHERE user_id=$1 AND (shared_at<=clock_timestamp()-INTERVAL '7 days' OR release_id IN
      (SELECT release_id FROM social_listening_shares WHERE user_id=$1 ORDER BY shared_at DESC,release_id DESC OFFSET 20))`, [me]);
    return c.json({ ok: true });
  });
});

type Provider = 'discogs' | 'apple_music' | 'bandcamp' | 'spotify' | 'musicbrainz';
type Identity = { provider: Provider; id: string; url: string };
type PublicArtist = { name: string; identity: Identity };
type ArtistRow = { id: string; name: string; normalized_name: string; matched_name: string | null;
  matched_provider: string | null; matched_provider_id: string | null; discogs_id: number | null; matched_links: Record<string,string> | null; locked_identity: boolean };
const providers: Provider[] = ['discogs','apple_music','musicbrainz','bandcamp','spotify'];
const digits = /^[1-9][0-9]{0,19}$/;
const spotify = /^[a-zA-Z0-9]{22}$/;
function musicBrainzSlot(row: ArtistRow) {
  const raw = row.matched_links?.musicbrainz;
  const stored = row.matched_provider === 'musicbrainz' ? row.matched_provider_id : null;
  const link = raw && /^https:\/\/(?:www\.)?musicbrainz\.org\/artist\/[a-f0-9-]+\/?(?:[?#].*)?$/i.test(raw)
    ? followIdentity('artist','musicbrainz',raw) : null;
  const primary = stored && /^[a-f0-9-]+$/i.test(stored)
    ? followIdentity('artist','musicbrainz',`https://musicbrainz.org/artist/${stored}`) : null;
  const conflict = !!(raw && stored && (!link || !primary || link.id !== primary.id));
  return { link,primary,conflict, identity: conflict ? null : raw ? link : primary };
}
function profileIdentity(row: ArtistRow, provider: Provider): Identity | undefined {
  if (provider === 'musicbrainz') {
    const { identity } = musicBrainzSlot(row);
    return identity ? { provider,id: identity.id,url: identity.url } : undefined;
  }
  const raw = row.matched_links?.[provider] || (provider === 'bandcamp' ? row.matched_links?.bandcampUrl : undefined);
  const stored = row.matched_provider === provider ? row.matched_provider_id : null;
  let id: string | undefined, url: string | undefined;
  if (provider === 'discogs') {
    const canonical = raw && canonicalProfile(raw,'artist');
    id = canonical?.match(/^https:\/\/www\.discogs\.com\/artist\/([0-9]+)$/)?.[1];
    const fallback = stored ?? (row.discogs_id ? String(row.discogs_id) : '');
    if (!raw && digits.test(fallback)) id = fallback;
    if (id) url = canonicalProfile(`https://www.discogs.com/artist/${id}`,'artist') ?? undefined;
  } else if (provider === 'bandcamp') {
    const host = raw?.match(/^https:\/\/([a-z0-9-]+\.bandcamp\.com)(?:\/(?:music\/?)?)?(?:[?#].*)?$/i)?.[1] ?? (!raw ? stored : null);
    if (host && /^[a-z0-9-]+\.bandcamp\.com$/i.test(host)) {
      url = canonicalProfile(`https://${host}/`,'artist') ?? undefined;
      if (url) id = stored && digits.test(stored) ? stored : new URL(url).hostname;
    }
  } else {
    // Rebuild solely from a public ID; drop user-supplied slugs, queries and fragments.
    const match = provider === 'apple_music'
      ? raw?.match(/^https:\/\/music\.apple\.com\/(?:[a-z]{2}\/)?artist\/(?:[^/?#]+\/)?([1-9][0-9]{0,19})\/?(?:[?#].*)?$/i)
      : raw?.match(/^https:\/\/open\.spotify\.com\/(?:intl-[a-z]{2}\/)?artist\/([a-zA-Z0-9]{22})\/?(?:[?#].*)?$/);
    id = match?.[1] ?? (!raw && stored && (provider === 'apple_music' ? digits : spotify).test(stored) ? stored : undefined);
    if (id) url = provider === 'apple_music' ? `https://music.apple.com/artist/${id}` : `https://open.spotify.com/artist/${id}`;
  }
  return id && url ? { provider,id,url } : undefined;
}
function identityOf(row: ArtistRow) {
  const primary = providers.find(p => p === row.matched_provider);
  return (primary && profileIdentity(row,primary)) || providers.map(p => profileIdentity(row,p)).find(Boolean);
}
const storageKey = (name: string) => name.toLowerCase().normalize('NFC').replace(/[^\p{L}\p{M}\p{N}\s]/gu,'').replace(/\s+/gu,' ').trim();
const literalKey = (name: string) => name.toLowerCase().normalize('NFC').replace(/\s+/gu,' ').trim();
function shareArtist(row: ArtistRow): PublicArtist | undefined {
  const identity = identityOf(row);
  let name = (row.matched_name || row.name).replace(/[\p{Cc}\s]+/gu,' ').trim().slice(0,256);
  if (identity?.provider === 'discogs') name = name.replace(/ \(\d+\)$/u,'').trim();
  return identity && /[\p{L}\p{N}]/u.test(storageKey(name)) ? { name, identity } : undefined;
}

socialRoutes.post(`${api}/shares`, async c => {
  const input = await parse(c,z.object({ artistId, friendship: uuid.optional() }).strict());
  if (!input) return invalid(c);
  const me = c.var.userId;
  return transaction(async tx => {
    let recipient: string | undefined;
    if (input.friendship) {
      const { rows: [edge] } = await tx.query(`SELECT CASE WHEN requester=$2 THEN recipient ELSE requester END AS peer FROM social_friends
        WHERE id=$1 AND $2 IN (requester,recipient) AND accepted_at IS NOT NULL FOR SHARE`, [input.friendship,me]);
      if (!edge) return missing(c);
      recipient = edge.peer;
    }
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`social-share:${me}`]);
    const { rows: [row] } = await tx.query<ArtistRow>('SELECT * FROM watchlist_artists WHERE user_id=$1 AND id=$2 FOR SHARE', [me,input.artistId]);
    if (!row) return missing(c);
    if (musicBrainzSlot(row).conflict) return c.json({ error: 'The saved MusicBrainz IDs disagree. Correct the artist profile before sharing.' }, 409);
    const artist = shareArtist(row);
    if (!artist) return c.json({ error: 'Save a public artist profile link before sharing.' }, 409);
    await tx.query('DELETE FROM social_shares WHERE sender=$1 AND expires_at<=clock_timestamp()', [me]);
    const { rows: [count] } = await tx.query('SELECT count(*)::int AS total FROM social_shares WHERE sender=$1', [me]);
    if (count.total >= 50) return c.json({ error: 'You have 50 active shares. Revoke a link or wait for shares to expire.' }, 429);
    const id = randomUUID();
    const code = recipient ? null : token();
    await tx.query(`INSERT INTO social_shares (id,sender,source_artist_id,recipient,friendship,code_hash,artist,expires_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,NOW()+INTERVAL '7 days')`,
      [id,me,input.artistId,recipient ?? null,input.friendship ?? null,code ? hash(code) : null,artist]);
    return c.json(code ? { id, code, url: `${origin(c)}/share/artist#${code}`, artist } : { id });
  });
});
socialRoutes.get(`${api}/qr`, async c => {
  const code = codeSchema.safeParse(c.req.header('X-BR-Share'));
  if (!code.success || !await publicShare(c,pool)) return missing(c);
  const qr = await QRCode.toBuffer([{ data: Buffer.from(`${origin(c)}/share/artist#${code.data}`), mode: 'byte' }],
    { errorCorrectionLevel: 'M', width: 320, margin: 4 });
  return c.body(new Uint8Array(qr), 200, { 'Content-Type': 'image/png' });
});
socialRoutes.post(`${api}/shares/:id/revoke`, async c => {
  const id = c.req.param('id');
  if (!uuid.safeParse(id).success) return missing(c);
  return (await pool.query('DELETE FROM social_shares WHERE id=$1 AND sender=$2', [id,c.var.userId])).rowCount
    ? c.json({ ok: true }) : missing(c);
});

const followInput = z.object({ linkExisting: z.object({ id: artistId, name: z.string().min(1).max(256) }).strict().optional() }).strict();
type LinkExisting = z.infer<typeof followInput>['linkExisting'];

async function follow(tx: PoolClient, c: C, artist: PublicArtist, confirm: LinkExisting) {
  const me = c.var.userId;
  const { name, identity } = artist;
  const { provider,id,url } = identity;
  const key = storageKey(name);
  // Match the creation locks and plan cap used by library ingest and link import.
  await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`artists:${me}`]);
  await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`bandcamp-email:${me}`]);
  const { rows } = await tx.query<ArtistRow>('SELECT * FROM watchlist_artists WHERE user_id=$1 ORDER BY id FOR NO KEY UPDATE', [me]);
  if (provider === 'musicbrainz' && rows.some(row => {
    const { conflict,link,primary } = musicBrainzSlot(row);
    return conflict && (link?.id === id || primary?.id === id);
  })) return c.json({ error: 'A library entry has conflicting MusicBrainz IDs. Correct the entry before following.' }, 409);
  const found = rows.find(row => {
    const prior = profileIdentity(row,provider);
    return prior && (prior.id === id || prior.url === url);
  });
  if (found) {
    await tx.query('UPDATE watchlist_artists SET explicit_follow=true WHERE id=$1 AND explicit_follow IS DISTINCT FROM true', [found.id]);
    return c.json({ status: 'duplicate' });
  }
  const sameName = rows.filter(row => literalKey(row.name) === literalKey(name));
  const row = sameName[0];
  if (confirm && (!row || row.id !== confirm.id || row.name !== confirm.name)) {
    return c.json({ error: 'This library entry changed. Open the share again before linking.' }, 409);
  }
  if (sameName.length > 1 || (row && (row.locked_identity || row.matched_provider || row.matched_provider_id || row.discogs_id ||
    Object.values(row.matched_links ?? {}).some(Boolean)))) {
    return c.json({ error: 'A different library entry already uses this name.' }, 409);
  }
  const links = { [provider]: url };
  if (row) {
    if (!confirm) return c.json({ status: 'confirmation_required', entry: { id: row.id, name: row.name } });
    await tx.query(`UPDATE watchlist_artists SET match_status='matched', matched_provider=$2, matched_provider_id=$3,
      matched_name=$4, matched_links=$5, explicit_follow=true, locked_identity=true, match_confidence=100, ambiguous_candidates=NULL WHERE id=$1`,
      [row.id,provider,id,name,links]);
    return c.json({ status: 'linked' });
  }
  if (rows.some(row => row.normalized_name === key || storageKey(row.name) === key)) {
    return c.json({ error: 'A different library entry already uses this name.' }, 409);
  }
  if (rows.length >= getPlan(c.var.user.subscriptionStatus || 'free').maxArtists) return c.json({ error: 'Your artist library is full.' }, 403);
  await tx.query(`INSERT INTO watchlist_artists (id,user_id,name,normalized_name,match_status,matched_provider,matched_provider_id,matched_name,matched_links,locked_identity,match_confidence,explicit_follow)
    VALUES ($1,$2,$3,$4,'matched',$5,$6,$3,$7,true,100,true)`, [randomUUID(),me,name,key,provider,id,links]);
  return c.json({ status: 'added' });
}
socialRoutes.post(`${api}/follow`, async c => {
  const input = await parse(c,followInput);
  if (!input) return invalid(c);
  return transaction(async tx => {
    const artist = await publicShare(c,tx,true);
    return artist ? follow(tx,c,artist,input.linkExisting) : missing(c);
  });
});
socialRoutes.post(`${api}/shares/:id/follow`, async c => {
  const id = c.req.param('id');
  if (!uuid.safeParse(id).success) return missing(c);
  const input = await parse(c,followInput);
  if (!input) return invalid(c);
  return transaction(async tx => {
    const { rows: [row] } = await tx.query<{ artist: PublicArtist }>(`SELECT sh.artist FROM social_shares sh
      JOIN social_friends f ON f.id=sh.friendship AND f.accepted_at IS NOT NULL
      WHERE sh.id=$1 AND sh.recipient=$2 AND sh.expires_at>clock_timestamp() FOR SHARE OF f,sh`, [id,c.var.userId]);
    return row ? follow(tx,c,row.artist,input.linkExisting) : missing(c);
  });
});
