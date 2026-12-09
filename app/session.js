// Sesión guardada en el dispositivo: permite recuperar la carta y las herramientas si el navegador
// descarta la pestaña (por ejemplo, tras bloquear el iPhone) o se recarga la página.

export const SESSION_KEY = 'ncs.session.v1';
export const SESSION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
export const SESSION_AUTO_RESTORE_MS = 12 * 60 * 60 * 1000;
const LAYER_MODES = ['p4', 'p5', 'combined'];

/** Valida el origen de una carta IHM (compartido por los proyectos y por la sesión). */
export function parseProjectSource(source) {
  if (source?.kind !== 'ihm') throw new Error('Formato de proyecto no compatible');
  const bounds = source.bounds;
  if (!bounds || ![bounds.west, bounds.south, bounds.east, bounds.north].every(Number.isFinite)
    || bounds.west >= bounds.east || bounds.south >= bounds.north
    || bounds.west < -180 || bounds.east > 180 || bounds.south < -90 || bounds.north > 90) {
    throw new Error('La extensión geográfica del proyecto no es válida');
  }
  if (!LAYER_MODES.includes(source.layerMode)) throw new Error('Las capas del proyecto no son válidas');
  const maximumDimension = Number(source.maximumDimension);
  if (!Number.isInteger(maximumDimension) || maximumDimension < 256 || maximumDimension > 8192) {
    throw new Error('La resolución del proyecto no es válida');
  }
  return {
    bounds: { west: bounds.west, south: bounds.south, east: bounds.east, north: bounds.north },
    layerMode: source.layerMode,
    maximumDimension
  };
}

export function buildSession({ bounds, layerMode, maximumDimension, annotations, color, width, vesselMode, follow, keepAwake }, now = Date.now()) {
  return {
    format: 'nautical-chart-studio-session',
    version: 1,
    savedAt: now,
    source: { kind: 'ihm', bounds: { ...bounds }, layerMode, maximumDimension },
    drawing: { color, width },
    annotations,
    vessel: { mode: vesselMode === 'device' ? 'device' : 'off', follow: Boolean(follow), keepAwake: keepAwake !== false }
  };
}

/** Devuelve la sesión validada y su antigüedad, o lanza si el texto no es una sesión utilizable. */
export function parseSession(text, now = Date.now()) {
  if (typeof text !== 'string' || text === '') throw new Error('No hay sesión guardada');
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('La sesión guardada está dañada');
  }
  if (data?.format !== 'nautical-chart-studio-session' || data.version !== 1) throw new Error('Formato de sesión no compatible');
  if (!Number.isFinite(data.savedAt)) throw new Error('La sesión guardada no tiene fecha');
  const ageMs = now - data.savedAt;
  if (ageMs > SESSION_MAX_AGE_MS) throw new Error('La sesión guardada es demasiado antigua');
  return {
    source: parseProjectSource(data.source),
    drawing: data.drawing ?? null,
    annotations: Array.isArray(data.annotations) ? data.annotations : [],
    vessel: {
      mode: data.vessel?.mode === 'device' ? 'device' : 'off',
      follow: Boolean(data.vessel?.follow),
      keepAwake: data.vessel?.keepAwake !== false
    },
    savedAt: data.savedAt,
    ageMs: Math.max(0, ageMs)
  };
}
