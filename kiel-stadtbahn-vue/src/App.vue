<template>
  <div id="app">
    <div id="map" ref="mapEl"></div>

    <!-- High-contrast control panel -->
    <div id="stadtbahn-controls">
      <h1>🚆 Kiel Stadtbahn Simulator</h1>

      <div class="control-section">
        <label for="line-selector">Stadtbahn-Linie wählen:</label>
        <select id="line-selector" v-model="selectedLineIndex" aria-label="Line selector">
          <option v-if="lineOptions.length === 0" value="">Lade Linien...</option>
          <option v-for="(opt, idx) in lineOptions" :key="idx" :value="idx">
            {{ opt }}
          </option>
        </select>
      </div>

      <button
        id="start-button"
        class="btn btn-start"
        :disabled="startDisabled"
        @click="startSimulation"
        aria-label="Start simulation"
      >
        ▶ Start Simulation
      </button>

      <button
        id="stop-button"
        class="btn btn-stop"
        :disabled="stopDisabled"
        @click="stopSimulation"
        aria-label="Stop simulation"
      >
        ⏹ Stop Simulation
      </button>

      <div id="simulation-status" :class="statusClass" role="status" aria-live="polite">
        {{ statusMessage }}
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, onMounted, onBeforeUnmount } from 'vue';
import Map from 'ol/Map.js';
import View from 'ol/View.js';
import { Tile as TileLayer, Vector as VectorLayer } from 'ol/layer.js';
import { XYZ, Vector as VectorSource } from 'ol/source.js';
import GeoJSON from 'ol/format/GeoJSON.js';
import { Style, Stroke, Fill, Circle as CircleStyle } from 'ol/style.js';
import Feature from 'ol/Feature.js';
import { Point, LineString } from 'ol/geom.js';
import { fromLonLat } from 'ol/proj.js';

// -----------------------------------------------------------------------------
// CONFIG
// -----------------------------------------------------------------------------
const CONFIG = {
  map: {
    center: [10.1228, 54.3233],
    zoom: 13,
    minZoom: 11,
    maxZoom: 19,
  },
  simulation: {
    durationMs: 12000,
    cameraFollowZoom: 16,
    cameraFollowSmoothing: 150,
  },
  lineStyles: {
    colors: {
      '1': '#E63946',
      '2': '#1D3557',
      '3': '#2A9D8F',
      '4': '#F4A261',
      '5': '#E9C46A',
      default: '#264653',
    },
    width: 5,
  },
  stationStyles: {
    default: { radius: 6, fill: '#FFFFFF', stroke: '#000000', strokeWidth: 2 },
    hover: { radius: 8, fill: '#CCCCCC', stroke: '#000000', strokeWidth: 3 },
    start: { radius: 10, fill: '#00AA00', stroke: '#000000', strokeWidth: 3 },
    end: { radius: 10, fill: '#FF0000', stroke: '#000000', strokeWidth: 3 },
  },
  trainMarker: { radius: 12, fill: '#FFD700', stroke: '#000000', strokeWidth: 2 },
  dataFiles: {
    lines: '/data/lines.geojson',
    stations: '/data/stations.geojson',
  },
};

// -----------------------------------------------------------------------------
// REFS / STATE
// -----------------------------------------------------------------------------
const mapEl = ref(null);
const mapRef = ref(null);
const viewRef = ref(null);

const lineLayer = ref(null);
const stationLayer = ref(null);
const trainLayer = ref(null);
const routeLayer = ref(null);

const lines = ref([]);
const stations = ref([]);
const lineOptions = ref([]);
const selectedLineIndex = ref(0);

const startStation = ref(null);
const endStation = ref(null);
const hoveredStation = ref(null);
const selectedRoute = ref(null);

const statusMessage = ref('Initialisiere...');
const statusClass = ref('status-running');

const startDisabled = ref(true);
const stopDisabled = ref(true);

const animationState = {
  isRunning: false,
  feature: null,
  frameId: null,
  startTime: null,
  coordinates: [],
};

// -----------------------------------------------------------------------------
// UTIL: Styles
// -----------------------------------------------------------------------------
function styleLine(feature) {
  const props = feature.getProperties();
  const lineName = props.name || props.line || props.id || '';
  const lineNumber = String(lineName).match(/\d+/)?.[0] || 'default';
  const color = CONFIG.lineStyles.colors[lineNumber] || CONFIG.lineStyles.colors.default;
  return new Style({
    stroke: new Stroke({
      color,
      width: CONFIG.lineStyles.width,
      lineCap: 'round',
      lineJoin: 'round',
    }),
  });
}

