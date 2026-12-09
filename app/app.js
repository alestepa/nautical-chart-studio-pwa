import {
  bearingBetween,
  distanceBetween,
  distanceToSegment,
  formatBearing,
  formatDistance,
  formatNauticalCoordinate,
  geoPointToImage,
  imagePointToGeo,
  parseNauticalCoordinate,
  pixelsPerNauticalMileForBounds,
  rhumbBearing,
  rhumbDistanceNauticalMiles,
  snapEndpointToBearing,
  translateRoute
} from './geometry.js';
import {
  appendTrail,
  fixFromGeolocation,
  isFixStale,
  isInsideBounds,
  resolveHeading,
  shouldRestartWatch
} from './vessel.js';
import { buildDirectWmsUrl } from './wms.js';
import {
  chartCacheKey,
  chartStorageAvailable,
  clearCachedCharts,
  listCachedCharts,
  readCachedChart,
  requestPersistentStorage,
  writeCachedChart
} from './charts.js';
import {
  SESSION_AUTO_RESTORE_MS,
  SESSION_KEY,
  buildSession,
  parseProjectSource,
  parseSession
} from './session.js';

const $ = (selector) => document.querySelector(selector);
const canvas = $('#chartCanvas');
const context = canvas.getContext('2d', { alpha: true });
const viewport = $('#viewport');
const fileInput = $('#fileInput');
const emptyState = $('#emptyState');
const dropOverlay = $('#dropOverlay');
const measurementPanel = $('#measurementPanel');

const elements = {
  openButtons: [$('#openButton'), $('#emptyOpenButton')],
  ihmButtons: [$('#ihmButton'), $('#emptyIhmButton')],
  ihmDialog: $('#ihmDialog'),
  ihmForm: $('#ihmForm'),
  closeIhmButton: $('#closeIhmButton'),
  cancelIhmButton: $('#cancelIhmButton'),
  sanlucarPresetButton: $('#sanlucarPresetButton'),
  ihmWest: $('#ihmWest'),
  ihmEast: $('#ihmEast'),
  ihmSouth: $('#ihmSouth'),
  ihmNorth: $('#ihmNorth'),
  ihmLayerMode: $('#ihmLayerMode'),
  ihmResolution: $('#ihmResolution'),
  ihmStatus: $('#ihmStatus'),
  loadIhmButton: $('#loadIhmButton'),
  exportButton: $('#exportButton'),
  downloadIhmButton: $('#downloadIhmButton'),
  cacheInfo: $('#cacheInfo'),
  clearCacheButton: $('#clearCacheButton'),
  projectFileInput: $('#projectFileInput'),
  saveProjectButton: $('#saveProjectButton'),
  openProjectButton: $('#openProjectButton'),
  undoButton: $('#undoButton'),
  redoButton: $('#redoButton'),
  deleteButton: $('#deleteButton'),
  clearButton: $('#clearButton'),
  labelEditor: $('#labelEditor'),
  labelTextInput: $('#labelTextInput'),
  labelSizeInput: $('#labelSizeInput'),
  cancelLabelButton: $('#cancelLabelButton'),
  zoomOutButton: $('#zoomOutButton'),
  zoomInButton: $('#zoomInButton'),
  fitButton: $('#fitButton'),
  zoomValue: $('#zoomValue'),
  chartMetadata: $('#chartMetadata'),
  bearingValue: $('#bearingValue'),
  distanceValue: $('#distanceValue'),
  deltaValue: $('#deltaValue'),
  colorInput: $('#colorInput'),
  widthInput: $('#widthInput'),
  widthValue: $('#widthValue'),
  scaleInput: $('#scaleInput'),
  scaleHelp: $('#scaleHelp'),
  gpsPointForm: $('#gpsPointForm'),
  gpsLatitude: $('#gpsLatitude'),
  gpsLongitude: $('#gpsLongitude'),
  gpsPointName: $('#gpsPointName'),
  addGpsPointButton: $('#addGpsPointButton'),
  copyGpsPointButton: $('#copyGpsPointButton'),
  gpsPointHelp: $('#gpsPointHelp'),
  vesselSource: $('#vesselSource'),
  vesselLatitude: $('#vesselLatitude'),
  vesselLongitude: $('#vesselLongitude'),
  vesselCourse: $('#vesselCourse'),
  vesselSpeed: $('#vesselSpeed'),
  vesselFollow: $('#vesselFollow'),
  vesselCenterButton: $('#vesselCenterButton'),
  vesselClearTrailButton: $('#vesselClearTrailButton'),
  vesselStatus: $('#vesselStatus'),
  vesselHud: $('#vesselHud'),
  vesselHudPosition: $('#vesselHudPosition'),
  vesselHudMotion: $('#vesselHudMotion'),
  inspectorToggle: $('#inspectorToggle'),
  keepAwake: $('#keepAwake'),
  keepAwakeLabel: $('#keepAwakeLabel'),
  restoreSessionButton: $('#restoreSessionButton'),
  snapBearing: $('#snapBearing'),
  statusText: $('#statusText'),
  cursorPosition: $('#cursorPosition'),
  toast: $('#toast')
};

const state = {
  image: null,
  imageName: '',
  imageBytes: 0,
  source: 'local',
  geoBounds: null,
  ihmLayerMode: null,
  tool: 'pan',
  temporaryPan: false,
  color: elements.colorInput.value,
  width: Number(elements.widthInput.value),
  annotations: [],
  undoStack: [],
  redoStack: [],
  selectedIndex: -1,
  pendingLabelPosition: null,
  preview: null,
  interaction: null,
  view: { scale: 1, offsetX: 0, offsetY: 0 },
  cssWidth: 1,
  cssHeight: 1,
  pixelRatio: 1,
  frameRequested: false,
  dragDepth: 0,
  pointers: new Map(),
  sessionTimer: null,
  wakeLock: null,
  restoring: false,
  gesture: null,
  pendingTap: null,
  vessel: {
    mode: 'off',
    fix: null,
    heading: null,
    trail: [],
    stale: false,
    watchId: null,
    stream: null
  }
};

function setGpsControlsEnabled(enabled) {
  elements.gpsLatitude.disabled = !enabled;
  elements.gpsLongitude.disabled = !enabled;
  elements.gpsPointName.disabled = !enabled;
  elements.addGpsPointButton.disabled = !enabled;
  elements.copyGpsPointButton.disabled = !enabled;
  elements.gpsPointHelp.textContent = enabled
    ? 'Acepta decimal, grados/minutos o grados/minutos/segundos.'
    : 'Disponible en cartas descargadas desde el IHM.';
}

function updateGpsFieldsFromWaypoint(annotation) {
  const geographic = annotation?.position ? imageToGeo(annotation.position) : null;
  if (!geographic) return;
  elements.gpsLatitude.value = formatNauticalCoordinate(geographic.latitude, 'latitude');
  elements.gpsLongitude.value = formatNauticalCoordinate(geographic.longitude, 'longitude');
  elements.gpsPointName.value = annotation.name ?? '';
  elements.gpsPointHelp.textContent = `${annotation.name}: ${formatGeoPosition(geographic)}`;
}

function requestRender() {
  if (state.frameRequested) return;
  state.frameRequested = true;
  requestAnimationFrame(() => {
    state.frameRequested = false;
    render();
  });
}

function resizeCanvas() {
  const rectangle = viewport.getBoundingClientRect();
  state.cssWidth = Math.max(1, rectangle.width);
  state.cssHeight = Math.max(1, rectangle.height);
  state.pixelRatio = Math.min(window.devicePixelRatio || 1, 2.5);
  const width = Math.round(state.cssWidth * state.pixelRatio);
  const height = Math.round(state.cssHeight * state.pixelRatio);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
    canvas.style.width = `${state.cssWidth}px`;
    canvas.style.height = `${state.cssHeight}px`;
  }
  requestRender();
}

function screenToImage(point) {
  return {
    x: (point.x - state.view.offsetX) / state.view.scale,
    y: (point.y - state.view.offsetY) / state.view.scale
  };
}

function imageToGeo(point) {
  if (!state.image || !state.geoBounds) return null;
  return imagePointToGeo(point, state.image.width, state.image.height, state.geoBounds);
}

function formatGeoPosition(position) {
  return `${formatNauticalCoordinate(position.latitude, 'latitude')} · ${formatNauticalCoordinate(position.longitude, 'longitude')}`;
}

function imageToScreen(point) {
  return {
    x: point.x * state.view.scale + state.view.offsetX,
    y: point.y * state.view.scale + state.view.offsetY
  };
}

function pointerPosition(event) {
  const rectangle = canvas.getBoundingClientRect();
  return { x: event.clientX - rectangle.left, y: event.clientY - rectangle.top };
}

function drawPath(annotation) {
  if (!annotation.points.length) return;
  context.beginPath();
  context.moveTo(annotation.points[0].x, annotation.points[0].y);
  for (let index = 1; index < annotation.points.length; index += 1) {
    const point = annotation.points[index];
    context.lineTo(point.x, point.y);
  }
  context.strokeStyle = annotation.color;
  context.lineWidth = annotation.width / state.view.scale;
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.stroke();
}

function drawRuler(annotation, labels) {
  context.beginPath();
  context.moveTo(annotation.start.x, annotation.start.y);
  context.lineTo(annotation.end.x, annotation.end.y);
  context.strokeStyle = annotation.color;
  context.lineWidth = annotation.width / state.view.scale;
  context.lineCap = 'round';
  context.setLineDash(annotation.preview ? [10 / state.view.scale, 7 / state.view.scale] : []);
  context.stroke();
  context.setLineDash([]);

  const radius = 4.5 / state.view.scale;
  context.fillStyle = annotation.color;
  for (const point of [annotation.start, annotation.end]) {
    context.beginPath();
    context.arc(point.x, point.y, radius, 0, Math.PI * 2);
    context.fill();
  }
  labels.push(annotation);
}

