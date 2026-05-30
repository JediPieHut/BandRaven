/* BandRaven — mock data + procedural cover-art generator */
(function () {
  /* ── deterministic hash + PRNG ─────────────── */
  function hash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

  /* curated duotone palettes — abstract electronic album-art feel */
  const PAL = [
    ["#6366f1", "#1e1b4b", "#a5b4fc"], // indigo
    ["#ef4444", "#3b0a0a", "#fca5a5"], // red
    ["#f97316", "#3a1a05", "#fdba74"], // amber
    ["#06b6d4", "#072e34", "#67e8f9"], // cyan
    ["#22c55e", "#06270f", "#86efac"], // green
    ["#ec4899", "#3b0a25", "#f9a8d4"], // magenta
    ["#eab308", "#2e2406", "#fde047"], // gold
    ["#8b5cf6", "#241149", "#c4b5fd"], // violet
    ["#14b8a6", "#04261f", "#5eead4"], // teal
    ["#f43f5e", "#3a0612", "#fda4af"], // rose
    ["#3b82f6", "#0a1b3a", "#93c5fd"], // blue
    ["#e2e8f0", "#0f1115", "#94a3b8"], // mono/silver
  ];

  // build a CSS background string + an SVG motif for a seed
  function cover(seed) {
    const h = hash(seed), r = rng(h);
    const pal = PAL[h % PAL.length];
    const [c1, c0, c2] = pal;
    const a1 = (r() * 100) | 0, a2 = (r() * 100) | 0, a3 = (r() * 100) | 0, a4 = (r() * 100) | 0;
    const ang = (r() * 360) | 0;
    const bg =
      `radial-gradient(120% 90% at ${a1}% ${a2}%, ${c1} 0%, transparent 55%),` +
      `radial-gradient(100% 80% at ${a3}% ${a4}%, ${c2}66 0%, transparent 50%),` +
      `conic-gradient(from ${ang}deg at 50% 50%, ${c0}, ${c1}33, ${c0})`;
    const motifKind = h % 5;
    const motif = buildMotif(motifKind, r, c2);
    return { bg, motif, c1, c2, c0 };
  }

  function buildMotif(kind, r, c) {
    const op = "stroke='" + c + "' fill='none'";
    let body = "";
    if (kind === 0) { // concentric rings
      const cx = 20 + r() * 60, cy = 20 + r() * 60;
      for (let i = 1; i <= 7; i++) body += `<circle cx='${cx}' cy='${cy}' r='${i * 9}' ${op} stroke-width='1.2'/>`;
    } else if (kind === 1) { // dot field
      for (let y = 8; y < 100; y += 11) for (let x = 8; x < 100; x += 11) body += `<circle cx='${x}' cy='${y}' r='${(r() * 2.4 + 0.4).toFixed(1)}' fill='${c}' stroke='none'/>`;
    } else if (kind === 2) { // diagonal lines
      for (let i = -100; i < 120; i += 9) body += `<line x1='${i}' y1='0' x2='${i + 100}' y2='100' ${op} stroke-width='1'/>`;
    } else if (kind === 3) { // big orb
      body += `<circle cx='${30 + r() * 40}' cy='${30 + r() * 40}' r='${22 + r() * 18}' fill='${c}' stroke='none' opacity='.5'/>`;
      body += `<circle cx='${30 + r() * 40}' cy='${30 + r() * 40}' r='${10 + r() * 12}' fill='${c}' stroke='none' opacity='.4'/>`;
    } else { // waveform bars
      for (let x = 4; x < 100; x += 5) { const hh = 6 + r() * 60; body += `<rect x='${x}' y='${50 - hh / 2}' width='2.4' height='${hh}' fill='${c}' stroke='none'/>`; }
    }
    return `<svg viewBox='0 0 100 100' preserveAspectRatio='none' width='100%' height='100%'>${body}</svg>`;
  }

  /* ── library: artists & labels ─────────────── */
  const ARTISTS = [
    ["Nocturne Index", "matched", "apple"], ["Vael", "matched", "apple"], ["Submerge Theory", "matched", "spotify"],
    ["Kessler", "matched", "apple"], ["Anodyne", "pending", null], ["Low Jack II", "matched", "spotify"],
    ["Halftone", "matched", "apple"], ["Sequent", "matched", "apple"], ["Mara Bloom", "pending", null],
    ["Iridis", "matched", "spotify"], ["Cold Ferment", "notfound", null], ["Ostgut Ghost", "matched", "apple"],
    ["Pylon Drift", "matched", "apple"], ["Yuki Tanaka", "matched", "spotify"],
  ];
  const LABELS = [
    ["Blackwater", "matched", "apple"], ["Mute Cartel", "matched", "apple"], ["Subtext Lab", "matched", "spotify"],
    ["Halcyon Tapes", "matched", "apple"], ["Verdigris", "pending", null], ["Null Object", "matched", "apple"],
    ["Concrete Bloom", "matched", "spotify"], ["Telex Editions", "notfound", null], ["Vapor Trail Rec.", "matched", "apple"],
    ["Deep Static", "matched", "apple"],
  ];
  // give each a release-frequency sparkline (12 months)
  function spark(seed) { const r = rng(hash(seed)); return Array.from({ length: 12 }, () => Math.round(r() * 9)); }
  const artists = ARTISTS.map(([name, status, prov]) => ({ name, status, prov, spark: spark(name) }));
  const labels = LABELS.map(([name, status, prov]) => ({ name, status, prov, spark: spark("lbl" + name) }));

  /* ── releases ──────────────────────────────── */
  const RTITLES = [
    "Liminal States", "Ferrous", "Night Cartography", "Slow Decay EP", "Tessellate",
    "Ghost Frequency", "Vantablack", "Hollow Sun", "Drift Theory", "Untitled (Black)",
    "Static Bloom", "Verdant", "Concrete & Rain", "Subterranean", "Halflight",
    "Iron Lung", "Mercury Retrograde", "Plastic Memory", "Distant Early Warning", "Aphelion",
    "Pulse Width", "Permafrost", "Saturation", "Low Orbit", "Cinder", "Reverb Chamber",
    "Magnetic North", "Glass Cathedral", "Undertow", "Faded Polaroid", "Carbon Copy", "Nocturnes",
  ];
  const TYPES = ["Album", "EP", "EP", "Single", "Album", "EP"];
  const SRC = ["BC", "DG", "AM"];
  const TRACKNAMES = ["Intro", "First Light", "Submerge", "Pattern 7", "Verdigris", "Slow Burn", "Afterimage", "Closer", "Null", "Tessellate", "Halflife", "Outro", "Drift", "Static", "Cold Open", "Reprise"];

  function makeReleases() {
    const out = []; let id = 1;
    const allArtists = [...ARTISTS.map(a => a[0]), ...LABELS.map(l => l[0])];
    const now = new Date(2026, 4, 30); // May 30 2026
    for (let i = 0; i < RTITLES.length; i++) {
      const r = rng(hash(RTITLES[i] + i));
      const artist = allArtists[(hash(RTITLES[i]) + i) % allArtists.length];
      const label = LABELS[(hash(RTITLES[i]) >>> 3) % LABELS.length][0];
      const daysAgo = Math.floor(r() * 95);
      const date = new Date(now); date.setDate(date.getDate() - daysAgo);
      const type = TYPES[(hash(RTITLES[i]) >>> 5) % TYPES.length];
      const ntr = type === "Single" ? 2 : type === "EP" ? (3 + (i % 3)) : (7 + (i % 4));
      const tracks = Array.from({ length: ntr }, (_, k) => ({
        n: k + 1, name: TRACKNAMES[(hash(RTITLES[i] + k) >>> 2) % TRACKNAMES.length] + (k > 8 ? " II" : ""),
        dur: `${2 + Math.floor(r() * 5)}:${String(Math.floor(r() * 60)).padStart(2, "0")}`,
      }));
      out.push({
        id: id++, artist, title: RTITLES[i], label, type,
        date: date.toISOString().slice(0, 10),
        daysAgo, isNew: daysAgo <= 7,
        src: SRC[(hash(RTITLES[i]) >>> 7) % SRC.length],
        bpm: 110 + Math.floor(r() * 40),
        genre: ["Techno", "Ambient", "Electro", "Dub Techno", "Breakbeat", "IDM"][(hash(RTITLES[i]) >>> 9) % 6],
        // real cover art (maps to `release.artUrl` in production). null => procedural fallback.
        art: (i % 6 === 0) ? null : "https://picsum.photos/seed/br" + (hash(artist + RTITLES[i]) % 1000) + "/480/480",
        tracks, cover: cover(artist + RTITLES[i]),
      });
    }
    return out.sort((a, b) => b.date.localeCompare(a.date));
  }
  const releases = makeReleases();

  /* ── purchase list ─────────────────────────── */
  function plItem(rel, lane) { return { id: "pl" + rel.id, artist: rel.artist, title: rel.title, cover: rel.cover, art: rel.art, lane }; }
  const purchase = [
    plItem(releases[0], "buy"), plItem(releases[2], "buy"), plItem(releases[4], "buy"), plItem(releases[7], "buy"),
    plItem(releases[1], "ordered"), plItem(releases[5], "ordered"),
    plItem(releases[3], "owned"), plItem(releases[6], "owned"), plItem(releases[9], "owned"),
  ];

  window.DATA = { cover, artists, labels, releases, purchase, hash, rng };
})();
