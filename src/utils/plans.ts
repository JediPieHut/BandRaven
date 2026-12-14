export const PORTFOLIO_MODE = true;

export const PLANS = {
  free: {
    maxArtists: 10,
    maxLabels: 2,
    maxPurchaseItems: 10,
    releaseLookbackDays: 90,
    maxReleasesShown: 25,
    autoSync: false,
    appleMusicWrite: false,
    bulkExport: false,
  },
  beta: {
    maxArtists: Infinity,
    maxLabels: Infinity,
    maxPurchaseItems: Infinity,
    releaseLookbackDays: 365,
    maxReleasesShown: Infinity,
    autoSync: true,
    appleMusicWrite: true,
    bulkExport: true,
  },
  pro: {
    maxArtists: Infinity,
    maxLabels: Infinity,
    maxPurchaseItems: Infinity,
    releaseLookbackDays: 365,
    maxReleasesShown: Infinity,
    autoSync: true,
    appleMusicWrite: true,
    bulkExport: true,
  },
} as const;

export type PlanKey = keyof typeof PLANS;

export function getPlan(status: string) {
  if (PORTFOLIO_MODE) return PLANS.pro;
  return PLANS[(status as PlanKey)] ?? PLANS.free;
}

export interface PlanLimits {
  maxArtists: number | null;
  maxLabels: number | null;
  maxPurchaseItems: number | null;
  releaseLookbackDays: number;
  maxReleasesShown: number | null;
  autoSync: boolean;
  appleMusicWrite: boolean;
  bulkExport: boolean;
}

/** Largest sync/feed window in months the plan allows (free: 3, pro/beta: 12). */
export function maxMonthsBack(status: string): number {
  return Math.max(1, Math.round(getPlan(status).releaseLookbackDays / 30));
}

/** Postgres LIMIT must be a finite integer — Infinity is truthy so avoid `||` fallbacks. */
export function releasesQueryLimit(status: string): number {
  const n = getPlan(status).maxReleasesShown;
  return Number.isFinite(n) ? n : 200;
}

export function getPlanLimits(status: string): PlanLimits {
  const p = getPlan(status);
  const toNull = (v: number) => (v === Infinity ? null : v);
  return {
    maxArtists: toNull(p.maxArtists),
    maxLabels: toNull(p.maxLabels),
    maxPurchaseItems: toNull(p.maxPurchaseItems),
    releaseLookbackDays: p.releaseLookbackDays,
    maxReleasesShown: toNull(p.maxReleasesShown),
    autoSync: p.autoSync,
    appleMusicWrite: p.appleMusicWrite,
    bulkExport: p.bulkExport,
  };
}