function drawProtractor(annotation, labels) {
  const radius = distanceBetween(annotation.start, annotation.end);
  if (radius <= 0) return;
  const scale = state.view.scale;
  context.save();

  context.beginPath();
  context.arc(annotation.start.x, annotation.start.y, radius, 0, Math.PI * 2);
  context.fillStyle = 'rgba(5, 35, 45, 0.18)';
  context.fill();
  context.strokeStyle = annotation.color;
  context.lineWidth = annotation.width / scale;
  context.setLineDash(annotation.preview ? [9 / scale, 6 / scale] : []);
  context.stroke();
  context.setLineDash([]);

  context.strokeStyle = annotation.color;
  context.fillStyle = annotation.color;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.font = `700 ${10 / scale}px Inter, system-ui, sans-serif`;

  for (let degrees = 0; degrees < 360; degrees += 5) {
    const radians = (degrees * Math.PI) / 180;
    const major = degrees % 30 === 0;
    const medium = degrees % 10 === 0;
    const tickLength = (major ? 15 : medium ? 10 : 6) / scale;
    const outerRadius = radius;
    const innerRadius = Math.max(0, radius - tickLength);
    context.beginPath();
    context.moveTo(
      annotation.start.x + Math.sin(radians) * innerRadius,
      annotation.start.y - Math.cos(radians) * innerRadius
    );
    context.lineTo(
      annotation.start.x + Math.sin(radians) * outerRadius,
      annotation.start.y - Math.cos(radians) * outerRadius
    );
    context.lineWidth = (major ? 1.8 : 0.8) / scale;
    context.stroke();

    if (major && radius * scale >= 90) {
      const labelRadius = Math.max(0, radius - 26 / scale);
      const label = degrees === 0 ? '0/360' : String(degrees);
      context.fillText(
        label,
        annotation.start.x + Math.sin(radians) * labelRadius,
        annotation.start.y - Math.cos(radians) * labelRadius
      );
    }
  }

  context.beginPath();
  context.moveTo(annotation.start.x, annotation.start.y);
  context.lineTo(annotation.end.x, annotation.end.y);
  context.lineWidth = Math.max(1.5, annotation.width) / scale;
  context.stroke();

  const centerSize = 6 / scale;
  context.beginPath();
  context.arc(annotation.start.x, annotation.start.y, centerSize, 0, Math.PI * 2);
  context.fill();
  context.beginPath();
  context.arc(annotation.end.x, annotation.end.y, 4.5 / scale, 0, Math.PI * 2);
  context.fill();
  context.restore();
  labels.push(annotation);
}

function drawRulerLabel(annotation) {
  const start = imageToScreen(annotation.start);
  const end = imageToScreen(annotation.end);
  const midpoint = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
  const startGeo = imageToGeo(annotation.start);
  const endGeo = imageToGeo(annotation.end);
  const pixels = distanceBetween(annotation.start, annotation.end);
  const bearing = startGeo && endGeo ? rhumbBearing(startGeo, endGeo) : bearingBetween(annotation.start, annotation.end);
  const distance = startGeo && endGeo
    ? `${rhumbDistanceNauticalMiles(startGeo, endGeo).toFixed(2)} NM`
    : formatDistance(pixels, getPixelsPerNauticalMile());
  const text = `${formatBearing(bearing)}  ·  ${distance}`;

  context.font = '600 12px Inter, system-ui, sans-serif';
  const textWidth = context.measureText(text).width;
  const x = Math.max(8, Math.min(state.cssWidth - textWidth - 24, midpoint.x - textWidth / 2 - 8));
  const y = Math.max(28, Math.min(state.cssHeight - 12, midpoint.y - 13));
  context.fillStyle = 'rgba(5, 24, 34, 0.92)';
  context.beginPath();
  context.roundRect(x, y - 18, textWidth + 16, 26, 6);
  context.fill();
  context.strokeStyle = annotation.color;
  context.lineWidth = 1;
  context.stroke();
  context.fillStyle = '#f5fbfc';
  context.fillText(text, x + 8, y);
}

function drawWaypoint(annotation) {
  const scale = state.view.scale;
  const radius = 7 / scale;
  context.save();
  context.strokeStyle = '#04131b';
  context.lineWidth = 4 / scale;
  context.fillStyle = annotation.color;
  context.beginPath();
  context.arc(annotation.position.x, annotation.position.y, radius, 0, Math.PI * 2);
  context.fill();
  context.stroke();
  context.strokeStyle = '#ffffff';
  context.lineWidth = 1.5 / scale;
  context.beginPath();
  context.moveTo(annotation.position.x - radius * 1.5, annotation.position.y);
  context.lineTo(annotation.position.x + radius * 1.5, annotation.position.y);
  context.moveTo(annotation.position.x, annotation.position.y - radius * 1.5);
  context.lineTo(annotation.position.x, annotation.position.y + radius * 1.5);
  context.stroke();
  context.font = `700 ${12 / scale}px Inter, system-ui, sans-serif`;
  context.textAlign = 'left';
  context.textBaseline = 'middle';
  context.lineWidth = 3 / scale;
  context.strokeStyle = 'rgba(4, 19, 27, 0.9)';
  context.strokeText(annotation.name, annotation.position.x + 12 / scale, annotation.position.y);
  context.fillStyle = annotation.color;
  context.fillText(annotation.name, annotation.position.x + 12 / scale, annotation.position.y);
  context.restore();
}

function drawLabelAnnotation(annotation) {
  const fontSize = annotation.size / state.view.scale;
  context.save();
  context.font = `700 ${fontSize}px Inter, system-ui, sans-serif`;
  context.textAlign = 'left';
  context.textBaseline = 'bottom';
  context.lineJoin = 'round';
  context.lineWidth = 3 / state.view.scale;
  context.strokeStyle = 'rgba(4, 19, 27, 0.9)';
  context.strokeText(annotation.text, annotation.position.x, annotation.position.y);
  context.fillStyle = annotation.color;
  context.fillText(annotation.text, annotation.position.x, annotation.position.y);
  context.restore();
}

function labelBounds(annotation) {
  const fontSize = annotation.size / state.view.scale;
  context.save();
  context.font = `700 ${fontSize}px Inter, system-ui, sans-serif`;
  const width = context.measureText(annotation.text).width;
  context.restore();
  return {
    x: annotation.position.x,
    y: annotation.position.y - fontSize,
    width,
    height: fontSize * 1.25
  };
}

function drawSelection(annotation) {
  if (!annotation) return;
  const scale = state.view.scale;
  context.save();
  context.strokeStyle = '#21d4bd';
  context.fillStyle = '#f4ffff';
  context.lineWidth = 2 / scale;
  context.setLineDash([7 / scale, 5 / scale]);

  if (annotation.type === 'protractor') {
    const radius = distanceBetween(annotation.start, annotation.end);
    context.beginPath();
    context.arc(annotation.start.x, annotation.start.y, radius + 5 / scale, 0, Math.PI * 2);
    context.stroke();
    context.beginPath();
    context.moveTo(annotation.start.x, annotation.start.y);
    context.lineTo(annotation.end.x, annotation.end.y);
    context.stroke();
  } else if (annotation.type === 'ruler') {
    context.beginPath();
    context.moveTo(annotation.start.x, annotation.start.y);
    context.lineTo(annotation.end.x, annotation.end.y);
    context.stroke();
  } else if (annotation.type === 'waypoint') {
    context.beginPath();
    context.arc(annotation.position.x, annotation.position.y, 14 / scale, 0, Math.PI * 2);
    context.stroke();
  } else if (annotation.type === 'label') {
    const bounds = labelBounds(annotation);
    context.strokeRect(bounds.x - 5 / scale, bounds.y - 4 / scale, bounds.width + 10 / scale, bounds.height + 8 / scale);
  }
  context.setLineDash([]);

  const handles = annotation.position ? [annotation.position] : [annotation.start, annotation.end];
  for (const point of handles) {
    context.beginPath();
    context.arc(point.x, point.y, 5 / scale, 0, Math.PI * 2);
    context.fill();
    context.stroke();
  }
  context.restore();
}

function drawVessel() {
  const vessel = state.vessel;
  if (!vessel.fix || !state.image || !state.geoBounds) return;
  const { width, height } = state.image;
  const scale = state.view.scale;
  const color = vessel.stale ? '#8ca9b2' : '#21d4bd';

  if (vessel.trail.length > 1) {
    context.save();
    context.strokeStyle = vessel.stale ? 'rgba(140, 169, 178, 0.55)' : 'rgba(33, 212, 189, 0.65)';
    context.lineWidth = 2 / scale;
    context.lineJoin = 'round';
    context.setLineDash([6 / scale, 4 / scale]);
    context.beginPath();
    vessel.trail.forEach((point, index) => {
      const position = geoPointToImage(point, width, height, state.geoBounds);
      if (index === 0 || point.gapBefore) context.moveTo(position.x, position.y);
      else context.lineTo(position.x, position.y);
    });
    context.stroke();
    context.restore();
  }

  if (!isInsideBounds(vessel.fix, state.geoBounds)) return;
  const position = geoPointToImage(vessel.fix, width, height, state.geoBounds);
  const unit = 1 / scale;
  context.save();
  context.translate(position.x, position.y);
  context.lineJoin = 'round';
  context.fillStyle = color;
  context.strokeStyle = '#04131b';
  context.lineWidth = 3 * unit;
  if (vessel.heading === null) {
    context.beginPath();
    context.arc(0, 0, 8 * unit, 0, Math.PI * 2);
  } else {
    context.rotate((vessel.heading * Math.PI) / 180);
    context.beginPath();
    context.moveTo(0, -17 * unit);
    context.lineTo(9 * unit, 11 * unit);
    context.lineTo(0, 5 * unit);
    context.lineTo(-9 * unit, 11 * unit);
    context.closePath();
  }
  context.stroke();
  context.fill();
  context.restore();
}

function render() {
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.setTransform(state.pixelRatio, 0, 0, state.pixelRatio, 0, 0);

  if (!state.image) return;

  context.save();
  context.translate(state.view.offsetX, state.view.offsetY);
  context.scale(state.view.scale, state.view.scale);
  context.imageSmoothingEnabled = state.view.scale < 1;
  context.imageSmoothingQuality = 'high';
  context.drawImage(state.image, 0, 0);

  const labels = [];
  for (const annotation of state.annotations) {
    if (annotation.type === 'stroke') drawPath(annotation);
    else if (annotation.type === 'protractor') drawProtractor(annotation, labels);
    else if (annotation.type === 'label') drawLabelAnnotation(annotation);
    else if (annotation.type === 'waypoint') drawWaypoint(annotation);
    else drawRuler(annotation, labels);
  }
  if (state.preview) {
    if (state.preview.type === 'stroke') drawPath(state.preview);
    else if (state.preview.type === 'protractor') drawProtractor({ ...state.preview, preview: true }, labels);
    else drawRuler({ ...state.preview, preview: true }, labels);
  }
  if (state.selectedIndex >= 0) drawSelection(state.annotations[state.selectedIndex]);
  drawVessel();
  context.restore();

  for (const annotation of labels) drawRulerLabel(annotation);
  if (state.source === 'ihm') {
    let text = '© Instituto Hidrográfico de la Marina · NO VÁLIDO PARA LA NAVEGACIÓN';
    context.font = '700 10px Inter, system-ui, sans-serif';
    let width = context.measureText(text).width;
    // Con menos de 960 px los controles de zoom (abajo, centrados) taparían el aviso: va arriba, centrado.
    const top = state.cssWidth < 960;
    if (top && width + 200 > state.cssWidth) {
      text = '© IHM · NO VÁLIDO PARA LA NAVEGACIÓN';
      width = context.measureText(text).width;
    }
    // Centrado en el hueco que deja la brújula (esquina superior derecha, unos 60 px).
    const x = top ? Math.max(12, (state.cssWidth - 60 - width) / 2) : state.cssWidth - width - 22;
    const y = top ? 24 : state.cssHeight - 20;
    context.fillStyle = 'rgba(5, 24, 33, 0.88)';
    context.fillRect(x - 8, y - 14, width + 16, 22);
    context.fillStyle = '#ffd166';
    context.fillText(text, x, y);
  }
}