function styleStation(feature) {
  let mode = 'default';
  if (startStation.value === feature) mode = 'start';
  else if (endStation.value === feature) mode = 'end';
  else if (hoveredStation.value === feature) mode = 'hover';

  const cfg = CONFIG.stationStyles[mode] || CONFIG.stationStyles.default;
  return new Style({
    image: new CircleStyle({
      radius: cfg.radius,
      fill: new Fill({ color: cfg.fill }),
      stroke: new Stroke({ color: cfg.stroke, width: cfg.strokeWidth }),
    }),
    zIndex: mode === 'hover' ? 1000 : 100,
  });
}

function styleTrain() {
  return new Style({
    image: new CircleStyle({
      radius: CONFIG.trainMarker.radius,
      fill: new Fill({ color: CONFIG.trainMarker.fill }),
      stroke: new Stroke({ color: CONFIG.trainMarker.stroke, width: CONFIG.trainMarker.strokeWidth }),
    }),
    zIndex: 10000,
  });
}

function styleRoute() {
  return new Style({
    stroke: new Stroke({
      color: '#FFD700',
      width: 6,
      lineCap: 'round',
      lineJoin: 'round',
      lineDash: [5, 5],
    }),
  });
}

// -----------------------------------------------------------------------------
// ROUTE SLICING LOGIC
// -----------------------------------------------------------------------------
function findClosestCoordinateIndex(point, coords) {
  let min = Infinity;
  let idx = -1;
  for (let i = 0; i < coords.length; i++) {
    const [x, y] = coords[i];
    const d = Math.hypot(x - point[0], y - point[1]);
    if (d < min) {
      min = d;
      idx = i;
    }
  }
  return idx;
}

function calculatePathDistance(coords) {
  let total = 0;
  for (let i = 0; i < coords.length - 1; i++) {
    const [x1, y1] = coords[i];
    const [x2, y2] = coords[i + 1];
    total += Math.hypot(x2 - x1, y2 - y1);
  }
  return total;
}

function getSegmentBetween(lineGeometry, startCoord, endCoord) {
  if (!lineGeometry || lineGeometry.getType() !== 'LineString') return null;
  const all = lineGeometry.getCoordinates();
  if (all.length < 2) return null;

  const sIdx = findClosestCoordinateIndex(startCoord, all);
  const eIdx = findClosestCoordinateIndex(endCoord, all);
  if (sIdx === -1 || eIdx === -1 || sIdx === eIdx) return null;

  const minIdx = Math.min(sIdx, eIdx);
  const maxIdx = Math.max(sIdx, eIdx);
  let slice = all.slice(minIdx, maxIdx + 1);
  if (sIdx > eIdx) slice = slice.reverse();

  const geom = new LineString(slice);
  return {
    geometry: geom,
    coordinates: slice,
    distance: calculatePathDistance(slice),
    startIdx: sIdx,
    endIdx: eIdx,
  };
}

// -----------------------------------------------------------------------------
// MAP & DATA INIT
// -----------------------------------------------------------------------------
async function loadData() {
  const fmt = new GeoJSON();
  
  try {
    console.log('[DATA] Loading lines from:', CONFIG.dataFiles.lines);
    const lineResp = await fetch(CONFIG.dataFiles.lines);
    
    if (!lineResp.ok) {
      throw new Error(`Lines HTTP ${lineResp.status}: ${lineResp.statusText}`);
    }
    
    const lineText = await lineResp.text();
    console.log('[DATA] Lines response:', lineText.substring(0, 100));
    
    const lineJson = JSON.parse(lineText);
    const lineFeatures = fmt.readFeatures(lineJson, {
      dataProjection: 'EPSG:4326',
      featureProjection: 'EPSG:3857',
    });
    
    lines.value = lineFeatures;
    lineOptions.value = lineFeatures.map((f, i) => f.get('name') || f.get('line') || `Linie ${i + 1}`);
    lineLayer.value.getSource().addFeatures(lineFeatures);

    console.log('[DATA] Loading stations from:', CONFIG.dataFiles.stations);
    const stationResp = await fetch(CONFIG.dataFiles.stations);
    
    if (!stationResp.ok) {
      throw new Error(`Stations HTTP ${stationResp.status}: ${stationResp.statusText}`);
    }
    
    const stationText = await stationResp.text();
    console.log('[DATA] Stations response:', stationText.substring(0, 100));
    
    const stationJson = JSON.parse(stationText);
    const stationFeatures = fmt.readFeatures(stationJson, {
      dataProjection: 'EPSG:4326',
      featureProjection: 'EPSG:3857',
    });
    
    stations.value = stationFeatures;
    stationLayer.value.getSource().addFeatures(stationFeatures);

    const extent = lineLayer.value.getSource().getExtent();
    if (extent && extent.every(Number.isFinite)) {
      viewRef.value.fit(extent, { padding: [80, 80, 80, 80], duration: 800, maxZoom: 15 });
    }

    setStatus(`Bereit: ${lineFeatures.length} Linien, ${stationFeatures.length} Stationen`, 'status-ready');
    console.log('[DATA] ✓ Data loaded successfully');
  } catch (error) {
    console.error('[DATA] ✗ Loading failed:', error);
    setStatus(`Fehler: ${error.message}`, 'status-error');
  }
}

