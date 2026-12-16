import assert from 'node:assert/strict';
import test from 'node:test';
import { createGigDiscovery } from '../dist/services/gigDiscovery.js';

const today = Date.parse('2030-07-07T12:00:00Z');
const day = 86_400_000;
const followed = (...names) => names.map(name => ({ name, matchedName:null }));
const act = (id, name) => ({id, name});
const fixture = (id, title, artists, extra = {}) => ({
  id, name:title, date_start:'2030-08-01', date_end:'2030-08-02',
  url:`https://festivalbeats.de/festival/example-${id}`, city:'Berlin', venue_name:'Room 1',
  artists, event_status:'scheduled', ...extra,
});
const page = (data, current = 1, total = data.length) => Response.json({data, meta:{
  current_page:current, last_page:Math.max(1,Math.ceil(total/100)), per_page:100, total,
}});

test('matches normalized explicit credits, never titles, accents-stripped names or ambiguous lineup identities', async () => {
  const discover = createGigDiscovery({now:() => today, fetcher:async () => page([
    fixture(1,'One listing',[act(11,'E\u0301tienne  de Crécy'),act(12,'Second Act')]),
    fixture(2,'Two namesakes',[act(13,'Unknown')]), fixture(3,'One namesake',[act(14,'Unknown')]),
    fixture(4,'Name in title: Étienne de Crécy',[act(15,'Etienne de Crecy')]),
    fixture(5,'Wrong artist type',[{name:'Second Act'}]),
    fixture(6,'Past',[act(11,'Étienne de Crécy')],{date_start:'2030-07-01',date_end:'2030-07-03'}),
    fixture(7,'Postponed',[act(11,'Étienne de Crécy')],{event_status:'postponed'}),
  ])});
  const result = await discover(followed('Étienne de Crécy','Second Act','Unknown'));
  assert.deepEqual(result.events.map(gig => [gig.title,gig.artists]), [['One listing',['Étienne de Crécy','Second Act']]]);
  assert.deepEqual(result.events.map(({allDay,artistMatch,followed,inArea}) => [allDay,artistMatch,followed,inArea]), [[true,'possible',false,false]]);
  assert.deepEqual((await discover(followed('Second Act',' second ACT '))).events, []);
});

test('coalesces public reads and dedupes event IDs and exact repeated festival listings', async () => {
  let requests = 0;
  const discover = createGigDiscovery({now:() => today, fetcher:async (target, options) => {
    requests++;
    assert.equal(String(target), 'https://festivalbeats.de/api/v1/public/festivals?page=1&per_page=100&include_past=1&von=2030-07-07');
    assert.equal(options.credentials,'omit');
    assert.equal(options.redirect,'error');
    const roster = [act(11,'One Act'),act(12,'Second Act')];
    return page([fixture(1,'Fixture',roster),fixture(1,'Fixture',roster),fixture(2,'Fixture',[...roster].reverse()),
      fixture(3,'Fixture',roster,{city:'Hamburg'}),fixture(4,'Removed',roster),fixture(4,'Removed',roster,{event_status:'cancelled'})]);
  }});
  assert.equal((await discover([])).status,'no-follows');
  assert.equal(requests,0);
  const [a,b] = await Promise.all([discover(followed('One Act','Second Act')), discover(followed('Unrelated'))]);
  assert.equal(requests,1);
  assert.equal(a.status,'partial');
  assert.deepEqual(a.events.map(e => e.id), ['festivalbeats:1','festivalbeats:3']);
  assert.deepEqual(b.events,[]);
});

test('distinguishes no matches, partial reads, stale outages, cold outages and recovery', async () => {
  let time = today, mode = 'partial';
  const calls = [];
  const roster = [act(1,'One Act')];
  const discover = createGigDiscovery({now:() => time, fetcher:async url => {
    const n = Number(url.searchParams.get('page'));
    calls.push(n);
    if (mode === 'outage' || n === 2) return new Response('',{status:429,headers:{'retry-after':'120'}});
    if (mode === 'empty') return page([]);
    return page(Array.from({length:100}, (_,i) => fixture(i+1,`Show ${i}`,i ? [] : roster)),1,101);
  }});
  const partial = await discover(followed('One Act'));
  assert.equal(partial.status,'partial');
  assert.equal(partial.events.length,1);
  assert.equal(partial.stale,false);
  time += 119_999;
  assert.equal((await discover(followed('Other act'))).status,'partial');
  assert.deepEqual(calls,[1,2]);
  time++;
  mode = 'outage';
  const stale = await discover(followed('One Act'));
  assert.equal(stale.status,'unavailable');
  assert.equal(stale.stale,true);
  assert.equal(stale.events.length,1);
  time += 2 * day;
  assert.deepEqual(await discover(followed('One Act')), {status:'unavailable',stale:false,events:[]});
  time += 120_000;
  mode = 'empty';
  assert.deepEqual(await discover(followed('One Act')), {status:'ready',stale:false,events:[]});
});

test('keeps ongoing festivals through their inclusive Berlin end date across midnight', async () => {
  let time = Date.parse('2030-07-06T22:00:00Z'); // July 7 in Berlin.
  const requested = [];
  const artists = [act(1,'One Act')];
  const discover = createGigDiscovery({now:() => time,fetcher:async url => {
    requested.push(url.searchParams.get('von'));
    return page([
      fixture(1,'Ongoing',artists,{date_start:'2030-07-05',date_end:'2030-07-07'}),
      fixture(2,'Ended yesterday',artists,{date_start:'2030-07-06',date_end:'2030-07-06'}),
      fixture(3,'No end date',artists,{date_start:'2030-07-06',date_end:null}),
      fixture(4,'Starts today',artists,{date_start:'2030-07-07',date_end:null}),
    ]);
  }});
  const result = await discover(followed('One Act'));
  assert.deepEqual(result.events.map(gig => gig.title),['Ongoing','Starts today']);
  assert.deepEqual(result.events.map(({zone,end}) => [zone,end]), [['Europe/Berlin','2030-07-07T22:00:00.000Z'],['Europe/Berlin','2030-07-07T22:00:00.000Z']]);
  time += day - 1;
  assert.equal((await discover(followed('One Act'))).events.length,2);
  time++;
  assert.deepEqual((await discover(followed('One Act'))).events,[]);
  assert.deepEqual(requested,['2030-07-07','2030-07-08']);
});
