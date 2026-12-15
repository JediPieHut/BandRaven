import test from 'node:test';
import assert from 'node:assert/strict';

const calendar = (...lines) => ['BEGIN:VCALENDAR','VERSION:2.0',...lines,'END:VCALENDAR',''].join('\r\n');

test('calendar imports folded text, local DST, structured credits and cancellations', async () => {
  const { parseGigCalendar } = await import('../dist/services/gigCalendar.js');
  const { events, skipped } = parseGigCalendar(calendar('METHOD:PUBLISH', 'BEGIN:VEVENT', 'UID:night',
    'SUMMARY:An evening with', '  The Fixture', 'DTSTART;TZID=Europe/Berlin:20270701T210000',
    'LOCATION:Fixture Room\\, Berlin', 'X-ARTIST:The Fixture', 'SEQUENCE:2', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:removed', 'STATUS:CANCELLED', 'SEQUENCE:3', 'END:VEVENT'),
  { artist: '', city: 'Berlin', area: 'Mitte', zone: 'Europe/Berlin' });
  assert.equal(skipped, 0);
  assert.equal(events[0].gig.start, '2027-07-01T19:00:00.000Z');
  assert.equal(events[0].gig.title, 'An evening with The Fixture');
  assert.equal(events[0].gig.venue, 'Fixture Room, Berlin');
  assert.deepEqual(events[0].gig.artists, ['The Fixture']);
  assert.equal(events[1].cancelled, true);
  assert.equal(events[1].sequence, 3);
});

test('a UTC calendar entry keeps its instant and uses the configured local display zone', async () => {
  const { parseGigCalendar } = await import('../dist/services/gigCalendar.js');
  const { events } = parseGigCalendar(calendar('BEGIN:VEVENT','UID:utc','SUMMARY:Show',
    'DTSTART:20270701T190000Z','END:VEVENT'), { artist:'Confirmed Artist', city:'Berlin', area:'', zone:'Europe/Berlin' });
  assert.equal(events[0].gig.start, '2027-07-01T19:00:00.000Z');
  assert.equal(events[0].gig.zone, 'Europe/Berlin');
  assert.deepEqual(events[0].gig.artists, ['Confirmed Artist']);
});

test('unsupported repeats, invalid dates and missing timezone data do not create misleading listings', async () => {
  const { parseGigCalendar, gigDate } = await import('../dist/services/gigCalendar.js');
  assert.throws(() => gigDate('20270230T190000Z', 'UTC'));
  assert.throws(() => gigDate('20270328T023000', 'Europe/Berlin'));
  assert.equal(gigDate('20271031T023000', 'Europe/Berlin').start, '2027-10-31T00:30:00.000Z');
  assert.equal(gigDate('20270701', 'Europe/Berlin').allDay, true);
  const { events, skipped } = parseGigCalendar(calendar('BEGIN:VEVENT','UID:x','SUMMARY:Weekly', 'DTSTART:20270701T210000Z','RRULE:FREQ=WEEKLY','END:VEVENT'),
    { artist: '', city: '', area: '', zone: 'UTC' });
  assert.equal(events.length, 0);
  assert.equal(skipped, 1);
  assert.throws(() => parseGigCalendar(calendar('BEGIN:VEVENT','UID:truncated'), {zone:'UTC'}));
});

test('remote configuration accepts only explicit credential-free HTTPS URLs and public IPv4 egress', async () => {
  const { configuredGigFeeds, publicGigAddress } = await import('../dist/services/gigFeed.js');
  const approved = { key: 'venue-night', name: 'Night Room', kind: 'venue', url: 'https://calendar.example.test/night.ics' };
  assert.deepEqual(configuredGigFeeds(JSON.stringify([approved])).map(s => s.key), ['venue-night']);
  for (const url of ['http://calendar.example.test/night.ics','https://user@calendar.example.test/a','https://calendar.example.test/a?token=x','https://calendar.example.test:82/a','https://127.0.0.1/a']) {
    assert.deepEqual(configuredGigFeeds(JSON.stringify([{ ...approved, url }])), []);
  }
  for (const ip of ['127.0.0.1','169.254.169.254','192.168.0.1','100.64.1.1','224.1.2.3','::1','::ffff:8.8.8.8','198.51.100.1']) assert.equal(publicGigAddress(ip), false);
  assert.equal(publicGigAddress('8.8.8.8'), true);
});

test('Drizzle tooling sees account and source cascade relationships', async () => {
  const { getTableConfig } = await import('drizzle-orm/pg-core');
  const { gigPreferences, gigSources, gigEvents, gigAlerts } = await import('../dist/db/schema.js');
  for (const [table, parentTables] of [[gigPreferences,['users']], [gigSources,['users']],
    [gigEvents,['gig_sources']], [gigAlerts,['users','gig_events']]]) {
    const config = getTableConfig(table);
    assert.deepEqual(config.foreignKeys.map(fk => getTableConfig(fk.reference().foreignTable).name), parentTables);
    assert.ok(config.foreignKeys.every(fk => fk.onDelete === 'cascade'));
  }
});
