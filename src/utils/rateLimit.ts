const _rl = new Map<string, { n: number; resetAt: number }>();

export function checkRate(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const e = _rl.get(key);
  if (!e || e.resetAt < now) { _rl.set(key, { n: 1, resetAt: now + windowMs }); return true; }
  if (e.n >= max) return false;
  e.n++;
  return true;
}

// Sweep stale entries every 5 minutes
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of _rl) if (v.resetAt < now) _rl.delete(k);
}, 300_000).unref();
