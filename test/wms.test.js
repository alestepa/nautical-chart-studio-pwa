import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDirectWmsUrl } from '../app/wms.js';

const bounds = { west: -6.55, south: 36.65, east: -6.32, north: 36.88 };

test('construye la petición GetMap en CRS:84 contra los servicios oficiales', () => {
  const url = new URL(buildDirectWmsUrl('p5', bounds, 2048, 2000));
  assert.equal(url.origin + url.pathname, 'https://ideihm.covam.es/wms/cartaENCp5');
  assert.equal(url.searchParams.get('LAYERS'), 'ENC_ES5');
  assert.equal(url.searchParams.get('CRS'), 'CRS:84');
  assert.equal(url.searchParams.get('BBOX'), '-6.55,36.65,-6.32,36.88');
  assert.equal(url.searchParams.get('WIDTH'), '2048');
  assert.equal(url.searchParams.get('HEIGHT'), '2000');
  assert.equal(new URL(buildDirectWmsUrl('p4', bounds, 512, 512)).searchParams.get('LAYERS'), 'ENC_ES4');
});

test('solo admite las capas oficiales y parámetros válidos', () => {
  assert.throws(() => buildDirectWmsUrl('otra', bounds, 512, 512), /Capa/);
  assert.throws(() => buildDirectWmsUrl('p5', { ...bounds, west: -6.3 }, 512, 512), /Extensión/);
  assert.throws(() => buildDirectWmsUrl('p5', { ...bounds, north: 91 }, 512, 512), /Extensión/);
  assert.throws(() => buildDirectWmsUrl('p5', { ...bounds, east: Number.NaN }, 512, 512), /BBOX/);
  assert.throws(() => buildDirectWmsUrl('p5', null, 512, 512), /BBOX/);
  assert.throws(() => buildDirectWmsUrl('p5', bounds, 100, 512), /resolución/);
  assert.throws(() => buildDirectWmsUrl('p5', bounds, 512, 9000), /resolución/);
  assert.throws(() => buildDirectWmsUrl('p5', bounds, 512.5, 512), /resolución/);
});
