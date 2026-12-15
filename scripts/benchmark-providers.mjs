import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const lanes = {
  'musicbrainz.org': { spacing: 1150, path: /^\/ws\/2\/(?:artist(?:\/[a-f0-9-]{36})?|release|recording)$/, params: 'fmt query limit offset inc' },
  'itunes.apple.com': { spacing: 3250, path: /^\/(?:search|lookup)$/, params: 'term country media entity attribute limit id' },
  'api.discogs.com': { spacing: 2600, path: /^\/artists\/[1-9]\d{0,14}(?:\/releases)?$/, params: 'per_page sort sort_order page' },
};

// Captured before installing the app's fetch guard. No bearer tokens, cookies, or redirects.
const networkFetch = globalThis.fetch;
export function publicTransport({ send = networkFetch } = {}) {
  const state = new Map(Object.keys(lanes).map(host => [host, { next: 0, tail: Promise.resolve(), failures: 0 }]));
  const requests = [];
  async function fetch(url, { method = 'GET', headers, body } = {}) {
    url = new URL(url);
    const lane = Object.hasOwn(lanes, url.hostname) && lanes[url.hostname];
    const supplied = new Headers(headers);
    if (!lane || url.protocol !== 'https:' || url.port || url.username || url.password || url.hash ||
        !lane.path.test(url.pathname) || [...url.searchParams.keys()].some(k => !lane.params.split(' ').includes(k)) ||
        method !== 'GET' || body != null || [...supplied.keys()].some(k => !['accept', 'user-agent'].includes(k))) {
      throw Error('Blocked non-public benchmark request');
    }
    const s = state.get(url.hostname);
    const job = s.tail.then(async () => {
      if (s.halted) throw Error(`Provider halted: ${s.halted}`);
      if (s.next > performance.now()) await sleep(Math.ceil(s.next - performance.now()));
      s.next = performance.now() + lane.spacing;
      const record = { host: url.hostname, path: url.pathname, status: null };
      requests.push(record);
      try {
        const res = await send(url, {
          method: 'GET', redirect: 'error', signal: AbortSignal.timeout(12000),
          headers: { Accept: 'application/json', 'User-Agent': 'BandRavenProviderBenchmark/1.0 (+https://bandraven.com)' },
        });
        record.status = res.status;
        if ([401, 403, 429, 503].includes(res.status) || res.headers.get('x-discogs-ratelimit-remaining') === '0') {
          s.halted = `HTTP ${res.status}${res.headers.has('Retry-After') ? ' with Retry-After' : ''}`;
        }
        s.failures = 0;
        return res;
      } catch (error) {
        record.status = error.cause?.code || error.name || 'network error';
        if (++s.failures >= 2) s.halted = record.status;
        throw error;
      }
    });
    s.tail = job.catch(() => {});
    return job;
  }
  return { fetch, requests };
}

const mbCandidate = row => ({ id: row.mbid, name: row.name, note: row.disambiguation || undefined, links: row.links });
const example = row => ({ title: row.title, date: row.date, url: row.url, credit: row.credit });
const titleKey = title => title.normalize('NFC').toLowerCase().replace(/\s*-\s*(ep|single)$/, '').trim();
function historySummary(data, anchor) {
  if (data.status && data.status !== 'ok') return { status: data.status };
  const released = data.releases.filter(r => !r.upcoming);
  const hit = anchor && released.find(r => titleKey(r.title) === titleKey(anchor.title));
  return { status: 'ok', released: released.length, upcoming: data.releases.length - released.length,
    partial: Boolean(data.partial || data.nextPage), approximate: Boolean(data.approximate),
    trackOnly: released.filter(r => r.credit === 'track').length,
    ...(anchor ? { anchor: hit ? example(hit) : null } : {}),
    examples: released.slice(0, 2).map(example) };
}

