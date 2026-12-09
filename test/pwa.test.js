// Comprueba que el service worker precarga todos los módulos que importa la app
// (si falta uno, la app instalada no arrancaría sin conexión).
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { chartCacheKey } from '../app/charts.js';

const app = new URL('../app/', import.meta.url);
const sw = readFileSync(new URL('sw.js', app), 'utf8');
const shell = [...sw.matchAll(/'\.\/([^']*)'/g)].map((match) => match[1]).filter(Boolean);

test('el service worker precarga todos los módulos JS y archivos existentes', () => {
  for (const file of readdirSync(app).filter((name) => name.endsWith('.js') && name !== 'sw.js')) {
    assert.ok(shell.includes(file), `${file} falta en sw.js`);
  }
  for (const file of shell) assert.ok(existsSync(new URL(file, app)), `${file} no existe`);
});

test('las rutas son relativas para funcionar en un subdirectorio de GitHub Pages', () => {
  const html = readFileSync(new URL('index.html', app), 'utf8');
  assert.doesNotMatch(html, /(src|href)="\/(?!\/)/);
  const manifest = JSON.parse(readFileSync(new URL('manifest.webmanifest', app), 'utf8'));
  assert.equal(manifest.start_url, './');
  for (const icon of manifest.icons) assert.ok(existsSync(new URL(icon.src, app)), icon.src);
});

test('la app no depende de rutas del servidor Node', () => {
  const source = readFileSync(new URL('app.js', app), 'utf8');
  assert.doesNotMatch(source, /\/api\//);
});

test('la clave de caché de cartas es determinista y distingue capa, tamaño y extensión', () => {
  const base = { layer: 'p5', width: 4096, height: 3000, bounds: { west: -6.55, south: 36.65, east: -6.32, north: 36.88 } };
  assert.equal(chartCacheKey(base), 'p5_4096x3000_m6p55000_36p65000_m6p32000_36p88000.png');
  assert.notEqual(chartCacheKey(base), chartCacheKey({ ...base, layer: 'p4' }));
  assert.notEqual(chartCacheKey(base), chartCacheKey({ ...base, width: 2048 }));
});
