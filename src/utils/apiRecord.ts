/** Loose JSON from third-party APIs — avoids `any` while staying practical. */
export type ApiRecord = Record<string, unknown>;

export function str(v: unknown, fallback = ""): string {
  if (typeof v === "string") return v;
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return fallback;
}

export function num(v: unknown, fallback = 0): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return fallback;
}

export function bool(v: unknown): boolean {
  return v === true;
}

export function rec(v: unknown): ApiRecord {
  return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as ApiRecord) : {};
}

export function arr(v: unknown): ApiRecord[] {
  return Array.isArray(v) ? v.map(rec) : [];
}