function fitImage() {
  if (!state.image) return;
  const padding = 40;
  const availableWidth = Math.max(1, state.cssWidth - padding * 2);
  const availableHeight = Math.max(1, state.cssHeight - padding * 2);
  state.view.scale = Math.min(availableWidth / state.image.width, availableHeight / state.image.height);
  state.view.offsetX = (state.cssWidth - state.image.width * state.view.scale) / 2;
  state.view.offsetY = (state.cssHeight - state.image.height * state.view.scale) / 2;
  updateZoomOutput();
  requestRender();
}

function zoomAt(factor, center = { x: state.cssWidth / 2, y: state.cssHeight / 2 }) {
  if (!state.image) return;
  const imagePoint = screenToImage(center);
  const minimum = Math.min(state.cssWidth / state.image.width, state.cssHeight / state.image.height) * 0.2;
  state.view.scale = Math.max(Math.max(0.005, minimum), Math.min(32, state.view.scale * factor));
  state.view.offsetX = center.x - imagePoint.x * state.view.scale;
  state.view.offsetY = center.y - imagePoint.y * state.view.scale;
  updateZoomOutput();
  requestRender();
}

function updateZoomOutput() {
  elements.zoomValue.value = `${Math.round(state.view.scale * 100)}%`;
  elements.zoomValue.textContent = `${Math.round(state.view.scale * 100)}%`;
}

function setTool(tool) {
  state.tool = tool;
  document.querySelectorAll('[data-tool]').forEach((button) => {
    const active = button.dataset.tool === tool;
    button.classList.toggle('active', active);
    button.setAttribute('aria-checked', String(active));
  });
  viewport.dataset.tool = tool;
  const statusByTool = {
    select: 'Selecciona una ruta o etiqueta y arrástrala para moverla',
    gpspoint: 'Pulsa sobre la carta para crear un punto y obtener sus coordenadas',
    ruler: 'Traza desde el origen hasta el destino',
    protractor: 'Pulsa en el centro y arrastra para definir el radio y el rumbo',
    pencil: 'Lápiz preparado',
    label: 'Pulsa en la carta para escribir una etiqueta',
    eraser: 'Arrastra sobre un trazo para borrarlo',
    pan: 'Arrastra para mover la carta'
  };
  setStatus(statusByTool[tool] ?? statusByTool.pan);
}

function setStatus(message) {
  elements.statusText.innerHTML = `<i></i> ${message}`;
}

function updateHistoryButtons() {
  elements.undoButton.disabled = state.undoStack.length === 0;
  elements.redoButton.disabled = state.redoStack.length === 0;
  elements.deleteButton.disabled = state.selectedIndex < 0;
  elements.clearButton.disabled = state.annotations.length === 0;
  scheduleSessionSave();
}

function clearSelection() {
  state.selectedIndex = -1;
  elements.deleteButton.disabled = true;
}

function commitAnnotations(nextAnnotations) {
  state.undoStack.push(state.annotations);
  if (state.undoStack.length > 100) state.undoStack.shift();
  state.annotations = nextAnnotations;
  state.redoStack = [];
  clearSelection();
  updateHistoryButtons();
  requestRender();
}

function undo() {
  if (!state.undoStack.length) return;
  state.redoStack.push(state.annotations);
  state.annotations = state.undoStack.pop();
  clearSelection();
  updateHistoryButtons();
  requestRender();
}

function redo() {
  if (!state.redoStack.length) return;
  state.undoStack.push(state.annotations);
  state.annotations = state.redoStack.pop();
  clearSelection();
  updateHistoryButtons();
  requestRender();
}

function getPixelsPerNauticalMile() {
  const value = Number.parseFloat(elements.scaleInput.value);
  return Number.isFinite(value) && value > 0 ? value : null;
}

function updateMeasurement(annotation) {
  if (!annotation) {
    measurementPanel.hidden = true;
    return;
  }
  const startGeo = imageToGeo(annotation.start);
  const endGeo = imageToGeo(annotation.end);
  if (startGeo && endGeo) {
    elements.bearingValue.textContent = formatBearing(rhumbBearing(startGeo, endGeo));
    elements.distanceValue.textContent = `${rhumbDistanceNauticalMiles(startGeo, endGeo).toFixed(2)} NM`;
    elements.deltaValue.textContent = `${endGeo.latitude.toFixed(5)}, ${endGeo.longitude.toFixed(5)}`;
  } else {
    const distance = distanceBetween(annotation.start, annotation.end);
    elements.bearingValue.textContent = formatBearing(bearingBetween(annotation.start, annotation.end));
    elements.distanceValue.textContent = formatDistance(distance, getPixelsPerNauticalMile());
    elements.deltaValue.textContent = `ΔX ${Math.round(annotation.end.x - annotation.start.x)} · ΔY ${Math.round(annotation.end.y - annotation.start.y)}`;
  }
  measurementPanel.hidden = false;
}

function findAnnotationAt(point) {
  const threshold = 12 / state.view.scale;
  for (let index = state.annotations.length - 1; index >= 0; index -= 1) {
    const annotation = state.annotations[index];
    if (annotation.type === 'ruler' && distanceToSegment(point, annotation.start, annotation.end) <= threshold) return index;
    if (annotation.type === 'protractor') {
      const radius = distanceBetween(annotation.start, annotation.end);
      const distanceFromCenter = distanceBetween(point, annotation.start);
      const touchesCircle = Math.abs(distanceFromCenter - radius) <= threshold;
      const touchesRadius = distanceToSegment(point, annotation.start, annotation.end) <= threshold;
      if (touchesCircle || touchesRadius || distanceFromCenter <= threshold) return index;
    }
    if (annotation.type === 'waypoint' && distanceBetween(point, annotation.position) <= 14 / state.view.scale) return index;
    if (annotation.type === 'label') {
      const bounds = labelBounds(annotation);
      const padding = 8 / state.view.scale;
      const inside = point.x >= bounds.x - padding && point.x <= bounds.x + bounds.width + padding &&
        point.y >= bounds.y - padding && point.y <= bounds.y + bounds.height + padding;
      if (inside) return index;
    }
    if (annotation.type === 'stroke') {
      for (let segment = 1; segment < annotation.points.length; segment += 1) {
        if (distanceToSegment(point, annotation.points[segment - 1], annotation.points[segment]) <= threshold) return index;
      }
    }
  }
  return -1;
}

function findSelectableAt(point) {
  const threshold = 12 / state.view.scale;
  for (let index = state.annotations.length - 1; index >= 0; index -= 1) {
    const annotation = state.annotations[index];
    if (annotation.type === 'ruler' && distanceToSegment(point, annotation.start, annotation.end) <= threshold) return index;
    if (annotation.type === 'protractor') {
      const radius = distanceBetween(annotation.start, annotation.end);
      const distanceFromCenter = distanceBetween(point, annotation.start);
      if (Math.abs(distanceFromCenter - radius) <= threshold ||
          distanceToSegment(point, annotation.start, annotation.end) <= threshold ||
          distanceFromCenter <= threshold) return index;
    }
    if (annotation.type === 'waypoint' && distanceBetween(point, annotation.position) <= 14 / state.view.scale) return index;
    if (annotation.type === 'label') {
      const bounds = labelBounds(annotation);
      const padding = 8 / state.view.scale;
      if (point.x >= bounds.x - padding && point.x <= bounds.x + bounds.width + padding &&
          point.y >= bounds.y - padding && point.y <= bounds.y + bounds.height + padding) return index;
    }
  }
  return -1;
}

function deleteSelection() {
  if (state.selectedIndex < 0) return;
  const nextAnnotations = state.annotations.filter((_, index) => index !== state.selectedIndex);
  commitAnnotations(nextAnnotations);
  updateMeasurement(null);
  setStatus('Elemento eliminado');
}

function eraseAt(point) {
  const index = findAnnotationAt(point);
  if (index < 0) return;
  state.annotations = state.annotations.filter((_, annotationIndex) => annotationIndex !== index);
  clearSelection();
  state.interaction.changed = true;
  updateHistoryButtons();
  requestRender();
}

function hideLabelEditor() {
  elements.labelEditor.hidden = true;
  state.pendingLabelPosition = null;
  elements.labelTextInput.value = '';
}

function showLabelEditor(screenPoint, imagePoint) {
  state.pendingLabelPosition = imagePoint;
  const editorWidth = Math.min(360, state.cssWidth - 16);
  const left = Math.max(8, Math.min(state.cssWidth - editorWidth - 8, screenPoint.x + 10));
  const top = Math.max(8, Math.min(state.cssHeight - 52, screenPoint.y + 10));
  elements.labelEditor.style.left = `${left}px`;
  elements.labelEditor.style.top = `${top}px`;
  elements.labelEditor.hidden = false;
  elements.labelTextInput.focus();
}

function startInteraction(event) {
  if (!state.image || event.button !== 0) return;
  const screenPoint = pointerPosition(event);
  const imagePoint = screenToImage(screenPoint);
  const activeTool = state.temporaryPan ? 'pan' : state.tool;
  try {
    canvas.setPointerCapture(event.pointerId);
  } catch {
    /* el puntero ya no está activo (toque diferido): no se necesita captura */
  }

  if (activeTool === 'pan') {
    state.interaction = { type: 'pan', pointerId: event.pointerId, last: screenPoint };
  } else if (activeTool === 'select') {
    const index = findSelectableAt(imagePoint);
    state.selectedIndex = index;
    updateHistoryButtons();
    if (index >= 0) {
      state.interaction = {
        type: 'move-selection',
        pointerId: event.pointerId,
        index,
        last: imagePoint,
        before: state.annotations,
        changed: false
      };
      const selected = state.annotations[index];
      if (selected.type === 'ruler' || selected.type === 'protractor') updateMeasurement(selected);
      else updateMeasurement(null);
      if (selected.type === 'waypoint') updateGpsFieldsFromWaypoint(selected);
      setStatus('Elemento seleccionado · arrastra para mover o pulsa Supr para eliminar');
    } else {
      updateMeasurement(null);
      setStatus('No hay ninguna ruta, punto o etiqueta en ese lugar');
    }
  } else if (activeTool === 'gpspoint') {
    const geographic = imageToGeo(imagePoint);
    if (!geographic) {
      showToast('La captura GPS requiere una carta abierta desde el IHM.', true);
      setStatus('Abre una carta IHM para obtener coordenadas GPS');
    } else {
      const waypointCount = state.annotations.filter((annotation) => annotation.type === 'waypoint').length + 1;
      const name = elements.gpsPointName.value.trim() || `WP ${String(waypointCount).padStart(2, '0')}`;
      const waypoint = { type: 'waypoint', position: imagePoint, name, color: state.color };
      commitAnnotations([...state.annotations, waypoint]);
      state.selectedIndex = state.annotations.length - 1;
      updateHistoryButtons();
      updateGpsFieldsFromWaypoint(waypoint);
      setStatus(`${name} · ${formatGeoPosition(geographic)}`);
      showToast('Coordenadas GPS capturadas');
    }
  } else if (activeTool === 'label') {
    clearSelection();
    showLabelEditor(screenPoint, imagePoint);
  } else if (activeTool === 'ruler') {
    state.interaction = { type: 'ruler', pointerId: event.pointerId, start: imagePoint };
    state.preview = { type: 'ruler', start: imagePoint, end: imagePoint, color: state.color, width: state.width };
    updateMeasurement(state.preview);
  } else if (activeTool === 'protractor') {
    state.interaction = { type: 'protractor', pointerId: event.pointerId, start: imagePoint };
    state.preview = { type: 'protractor', start: imagePoint, end: imagePoint, color: state.color, width: state.width };
    updateMeasurement(state.preview);
  } else if (activeTool === 'pencil') {
    state.interaction = { type: 'pencil', pointerId: event.pointerId };
    state.preview = { type: 'stroke', points: [imagePoint], color: state.color, width: state.width };
  } else if (activeTool === 'eraser') {
    state.interaction = { type: 'eraser', pointerId: event.pointerId, before: state.annotations, changed: false };
    eraseAt(imagePoint);
  }
  requestRender();
}