async function run(discoverOnly) {
  // Refuse to run if credential-bearing app variables are set, even though transport also denies them.
  if (Object.keys(process.env).some(k => k.startsWith('APPLE_') || k.startsWith('DISCOGS_'))) {
    throw Error('Run with a clean environment: env -i PATH="$PATH" node …');
  }
  const fixture = JSON.parse(await readFile(new URL('./provider-benchmark-artists.json', import.meta.url), 'utf8'));
  const started = new Date();
  const t = publicTransport();
  globalThis.fetch = t.fetch;
  try {
    const { createMusicBrainzClient, createMusicBrainzIntelligence, exactNameKey } = await import('../dist/services/musicbrainz.js');
    const { createExactFollowSearch, followIdentity, historyPage } = await import('../dist/services/entityHistory.js');
    const mb = createMusicBrainzIntelligence(createMusicBrainzClient({ fetcher: t.fetch }), () => started);
    // Discogs documents auth-required /database/search. Mark it intentionally unavailable without sending it.
    const exact = createExactFollowSearch({ mb,
      fetcher: (url, opts) => new URL(url).hostname === 'api.discogs.com'
        ? Promise.reject(Error('Discogs search requires authentication')) : t.fetch(url, opts) });
    const rows = [];
    for (const artist of fixture) {
      const { name, ids = {} } = artist;
      const search = await exact('artist', name);
      const candidates = { musicbrainz: [], apple_music: [] };
      for (const row of search.results) {
        const provider = row.mbid ? 'musicbrainz' : 'apple_music';
        const id = followIdentity('artist', provider, row.links[provider])?.id;
        if (!id || candidates[provider].some(r => r.id === id)) continue;
        candidates[provider].push(row.mbid ? mbCandidate(row) : { id, name: row.name, note: row.disambiguation || undefined });
      }
      if (discoverOnly) {
        // Bounded enrichment for manual identification; links are evidence only, never fetched here.
        for (const candidate of candidates.musicbrainz.slice(0, 4)) {
          try { candidate.links = (await mb.profile('artist', candidate.id)).item.links; }
          catch { /* Search result remains usable without the relationship check. */ }
        }
      }
      const result = { name, search: { status: { ...search.sources, discogs: 'auth-required' }, truncated: search.truncated, candidates }, history: {} };
      if (!discoverOnly) await Promise.all(['musicbrainz', 'apple_music', 'discogs'].map(async provider => {
        const id = ids[provider];
        if (!id) { result.history[provider] = { status: 'no-vetted-id' }; return; }
        try {
          if (provider === 'musicbrainz') {
            const data = await mb.history('artist', id);
            result.history[provider] = { id, returnedName: data.name, ...historySummary(data, artist.anchor) };
            return;
          }
          if (!/^[1-9]\d{0,14}$/.test(id)) throw Error('Invalid fixture ID');
          let returnedName;
          if (provider === 'discogs') {
            const response = await t.fetch(`https://api.discogs.com/artists/${id}`);
            if (!response.ok) throw Error('Discogs profile unavailable');
            const profile = await response.json();
            if (String(profile.id) !== id || exactNameKey(String(profile.name).replace(/ \(\d+\)$/, '')) !== exactNameKey(name)) {
              result.history[provider] = { id, status: 'profile-mismatch' }; return;
            }
            returnedName = profile.name;
          }
          const url = provider === 'discogs' ? `https://www.discogs.com/artist/${id}` : `https://music.apple.com/de/artist/${id}`;
          const data = await historyPage({ kind: 'artist', name, links: { [provider]: url }, source: provider, page: 1 }, started);
          result.history[provider] = { id, returnedName, ...historySummary(data, artist.anchor) };
        } catch { result.history[provider] = { id, status: 'unavailable' }; }
      }));
      rows.push(result);
      console.error(`Finished ${name}`);
    }
    // Keep result key order stable despite parallel, independently paced lanes.
    for (const row of rows) row.history = Object.fromEntries(Object.entries(row.history).sort());
    const requestCounts = {};
    for (const { host, status } of t.requests) {
      const bucket = requestCounts[host] ??= {};
      bucket[status] = (bucket[status] ?? 0) + 1;
    }
    return { startedAt: started.toISOString(), discoverOnly, requestCounts, rows };
  } finally { globalThis.fetch = networkFetch; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length > 1 || args.some(arg => arg !== '--discover-only')) throw Error('Usage: benchmark-providers.mjs [--discover-only]');
  console.log(JSON.stringify(await run(args.includes('--discover-only')), null, 2));
}
