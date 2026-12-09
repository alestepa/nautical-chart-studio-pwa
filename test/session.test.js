import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SESSION_AUTO_RESTORE_MS,
  SESSION_MAX_AGE_MS,
  buildSession,
  parseProjectSource,
  parseSession
} from '../app/session.js';

const bounds = { west: -6.55, south: 36.65, east: -6.32, north: 36.88 };
const base = {
  bounds,
  layerMode: 'combined',
  maximumDimension: 4096,
  annotations: [{ type: 'waypoint', position: { x: 10, y: 20 }, name: 'WP 01', color: '#ff5b3d' }],
  color: '#21d4bd',
  width: 4,
  vesselMode: 'device',
  follow: true,
  keepAwake: true
};

test('guarda y recupera una sesión completa', () => {
  const now = 1_000_000;
  const text = JSON.stringify(buildSession(base, now));
  const session = parseSession(text, now + 60_000);
  assert.deepEqual(session.source, { bounds, layerMode: 'combined', maximumDimension: 4096 });
  assert.equal(session.annotations.length, 1);
  assert.deepEqual(session.drawing, { color: '#21d4bd', width: 4 });
  assert.deepEqual(session.vessel, { mode: 'device', follow: true, keepAwake: true });
  assert.equal(session.ageMs, 60_000);
});

test('normaliza el modo de posición y conserva el valor por defecto de pantalla encendida', () => {
  const session = parseSession(JSON.stringify(buildSession({ ...base, vesselMode: 'server', follow: undefined, keepAwake: undefined })));
  assert.equal(session.vessel.mode, 'off');
  assert.equal(session.vessel.follow, false);
  assert.equal(session.vessel.keepAwake, true);
});

test('rechaza sesiones ausentes, dañadas, antiguas o de otro formato', () => {
  assert.throws(() => parseSession(null), /No hay sesión/);
  assert.throws(() => parseSession(''), /No hay sesión/);
  assert.throws(() => parseSession('{no es json'), /dañada/);
  assert.throws(() => parseSession(JSON.stringify({ format: 'otro', version: 1 })), /no compatible/);
  const now = 5_000_000_000;
  const old = JSON.stringify(buildSession(base, now - SESSION_MAX_AGE_MS - 1));
  assert.throws(() => parseSession(old, now), /antigua/);
  const sinFecha = JSON.parse(JSON.stringify(buildSession(base)));
  delete sinFecha.savedAt;
  assert.throws(() => parseSession(JSON.stringify(sinFecha)), /fecha/);
});

test('valida el origen de la carta', () => {
  assert.throws(() => parseProjectSource({ kind: 'local' }), /no compatible/);
  assert.throws(() => parseProjectSource({ kind: 'ihm', bounds: { ...bounds, west: -6.3 }, layerMode: 'p5', maximumDimension: 2048 }), /extensión/);
  assert.throws(() => parseProjectSource({ kind: 'ihm', bounds: { ...bounds, north: 95 }, layerMode: 'p5', maximumDimension: 2048 }), /extensión/);
  assert.throws(() => parseProjectSource({ kind: 'ihm', bounds, layerMode: 'p9', maximumDimension: 2048 }), /capas/);
  assert.throws(() => parseProjectSource({ kind: 'ihm', bounds, layerMode: 'p5', maximumDimension: 100 }), /resolución/);
  assert.throws(() => parseProjectSource({ kind: 'ihm', bounds, layerMode: 'p5', maximumDimension: 9000 }), /resolución/);
  assert.deepEqual(parseProjectSource({ kind: 'ihm', bounds, layerMode: 'p4', maximumDimension: 2048, extra: 'x' }),
    { bounds, layerMode: 'p4', maximumDimension: 2048 });
});

test('la restauración automática solo cubre sesiones recientes', () => {
  assert.ok(SESSION_AUTO_RESTORE_MS < SESSION_MAX_AGE_MS);
});