function moveInteraction(event) {
  const screenPoint = pointerPosition(event);
  const imagePoint = screenToImage(screenPoint);
  if (state.image && imagePoint.x >= 0 && imagePoint.y >= 0 && imagePoint.x <= state.image.width && imagePoint.y <= state.image.height) {
    const geographic = imageToGeo(imagePoint);
    elements.cursorPosition.textContent = geographic
      ? formatGeoPosition(geographic)
      : `X ${Math.round(imagePoint.x).toLocaleString('es-ES')} · Y ${Math.round(imagePoint.y).toLocaleString('es-ES')}`;
  } else {
    elements.cursorPosition.textContent = 'X — · Y —';
  }

  const interaction = state.interaction;
  if (!interaction || interaction.pointerId !== event.pointerId) return;
  if (interaction.type === 'pan') {
    state.view.offsetX += screenPoint.x - interaction.last.x;
    state.view.offsetY += screenPoint.y - interaction.last.y;
    interaction.last = screenPoint;
  } else if (interaction.type === 'move-selection') {
    const deltaX = imagePoint.x - interaction.last.x;
    const deltaY = imagePoint.y - interaction.last.y;
    if (deltaX || deltaY) {
      state.annotations = state.annotations.map((annotation, index) =>
        index === interaction.index ? translateRoute(annotation, deltaX, deltaY) : annotation
      );
      interaction.last = imagePoint;
      interaction.changed = true;
      const selected = state.annotations[interaction.index];
      if (selected.type === 'ruler' || selected.type === 'protractor') updateMeasurement(selected);
      else if (selected.type === 'waypoint') updateGpsFieldsFromWaypoint(selected);
    }
  } else if (interaction.type === 'ruler' || interaction.type === 'protractor') {
    const endpoint = event.shiftKey || elements.snapBearing.checked ? snapEndpointToBearing(interaction.start, imagePoint, 5) : imagePoint;
    state.preview = { ...state.preview, end: endpoint };
    updateMeasurement(state.preview);
  } else if (interaction.type === 'pencil') {
    const lastPoint = state.preview.points.at(-1);
    if (distanceBetween(lastPoint, imagePoint) >= 1 / state.view.scale) state.preview.points.push(imagePoint);
  } else if (interaction.type === 'eraser') {
    eraseAt(imagePoint);
  }
  requestRender();
}

function finishInteraction(event) {
  const interaction = state.interaction;
  if (!interaction || interaction.pointerId !== event.pointerId) return;
  const minimumBearingLength = interaction.type === 'protractor' ? 20 / state.view.scale : 1 / state.view.scale;
  if (interaction.type === 'move-selection' && interaction.changed) {
    state.undoStack.push(interaction.before);
    if (state.undoStack.length > 100) state.undoStack.shift();
    state.redoStack = [];
    updateHistoryButtons();
  } else if ((interaction.type === 'ruler' || interaction.type === 'protractor') && state.preview && distanceBetween(state.preview.start, state.preview.end) > minimumBearingLength) {
    const completed = { ...state.preview };
    commitAnnotations([...state.annotations, completed]);
    updateMeasurement(completed);
  } else if (interaction.type === 'pencil' && state.preview?.points.length > 1) {
    commitAnnotations([...state.annotations, { ...state.preview, points: [...state.preview.points] }]);
  } else if (interaction.type === 'eraser' && interaction.changed) {
    state.undoStack.push(interaction.before);
    state.redoStack = [];
    updateHistoryButtons();
  }
  state.preview = null;
  state.interaction = null;
  requestRender();
}

const compactLayout = window.matchMedia('(max-width: 900px)');

function setInspectorOpen(open) {
  document.body.classList.toggle('inspector-open', open);
  elements.inspectorToggle.setAttribute('aria-expanded', String(open));
  elements.inspectorToggle.textContent = open ? '✕ Cerrar' : '☰ Panel';
}

function cancelInteraction() {
  const interaction = state.interaction;
  if (interaction && (interaction.type === 'move-selection' || interaction.type === 'eraser') && interaction.changed) {
    state.annotations = interaction.before;
    updateHistoryButtons();
  }
  if (interaction && (interaction.type === 'ruler' || interaction.type === 'protractor')) updateMeasurement(null);
  state.interaction = null;
  state.preview = null;
}

function pinchMetrics() {
  const [first, second] = [...state.pointers.values()];
  return {
    center: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
    distance: Math.hypot(first.x - second.x, first.y - second.y)
  };
}

function beginPinch() {
  cancelInteraction();
  state.pendingTap = null;
  if (elements.vesselFollow.checked) setFollow(false);
  state.gesture = pinchMetrics();
  requestRender();
}

function updatePinch() {
  if (!state.gesture || state.pointers.size < 2) return;
  const previous = state.gesture;
  const next = pinchMetrics();
  state.view.offsetX += next.center.x - previous.center.x;
  state.view.offsetY += next.center.y - previous.center.y;
  if (previous.distance > 0 && next.distance > 0) zoomAt(next.distance / previous.distance, next.center);
  else requestRender();
  state.gesture = next;
}

// Los toques con herramientas de pulsación única (punto GPS, etiqueta) se aplican al soltar,
// para que el primer dedo de un pellizco no cree un punto por error.
const deferredTapTools = new Set(['gpspoint', 'label']);

function handlePointerDown(event) {
  if (event.isPrimary) {
    state.pointers.clear();
    state.gesture = null;
    state.pendingTap = null;
  }
  if (compactLayout.matches && document.body.classList.contains('inspector-open')) {
    setInspectorOpen(false);
    return;
  }
  state.pointers.set(event.pointerId, pointerPosition(event));
  if (state.pointers.size >= 2 && state.image) {
    beginPinch();
    return;
  }
  const activeTool = state.temporaryPan ? 'pan' : state.tool;
  if (event.pointerType === 'touch' && state.image && deferredTapTools.has(activeTool)) {
    state.pendingTap = { pointerId: event.pointerId, origin: pointerPosition(event) };
    return;
  }
  startInteraction(event);
}

function handlePointerMove(event) {
  if (state.pointers.has(event.pointerId)) state.pointers.set(event.pointerId, pointerPosition(event));
  if (state.gesture) {
    updatePinch();
    return;
  }
  moveInteraction(event);
}

function handlePointerEnd(event) {
  const tap = state.pendingTap;
  state.pointers.delete(event.pointerId);
  if (state.gesture) {
    if (state.pointers.size < 2) state.gesture = null;
    return;
  }
  if (tap && tap.pointerId === event.pointerId) {
    state.pendingTap = null;
    const end = pointerPosition(event);
    if (event.type === 'pointerup' && Math.hypot(end.x - tap.origin.x, end.y - tap.origin.y) < 12) startInteraction(event);
    return;
  }
  finishInteraction(event);
}

function humanFileSize(bytes) {
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}

function showToast(message, isError = false) {
  elements.toast.textContent = message;
  elements.toast.classList.toggle('error', isError);
  elements.toast.classList.add('visible');
  window.clearTimeout(showToast.timeout);
  showToast.timeout = window.setTimeout(() => elements.toast.classList.remove('visible'), 2800);
}

async function decodeImage(file) {
  if ('createImageBitmap' in window) return createImageBitmap(file);
  const objectUrl = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = objectUrl;
    await image.decode();
    return image;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function loadChart(file) {
  const isPng = file.type === 'image/png' || file.name.toLowerCase().endsWith('.png');
  if (!isPng) {
    showToast('Selecciona una imagen en formato PNG.', true);
    return;
  }

  setStatus('Decodificando carta de alta resolución…');
  try {
    const nextImage = await decodeImage(file);
    if (state.image && typeof state.image.close === 'function') state.image.close();
    state.image = nextImage;
    state.imageName = file.name;
    state.imageBytes = file.size;
    state.source = 'local';
    state.geoBounds = null;
    state.ihmLayerMode = null;
    elements.downloadIhmButton.disabled = true;
    elements.saveProjectButton.disabled = true;
    setGpsControlsEnabled(false);
    elements.scaleInput.value = '';
    elements.scaleHelp.textContent = 'Introduce la escala manualmente para medir distancias en millas náuticas.';
    state.annotations = [];
    state.undoStack = [];
    state.redoStack = [];
    state.selectedIndex = -1;
    hideLabelEditor();
    state.preview = null;
    updateHistoryButtons();
    emptyState.hidden = true;
    elements.exportButton.disabled = false;
    elements.chartMetadata.classList.remove('empty');
    elements.chartMetadata.replaceChildren();
    const chartName = document.createElement('strong');
    chartName.title = file.name;
    chartName.textContent = file.name;
    const chartDetails = document.createElement('span');
    chartDetails.textContent = `${nextImage.width.toLocaleString('es-ES')} × ${nextImage.height.toLocaleString('es-ES')} px · ${humanFileSize(file.size)}`;
    elements.chartMetadata.append(chartName, chartDetails);
    resizeCanvas();
    fitImage();
    setStatus(`Carta cargada · ${nextImage.width.toLocaleString('es-ES')} × ${nextImage.height.toLocaleString('es-ES')} px`);
    showToast('Carta cargada correctamente');
  } catch (error) {
    console.error(error);
    setStatus('No se pudo abrir la carta');
    showToast('El PNG no pudo decodificarse o es demasiado grande para este navegador.', true);
  } finally {
    fileInput.value = '';
  }
}

async function fetchIhmDirect(layer, bounds, width, height) {
  const url = buildDirectWmsUrl(layer, bounds, width, height);
  let lastError = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(90000), cache: 'no-store' });
      if (response.ok && (response.headers.get('content-type') ?? '').toLowerCase().includes('image/')) return response.blob();
      lastError = new Error(`El IHM no devolvió una imagen (${response.status}). Inténtalo de nuevo o reduce la resolución.`);
    } catch (error) {
      lastError = new Error(error?.name === 'TimeoutError'
        ? 'El servidor del IHM agotó el tiempo de espera. Prueba con una resolución menor.'
        : 'No se pudo conectar con el servidor del IHM. Comprueba la conexión a internet.');
    }
    if (attempt < 3) {
      elements.ihmStatus.textContent = `Reintentando capa ${layer.toUpperCase()} (${attempt + 1}/3)…`;
      await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
    }
  }
  throw lastError;
}

