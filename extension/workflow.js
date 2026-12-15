const origin = 'https://bandraven.com';

export async function post(path, body, fetcher = fetch) {
  if (path === 'resolve-link') {
    const page = classify(body?.url);
    if (!page || page.provider === 'bandcamp') return { problem: unexpected() };
    body = { url: page.url };
  } else if (path === 'import-link') {
    const choice = normalizeChoice(body);
    if (!choice) return { problem: unexpected() };
    body = choice.choice;
  } else {
    return { problem: unexpected() };
  }

  let response;
  try {
    response = await fetcher(`${origin}/library/${path}`, {
      method: 'POST', credentials: 'include', redirect: 'manual',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
  } catch {
    return { problem: { state: 'error', message: 'Couldn’t reach BandRaven. Check your connection.' } };
  }
  if (response.status === 401 || response.type === 'opaqueredirect') return { problem: { state: 'login' } };
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = typeof data?.error === 'string' ? data.error.trim() : '';
    const limit = /^(artist|label)_limit_reached$/.exec(detail);
    return { problem: { state: 'error', status: response.status,
      message: limit ? `Your library has reached its ${limit[1]} limit.` :
        detail || `BandRaven couldn’t complete the request (${response.status}).` } };
  }
  return data;
}

function unexpected() {
  return { state: 'error', message: 'BandRaven returned an unexpected response.' };
}

function showProblem(problem) {
  return problem.state === 'login' ? { state: 'login' } : { state: 'error', message: problem.message };
}

export async function saveChoice(raw, send) {
  const candidate = normalizeChoice(raw);
  if (!candidate) return unexpected();
  const result = await send('import-link', candidate.choice);
  if (result?.problem) return showProblem(result.problem);
  if (!['added', 'linked', 'duplicate'].includes(result?.status) || result.kind !== candidate.choice.kind ||
      typeof result.name !== 'string' || !result.name.trim()) return unexpected();
  return { state: 'saved', status: result.status, name: result.name, kind: result.kind };
}

const bandcampServices = new Set([
  'api', 'blog', 'daily', 'discover', 'get', 'help', 'm', 'mail', 'merch', 'status', 'support', 'www',
]);

export function classify(rawUrl) {
  if (typeof rawUrl !== 'string' || rawUrl.length > 2048 || /[\s\\\x00-\x1f\x7f]/u.test(rawUrl)) return null;
  let parsed;
  try { parsed = new URL(rawUrl); } catch { return null; }
  const original = /^https:\/\/([a-z0-9.-]+)(\/[^?#]*)?(?:[?#].*)?$/i.exec(rawUrl);
  if (!original || original[1].toLowerCase() !== parsed.hostname) return null;
  const path = parsed.pathname;
  if (path !== (original[2] || '/')) return null;
  try { if (/[/\\\x00-\x1f\x7f]/u.test(decodeURIComponent(path.replaceAll('/', '')))) return null; }
  catch { return null; }
  const host = parsed.hostname;
  if (host === 'discogs.com' || host === 'www.discogs.com') {
    const match = /^(?:\/[a-z]{2}(?:[-_][a-z]{2})?)?\/(artist|label|release|master)\/([1-9]\d{0,14})(-[^/]+)?\/?$/i.exec(path);
    if (!match) return null;
    const [, segment, id, slug = ''] = match;
    const type = segment.toLowerCase();
    const profile = type === 'artist' || type === 'label';
    return { provider: 'discogs', type, profile, key: `discogs/${type}/${id}`, url: `https://www.discogs.com/${type}/${id}${slug}` };
  }
  const band = /^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.bandcamp\.com$/.exec(host);
  if (!band || bandcampServices.has(band[1])) return null;
  const profile = path === '/' || /^\/music\/?$/.test(path);
  const release = /^\/(album|track)\/([^/]+)\/?$/.exec(path);
  if (!profile && !release) return null;
  if (release && !/^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N}-]*$/u.test(decodeURIComponent(release[2]))) return null;
  const canonicalPath = profile ? '/' : `/${release[1]}/${release[2]}`;
  return { provider: 'bandcamp', type: profile ? 'profile' : release[1], profile,
    key: `${host}${canonicalPath}`, url: `${parsed.origin}${canonicalPath}` };
}

function normalizeChoice(raw) {
  const target = classify(raw?.url);
  const name = typeof raw?.name === 'string' ? raw.name.trim() : '';
  const kind = raw?.kind;
  if (!target?.profile || !name || name.length > 256 || name.includes('\0') || (kind !== 'artist' && kind !== 'label')) return null;
  if (target.provider === 'discogs' && kind !== target.type) return null;
  return { target, choice: { url: target.url, name, kind } };
}

function collectChoices(page, candidates) {
  const choices = new Map();
  for (const raw of candidates) {
    const candidate = normalizeChoice(raw);
    if (!candidate) continue;
    const { target, choice } = candidate;
    if (target.provider !== page.provider || (page.profile && target.key !== page.key)) continue;
    const key = `${target.key}/${choice.kind}`;
    if (!choices.has(key)) choices.set(key, choice);
  }
  return [...choices.values()];
}

async function fallback(page, readPage) {
  if (!readPage) return [];
  let snapshot;
  try { snapshot = await readPage(page); } catch { return []; }
  if (classify(snapshot?.url)?.key !== page.key) return [];
  const canonical = classify(snapshot.canonical);
  if (canonical?.key !== page.key) return [];
  if (!page.profile) return Array.isArray(snapshot.credits) ? snapshot.credits : [];
  return [{ url: canonical.url, name: snapshot.heading, kind: page.type }];
}

export async function openPage(rawUrl, send, readPage) {
  const page = classify(rawUrl);
  if (!page) return { state: 'unsupported' };
  if (page.provider === 'bandcamp') return page.profile ? { state: 'manual', url: page.url } : { state: 'bandcampRelease' };
  const result = await send('resolve-link', { url: page.url });
  const problem = result?.problem;
  if (problem && ![403, 404, 422, 502, 503, 504].includes(problem.status)) return showProblem(problem);
  if (!problem && !Array.isArray(result?.candidates)) return unexpected();
  let choices = collectChoices(page, result?.candidates ?? []);
  if (!choices.length) choices = collectChoices(page, await fallback(page, readPage));
  if (!choices.length) return problem ? showProblem(problem) : { state: 'empty' };
  if (!page.profile || choices.length !== 1) return { state: 'pick', choices };
  return saveChoice(choices[0], send);
}
