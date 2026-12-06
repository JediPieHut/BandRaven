/**
 * Generate the PWA app icons (192×192 and 512×512) as real PNGs with no
 * external dependencies — a tiny pure-Node PNG encoder draws a white "BR"
 * wordmark on the BandRaven dark background (#050505).
 *
 * One-off: `node scripts/gen-icons.mjs` writes br/icons/icon-{192,512}.png.
 */
import { deflateSync } from "node:zlib";
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const OUT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..", "br", "icons");

// 5×7 bitmap glyphs.
const GLYPHS = {
  B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
};

const BG = [5, 5, 5];      // #050505
const FG = [245, 245, 247]; // near-white

// ── Minimal PNG encoder (truecolour RGB, filter 0) ──────────────────────────
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const body = Buffer.concat([typeBuf, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePng(width, height, rgb) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 2;  // colour type: truecolour RGB
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  // Raw scanlines, each prefixed with filter byte 0.
  const raw = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + width * 3);
    raw[rowStart] = 0;
    for (let x = 0; x < width; x++) {
      const p = rowStart + 1 + x * 3;
      const s = (y * width + x) * 3;
      raw[p] = rgb[s]; raw[p + 1] = rgb[s + 1]; raw[p + 2] = rgb[s + 2];
    }
  }
  const idat = deflateSync(raw);
  return Buffer.concat([sig, chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", Buffer.alloc(0))]);
}

function renderIcon(size) {
  const rgb = new Uint8Array(size * size * 3);
  for (let i = 0; i < size * size; i++) { rgb[i * 3] = BG[0]; rgb[i * 3 + 1] = BG[1]; rgb[i * 3 + 2] = BG[2]; }

  const set = (x, y) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const s = (y * size + x) * 3;
    rgb[s] = FG[0]; rgb[s + 1] = FG[1]; rgb[s + 2] = FG[2];
  };

  // Scale the 5×7 glyphs to roughly a third of the icon height (keeps the
  // wordmark inside the maskable safe zone).
  const scale = Math.max(1, Math.floor((size * 0.34) / 7));
  const gap = scale * 2;
  const glyphW = 5 * scale;
  const totalW = glyphW * 2 + gap;
  const startX = Math.floor((size - totalW) / 2);
  const startY = Math.floor((size - 7 * scale) / 2);

  "BR".split("").forEach((ch, gi) => {
    const glyph = GLYPHS[ch];
    const ox = startX + gi * (glyphW + gap);
    for (let gy = 0; gy < 7; gy++) {
      for (let gx = 0; gx < 5; gx++) {
        if (glyph[gy][gx] !== "1") continue;
        for (let dy = 0; dy < scale; dy++) {
          for (let dx = 0; dx < scale; dx++) set(ox + gx * scale + dx, startY + gy * scale + dy);
        }
      }
    }
  });

  return encodePng(size, size, rgb);
}

mkdirSync(OUT_DIR, { recursive: true });
for (const size of [192, 512]) {
  const png = renderIcon(size);
  const path = resolve(OUT_DIR, `icon-${size}.png`);
  writeFileSync(path, png);
  console.log(`wrote ${path} (${png.length} bytes)`);
}
