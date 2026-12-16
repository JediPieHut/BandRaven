import { rec, type ApiRecord } from "../utils/apiRecord.js";

export class CatalogueHttpError extends Error {
  constructor(readonly status: number) { super("Catalogue unavailable"); }
}

type Options = { fetcher?: typeof fetch; now?: () => number; sleep?: (ms: number) => Promise<void> };

// Coalesce repeated reads and pace requests, including on partial retries.
export function createCatalogueLane(spacing: number, { fetcher, now = Date.now,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) }: Options = {}) {
  const cache = new Map<string, { data: ApiRecord; expires: number }>();
  const pending = new Map<string, Promise<ApiRecord>>();
  let tail = Promise.resolve(), nextStart = 0, cooldown = 0;
  return async (url: string, headers: HeadersInit, valid: (data: ApiRecord) => boolean) => {
    const cached = cache.get(url);
    if (cached && now() < cached.expires) return cached.data;
    const active = pending.get(url);
    if (active) return active;
    if (now() < cooldown || pending.size >= 6) throw Error("Catalogue busy");
    const queued = now();
    const job = tail.then(async () => {
      if (now() < cooldown || Math.max(now(), nextStart) - queued > 10_000) throw Error("Catalogue busy");
      if (nextStart > now()) await sleep(nextStart - now());
      nextStart = now() + spacing;
      const res = await (fetcher ?? fetch)(url, { headers, redirect: "error", signal: AbortSignal.timeout(4500) });
      if (!res.ok) {
        if (res.status === 429 || res.status === 503) {
          const header = res.headers.get("Retry-After")?.trim();
          const ms = header && /^\d+$/.test(header) ? Number(header) * 1000 : header ? Date.parse(header) - now() : 0;
          cooldown = now() + Math.max(spacing, Number.isFinite(ms) && ms > 0 ? ms : 5000);
        }
        void res.body?.cancel().catch(() => undefined);
        throw new CatalogueHttpError(res.status);
      }
      const data = rec(await res.json());
      if (!valid(data)) throw Error("Invalid catalogue response");
      cache.delete(url);
      cache.set(url, { data, expires: now() + 20 * 60_000 });
      if (cache.size > 200) cache.delete(cache.keys().next().value!);
      return data;
    });
    pending.set(url, job);
    tail = job.then(() => undefined, () => undefined);
    try { return await job; } finally { pending.delete(url); }
  };
}

export function createDiscogsCatalogue(options?: Options) {
  const load = createCatalogueLane(2500, options);
  return (path: string, valid: (data: ApiRecord) => boolean) => {
    const headers: Record<string, string> = { "User-Agent": "BandRaven/2.0 (+https://bandraven.com)", Accept: "application/json" };
    const token = process.env.DISCOGS_TOKEN?.trim();
    if (token) headers.Authorization = `Discogs token=${token}`;
    return load(`https://api.discogs.com/${path}`, headers, valid);
  };
}

export const discogsCatalogue = createDiscogsCatalogue();
