// Genera los iconos PNG de la PWA sin dependencias: fondo azul marino y rosa de los vientos simplificada.
// Uso: node scripts/make-icons.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buffer) => {
  let c = 0xffffffff;
  for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
};

function icon(size) {
  const background = [7, 27, 38];
  const ring = [92, 200, 255];
  const north = [255, 209, 102];
  const south = [230, 240, 245];
  const raw = Buffer.alloc((size * 3 + 1) * size);
  const c = size / 2;
  const insideTriangle = (px, py, a, b, d) => {
    const sign = (p1, p2, p3) => (p1[0] - p3[0]) * (p2[1] - p3[1]) - (p2[0] - p3[0]) * (p1[1] - p3[1]);
    const p = [px, py];
    const d1 = sign(p, a, b), d2 = sign(p, b, d), d3 = sign(p, d, a);
    return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
  };
  // Aguja dentro de la zona segura (80 %) para que el icono "maskable" no se recorte.
  const r = size * 0.3;
  const w = size * 0.09;
  for (let y = 0; y < size; y += 1) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x += 1) {
      const dx = x + 0.5 - c, dy = y + 0.5 - c;
      const dist = Math.hypot(dx, dy);
      let color = background;
      if (Math.abs(dist - size * 0.34) < size * 0.018) color = ring;
      if (insideTriangle(x + 0.5, y + 0.5, [c, c - r], [c - w, c], [c + w, c])) color = north;
      if (insideTriangle(x + 0.5, y + 0.5, [c, c + r], [c - w, c], [c + w, c])) color = south;
      raw.set(color, y * (size * 3 + 1) + 1 + x * 3);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // profundidad de bits
  header[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

const directory = new URL('../app/icons/', import.meta.url);
mkdirSync(directory, { recursive: true });
for (const [name, size] of [['icon-192.png', 192], ['icon-512.png', 512], ['apple-touch-icon.png', 180]]) {
  writeFileSync(new URL(name, directory), icon(size));
  console.log(`app/icons/${name} (${size}×${size})`);
}