function initMap() {
  console.log('[MAP] Initializing map...');
  
  lineLayer.value = new VectorLayer({ source: new VectorSource(), style: styleLine, zIndex: 10 });
  stationLayer.value = new VectorLayer({ source: new VectorSource(), style: styleStation, zIndex: 50 });
  trainLayer.value = new VectorLayer({ source: new VectorSource(), zIndex: 100 });
  routeLayer.value = new VectorLayer({ source: new VectorSource(), style: styleRoute, zIndex: 30 });

  viewRef.value = new View({
    center: fromLonLat(CONFIG.map.center),
    zoom: CONFIG.map.zoom,
    minZoom: CONFIG.map.minZoom,
    maxZoom: CONFIG.map.maxZoom,
  });

  mapRef.value = new Map({
    target: mapEl.value,
    layers: [
      new TileLayer({
        source: new XYZ({
          url: 'https://basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png',
          attributions: '© <a href="https://www.openstreetmap.org/copyright">OSM</a>, © <a href="https://carto.com/">CARTO</a>',
        }),
      }),
      lineLayer.value,
      routeLayer.value,
      stationLayer.value,
      trainLayer.value,
    ],
    view: viewRef.value,
  });

  mapRef.value.on('pointermove', (evt) => {
    let hit = null;
    mapRef.value.forEachFeatureAtPixel(evt.pixel, (feat, layer) => {
      if (layer === stationLayer.value) {
        hit = feat;
        return true;
      }
    });
    hoveredStation.value = hit;
    mapRef.value.getTargetElement().style.cursor = hit ? 'pointer' : '';
    stationLayer.value.changed();
  });

  mapRef.value.on('click', (evt) => {
    let hit = null;
    mapRef.value.forEachFeatureAtPixel(evt.pixel, (feat, layer) => {
      if (layer === stationLayer.value) {
        hit = feat;
        return true;
      }
    });
    if (hit) handleStationSelection(hit);
  });
  
  console.log('[MAP] ✓ Map initialized');
}

// -----------------------------------------------------------------------------
// SELECTION & ROUTE BUILDING
// -----------------------------------------------------------------------------
function handleStationSelection(station) {
  if (startStation.value === station) {
    startStation.value = null;
    clearRoute();
    setStatus('Start gelöscht', 'status-ready');
    return;
  }
  if (endStation.value === station) {
    endStation.value = null;
    clearRoute();
    setStatus('Ende gelöscht', 'status-ready');
    return;
  }
  if (!startStation.value) {
    startStation.value = station;
    setStatus(`Start: ${station.get('name') || station.get('id') || 'Station'}`, 'status-ready');
  } else if (!endStation.value) {
    endStation.value = station;
    setStatus(`Start → Ende: ${station.get('name') || station.get('id') || 'Station'}`, 'status-ready');
    buildRoute();
  } else {
    startStation.value = station;
    endStation.value = null;
    clearRoute();
    setStatus(`Start: ${station.get('name') || station.get('id') || 'Station'}`, 'status-ready');
  }
  stationLayer.value.changed();
}