async function fetchIhmLayer(layer, bounds, width, height) {
  const cacheKey = chartCacheKey({ layer, bounds, width, height });
  let blob = null;
  if (navigator.onLine === false) {
    blob = await readCachedChart(cacheKey);
    if (blob) elements.ihmStatus.textContent = `Sin conexión · usando la capa ${layer.toUpperCase()} guardada`;
  }
  if (!blob && navigator.onLine === false) {
    throw new Error('Sin conexión y esta zona no está guardada. Solo puedes reabrir sin conexión las cartas que ya descargaste con la misma zona, capas y resolución.');
  }
  if (!blob) {
    elements.ihmStatus.textContent = `Descargando capa ${layer.toUpperCase()} del IHM…`;
    try {
      blob = await fetchIhmDirect(layer, bounds, width, height);
      if (await writeCachedChart(cacheKey, blob).catch(() => false)) {
        requestPersistentStorage();
        refreshCacheInfo();
      }
    } catch (error) {
      blob = await readCachedChart(cacheKey);
      if (!blob) throw error;
      elements.ihmStatus.textContent = `El IHM no responde · usando la capa ${layer.toUpperCase()} guardada`;
    }
  }
  return { image: await decodeImage(blob), bytes: blob.size };
}

function calculateIhmDimensions(bounds, maximumDimension) {
  const latitudeSpan = bounds.north - bounds.south;
  const meanLatitudeRadians = ((bounds.north + bounds.south) / 2) * Math.PI / 180;
  const correctedLongitudeSpan = (bounds.east - bounds.west) * Math.cos(meanLatitudeRadians);
  if (correctedLongitudeSpan >= latitudeSpan) {
    return { width: maximumDimension, height: Math.max(256, Math.round(maximumDimension * latitudeSpan / correctedLongitudeSpan)) };
  }
  return { width: Math.max(256, Math.round(maximumDimension * correctedLongitudeSpan / latitudeSpan)), height: maximumDimension };
}

async function loadIhmChart({ bounds, layerMode, maximumDimension }) {
  const { width, height } = calculateIhmDimensions(bounds, maximumDimension);
  const layers = layerMode === 'combined' ? ['p4', 'p5'] : [layerMode];
  elements.ihmStatus.textContent = `Descargando ${layers.length} capa${layers.length > 1 ? 's' : ''} · ${width.toLocaleString('es-ES')} × ${height.toLocaleString('es-ES')} px…`;
  elements.loadIhmButton.disabled = true;
  elements.cancelIhmButton.disabled = true;

  try {
    const results = [];
    for (const layer of layers) {
      elements.ihmStatus.textContent = `Descargando capa ${layer.toUpperCase()}…`;
      results.push(await fetchIhmLayer(layer, bounds, width, height));
    }

    const composite = document.createElement('canvas');
    composite.width = width;
    composite.height = height;
    const compositeContext = composite.getContext('2d', { alpha: false });
    compositeContext.fillStyle = '#ffffff';
    compositeContext.fillRect(0, 0, width, height);
    for (const result of results) {
      compositeContext.drawImage(result.image, 0, 0, width, height);
      if (typeof result.image.close === 'function') result.image.close();
    }
    const nextImage = composite;

    if (state.image && typeof state.image.close === 'function') state.image.close();
    state.image = nextImage;
    state.imageName = `IHM-${layerMode}-${bounds.west}_${bounds.south}.png`;
    state.imageBytes = results.reduce((total, result) => total + result.bytes, 0);
    state.source = 'ihm';
    state.geoBounds = { ...bounds };
    state.ihmLayerMode = layerMode;
    elements.downloadIhmButton.disabled = false;
    elements.saveProjectButton.disabled = false;
    setGpsControlsEnabled(true);
    const pixelsPerNauticalMile = pixelsPerNauticalMileForBounds(width, height, bounds);
    elements.scaleInput.value = pixelsPerNauticalMile?.toFixed(2) ?? '';
    elements.scaleHelp.textContent = pixelsPerNauticalMile
      ? `Calculado automáticamente desde CRS:84 (${pixelsPerNauticalMile.toFixed(2)} px / NM).`
      : 'No se pudo calcular automáticamente la escala.';
    state.annotations = [];
    state.undoStack = [];
    state.redoStack = [];
    state.selectedIndex = -1;
    state.preview = null;
    hideLabelEditor();
    updateHistoryButtons();
    emptyState.hidden = true;
    elements.exportButton.disabled = false;
    elements.chartMetadata.classList.remove('empty');
    elements.chartMetadata.replaceChildren();
    const chartName = document.createElement('strong');
    chartName.textContent = `IHM · ${layerMode === 'combined' ? 'P4 + P5' : layerMode.toUpperCase()}`;
    const chartDetails = document.createElement('span');
    chartDetails.textContent = `${width.toLocaleString('es-ES')} × ${height.toLocaleString('es-ES')} px · CRS:84`;
    elements.chartMetadata.append(chartName, chartDetails);
    resizeCanvas();
    fitImage();
    elements.ihmDialog.close();
    setStatus(`Carta IHM cargada · ${formatNauticalCoordinate(bounds.north, 'latitude')} / ${formatNauticalCoordinate(bounds.west, 'longitude')}`);
    showToast('Capas IHM cargadas y georreferenciadas');
    return true;
  } catch (error) {
    console.error(error);
    elements.ihmStatus.textContent = error.message;
    showToast(error.message, true);
    return false;
  } finally {
    elements.loadIhmButton.disabled = false;
    elements.cancelIhmButton.disabled = false;
  }
}

function normalizeProjectPoint(point) {
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
  return { x: point.x, y: point.y };
}

function normalizeProjectColor(color) {
  return typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color) ? color : '#ff5b3d';
}

function normalizeProjectAnnotations(annotations) {
  if (!Array.isArray(annotations) || annotations.length > 10000) throw new Error('El inventario de herramientas del proyecto no es válido');
  const normalized = [];
  for (const annotation of annotations) {
    if (!annotation || typeof annotation.type !== 'string') continue;
    const color = normalizeProjectColor(annotation.color);
    if (annotation.type === 'ruler' || annotation.type === 'protractor') {
      const start = normalizeProjectPoint(annotation.start);
      const end = normalizeProjectPoint(annotation.end);
      if (start && end) normalized.push({ type: annotation.type, start, end, color, width: Math.max(1, Math.min(12, Number(annotation.width) || 3)) });
    } else if (annotation.type === 'stroke' && Array.isArray(annotation.points) && annotation.points.length <= 100000) {
      const points = annotation.points.map(normalizeProjectPoint).filter(Boolean);
      if (points.length > 1) normalized.push({ type: 'stroke', points, color, width: Math.max(1, Math.min(12, Number(annotation.width) || 3)) });
    } else if (annotation.type === 'label') {
      const position = normalizeProjectPoint(annotation.position);
      if (position && typeof annotation.text === 'string' && annotation.text.trim()) normalized.push({ type: 'label', position, text: annotation.text.slice(0, 120), color, size: Math.max(8, Math.min(72, Number(annotation.size) || 16)) });
    } else if (annotation.type === 'waypoint') {
      const position = normalizeProjectPoint(annotation.position);
      if (position) normalized.push({ type: 'waypoint', position, name: String(annotation.name || 'WP').slice(0, 40), color });
    }
  }
  return normalized;
}

function saveEditableProject() {
  if (state.source !== 'ihm' || !state.geoBounds || !state.image) return;
  const project = {
    format: 'nautical-chart-studio-project',
    version: 1,
    savedAt: new Date().toISOString(),
    source: {
      kind: 'ihm',
      bounds: { ...state.geoBounds },
      layerMode: state.ihmLayerMode,
      maximumDimension: Math.max(state.image.width, state.image.height)
    },
    drawing: { color: state.color, width: state.width },
    annotations: state.annotations
  };
  const blob = new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `IHM-${state.ihmLayerMode}-${state.geoBounds.west}_${state.geoBounds.south}.ncs.json`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 1500);
  showToast('Proyecto editable guardado en Descargas');
}

async function openEditableProject(file) {
  if (!file || file.size > 10 * 1024 * 1024) {
    showToast('El proyecto no es válido o supera 10 MB.', true);
    return;
  }
  try {
    const project = JSON.parse(await file.text());
    if (project.format !== 'nautical-chart-studio-project' || project.version !== 1) throw new Error('Formato de proyecto no compatible');
    const { bounds, layerMode, maximumDimension } = parseProjectSource(project.source);
    const annotations = normalizeProjectAnnotations(project.annotations);
    const loaded = await loadIhmChart({ bounds, layerMode, maximumDimension });
    if (!loaded) return;
    state.annotations = annotations;
    state.undoStack = [];
    state.redoStack = [];
    state.selectedIndex = -1;
    if (project.drawing) {
      state.color = normalizeProjectColor(project.drawing.color);
      state.width = Math.max(1, Math.min(12, Number(project.drawing.width) || 3));
      elements.colorInput.value = state.color;
      elements.widthInput.value = String(state.width);
      elements.widthValue.textContent = `${state.width} px`;
    }
    updateHistoryButtons();
    requestRender();
    setStatus(`Proyecto restaurado · ${annotations.length} objetos editables`);
    showToast(`Proyecto abierto con ${annotations.length} herramientas`);
  } catch (error) {
    console.error(error);
    showToast(error.message || 'No se pudo abrir el proyecto.', true);
  } finally {
    elements.projectFileInput.value = '';
  }
}

function fullExportMeasurementText(annotation) {
  const startGeo = imageToGeo(annotation.start);
  const endGeo = imageToGeo(annotation.end);
  if (startGeo && endGeo) {
    return `${formatBearing(rhumbBearing(startGeo, endGeo))} · ${rhumbDistanceNauticalMiles(startGeo, endGeo).toFixed(2)} NM`;
  }
  return `${formatBearing(bearingBetween(annotation.start, annotation.end))} · ${formatDistance(distanceBetween(annotation.start, annotation.end), getPixelsPerNauticalMile())}`;
}

