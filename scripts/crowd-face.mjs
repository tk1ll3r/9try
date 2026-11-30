// A 32×32 indexed PNG, small enough for profiles.avatar_url and avatar_thumb (≤ 3000 characters).
import { deflateSync } from "node:zlib";

const SKIN = [[244, 220, 196], [232, 190, 154], [214, 164, 122], [186, 132, 96], [150, 102, 72], [112, 74, 52], [86, 58, 42]];
const HAIR = [[28, 22, 20], [62, 40, 28], [92, 56, 32], [120, 72, 48], [40, 32, 28], [70, 48, 64], [36, 44, 62]];
const SHIRT = [[47, 84, 150], [150, 62, 58], [46, 110, 86], [120, 86, 48], [92, 72, 140], [40, 40, 44], [176, 96, 64], [36, 96, 120]];
const WALL = [[232, 224, 210], [214, 226, 216], [226, 218, 206], [210, 222, 230], [236, 214, 206], [220, 214, 228]];

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), 8 + data.length);
  return out;
}

function png(width, height, palette, indices) {
  const raw = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y += 1) raw.set(indices.subarray(y * width, (y + 1) * width), y * (width + 1) + 1);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 3;
  const plte = Buffer.alloc(palette.length * 3);
  palette.forEach((rgb, index) => { plte[index * 3] = rgb[0]; plte[index * 3 + 1] = rgb[1]; plte[index * 3 + 2] = rgb[2]; });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("PLTE", plte),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const inCircle = (x, y, cx, cy, r) => (x - cx) * (x - cx) + (y - cy) * (y - cy) <= r * r;

/** Stable face for roster index. Same index always returns the same data URI. */
export function portrait(index) {
  const skin = SKIN[index % SKIN.length];
  const hair = HAIR[index % HAIR.length];
  const shirt = SHIRT[index % SHIRT.length];
  const wall = WALL[index % WALL.length];
  const shade = (rgb, amount) => rgb.map(channel => Math.max(0, Math.min(255, channel + amount)));
  const palette = [wall, skin, shade(skin, -28), hair, shade(hair, -24), [248, 248, 246], [32, 26, 24], [176, 84, 86], shirt, shade(shirt, -30), shade(skin, 18)];
  const size = 32;
  const pixels = new Uint8Array(size * size);
  const style = index % 5;
  const at = (x, y) => pixels[y * size + x];
  const set = (x, y, color) => { if (x >= 0 && y >= 0 && x < size && y < size) pixels[y * size + x] = color; };
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (y >= 22 && inCircle(x, y, 16, 18, 14)) set(x, y, (x + y) % 9 === 0 ? 9 : 8);
      if (inCircle(x, y, 16, 15, 9)) set(x, y, 1);
    }
  }
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const head = inCircle(x, y, 16, 15, 9);
      if (!head) continue;
      const fringe = y < 12 + (style === 4 ? 2 : 0);
      const side = style === 2 && y < 24 && (x < 10 || x > 22);
      const part = style === 1 && x > 18 && y < 13;
      const bun = style === 3 && inCircle(x, y, 16, 6, 4);
      if (fringe || side || part || bun) set(x, y, y < 8 ? 4 : 3);
    }
  }
  const eye = style === 0 ? 12 : 11;
  for (const cx of [12, 20]) {
    set(cx, eye, 6); set(cx + 1, eye, 6); set(cx, eye + 1, 6); set(cx + 1, eye + 1, 6);
    if (index % 3 !== 2) set(cx, eye - 1, 5);
  }
  if (index % 11 === 0) {
    for (let x = 10; x <= 23; x += 1) { set(x, eye - 2, 6); set(x, eye + 2, 6); }
    set(16, eye, 6); set(16, eye + 1, 6);
  }
  set(16, 16, 2);
  const mouth = 18 + (index % 2);
  for (let x = 14; x <= 18; x += 1) set(x, mouth, 7);
  if (index % 2 === 0) { set(13, mouth - 1, 7); set(19, mouth - 1, 7); }
  if (index % 4 === 0) { set(11, 15, 10); set(22, 15, 10); }
  // Touch one unused pixel so two indexes cannot collapse to the same shirt-and-hair pair.
  set(1 + (index % 6), 30, index % 2 === 0 ? 9 : 4);
  if (at(16, 15) === 0) set(16, 15, 1);
  const uri = `data:image/png;base64,${png(size, size, palette, pixels).toString("base64")}`;
  return uri;
}