function buildRoute() {
  const s = startStation.value;
  const e = endStation.value;
  if (!s || !e) {
    startDisabled.value = true;
    return;
  }
  const sCoord = s.getGeometry().getCoordinates();
  const eCoord = e.getGeometry().getCoordinates();

  let best = null;
  let bestDist = Infinity;

  for (const lf of lines.value) {
    const geom = lf.getGeometry();
    if (!geom || geom.getType() !== 'LineString') continue;
    const seg = getSegmentBetween(geom, sCoord, eCoord);
    if (seg && seg.distance > 0 && seg.distance < bestDist) {
      best = seg;
      bestDist = seg.distance;
    }
  }

  if (!best) {
    setStatus('Fehler: Keine Route gefunden', 'status-error');
    startDisabled.value = true;
    clearRoute();
    return;
  }

  selectedRoute.value = best;
  startDisabled.value = false;

  const feat = new Feature({ geometry: best.geometry });
  feat.setStyle(styleRoute());
  routeLayer.value.getSource().clear();
  routeLayer.value.getSource().addFeature(feat);

  setStatus(`Route: ${Math.round(best.distance)} m`, 'status-ready');
}

function clearRoute() {
  selectedRoute.value = null;
  routeLayer.value?.getSource().clear();
  startDisabled.value = true;
}

// -----------------------------------------------------------------------------
// ANIMATION
// -----------------------------------------------------------------------------
function startSimulation() {
  if (!selectedRoute.value || !selectedRoute.value.coordinates?.length) {
    setStatus('Fehler: Keine gültige Route', 'status-error');
    return;
  }

  const coords = selectedRoute.value.coordinates;
  if (coords.length < 2) {
    setStatus('Fehler: Route zu kurz', 'status-error');
    return;
  }

  stopSimulation();

  const train = new Feature({ geometry: new Point(coords[0]) });
  train.setStyle(styleTrain());
  trainLayer.value.getSource().clear();
  trainLayer.value.getSource().addFeature(train);

  animationState.isRunning = true;
  animationState.feature = train;
  animationState.startTime = performance.now();
  animationState.coordinates = coords;

  startDisabled.value = true;
  stopDisabled.value = false;
  setStatus('Simulation läuft…', 'status-running');

  const step = (ts) => {
    if (!animationState.isRunning) return;
    const elapsed = ts - animationState.startTime;
    const progress = Math.min(elapsed / CONFIG.simulation.durationMs, 1);

    const pos = getPositionAlongLine(animationState.coordinates, progress);
    animationState.feature.getGeometry().setCoordinates(pos);

    viewRef.value.animate({
      center: pos,
      zoom: CONFIG.simulation.cameraFollowZoom,
      duration: CONFIG.simulation.cameraFollowSmoothing,
    });

    if (progress < 1) {
      animationState.frameId = requestAnimationFrame(step);
    } else {
      finishSimulation();
    }
  };

  animationState.frameId = requestAnimationFrame(step);
}

function getPositionAlongLine(coords, t) {
  let total = 0;
  const segs = [];
  for (let i = 0; i < coords.length - 1; i++) {
    const a = coords[i];
    const b = coords[i + 1];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    segs.push({ a, b, len });
    total += len;
  }
  const target = total * t;
  let acc = 0;
  for (const s of segs) {
    if (acc + s.len >= target) {
      const localT = (target - acc) / s.len;
      return [s.a[0] + (s.b[0] - s.a[0]) * localT, s.a[1] + (s.b[1] - s.a[1]) * localT];
    }
    acc += s.len;
  }
  return coords[coords.length - 1];
}

function stopSimulation() {
  if (animationState.frameId) cancelAnimationFrame(animationState.frameId);
  animationState.frameId = null;
  animationState.isRunning = false;
  animationState.feature = null;
  animationState.coordinates = [];
  trainLayer.value?.getSource().clear();
  stopDisabled.value = true;
  startDisabled.value = selectedRoute.value ? false : true;
  setStatus('Bereit', 'status-ready');
}

function finishSimulation() {
  stopSimulation();
  setStatus('Simulation abgeschlossen', 'status-ready');
}

function setStatus(msg, cls) {
  statusMessage.value = msg;
  statusClass.value = cls;
}

// -----------------------------------------------------------------------------
// LIFECYCLE
// -----------------------------------------------------------------------------
onMounted(async () => {
  console.log('[APP] Starting Kiel Stadtbahn Simulator...');
  initMap();
  await loadData();
});

onBeforeUnmount(() => {
  if (animationState.frameId) cancelAnimationFrame(animationState.frameId);
  if (mapRef.value) mapRef.value.setTarget(null);
});
</script>

