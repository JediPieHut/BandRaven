import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import type { HonoVariables } from '../types.js';
import { sessionMiddleware } from '../middleware/session.js';
import { directGig, GigInputError, MAX_CALENDAR_BYTES, validGigZone } from '../services/gigCalendar.js';
import { calendarOptions, configuredGigFeeds } from '../services/gigFeed.js';
import { addGigFeed, cancelDirectGig, refreshGigBadge, importGigCalendar, listDiscoveredGigs, listGigs, markGigAlertsSeen,
  refreshGigFeed, removeGigSource, saveDirectGig, saveGigPreferences } from '../services/gigs.js';

export const gigsRoutes = new Hono<{ Variables: HonoVariables }>();
gigsRoutes.use('*', async (c, next) => {
  c.header('Cache-Control', 'private, no-store');
  await next();
});
gigsRoutes.use('*', sessionMiddleware);
gigsRoutes.use('*', async (c, next) => {
  if (!['GET','HEAD'].includes(c.req.method)) {
    if (['cross-site','same-site'].includes(c.req.header('sec-fetch-site') || '')) return c.json({ error: 'Use BandRaven to make this change.' },403);
    if (['POST','PATCH'].includes(c.req.method) && !/^application\/json(?:\s*;|$)/i.test(c.req.header('content-type') || '')) {
      return c.json({ error: 'Send a JSON request.' },415);
    }
  }
  await next();
});
gigsRoutes.use('*', bodyLimit({ maxSize: 2 * MAX_CALENDAR_BYTES, onError: c => c.json({error:'The request is too large.'},413) }));
gigsRoutes.onError((error, c) => {
  if (error instanceof GigInputError) return c.json({ error: error.message }, 400);
  console.error('[gigs] Request could not finish');
  return c.json({ error: 'Gigs is temporarily unavailable.' }, 500);
});

const short = z.string().trim().max(100);
const preferences = z.object({ enabled: z.boolean(), city: short, areas: z.array(short.min(1)).max(8) })
  .refine(p => !!p.city || (!p.enabled && !p.areas.length), 'Enter a city to save area alerts.');
const manual = z.object({ title: z.string().trim().min(1).max(180), artist: z.string().trim().min(1).max(180),
  city: short.min(1), area: short.default(''), venue: z.string().trim().min(1).max(180),
  start: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/), zone: z.string().max(80).refine(validGigZone),
  url: z.string().trim().max(2048).default(''), artistProfile: z.string().trim().max(2048).optional(),
});
const importBody = calendarOptions.and(z.object({ calendar: z.string().min(1).max(MAX_CALENDAR_BYTES) }));
const ids = z.object({ id: z.string().uuid() });

function validate<T extends z.ZodTypeAny>(schema: T, error: string) {
  return zValidator('json', schema, (result,c) => { if (!result.success) return c.json({ error },400); });
}
const params = zValidator('param', ids, (result,c) => { if (!result.success) return c.json({ error:'Not found.' },404); });

// Register specific subpaths first; every data access is scoped to the session.
gigsRoutes.get('/badge', async c => c.json(await refreshGigBadge(c.var.userId)));
gigsRoutes.get('/discovery', async c => c.json(await listDiscoveredGigs(c.var.userId)));
gigsRoutes.get('/', async c => c.json(await listGigs(c.var.userId)));
gigsRoutes.post('/preferences', validate(preferences, 'Enter a city and up to eight areas.'), async c => {
  await saveGigPreferences(c.var.userId, c.req.valid('json'));
  return c.json({ ok: true });
});
gigsRoutes.post('/seen', validate(z.object({ alerts: z.array(ids.extend({ revision: z.number().int().min(1).max(2147483647) })).max(100) }), 'Choose alerts to mark as read.'),
  async c => c.json(await markGigAlertsSeen(c.var.userId, c.req.valid('json').alerts)));
gigsRoutes.post('/events', validate(manual, 'Enter an artist, title, venue, city, date and time zone.'), async c => {
  return c.json(await saveDirectGig(c.var.userId, directGig(c.req.valid('json'))));
});
gigsRoutes.patch('/events/:id', params, validate(manual, 'Enter an artist, title, venue, city, date and time zone.'), async c => {
  const entry = await saveDirectGig(c.var.userId, directGig(c.req.valid('json')), c.req.valid('param').id);
  return entry ? c.json(entry) : c.json({ error: 'Gig not found.' },404);
});
gigsRoutes.delete('/events/:id', params, async c => (await cancelDirectGig(c.var.userId,c.req.valid('param').id)) ?
  c.json({ ok: true }) : c.json({ error: 'Gig not found.' },404));
gigsRoutes.post('/import', validate(importBody, 'Choose an .ics file and fill in the calendar details.'), async c => {
  const { calendar, ...options } = c.req.valid('json');
  return c.json(await importGigCalendar(c.var.userId, options, calendar));
});
gigsRoutes.post('/feeds', validate(z.object({ key: z.string().min(1).max(60) }), 'Choose an approved calendar.'), async c => {
  const feed = configuredGigFeeds().find(f => f.key === c.req.valid('json').key);
  if (!feed) return c.json({ error: 'Calendar not approved.' },404);
  const result = await addGigFeed(c.var.userId, feed);
  if (result.status === 'failed') return c.json({ error: 'Calendar added, but the first check failed. Try again in five minutes.' },502);
  return c.json(result);
});
gigsRoutes.post('/sources/:id/refresh', params, async c => {
  const result = await refreshGigFeed(c.var.userId,c.req.valid('param').id);
  if (result.status === 'missing') return c.json({ error: 'Calendar not found.' },404);
  if (result.status === 'unavailable') return c.json({ error: 'This calendar is no longer approved.' },409);
  if (result.status === 'failed') return c.json({ error: 'Could not refresh the calendar. Saved gigs were kept.' },502);
  if (result.status === 'cooldown') return c.json({ error: 'This calendar was checked recently. Try again in five minutes.' },429);
  return c.json(result);
});
gigsRoutes.delete('/sources/:id', params, async c => (await removeGigSource(c.var.userId,c.req.valid('param').id)) ?
  c.json({ ok: true }) : c.json({ error: 'Calendar not found.' },404));
