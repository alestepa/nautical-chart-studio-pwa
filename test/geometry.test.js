import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bearingBetween,
  distanceToSegment,
  endpointForBearing,
  formatBearing,
  formatDistance,
  formatNauticalCoordinate,
  geoPointToImage,
  imagePointToGeo,
  normalizeBearing,
  parseNauticalCoordinate,
  pixelsPerNauticalMileForBounds,
  rhumbBearing,
  rhumbDistanceNauticalMiles,
  snapEndpointToBearing,
  translateRoute
} from '../app/geometry.js';

test('normaliza rumbos al intervalo de 0 a 359 grados', () => {
  assert.equal(normalizeBearing(360), 0);
  assert.equal(normalizeBearing(-1), 359);
  assert.equal(normalizeBearing(725), 5);
});

test('calcula el rumbo desde el norte en sentido horario', () => {
  const origin = { x: 10, y: 10 };
  assert.equal(bearingBetween(origin, { x: 10, y: 0 }), 0);
  assert.equal(bearingBetween(origin, { x: 20, y: 10 }), 90);
  assert.equal(bearingBetween(origin, { x: 10, y: 20 }), 180);
  assert.equal(bearingBetween(origin, { x: 0, y: 10 }), 270);
});

test('crea extremos y ajusta rumbos conservando la distancia', () => {
  const endpoint = endpointForBearing({ x: 0, y: 0 }, 10, 90);
  assert.ok(Math.abs(endpoint.x - 10) < 1e-10);
  assert.ok(Math.abs(endpoint.y) < 1e-10);

  const snapped = snapEndpointToBearing({ x: 0, y: 0 }, { x: 9, y: -1 }, 45);
  assert.equal(Math.round(bearingBetween({ x: 0, y: 0 }, snapped)), 90);
  assert.ok(Math.abs(Math.hypot(snapped.x, snapped.y) - Math.hypot(9, 1)) < 1e-10);
});

test('calcula la distancia mínima a un segmento', () => {
  assert.equal(distanceToSegment({ x: 5, y: 4 }, { x: 0, y: 0 }, { x: 10, y: 0 }), 4);
  assert.equal(distanceToSegment({ x: -3, y: 4 }, { x: 0, y: 0 }, { x: 10, y: 0 }), 5);
});

test('formatea rumbos y distancias calibradas', () => {
  assert.equal(formatBearing(5), '005°');
  assert.equal(formatBearing(-1), '359°');
  assert.equal(formatDistance(250, 100), '2.50 NM');
  assert.match(formatDistance(250, 0), /250 px/);
});

test('traslada rutas y etiquetas sin modificar su geometría ni contenido', () => {
  const ruler = { type: 'ruler', start: { x: 10, y: 20 }, end: { x: 30, y: 40 }, color: '#fff' };
  const movedRuler = translateRoute(ruler, 5, -2);
  assert.deepEqual(movedRuler.start, { x: 15, y: 18 });
  assert.deepEqual(movedRuler.end, { x: 35, y: 38 });
  assert.equal(bearingBetween(movedRuler.start, movedRuler.end), bearingBetween(ruler.start, ruler.end));

  const label = { type: 'label', position: { x: 3, y: 4 }, text: 'Faro' };
  const movedLabel = translateRoute(label, -1, 6);
  assert.deepEqual(movedLabel.position, { x: 2, y: 10 });
  assert.equal(movedLabel.text, 'Faro');
});

test('convierte píxeles IHM a coordenadas CRS:84', () => {
  const bounds = { west: -6.5, south: 36.7, east: -6.3, north: 36.9 };
  assert.deepEqual(imagePointToGeo({ x: 0, y: 0 }, 2000, 1000, bounds), { longitude: -6.5, latitude: 36.9 });
  const center = imagePointToGeo({ x: 1000, y: 500 }, 2000, 1000, bounds);
  assert.ok(Math.abs(center.longitude + 6.4) < 1e-10);
  assert.ok(Math.abs(center.latitude - 36.8) < 1e-10);
});

test('calcula rumbo y distancia loxodrómicos en millas náuticas', () => {
  const start = { latitude: 36, longitude: -6 };
  const north = { latitude: 37, longitude: -6 };
  assert.equal(Math.round(rhumbBearing(start, north)), 0);
  assert.ok(Math.abs(rhumbDistanceNauticalMiles(start, north) - 60.04) < 0.1);
  assert.equal(Math.round(rhumbBearing(start, { latitude: 36, longitude: -5 })), 90);
});

test('formatea coordenadas como grados y minutos náuticos', () => {
  assert.equal(formatNauticalCoordinate(36.75, 'latitude'), "36° 45.000′ N");
  assert.equal(formatNauticalCoordinate(-6.5, 'longitude'), "006° 30.000′ W");
});

test('calcula automáticamente píxeles por milla náutica desde un BBOX', () => {
  const bounds = { west: -6.5, south: 36, east: -6.5 + 1 / Math.cos(36.5 * Math.PI / 180), north: 37 };
  const scale = pixelsPerNauticalMileForBounds(6000, 6000, bounds);
  assert.ok(scale > 99 && scale < 101);
  assert.equal(pixelsPerNauticalMileForBounds(0, 6000, bounds), null);
});

test('interpreta coordenadas GPS decimales, DMM y DMS', () => {
  assert.equal(parseNauticalCoordinate('36.75', 'latitude'), 36.75);
  assert.equal(parseNauticalCoordinate("36° 45.000' N", 'latitude'), 36.75);
  assert.equal(parseNauticalCoordinate('006 30 00 W', 'longitude'), -6.5);
  assert.equal(parseNauticalCoordinate('190 E', 'longitude'), null);
  assert.equal(parseNauticalCoordinate('6 W', 'latitude'), null);
});

test('convierte coordenadas GPS a píxeles de la carta', () => {
  const bounds = { west: -6.5, south: 36.7, east: -6.3, north: 36.9 };
  const point = geoPointToImage({ longitude: -6.4, latitude: 36.8 }, 2000, 1000, bounds);
  assert.ok(Math.abs(point.x - 1000) < 1e-10);
  assert.ok(Math.abs(point.y - 500) < 1e-10);
  const roundTrip = imagePointToGeo(point, 2000, 1000, bounds);
  assert.ok(Math.abs(roundTrip.longitude + 6.4) < 1e-10);
  assert.ok(Math.abs(roundTrip.latitude - 36.8) < 1e-10);
});