function drawFullExportAnnotation(exportContext, annotation, visualScale) {
  exportContext.save();
  exportContext.lineCap = 'round';
  exportContext.lineJoin = 'round';

  if (annotation.type === 'stroke') {
    if (annotation.points.length) {
      exportContext.beginPath();
      exportContext.moveTo(annotation.points[0].x, annotation.points[0].y);
      for (const point of annotation.points.slice(1)) exportContext.lineTo(point.x, point.y);
      exportContext.strokeStyle = annotation.color;
      exportContext.lineWidth = annotation.width * visualScale;
      exportContext.stroke();
    }
  } else if (annotation.type === 'ruler' || annotation.type === 'protractor') {
    const lineWidth = Math.max(2, annotation.width * visualScale);
    const radius = distanceBetween(annotation.start, annotation.end);
    exportContext.strokeStyle = annotation.color;
    exportContext.fillStyle = annotation.color;
    exportContext.lineWidth = lineWidth;

    if (annotation.type === 'protractor') {
      exportContext.beginPath();
      exportContext.arc(annotation.start.x, annotation.start.y, radius, 0, Math.PI * 2);
      exportContext.fillStyle = 'rgba(5, 35, 45, 0.12)';
      exportContext.fill();
      exportContext.strokeStyle = annotation.color;
      exportContext.stroke();
      exportContext.fillStyle = annotation.color;
      exportContext.textAlign = 'center';
      exportContext.textBaseline = 'middle';
      exportContext.font = `700 ${10 * visualScale}px Inter, Arial, sans-serif`;
      for (let degrees = 0; degrees < 360; degrees += 5) {
        const radians = degrees * Math.PI / 180;
        const major = degrees % 30 === 0;
        const medium = degrees % 10 === 0;
        const tickLength = (major ? 15 : medium ? 10 : 6) * visualScale;
        exportContext.beginPath();
        exportContext.moveTo(annotation.start.x + Math.sin(radians) * Math.max(0, radius - tickLength), annotation.start.y - Math.cos(radians) * Math.max(0, radius - tickLength));
        exportContext.lineTo(annotation.start.x + Math.sin(radians) * radius, annotation.start.y - Math.cos(radians) * radius);
        exportContext.lineWidth = (major ? 1.8 : 0.8) * visualScale;
        exportContext.stroke();
        if (major && radius >= 90 * visualScale) {
          const labelRadius = radius - 26 * visualScale;
          exportContext.fillText(degrees === 0 ? '0/360' : String(degrees), annotation.start.x + Math.sin(radians) * labelRadius, annotation.start.y - Math.cos(radians) * labelRadius);
        }
      }
    }

    exportContext.strokeStyle = annotation.color;
    exportContext.lineWidth = lineWidth;
    exportContext.beginPath();
    exportContext.moveTo(annotation.start.x, annotation.start.y);
    exportContext.lineTo(annotation.end.x, annotation.end.y);
    exportContext.stroke();
    for (const point of [annotation.start, annotation.end]) {
      exportContext.beginPath();
      exportContext.arc(point.x, point.y, 4.5 * visualScale, 0, Math.PI * 2);
      exportContext.fill();
    }

    const text = fullExportMeasurementText(annotation);
    const midpoint = { x: (annotation.start.x + annotation.end.x) / 2, y: (annotation.start.y + annotation.end.y) / 2 };
    const fontSize = 12 * visualScale;
    exportContext.font = `700 ${fontSize}px Inter, Arial, sans-serif`;
    exportContext.textAlign = 'left';
    exportContext.textBaseline = 'alphabetic';
    const textWidth = exportContext.measureText(text).width;
    const labelX = midpoint.x - textWidth / 2 - 8 * visualScale;
    const labelY = midpoint.y - 13 * visualScale;
    exportContext.fillStyle = 'rgba(5, 24, 34, 0.92)';
    exportContext.beginPath();
    exportContext.roundRect(labelX, labelY - 18 * visualScale, textWidth + 16 * visualScale, 27 * visualScale, 6 * visualScale);
    exportContext.fill();
    exportContext.strokeStyle = annotation.color;
    exportContext.lineWidth = visualScale;
    exportContext.stroke();
    exportContext.fillStyle = '#f5fbfc';
    exportContext.fillText(text, labelX + 8 * visualScale, labelY);
  } else if (annotation.type === 'label') {
    const fontSize = annotation.size * visualScale;
    exportContext.font = `700 ${fontSize}px Inter, Arial, sans-serif`;
    exportContext.textAlign = 'left';
    exportContext.textBaseline = 'bottom';
    exportContext.lineWidth = 3 * visualScale;
    exportContext.strokeStyle = 'rgba(4, 19, 27, 0.9)';
    exportContext.strokeText(annotation.text, annotation.position.x, annotation.position.y);
    exportContext.fillStyle = annotation.color;
    exportContext.fillText(annotation.text, annotation.position.x, annotation.position.y);
  } else if (annotation.type === 'waypoint') {
    const radius = 7 * visualScale;
    exportContext.fillStyle = annotation.color;
    exportContext.strokeStyle = '#04131b';
    exportContext.lineWidth = 4 * visualScale;
    exportContext.beginPath();
    exportContext.arc(annotation.position.x, annotation.position.y, radius, 0, Math.PI * 2);
    exportContext.fill();
    exportContext.stroke();
    exportContext.strokeStyle = '#ffffff';
    exportContext.lineWidth = 1.5 * visualScale;
    exportContext.beginPath();
    exportContext.moveTo(annotation.position.x - radius * 1.5, annotation.position.y);
    exportContext.lineTo(annotation.position.x + radius * 1.5, annotation.position.y);
    exportContext.moveTo(annotation.position.x, annotation.position.y - radius * 1.5);
    exportContext.lineTo(annotation.position.x, annotation.position.y + radius * 1.5);
    exportContext.stroke();
    exportContext.font = `700 ${12 * visualScale}px Inter, Arial, sans-serif`;
    exportContext.textAlign = 'left';
    exportContext.textBaseline = 'middle';
    exportContext.lineWidth = 3 * visualScale;
    exportContext.strokeStyle = 'rgba(4, 19, 27, 0.9)';
    exportContext.strokeText(annotation.name, annotation.position.x + 12 * visualScale, annotation.position.y);
    exportContext.fillStyle = annotation.color;
    exportContext.fillText(annotation.name, annotation.position.x + 12 * visualScale, annotation.position.y);
  }
  exportContext.restore();
}

function downloadFullIhmChart() {
  if (state.source !== 'ihm' || !(state.image instanceof HTMLCanvasElement)) return;
  const source = state.image;
  elements.downloadIhmButton.disabled = true;
  elements.downloadIhmButton.textContent = 'Generando PNG…';

  try {
    const exportCanvas = document.createElement('canvas');
    exportCanvas.width = source.width;
    exportCanvas.height = source.height;
    const exportContext = exportCanvas.getContext('2d', { alpha: false });
    if (!exportContext) throw new Error('No hay memoria suficiente para generar la imagen completa');
    exportContext.drawImage(source, 0, 0);
    const visualScale = Math.max(1, Math.min(source.width, source.height) / 1400);
    for (const annotation of state.annotations) drawFullExportAnnotation(exportContext, annotation, visualScale);

    const fontSize = Math.max(14, Math.min(34, Math.round(source.width / 240)));
    const bannerHeight = Math.round(fontSize * 2.35);
    const bannerY = source.height - bannerHeight;
    exportContext.fillStyle = 'rgba(5, 24, 33, 0.92)';
    exportContext.fillRect(0, bannerY, source.width, bannerHeight);
    exportContext.fillStyle = '#ffd166';
    exportContext.font = `700 ${fontSize}px Inter, Arial, sans-serif`;
    exportContext.textAlign = 'center';
    exportContext.textBaseline = 'middle';
    exportContext.fillText('© Instituto Hidrográfico de la Marina · NO VÁLIDO PARA LA NAVEGACIÓN', source.width / 2, bannerY + bannerHeight / 2);

    exportCanvas.toBlob((blob) => {
      exportCanvas.width = 1;
      exportCanvas.height = 1;
      elements.downloadIhmButton.disabled = state.source !== 'ihm';
      elements.downloadIhmButton.textContent = 'Descargar carta completa con herramientas';
      if (!blob) {
        showToast('No se pudo generar la carta completa.', true);
        return;
      }
      const link = document.createElement('a');
      const bounds = state.geoBounds;
      const area = bounds ? `${bounds.west}_${bounds.south}_${bounds.east}_${bounds.north}` : 'area';
      link.href = URL.createObjectURL(blob);
      link.download = `IHM-${state.ihmLayerMode}-${area}-${source.width}x${source.height}-anotada.png`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(link.href), 1500);
      showToast('Carta completa con herramientas guardada en Descargas');
    }, 'image/png');
  } catch (error) {
    elements.downloadIhmButton.disabled = false;
    elements.downloadIhmButton.textContent = 'Descargar carta completa con herramientas';
    showToast(error.message, true);
  }
}

function exportViewport() {
  if (!state.image) return;
  const selectedIndex = state.selectedIndex;
  state.selectedIndex = -1;
  render();
  canvas.toBlob((blob) => {
    state.selectedIndex = selectedIndex;
    requestRender();
    if (!blob) {
      showToast('No se pudo generar la imagen.', true);
      return;
    }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    const baseName = state.imageName.replace(/\.png$/i, '');
    link.download = `${baseName}-derrota.png`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    showToast('Vista exportada como PNG');
  }, 'image/png');
}

