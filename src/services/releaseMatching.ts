export type IdentityKind = "artist" | "label";
export type IdentityCredit = { name: string; ids?: Readonly<Record<string, string>> };
export type ReleaseIdentity = IdentityCredit & { kind: IdentityKind; aliases?: readonly string[] };

/** ids are provider-specific release edition IDs (never release-group/master IDs). */
export type ReleaseSignal = {
  source: string;
  id?: string;
  ids?: Readonly<Record<string, string>>;
  title: string;
  date?: string | null;
  artists?: readonly IdentityCredit[];
  trackArtists?: readonly IdentityCredit[];
  labels?: readonly IdentityCredit[];
  edition?: string;
  format?: string;
  barcode?: string;
  catalogNumber?: string;
  releaseGroupId?: string;
};

export type MatchEvidence = { score: number; reason: string };

export function identityNameKey(name: string): string {
  return name.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
}

function compareIds(a: IdentityCredit["ids"], b: IdentityCredit["ids"]): { same: boolean; conflict: boolean } {
  let same = false;
  let conflict = false;
  for (const [source, id] of Object.entries(a ?? {})) {
    if (!id || !b || !Object.hasOwn(b, source) || !b[source]) continue;
    if (b[source] === id) same = true;
    else conflict = true;
  }
  return { same, conflict };
}

export function scoreReleaseSignal(target: ReleaseIdentity, release: ReleaseSignal): MatchEvidence {
  const name = identityNameKey(target.name);
  const aliases = new Set((target.aliases ?? []).map(identityNameKey).filter(Boolean));
  let best: MatchEvidence = { score: 0, reason: "no-credit" };
  const groups = target.kind === "label"
    ? [["label", release.labels, 0]] as const
    : [["artist", release.artists, 0], ["track", release.trackArtists, 10]] as const;
  for (const [role, credits, penalty] of groups) {
    for (const credit of credits ?? []) {
      const { same, conflict } = compareIds(target.ids, credit.ids);
      if (conflict) continue;
      const creditName = identityNameKey(credit.name);
      const evidence = same ? { score: 100 - penalty, reason: `${role}-id` }
        : creditName && creditName === name ? { score: 60 - penalty, reason: `${role}-name` }
        : aliases.has(creditName) ? { score: 50 - penalty, reason: `${role}-alias` }
        : null;
      if (evidence && evidence.score > best.score) best = evidence;
    }
  }
  return best;
}

export function matchReleaseSignals<T extends ReleaseSignal>(target: ReleaseIdentity, signals: readonly T[]): Array<MatchEvidence & { signal: T }> {
  return signals.map(signal => ({ signal, ...scoreReleaseSignal(target, signal) }))
    .filter(result => result.score > 0)
    .sort((a, b) => b.score - a.score || (b.signal.date ?? "").localeCompare(a.signal.date ?? ""));
}

function releaseIds(signal: ReleaseSignal): IdentityCredit["ids"] {
  return signal.id ? { ...signal.ids, [signal.source]: signal.id } : signal.ids;
}

function sameArtistCredits(a: readonly IdentityCredit[] = [], b: readonly IdentityCredit[] = []): boolean {
  if (!a.length || a.length !== b.length) return false;
  const remaining = [...b];
  for (const credit of a) {
    const name = identityNameKey(credit.name);
    const index = remaining.findIndex(other => {
      const { same, conflict } = compareIds(credit.ids, other.ids);
      return !conflict && (same || Boolean(name && name === identityNameKey(other.name)));
    });
    if (index < 0) return false;
    remaining.splice(index, 1);
  }
  return true;
}

function sameField(a?: string | null, b?: string | null): boolean {
  return Boolean(a && b && identityNameKey(a) === identityNameKey(b));
}

function metadataMatch(a: ReleaseSignal, b: ReleaseSignal): boolean {
  if (a.source === b.source || !a.date || !/^\d{4}-\d{2}-\d{2}$/.test(a.date) || a.date !== b.date) return false;
  if (!sameField(a.title, b.title) || !sameArtistCredits(a.artists, b.artists)) return false;
  if (!sameField(a.edition ?? "standard", b.edition ?? "standard")) return false;
  if (a.format && b.format && !sameField(a.format, b.format)) return false;
  if (a.barcode && b.barcode) return sameField(a.barcode, b.barcode);
  return sameField(a.catalogNumber, b.catalogNumber) && sameArtistCredits(a.labels, b.labels);
}

/** Keep observations intact. An ambiguous enrichment does not choose between editions. */
export function dedupeReleaseSignals<T extends ReleaseSignal>(signals: readonly T[]): T[][] {
  const parents = signals.map((_signal, i) => i);
  function root(i: number): number {
    while (i !== parents[i]) i = parents[i] = parents[parents[i]];
    return i;
  }
  const byId = new Map<string, number>();
  const ids = signals.map(releaseIds);
  for (let i = 0; i < ids.length; i++) {
    for (const [source, id] of Object.entries(ids[i] ?? {})) {
      if (!id) continue;
      const key = JSON.stringify([source, id]);
      const previous = byId.get(key);
      if (previous === undefined) byId.set(key, i);
      else parents[root(i)] = root(previous);
    }
  }
  const members = new Map<number, number[]>();
  const conflicting = new Set<number>();
  const editionIds = new Map<number, Map<string, string>>();
  for (let i = 0; i < signals.length; i++) {
    const r = root(i);
    const indices = members.get(r) ?? [];
    indices.push(i);
    members.set(r, indices);
    const known = editionIds.get(r) ?? new Map<string, string>();
    for (const [source, id] of Object.entries(ids[i] ?? {})) {
      if (!id) continue;
      if (known.has(source) && known.get(source) !== id) conflicting.add(r);
      known.set(source, id);
    }
    editionIds.set(r, known);
  }
  const groups = [...members].flatMap(([r, rows]) => conflicting.has(r)
    ? rows.map(i => [signals[i]]) : [rows.map(i => signals[i])]);
  const unsafe = new Set([...conflicting].flatMap(r => (members.get(r) ?? []).map(i => signals[i])));
  const partners = groups.map(() => new Set<number>());
  const buckets = new Map<string, Set<number>>();
  for (const [i, group] of groups.entries()) for (const row of group) {
    if (unsafe.has(row) || (!row.barcode && !row.catalogNumber) || !row.date || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)) continue;
    const key = JSON.stringify([row.date, identityNameKey(row.title)]);
    const list = buckets.get(key) ?? new Set<number>();
    list.add(i);
    buckets.set(key, list);
  }
  for (const bucket of buckets.values()) {
    const indices = [...bucket];
    for (const [offset, i] of indices.entries()) for (const j of indices.slice(offset + 1)) {
      if (!groups[i].every(a => groups[j].every(b => !compareIds(releaseIds(a), releaseIds(b)).conflict))) continue;
      if (!groups[i].some(a => groups[j].some(b => metadataMatch(a, b)))) continue;
      partners[i].add(j);
      partners[j].add(i);
    }
  }
  return groups.flatMap((group, i) => {
    const [j] = partners[i];
    if (partners[i].size !== 1 || partners[j].size !== 1) return [group];
    return i < j ? [[...group, ...groups[j]]] : [];
  });
}
