// Petición GetMap directa al WMS oficial del IHM (CRS:84). Se usa cuando el servidor intermedio falla.
// El servicio responde con Access-Control-Allow-Origin: *, así que el navegador puede llamarlo sin proxy.

export const ihmWmsLayers = new Map([
  ['p4', { endpoint: 'https://ideihm.covam.es/wms/cartaENCp4', layer: 'ENC_ES4' }],
  ['p5', { endpoint: 'https://ideihm.covam.es/wms/cartaENCp5', layer: 'ENC_ES5' }]
]);

export function buildDirectWmsUrl(layerKey, bounds, width, height) {
  const definition = ihmWmsLayers.get(layerKey);
  if (!definition) throw new Error('Capa IHM no válida');
  const { west, south, east, north } = bounds ?? {};
  if (![west, south, east, north].every(Number.isFinite)) throw new Error('BBOX no válido');
  if (west < -180 || east > 180 || south < -90 || north > 90 || west >= east || south >= north) throw new Error('Extensión geográfica no válida');
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 256 || height < 256 || width > 8192 || height > 8192) {
    throw new Error('La resolución debe estar entre 256 y 8192 píxeles');
  }
  const query = new URLSearchParams({
    language: 'spa',
    SERVICE: 'WMS',
    VERSION: '1.3.0',
    REQUEST: 'GetMap',
    LAYERS: definition.layer,
    STYLES: '',
    CRS: 'CRS:84',
    BBOX: [west, south, east, north].join(','),
    WIDTH: String(width),
    HEIGHT: String(height),
    FORMAT: 'image/png',
    TRANSPARENT: 'TRUE'
  });
  return `${definition.endpoint}?${query}`;
}