for (const button of elements.openButtons) button.addEventListener('click', () => fileInput.click());
for (const button of elements.ihmButtons) button.addEventListener('click', () => {
  elements.ihmStatus.textContent = '';
  elements.ihmDialog.showModal();
});
elements.closeIhmButton.addEventListener('click', () => elements.ihmDialog.close());
elements.cancelIhmButton.addEventListener('click', () => elements.ihmDialog.close());
elements.sanlucarPresetButton.addEventListener('click', () => {
  elements.ihmWest.value = '-6.55';
  elements.ihmEast.value = '-6.32';
  elements.ihmSouth.value = '36.65';
  elements.ihmNorth.value = '36.88';
  elements.ihmLayerMode.value = 'combined';
  elements.ihmStatus.textContent = 'Preset de Sanlúcar aplicado.';
});
elements.ihmForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const bounds = {
    west: Number(elements.ihmWest.value),
    east: Number(elements.ihmEast.value),
    south: Number(elements.ihmSouth.value),
    north: Number(elements.ihmNorth.value)
  };
  if (Object.values(bounds).some((value) => !Number.isFinite(value)) || bounds.west >= bounds.east || bounds.south >= bounds.north) {
    elements.ihmStatus.textContent = 'La extensión no es válida: oeste < este y sur < norte.';
    return;
  }
  await loadIhmChart({
    bounds,
    layerMode: elements.ihmLayerMode.value,
    maximumDimension: Number(elements.ihmResolution.value)
  });
});
fileInput.addEventListener('change', () => fileInput.files[0] && loadChart(fileInput.files[0]));
elements.exportButton.addEventListener('click', exportViewport);
elements.downloadIhmButton.addEventListener('click', downloadFullIhmChart);
elements.saveProjectButton.addEventListener('click', saveEditableProject);
elements.openProjectButton.addEventListener('click', () => elements.projectFileInput.click());
elements.projectFileInput.addEventListener('change', () => elements.projectFileInput.files[0] && openEditableProject(elements.projectFileInput.files[0]));
elements.undoButton.addEventListener('click', undo);
elements.redoButton.addEventListener('click', redo);
elements.deleteButton.addEventListener('click', deleteSelection);
elements.labelEditor.addEventListener('submit', (event) => {
  event.preventDefault();
  const text = elements.labelTextInput.value.trim();
  if (!text || !state.pendingLabelPosition) return;
  const annotation = {
    type: 'label',
    position: { ...state.pendingLabelPosition },
    text,
    color: state.color,
    size: Number(elements.labelSizeInput.value)
  };
  commitAnnotations([...state.annotations, annotation]);
  hideLabelEditor();
  setStatus('Etiqueta añadida');
});
elements.cancelLabelButton.addEventListener('click', hideLabelEditor);
elements.gpsPointForm.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!state.geoBounds || !state.image) {
    showToast('Abre primero una carta del IHM.', true);
    return;
  }
  const latitude = parseNauticalCoordinate(elements.gpsLatitude.value, 'latitude');
  const longitude = parseNauticalCoordinate(elements.gpsLongitude.value, 'longitude');
  if (latitude === null || longitude === null) {
    elements.gpsPointHelp.textContent = 'Coordenadas no válidas. Ejemplo: 36° 46.000′ N / 006° 21.000′ W';
    return;
  }
  const bounds = state.geoBounds;
  if (longitude < bounds.west || longitude > bounds.east || latitude < bounds.south || latitude > bounds.north) {
    elements.gpsPointHelp.textContent = 'El punto queda fuera de la extensión de la carta actual.';
    return;
  }
  const position = geoPointToImage({ latitude, longitude }, state.image.width, state.image.height, bounds);
  const waypointCount = state.annotations.filter((annotation) => annotation.type === 'waypoint').length + 1;
  const name = elements.gpsPointName.value.trim() || `WP ${String(waypointCount).padStart(2, '0')}`;
  commitAnnotations([...state.annotations, { type: 'waypoint', position, name, color: state.color }]);
  elements.gpsPointName.value = '';
  elements.gpsPointHelp.textContent = `${name}: ${formatGeoPosition({ latitude, longitude })}`;
  setStatus(`Punto GPS ${name} añadido`);
  showToast('Punto GPS añadido a la carta');
});
elements.copyGpsPointButton.addEventListener('click', async () => {
  const latitude = parseNauticalCoordinate(elements.gpsLatitude.value, 'latitude');
  const longitude = parseNauticalCoordinate(elements.gpsLongitude.value, 'longitude');
  if (latitude === null || longitude === null) {
    showToast('No hay coordenadas GPS válidas para copiar.', true);
    return;
  }
  const text = `${formatNauticalCoordinate(latitude, 'latitude')}, ${formatNauticalCoordinate(longitude, 'longitude')}\n${latitude.toFixed(6)}, ${longitude.toFixed(6)}`;
  try {
    await navigator.clipboard.writeText(text);
    showToast('Coordenadas copiadas al portapapeles');
  } catch {
    showToast('El navegador no permitió acceder al portapapeles.', true);
  }
});
elements.clearButton.addEventListener('click', () => {
  if (state.annotations.length && window.confirm('¿Borrar todos los trazos, rumbos, puntos y etiquetas?')) {
    commitAnnotations([]);
    updateMeasurement(null);
  }
});
elements.zoomInButton.addEventListener('click', () => zoomAt(1.25));
elements.zoomOutButton.addEventListener('click', () => zoomAt(0.8));
elements.fitButton.addEventListener('click', fitImage);

document.querySelectorAll('[data-tool]').forEach((button) => button.addEventListener('click', () => setTool(button.dataset.tool)));
document.querySelectorAll('.swatch').forEach((button) => button.style.setProperty('--swatch', button.dataset.color));
document.querySelectorAll('.swatch').forEach((button) => button.addEventListener('click', () => {
  state.color = button.dataset.color;
  elements.colorInput.value = state.color;
  document.querySelectorAll('.swatch').forEach((swatch) => swatch.classList.toggle('active', swatch === button));
}));
elements.colorInput.addEventListener('input', () => {
  state.color = elements.colorInput.value;
  document.querySelectorAll('.swatch').forEach((swatch) => swatch.classList.toggle('active', swatch.dataset.color === state.color));
});
elements.widthInput.addEventListener('input', () => {
  state.width = Number(elements.widthInput.value);
  elements.widthValue.textContent = `${state.width} px`;
});
elements.scaleInput.addEventListener('input', () => {
  const lastBearing = [...state.annotations].reverse().find((annotation) => annotation.type === 'ruler' || annotation.type === 'protractor');
  const bearingPreview = state.preview && (state.preview.type === 'ruler' || state.preview.type === 'protractor') ? state.preview : null;
  updateMeasurement(bearingPreview ?? lastBearing);
  requestRender();
});

canvas.addEventListener('pointerdown', handlePointerDown);
canvas.addEventListener('pointermove', handlePointerMove);
canvas.addEventListener('pointerup', handlePointerEnd);
canvas.addEventListener('pointercancel', handlePointerEnd);
canvas.addEventListener('pointerleave', () => {
  if (!state.interaction) elements.cursorPosition.textContent = 'X — · Y —';
});
canvas.addEventListener('wheel', (event) => {
  if (!state.image) return;
  event.preventDefault();
  zoomAt(Math.exp(-event.deltaY * 0.0015), pointerPosition(event));
}, { passive: false });
canvas.addEventListener('dblclick', () => fitImage());

viewport.addEventListener('dragenter', (event) => {
  event.preventDefault();
  state.dragDepth += 1;
  dropOverlay.hidden = false;
});
viewport.addEventListener('dragover', (event) => event.preventDefault());
viewport.addEventListener('dragleave', () => {
  state.dragDepth = Math.max(0, state.dragDepth - 1);
  if (!state.dragDepth) dropOverlay.hidden = true;
});
viewport.addEventListener('drop', (event) => {
  event.preventDefault();
  state.dragDepth = 0;
  dropOverlay.hidden = true;
  const file = [...event.dataTransfer.files].find((candidate) => candidate.type === 'image/png' || candidate.name.toLowerCase().endsWith('.png'));
  if (file) loadChart(file);
  else showToast('Arrastra un archivo PNG válido.', true);
});

window.addEventListener('keydown', (event) => {
  if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) {
    if (event.key === 'Escape') hideLabelEditor();
    return;
  }
  const key = event.key.toLowerCase();
  if ((event.ctrlKey || event.metaKey) && key === 'z') {
    event.preventDefault();
    event.shiftKey ? redo() : undo();
  } else if ((event.ctrlKey || event.metaKey) && key === 'y') {
    event.preventDefault();
    redo();
  } else if (key === 'r') setTool('ruler');
  else if (key === 't') setTool('protractor');
  else if (key === 's') setTool('select');
  else if (key === 'g') setTool('gpspoint');
  else if (key === 'l') setTool('label');
  else if (key === 'p') setTool('pencil');
  else if (key === 'v') setTool('pan');
  else if (key === 'e') setTool('eraser');
  else if (event.key === 'Delete' || event.key === 'Backspace') {
    event.preventDefault();
    deleteSelection();
  } else if (event.key === 'Escape') {
    clearSelection();
    hideLabelEditor();
    updateMeasurement(null);
    updateHistoryButtons();
    requestRender();
  }
  else if (event.code === 'Space' && !event.repeat) {
    event.preventDefault();
    state.temporaryPan = true;
    viewport.classList.add('temporary-pan');
  }
});
window.addEventListener('keyup', (event) => {
  if (event.code === 'Space') {
    state.temporaryPan = false;
    viewport.classList.remove('temporary-pan');
  }
});

function formatCourse(value) {
  return value === null ? '—' : `${String(Math.round(value) % 360).padStart(3, '0')}°`;
}

function setVesselControlsEnabled(hasFix) {
  elements.vesselFollow.disabled = !hasFix;
  elements.vesselCenterButton.disabled = !hasFix;
  elements.vesselClearTrailButton.disabled = state.vessel.trail.length === 0;
}

function updateVesselPanel() {
  const vessel = state.vessel;
  const fix = vessel.fix;
  elements.vesselLatitude.textContent = fix ? formatNauticalCoordinate(fix.latitude, 'latitude') : '—';
  elements.vesselLongitude.textContent = fix ? formatNauticalCoordinate(fix.longitude, 'longitude') : '—';
  elements.vesselCourse.textContent = fix ? formatCourse(vessel.heading) : '—';
  elements.vesselSpeed.textContent = fix?.sog != null ? `${fix.sog.toFixed(1)} kn` : '—';
  document.querySelector('.vessel-readout').classList.toggle('stale', vessel.stale && Boolean(fix));
  setVesselControlsEnabled(Boolean(fix));

  let message;
  if (vessel.mode === 'off') message = 'Elige una fuente para mostrar tu posición sobre la carta.';
  else if (!fix) message = 'Esperando la primera posición…';
  else if (vessel.stale) message = 'Sin señal GPS desde hace más de 5 s. Se muestra la última posición conocida.';
  else if (!state.geoBounds) message = 'Posición recibida. Abre una carta del IHM para situarla en el mapa.';
  else if (!isInsideBounds(fix, state.geoBounds)) message = 'La embarcación está fuera de la extensión de la carta actual.';
  else message = 'Posición activa · GPS del dispositivo';
  if (fix?.accuracy != null && !vessel.stale && vessel.mode === 'device') message += ` · ±${Math.round(fix.accuracy)} m`;
  elements.vesselStatus.textContent = message;
  updateVesselHud();
}

function updateVesselHud() {
  const vessel = state.vessel;
  const fix = vessel.fix;
  elements.vesselHud.hidden = !fix;
  if (!fix) return;
  elements.vesselHud.classList.toggle('stale', vessel.stale);
  elements.vesselHudPosition.textContent = `${formatNauticalCoordinate(fix.latitude, 'latitude')} · ${formatNauticalCoordinate(fix.longitude, 'longitude')}`;
  const speed = fix.sog != null ? `${fix.sog.toFixed(1)} kn` : '— kn';
  elements.vesselHudMotion.textContent = `COG ${formatCourse(vessel.heading)} · SOG ${speed}${vessel.stale ? ' · SIN SEÑAL' : ''}`;
}

function centerOnVessel() {
  const fix = state.vessel.fix;
  if (!fix || !state.image || !state.geoBounds || !isInsideBounds(fix, state.geoBounds)) return false;
  const position = geoPointToImage(fix, state.image.width, state.image.height, state.geoBounds);
  state.view.offsetX = state.cssWidth / 2 - position.x * state.view.scale;
  state.view.offsetY = state.cssHeight / 2 - position.y * state.view.scale;
  return true;
}

function setFollow(enabled) {
  elements.vesselFollow.checked = enabled;
  if (enabled && centerOnVessel()) requestRender();
}

function applyVesselFix(fix) {
  if (!fix) return;
  const vessel = state.vessel;
  const previousFixAt = vessel.fix?.timestamp ?? null;
  vessel.heading = resolveHeading(vessel.heading, fix);
  vessel.fix = fix;
  vessel.stale = false;
  vessel.trail = appendTrail(vessel.trail, fix, { previousFixAt });
  updateVesselPanel();
  if (elements.vesselFollow.checked) centerOnVessel();
  requestRender();
}

