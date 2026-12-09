import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendTrail,
  fixFromGeolocation,
  fixFromServer,
  isFixStale,
  isInsideBounds,
  resolveHeading,
  shouldRestartWatch
} from '../app/vessel.js';

test('convierte una posición del navegador a nudos y rumbo normalizado', () => {
  const fix = fixFromGeolocation({ coords: { latitude: 36.7, longitude: -6.4, heading: 370, speed: 1, accuracy: 8 } }, 5);
  assert.equal(fix.cog, 10);
  assert.ok(Math.abs(fix.sog - 1.943844) < 1e-9);
  assert.equal(fix.accuracy, 8);
  assert.equal(fix.timestamp, 5);
});

test('acepta rumbo y velocidad ausentes y rechaza coordenadas inválidas', () => {
  const fix = fixFromGeolocation({ coords: { latitude: 36.7, longitude: -6.4, heading: null, speed: null, accuracy: 5 } });
  assert.equal(fix.cog, null);
  assert.equal(fix.sog, null);
  assert.equal(fixFromGeolocation({ coords: { latitude: 120, longitude: 0 } }), null);
  assert.equal(fixFromGeolocation(null), null);
  assert.equal(fixFromServer({ latitude: 'x', longitude: 1 }), null);
});

test('las posiciones del servidor usan la hora local de llegada', () => {
  const fix = fixFromServer({ latitude: 36.7, longitude: -6.4, cog: 90, sog: 6, timestamp: 1, source: 'sim' }, 42);
  assert.equal(fix.timestamp, 42);
  assert.equal(fix.source, 'sim');
});

test('conserva el último rumbo si la velocidad es demasiado baja', () => {
  assert.equal(resolveHeading(45, { cog: 200, sog: 0.1 }), 45);
  assert.equal(resolveHeading(45, { cog: 200, sog: 3 }), 200);
  assert.equal(resolveHeading(null, { cog: null, sog: 3 }), null);
  assert.equal(resolveHeading(45, { cog: 200, sog: null }), 200);
});

test('la estela omite puntos casi idénticos y limita su longitud', () => {
  let trail = appendTrail([], { latitude: 36.7, longitude: -6.4 });
  trail = appendTrail(trail, { latitude: 36.7, longitude: -6.4 });
  assert.equal(trail.length, 1);
  for (let index = 1; index <= 10; index += 1) {
    trail = appendTrail(trail, { latitude: 36.7 + index * 0.01, longitude: -6.4 }, { maxPoints: 5 });
  }
  assert.equal(trail.length, 5);
});

test('detecta posición obsoleta y límites de carta', () => {
  assert.equal(isFixStale({ timestamp: 1000 }, 3000), false);
  assert.equal(isFixStale({ timestamp: 1000 }, 7000), true);
  assert.equal(isFixStale(null), true);
  const bounds = { west: -6.55, east: -6.32, south: 36.65, north: 36.88 };
  assert.equal(isInsideBounds({ latitude: 36.7, longitude: -6.4 }, bounds), true);
  assert.equal(isInsideBounds({ latitude: 37, longitude: -6.4 }, bounds), false);
  assert.equal(isInsideBounds({ latitude: 36.7, longitude: -6.4 }, null), false);
});

test('marca un hueco en la estela cuando faltan lecturas durante un tiempo', () => {
  let trail = appendTrail([], { latitude: 36.7, longitude: -6.4, timestamp: 1000 });
  assert.equal(trail[0].gapBefore, false);
  trail = appendTrail(trail, { latitude: 36.71, longitude: -6.4, timestamp: 2000 }, { previousFixAt: 1000 });
  assert.equal(trail[1].gapBefore, false);
  trail = appendTrail(trail, { latitude: 36.8, longitude: -6.4, timestamp: 62_000 }, { previousFixAt: 2000 });
  assert.equal(trail[2].gapBefore, true);
});

test('un barco parado no genera huecos mientras sigan llegando lecturas', () => {
  let trail = appendTrail([], { latitude: 36.7, longitude: -6.4, timestamp: 0 });
  for (let second = 1; second <= 120; second += 1) {
    trail = appendTrail(trail, { latitude: 36.7, longitude: -6.4, timestamp: second * 1000 }, { previousFixAt: (second - 1) * 1000 });
  }
  assert.equal(trail.length, 1);
});

test('un hueco se conserva aunque el barco no se haya movido', () => {
  let trail = appendTrail([], { latitude: 36.7, longitude: -6.4, timestamp: 0 });
  trail = appendTrail(trail, { latitude: 36.7, longitude: -6.4, timestamp: 90_000 }, { previousFixAt: 0 });
  assert.equal(trail.length, 2);
  assert.equal(trail[1].gapBefore, true);
});

test('decide cuándo reiniciar el seguimiento al volver a primer plano', () => {
  assert.equal(shouldRestartWatch(null, 10_000), true);
  assert.equal(shouldRestartWatch({ timestamp: 5000 }, 10_000), false);
  assert.equal(shouldRestartWatch({ timestamp: 1000 }, 10_000), true);
});
