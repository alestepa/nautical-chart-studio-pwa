import { normalizeBearing, rhumbDistanceNauticalMiles } from './geometry.js';

export const KNOTS_PER_METRE_PER_SECOND = 1.943844;
export const MIN_RELIABLE_SPEED_KNOTS = 0.5;
export const STALE_AFTER_MS = 5000;
export const GAP_AFTER_MS = 15000;
export const RESTART_WATCH_AFTER_MS = 8000;

function isValidPosition(latitude, longitude) {
  return Number.isFinite(latitude) && Number.isFinite(longitude)
    && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180;
}

/** Convierte un GeolocationPosition del navegador en una posición de la aplicación. */
export function fixFromGeolocation(position, now = Date.now()) {
  const coords = position?.coords;
  if (!coords || !isValidPosition(coords.latitude, coords.longitude)) return null;
  return {
    latitude: coords.latitude,
    longitude: coords.longitude,
    cog: Number.isFinite(coords.heading) ? normalizeBearing(coords.heading) : null,
    sog: Number.isFinite(coords.speed) ? Math.max(0, coords.speed * KNOTS_PER_METRE_PER_SECOND) : null,
    accuracy: Number.isFinite(coords.accuracy) ? coords.accuracy : null,
    timestamp: now,
    source: 'device'
  };
}

/** Valida un mensaje recibido del servidor. La hora local de llegada evita depender de relojes distintos. */
export function fixFromServer(data, now = Date.now()) {
  if (!data || !isValidPosition(data.latitude, data.longitude)) return null;
  return {
    latitude: data.latitude,
    longitude: data.longitude,
    cog: Number.isFinite(data.cog) ? normalizeBearing(data.cog) : null,
    sog: Number.isFinite(data.sog) ? Math.max(0, data.sog) : null,
    accuracy: null,
    timestamp: now,
    source: typeof data.source === 'string' ? data.source : 'server'
  };
}

/** El rumbo de un barco casi parado no es fiable: se conserva el último conocido. */
export function resolveHeading(previousHeading, fix) {
  if (fix.cog !== null && (fix.sog === null || fix.sog >= MIN_RELIABLE_SPEED_KNOTS)) return fix.cog;
  return previousHeading ?? null;
}

/**
 * Añade un punto a la estela. `previousFixAt` es la hora de la lectura anterior: si pasó más de `maxGapMs`
 * (pantalla bloqueada, sin señal…), el punto se marca con `gapBefore` para no dibujar una recta entre ambos.
 */
export function appendTrail(trail, fix, { maxPoints = 500, minDistanceNm = 0.005, previousFixAt = null, maxGapMs = GAP_AFTER_MS } = {}) {
  const gapBefore = previousFixAt !== null && fix.timestamp - previousFixAt > maxGapMs;
  const point = { latitude: fix.latitude, longitude: fix.longitude, gapBefore };
  const last = trail[trail.length - 1];
  if (last && !gapBefore && rhumbDistanceNauticalMiles(last, point) < minDistanceNm) return trail;
  const next = [...trail, point];
  return next.length > maxPoints ? next.slice(next.length - maxPoints) : next;
}

/** Tras volver a primer plano: ¿hay que reiniciar el seguimiento porque no llegan lecturas? */
export function shouldRestartWatch(fix, now = Date.now(), thresholdMs = RESTART_WATCH_AFTER_MS) {
  return !fix || now - fix.timestamp > thresholdMs;
}

export function isFixStale(fix, now = Date.now(), maxAgeMs = STALE_AFTER_MS) {
  return !fix || now - fix.timestamp > maxAgeMs;
}

export function isInsideBounds(position, bounds) {
  return Boolean(bounds)
    && position.longitude >= bounds.west && position.longitude <= bounds.east
    && position.latitude >= bounds.south && position.latitude <= bounds.north;
}