<style>
/* === RESET === */
* { margin: 0; padding: 0; box-sizing: border-box; }
html, body, #app { height: 100%; width: 100%; overflow: hidden; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; }
#map { width: 100%; height: 100%; background-color: #f0f0f0; }

/* === ACCESSIBILITY OVERRIDES === */
.ol-attribution {
  background-color: #FFFFFF !important;
  color: #000000 !important;
  border: 2px solid #000000 !important;
  opacity: 1 !important;
  font-weight: bold;
  text-shadow: none !important;
  border-radius: 4px;
  padding: 8px 12px;
  bottom: 10px;
  right: 10px;
}
.ol-attribution a {
  color: #000000 !important;
  text-decoration: underline !important;
  font-weight: bold;
}
.ol-zoom button {
  background-color: #FFFFFF !important;
  color: #000000 !important;
  border: 2px solid #000000 !important;
  font-weight: bold;
  font-size: 20px;
}
.ol-zoom button:hover { background-color: #E0E0E0 !important; }

/* === CONTROL PANEL === */
#stadtbahn-controls {
  position: absolute;
  top: 20px;
  left: 20px;
  background-color: #FFFFFF;
  color: #000000;
  border: 3px solid #000000;
  border-radius: 8px;
  padding: 24px;
  min-width: 320px;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4);
  z-index: 1000;
}
#stadtbahn-controls h1 {
  margin: 0 0 20px 0;
  font-size: 22px;
  font-weight: bold;
  color: #000000;
  border-bottom: 3px solid #000000;
  padding-bottom: 10px;
  text-align: center;
}
.control-section { margin-bottom: 18px; }
.control-section label {
  display: block;
  font-weight: bold;
  font-size: 15px;
  color: #000000;
  margin-bottom: 8px;
}
.control-section select {
  width: 100%;
  padding: 10px;
  font-size: 15px;
  font-weight: bold;
  border: 2px solid #000000;
  border-radius: 4px;
  background-color: #FFFFFF;
  color: #000000;
  cursor: pointer;
}
.control-section select:focus { outline: 3px solid #0066CC; outline-offset: 2px; }

/* === BUTTONS (WCAG AAA) === */
.btn {
  width: 100%;
  padding: 14px;
  font-size: 16px;
  font-weight: bold;
  border: 2px solid #000000;
  border-radius: 6px;
  cursor: pointer;
  transition: all 0.2s ease;
  margin-bottom: 10px;
  text-transform: uppercase;
  letter-spacing: 0.5px;
}
.btn-start {
  background-color: #004d00;
  color: #FFFFFF;
}
.btn-start:hover:not(:disabled) {
  background-color: #003300;
  transform: translateY(-2px);
  box-shadow: 0 4px 8px rgba(0,0,0,0.3);
}
.btn-start:active:not(:disabled) {
  transform: translateY(0);
  box-shadow: 0 2px 4px rgba(0,0,0,0.2);
}
.btn-start:focus { outline: 3px solid #0066CC; outline-offset: 3px; }
.btn-start:disabled {
  background-color: #CCCCCC;
  color: #666666;
  border-color: #999999;
  cursor: not-allowed;
  opacity: 0.6;
}

.btn-stop {
  background-color: #CC0000;
  color: #FFFFFF;
}
.btn-stop:hover:not(:disabled) {
  background-color: #990000;
  transform: translateY(-2px);
  box-shadow: 0 4px 8px rgba(0,0,0,0.3);
}
.btn-stop:active:not(:disabled) {
  transform: translateY(0);
  box-shadow: 0 2px 4px rgba(0,0,0,0.2);
}
.btn-stop:focus { outline: 3px solid #0066CC; outline-offset: 3px; }
.btn-stop:disabled {
  background-color: #CCCCCC;
  color: #666666;
  border-color: #999999;
  cursor: not-allowed;
  opacity: 0.6;
}

/* === STATUS === */
#simulation-status {
  padding: 12px;
  font-size: 14px;
  font-weight: bold;
  text-align: center;
  border: 2px solid #000000;
  border-radius: 4px;
  margin-top: 12px;
  background-color: #F8F9FA;
  color: #000000;
}
.status-ready   { background-color: #D4EDDA; border-color: #28A745; }
.status-running { background-color: #FFF3CD; border-color: #FFC107; }
.status-error   { background-color: #F8D7DA; border-color: #DC3545; }

/* === FOCUS INDICATORS === */
button:focus, select:focus {
  outline: 3px solid #0066CC;
  outline-offset: 3px;
}
</style>