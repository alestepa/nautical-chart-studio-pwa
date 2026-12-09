export function normalizeBearing(degrees) {
  if (!Number.isFinite(degrees)) return 0;
  return ((degrees % 360) + 360) % 360;
}

export function bearingBetween(start, end) {
  const deltaX = end.x - start.x;
  const deltaY = end.y - start.y;
  if (deltaX === 0 && deltaY === 0) return 0;
  return normalizeBearing((Math.atan2(deltaX, -deltaY) * 180) / Math.PI);
}

export function distanceBetween(start, end) {
  return Math.hypot(end.x - start.x, end.y - start.y);
}

export function endpointForBearing(start, length, bearing) {
  const radians = (normalizeBearing(bearing) * Math.PI) / 180;
  return {
    x: start.x + Math.sin(radians) * length,
    y: start.y - Math.cos(radians) * length
  };
}

export function snapEndpointToBearing(start, end, increment = 5) {
  const length = distanceBetween(start, end);
  if (!length || !Number.isFinite(increment) || increment <= 0) return { ...end };
  const snappedBearing = Math.round(bearingBetween(start, end) / increment) * increment;
  return endpointForBearing(start, length, snappedBearing);
}

export function distanceToSegment(point, start, end) {
  const lengthSquared = (end.x - start.x) ** 2 + (end.y - start.y) ** 2;
  if (lengthSquared === 0) return distanceBetween(point, start);
  const projection = Math.max(
    0,
    Math.min(
      1,
      ((point.x - start.x) * (end.x - start.x) +
        (point.y - start.y) * (end.y - start.y)) /
        lengthSquared
    )
  );
  return distanceBetween(point, {
    x: start.x + projection * (end.x - start.x),
    y: start.y + projection * (end.y - start.y)
  });
}

export function formatBearing(bearing) {
  return `${Math.round(normalizeBearing(bearing)).toString().padStart(3, '0')}°`;
}

export function formatDistance(pixels, pixelsPerNauticalMile) {
  if (Number.isFinite(pixelsPerNauticalMile) && pixelsPerNauticalMile > 0) {
    return `${(pixels / pixelsPerNauticalMile).toFixed(2)} NM`;
  }
  return `${Math.round(pixels).toLocaleString('es-ES')} px`;
}

export function translateRoute(annotation, deltaX, deltaY) {
  if (!annotation) return annotation;
  if (annotation.position) {
    return {
      ...annotation,
      position: { x: annotation.position.x + deltaX, y: annotation.position.y + deltaY }
    };
  }
  if (!annotation.start || !annotation.end) return annotation;
  return {
    ...annotation,
    start: { x: annotation.start.x + deltaX, y: annotation.start.y + deltaY },
    end: { x: annotation.end.x + deltaX, y: annotation.end.y + deltaY }
  };
}

export function imagePointToGeo(point, width, height, bounds) {
  if (!bounds || width <= 0 || height <= 0) return null;
  return {
    longitude: bounds.west + (point.x / width) * (bounds.east - bounds.west),
    latitude: bounds.north - (point.y / height) * (bounds.north - bounds.south)
  };
}

export function rhumbBearing(start, end) {
  const toRadians = (degrees) => (degrees * Math.PI) / 180;
  const latitude1 = toRadians(start.latitude);
  const latitude2 = toRadians(end.latitude);
  let longitudeDelta = toRadians(end.longitude - start.longitude);
  const mercatorDelta = Math.log(
    Math.tan(Math.PI / 4 + latitude2 / 2) / Math.tan(Math.PI / 4 + latitude1 / 2)
  );
  if (Math.abs(longitudeDelta) > Math.PI) longitudeDelta = longitudeDelta > 0 ? -(2 * Math.PI - longitudeDelta) : 2 * Math.PI + longitudeDelta;
  return normalizeBearing((Math.atan2(longitudeDelta, mercatorDelta) * 180) / Math.PI);
}

export function rhumbDistanceNauticalMiles(start, end) {
  const toRadians = (degrees) => (degrees * Math.PI) / 180;
  const latitude1 = toRadians(start.latitude);
  const latitude2 = toRadians(end.latitude);
  const latitudeDelta = latitude2 - latitude1;
  let longitudeDelta = Math.abs(toRadians(end.longitude - start.longitude));
  if (longitudeDelta > Math.PI) longitudeDelta = 2 * Math.PI - longitudeDelta;
  const mercatorDelta = Math.log(
    Math.tan(Math.PI / 4 + latitude2 / 2) / Math.tan(Math.PI / 4 + latitude1 / 2)
  );
  const q = Math.abs(mercatorDelta) > 1e-12 ? latitudeDelta / mercatorDelta : Math.cos(latitude1);
  return Math.hypot(latitudeDelta, q * longitudeDelta) * 3440.065;
}

export function formatNauticalCoordinate(value, axis) {
  const absolute = Math.abs(value);
  const degrees = Math.floor(absolute);
  const minutes = (absolute - degrees) * 60;
  const hemisphere = axis === 'latitude' ? (value >= 0 ? 'N' : 'S') : (value >= 0 ? 'E' : 'W');
  const degreeWidth = axis === 'latitude' ? 2 : 3;
  return `${String(degrees).padStart(degreeWidth, '0')}° ${minutes.toFixed(3).padStart(6, '0')}′ ${hemisphere}`;
}

export function pixelsPerNauticalMileForBounds(width, height, bounds) {
  if (!bounds || width <= 0 || height <= 0) return null;
  const meanLatitude = (bounds.north + bounds.south) / 2;
  const meanLongitude = (bounds.east + bounds.west) / 2;
  const horizontalNm = rhumbDistanceNauticalMiles(
    { latitude: meanLatitude, longitude: bounds.west },
    { latitude: meanLatitude, longitude: bounds.east }
  );
  const verticalNm = rhumbDistanceNauticalMiles(
    { latitude: bounds.south, longitude: meanLongitude },
    { latitude: bounds.north, longitude: meanLongitude }
  );
  if (horizontalNm <= 0 || verticalNm <= 0) return null;
  const horizontalScale = width / horizontalNm;
  const verticalScale = height / verticalNm;
  return (horizontalScale + verticalScale) / 2;
}

export function geoPointToImage(position, width, height, bounds) {
  if (!bounds || width <= 0 || height <= 0) return null;
  return {
    x: ((position.longitude - bounds.west) / (bounds.east - bounds.west)) * width,
    y: ((bounds.north - position.latitude) / (bounds.north - bounds.south)) * height
  };
}

export function parseNauticalCoordinate(input, axis) {
  if (typeof input !== 'string' && typeof input !== 'number') return null;
  const normalized = String(input).trim().toUpperCase().replaceAll(',', '.');
  const hemisphere = normalized.match(/[NSEW]/)?.[0] ?? null;
  if (hemisphere && axis === 'latitude' && !['N', 'S'].includes(hemisphere)) return null;
  if (hemisphere && axis === 'longitude' && !['E', 'W'].includes(hemisphere)) return null;
  const values = normalized.match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
  if (values.length < 1 || values.length > 3 || values.some((value) => !Number.isFinite(value))) return null;
  const degrees = Math.abs(values[0]);
  const minutes = values[1] ?? 0;
  const seconds = values[2] ?? 0;
  if (minutes >= 60 || seconds >= 60) return null;
  let value = degrees + minutes / 60 + seconds / 3600;
  const negative = hemisphere ? ['S', 'W'].includes(hemisphere) : values[0] < 0;
  if (negative) value *= -1;
  const limit = axis === 'latitude' ? 90 : 180;
  return Math.abs(value) <= limit ? value : null;
}
