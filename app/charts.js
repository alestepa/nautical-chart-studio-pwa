// Almacén de cartas del IHM en el dispositivo (Cache Storage), para reabrirlas sin conexión.
// Cada capa descargada se guarda con una clave determinista según capa, extensión y resolución.

export const CHART_CACHE = 'ncs-charts-v1';
const KEY_ORIGIN = 'https://charts.ncs.invalid/';

export function chartCacheKey({ layer, bounds, width, height }) {
  const format = (value) => value.toFixed(5).replace('-', 'm').replace('.', 'p');
  return `${layer}_${width}x${height}_${format(bounds.west)}_${format(bounds.south)}_${format(bounds.east)}_${format(bounds.north)}.png`;
}

export function chartStorageAvailable() {
  return typeof caches !== 'undefined' && window.isSecureContext;
}

async function openStore() {
  return chartStorageAvailable() ? caches.open(CHART_CACHE) : null;
}

export async function readCachedChart(key) {
  const store = await openStore().catch(() => null);
  const response = await store?.match(KEY_ORIGIN + key).catch(() => null);
  return response ? response.blob() : null;
}

export async function writeCachedChart(key, blob) {
  const store = await openStore().catch(() => null);
  if (!store) return false;
  const headers = { 'content-type': blob.type || 'image/png', 'x-ncs-bytes': String(blob.size), 'x-ncs-saved': new Date().toISOString() };
  await store.put(KEY_ORIGIN + key, new Response(blob, { headers }));
  return true;
}

export async function listCachedCharts() {
  const store = await openStore().catch(() => null);
  if (!store) return [];
  const requests = await store.keys();
  const items = [];
  for (const request of requests) {
    const response = await store.match(request);
    items.push({
      key: request.url.slice(KEY_ORIGIN.length),
      bytes: Number(response?.headers.get('x-ncs-bytes')) || 0,
      saved: response?.headers.get('x-ncs-saved') ?? null
    });
  }
  return items;
}

export async function clearCachedCharts() {
  if (typeof caches !== 'undefined') await caches.delete(CHART_CACHE);
}

// Pide al navegador que no borre el almacenamiento por inactividad (Safari lo concede a la app instalada).
export async function requestPersistentStorage() {
  try {
    if (navigator.storage?.persisted && await navigator.storage.persisted()) return true;
    return navigator.storage?.persist ? await navigator.storage.persist() : false;
  } catch {
    return false;
  }
}