function stopVesselSource() {
  const vessel = state.vessel;
  if (vessel.watchId !== null) navigator.geolocation.clearWatch(vessel.watchId);
  vessel.watchId = null;
  vessel.stream?.close();
  vessel.stream = null;
}

function resetVessel() {
  const vessel = state.vessel;
  vessel.fix = null;
  vessel.heading = null;
  vessel.trail = [];
  vessel.stale = false;
  setFollow(false);
}

function startDeviceSource() {
  if (!('geolocation' in navigator)) {
    showToast('Este navegador no ofrece geolocalización.', true);
    return false;
  }
  if (!window.isSecureContext) {
    elements.vesselStatus.textContent = 'El navegador solo permite la ubicación en HTTPS o localhost. Consulta el README para usarlo en tablet o móvil.';
    showToast('La ubicación requiere HTTPS o localhost.', true);
    return false;
  }
  state.vessel.watchId = navigator.geolocation.watchPosition(
    (position) => applyVesselFix(fixFromGeolocation(position)),
    (error) => {
      const messages = {
        1: 'Permiso de ubicación denegado. Actívalo en los ajustes del navegador.',
        2: 'No se pudo determinar la ubicación. Comprueba que el GPS esté activo.',
        3: 'La solicitud de ubicación ha agotado el tiempo de espera.'
      };
      elements.vesselStatus.textContent = messages[error.code] ?? 'Error de geolocalización.';
      if (error.code === 1) {
        elements.vesselSource.value = 'off';
        setVesselSource('off');
      }
    },
    { enableHighAccuracy: true, maximumAge: 1000, timeout: 15000 }
  );
  return true;
}

function setVesselSource(mode) {
  stopVesselSource();
  resetVessel();
  state.vessel.mode = 'off';
  if (mode === 'device' && startDeviceSource()) state.vessel.mode = 'device';
  if (state.vessel.mode === 'off') elements.vesselSource.value = 'off';
  updateVesselPanel();
  requestRender();
  syncWakeLock();
  scheduleSessionSave();
}

// ---- Cartas guardadas en el dispositivo ----

async function refreshCacheInfo() {
  if (!chartStorageAvailable()) {
    elements.cacheInfo.textContent = 'Este navegador no permite guardar cartas (requiere HTTPS).';
    elements.clearCacheButton.disabled = true;
    return;
  }
  const items = await listCachedCharts().catch(() => []);
  const bytes = items.reduce((total, item) => total + item.bytes, 0);
  elements.cacheInfo.textContent = items.length
    ? `${items.length} capa${items.length > 1 ? 's' : ''} guardada${items.length > 1 ? 's' : ''} para uso sin conexión · ${humanFileSize(bytes)}`
    : 'Aún no hay cartas guardadas. Cada carta descargada del IHM se guarda para usarla sin conexión.';
  elements.clearCacheButton.disabled = items.length === 0;
}

elements.clearCacheButton.addEventListener('click', async () => {
  if (!window.confirm('¿Borrar todas las cartas guardadas? Sin conexión no podrás reabrirlas.')) return;
  await clearCachedCharts();
  await refreshCacheInfo();
  showToast('Cartas guardadas borradas');
});

// Safari en iPhone/iPad limita el canvas a unos 16,7 Mpx: 8.192 × 8.192 no cabe.
const isAppleTouch = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
if (isAppleTouch) {
  const option = elements.ihmResolution.querySelector('option[value="8192"]');
  if (option) {
    option.disabled = true;
    option.textContent = '8.192 px (no disponible en iPhone/iPad)';
  }
}

if ('serviceWorker' in navigator && window.isSecureContext) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((error) => console.warn('Service worker no registrado:', error));
  });
}

elements.inspectorToggle.addEventListener('click', () => setInspectorOpen(!document.body.classList.contains('inspector-open')));
compactLayout.addEventListener('change', (event) => {
  if (!event.matches) setInspectorOpen(false);
});
elements.vesselSource.addEventListener('change', () => setVesselSource(elements.vesselSource.value));
elements.vesselFollow.addEventListener('change', () => setFollow(elements.vesselFollow.checked));
elements.vesselCenterButton.addEventListener('click', () => {
  if (centerOnVessel()) requestRender();
  else showToast('La embarcación no está dentro de la carta actual.', true);
});
elements.vesselClearTrailButton.addEventListener('click', () => {
  state.vessel.trail = [];
  setVesselControlsEnabled(Boolean(state.vessel.fix));
  requestRender();
});
canvas.addEventListener('pointerdown', () => {
  if (elements.vesselFollow.checked && (state.tool === 'pan' || state.temporaryPan)) setFollow(false);
});
window.setInterval(() => {
  const vessel = state.vessel;
  if (vessel.mode === 'off') return;
  vessel.stale = isFixStale(vessel.fix);
  updateVesselPanel();
  requestRender();
}, 1000);
refreshCacheInfo();

// ---- Pantalla encendida (Wake Lock) ----

async function requestWakeLock() {
  if (!('wakeLock' in navigator) || document.visibilityState !== 'visible' || state.wakeLock) return;
  try {
    const lock = await navigator.wakeLock.request('screen');
    state.wakeLock = lock;
    lock.addEventListener('release', () => {
      if (state.wakeLock === lock) state.wakeLock = null;
    });
  } catch {
    /* sin permiso o no disponible: el seguimiento sigue funcionando */
  }
}

async function releaseWakeLock() {
  const lock = state.wakeLock;
  state.wakeLock = null;
  try {
    await lock?.release();
  } catch {
    /* ya liberado */
  }
}

function syncWakeLock() {
  if (state.vessel.mode !== 'off' && elements.keepAwake.checked) requestWakeLock();
  else releaseWakeLock();
}

if (!('wakeLock' in navigator)) {
  elements.keepAwake.checked = false;
  elements.keepAwake.disabled = true;
  elements.keepAwakeLabel.textContent = 'Mantener pantalla encendida (no disponible en este navegador)';
}

// ---- Sesión guardada ----

function saveSession() {
  window.clearTimeout(state.sessionTimer);
  state.sessionTimer = null;
  if (state.restoring || state.source !== 'ihm' || !state.geoBounds || !state.image || !state.ihmLayerMode) return;
  try {
    const session = buildSession({
      bounds: state.geoBounds,
      layerMode: state.ihmLayerMode,
      maximumDimension: Math.max(state.image.width, state.image.height),
      annotations: state.annotations,
      color: state.color,
      width: state.width,
      vesselMode: state.vessel.mode,
      follow: elements.vesselFollow.checked,
      keepAwake: elements.keepAwake.checked
    });
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch (error) {
    console.warn('No se pudo guardar la sesión', error);
  }
}

function scheduleSessionSave() {
  window.clearTimeout(state.sessionTimer);
  state.sessionTimer = window.setTimeout(saveSession, 400);
}

function readStoredSession() {
  try {
    return parseSession(localStorage.getItem(SESSION_KEY));
  } catch {
    return null;
  }
}

async function resumeVesselFromSession(vesselSession) {
  elements.keepAwake.checked = vesselSession.keepAwake && !elements.keepAwake.disabled;
  if (vesselSession.mode !== 'device') return;
  let granted = false;
  try {
    granted = (await navigator.permissions.query({ name: 'geolocation' })).state === 'granted';
  } catch {
    granted = false;
  }
  if (!granted) {
    elements.vesselStatus.textContent = 'Sesión restaurada. Elige «GPS de este dispositivo» para reanudar el seguimiento.';
    return;
  }
  elements.vesselSource.value = 'device';
  setVesselSource('device');
  if (vesselSession.follow) setFollow(true);
}

async function restoreSession(session, { automatic }) {
  state.restoring = true;
  setStatus('Restaurando la sesión anterior…');
  try {
    const loaded = await loadIhmChart(session.source);
    if (!loaded) {
      setStatus('No se pudo restaurar la sesión anterior');
      if (automatic) showToast('No se pudo restaurar la última sesión. Pulsa «Restaurar última sesión» para reintentar.', true);
      return false;
    }
    state.annotations = normalizeProjectAnnotations(session.annotations);
    state.undoStack = [];
    state.redoStack = [];
    state.selectedIndex = -1;
    if (session.drawing) {
      state.color = normalizeProjectColor(session.drawing.color);
      state.width = Math.max(1, Math.min(12, Number(session.drawing.width) || 3));
      elements.colorInput.value = state.color;
      elements.widthInput.value = String(state.width);
      elements.widthValue.textContent = `${state.width} px`;
    }
    await resumeVesselFromSession(session.vessel);
    updateHistoryButtons();
    requestRender();
    setStatus('Sesión anterior restaurada');
    showToast('Sesión anterior restaurada');
    return true;
  } catch (error) {
    console.error(error);
    showToast('No se pudo restaurar la sesión anterior.', true);
    return false;
  } finally {
    state.restoring = false;
    scheduleSessionSave();
  }
}

// ---- Volver a primer plano ----

function resumeAfterBackground() {
  resizeCanvas();
  const vessel = state.vessel;
  if (vessel.mode === 'off') return;
  syncWakeLock();
  // Safari puede dejar de entregar lecturas tras bloquear el teléfono: se reinicia el seguimiento.
  if (vessel.mode === 'device' && shouldRestartWatch(vessel.fix)) {
    stopVesselSource();
    startDeviceSource();
  }
  vessel.stale = isFixStale(vessel.fix);
  updateVesselPanel();
  requestRender();
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') saveSession();
  else resumeAfterBackground();
});
window.addEventListener('pagehide', saveSession);
window.addEventListener('pageshow', (event) => {
  if (event.persisted) resumeAfterBackground();
});

elements.keepAwake.addEventListener('change', () => {
  syncWakeLock();
  scheduleSessionSave();
});
elements.vesselFollow.addEventListener('change', scheduleSessionSave);
elements.vesselSource.addEventListener('change', scheduleSessionSave);
elements.colorInput.addEventListener('input', scheduleSessionSave);
elements.widthInput.addEventListener('input', scheduleSessionSave);
document.querySelectorAll('.swatch').forEach((button) => button.addEventListener('click', scheduleSessionSave));

elements.restoreSessionButton.addEventListener('click', async () => {
  const session = readStoredSession();
  if (!session) {
    elements.restoreSessionButton.hidden = true;
    showToast('No hay ninguna sesión guardada que restaurar.', true);
    return;
  }
  await restoreSession(session, { automatic: false });
});

const storedSession = readStoredSession();
if (storedSession) {
  elements.restoreSessionButton.hidden = false;
  // Sesiones recientes (por ejemplo, tras descartar Safari la pestaña) se recuperan solas.
  if (storedSession.ageMs <= SESSION_AUTO_RESTORE_MS) restoreSession(storedSession, { automatic: true });
}

new ResizeObserver(resizeCanvas).observe(viewport);
setTool('pan');
resizeCanvas();
