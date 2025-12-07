// ============================================================================
// KIEL STADTBAHN SIMULATOR - MAIN ENGINE WITH POINT-TO-POINT ROUTING
// Architecture: Production-ready, modular, accessible
// Terminology: "Stadtbahn" or "Train" (NOT "Tram")
// ============================================================================

'use strict';

// ============================================================================
// CONFIGURATION
// ============================================================================

const STADTBAHN_CONFIG = {
  map: {
    center: [10.1228, 54.3233], // Kiel city center [lon, lat]
    zoom: 13,
    minZoom: 11,
    maxZoom: 19
  },
  
  simulation: {
    durationMs: 12000,        // 12 seconds per line
    frameRate: 60,            // Smooth 60 FPS
    cameraFollowZoom: 16,     // Zoom level when following train
    cameraFollowSmoothing: 150 // ms for smooth camera transitions
  },
  
  lineStyles: {
    // Color palette for different Stadtbahn lines
    colors: {
      '1': '#E63946',      // Line 1: Red
      '2': '#1D3557',      // Line 2: Navy Blue  
      '3': '#2A9D8F',      // Line 3: Teal
      '4': '#F4A261',      // Line 4: Orange
      '5': '#E9C46A',      // Line 5: Yellow
      'default': '#264653' // Fallback: Dark grey
    },
    width: 5,
    opacity: 0.9
  },
  
  stationStyles: {
    default: {
      radius: 6,
      fillColor: '#FFFFFF',      // White fill
      strokeColor: '#000000',    // Black border
      strokeWidth: 2
    },
    hover: {
      radius: 8,
      fillColor: '#CCCCCC',      // Light grey on hover
      strokeColor: '#000000',
      strokeWidth: 3
    },
    selected_start: {
      radius: 10,
      fillColor: '#00AA00',      // Green for start
      strokeColor: '#000000',
      strokeWidth: 3
    },
    selected_end: {
      radius: 10,
      fillColor: '#FF0000',      // Red for end
      strokeColor: '#000000',
      strokeWidth: 3
    }
  },
  
  trainMarker: {
    radius: 12,
    fillColor: '#FFD700',        // Gold for visibility
    strokeColor: '#000000',      // Black border
    strokeWidth: 2
  },
  
  dataFiles: {
    lines: 'data/lines.geojson',
    stations: 'data/stations.geojson'
  }
};

// ============================================================================
// APPLICATION STATE
// ============================================================================

const StadtbahnState = {
  map: null,
  view: null,
  
  layers: {
    baseMap: null,
    stadtbahnLines: null,
    stations: null,
    trainMarker: null,
    routePath: null              // NEW: Selected route visualization
  },
  
  data: {
    allLineFeatures: [],
    lineFeaturesByIndex: [],
    stationFeatures: [],
    isLinesLoaded: false,
    isStationsLoaded: false
  },
  
  selection: {
    startStation: null,           // Feature object
    endStation: null,             // Feature object
    selectedRoute: null           // LineString geometry
  },
  
  animation: {
    isRunning: false,
    currentLine: null,
    trainFeature: null,
    animationFrameId: null,
    startTime: null
  },
  
  interaction: {
    hoveredStation: null
  }
};

// ============================================================================
// MAP INITIALIZATION
// ============================================================================

function initializeMap() {
  console.log('[MAP] Initializing Kiel Stadtbahn map with station selection...');

  // High-contrast CartoDB base layer
  StadtbahnState.layers.baseMap = new ol.layer.Tile({
    source: new ol.source.XYZ({
      url: 'https://basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png',
      attributions: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, © <a href="https://carto.com/">CARTO</a>'
    })
  });

  // Stadtbahn lines layer - Z-Index: 10
  StadtbahnState.layers.stadtbahnLines = new ol.layer.Vector({
    source: new ol.source.Vector(),
    style: styleStadtbahnLine,
    zIndex: 10
  });

  // Selected route path visualization - Z-Index: 30
  StadtbahnState.layers.routePath = new ol.layer.Vector({
    source: new ol.source.Vector(),
    zIndex: 30
  });

  // Stations layer - Z-Index: 50
  StadtbahnState.layers.stations = new ol.layer.Vector({
    source: new ol.source.Vector(),
    style: styleStationFeature,
    zIndex: 50
  });

  // Train marker layer - Z-Index: 100
  StadtbahnState.layers.trainMarker = new ol.layer.Vector({
    source: new ol.source.Vector(),
    zIndex: 100
  });

  // Create map view
  StadtbahnState.view = new ol.View({
    center: ol.proj.fromLonLat(STADTBAHN_CONFIG.map.center),
    zoom: STADTBAHN_CONFIG.map.zoom,
    minZoom: STADTBAHN_CONFIG.map.minZoom,
    maxZoom: STADTBAHN_CONFIG.map.maxZoom
  });

  // Create OpenLayers map instance
  StadtbahnState.map = new ol.Map({
    target: 'map',
    layers: [
      StadtbahnState.layers.baseMap,
      StadtbahnState.layers.stadtbahnLines,
      StadtbahnState.layers.routePath,
      StadtbahnState.layers.stations,
      StadtbahnState.layers.trainMarker
    ],
    view: StadtbahnState.view
  });

  // Setup map interactions
  setupMapInteractions();

  console.log('[MAP] ✓ Map initialized with station selection support');
}

// ============================================================================
// STYLING FUNCTIONS
// ============================================================================

function styleStadtbahnLine(feature) {
  const properties = feature.getProperties();
  const lineName = properties.name || properties.line || properties.id || '';
  
  const lineNumber = String(lineName).match(/\d+/)?.[0] || 'default';
  const lineColor = STADTBAHN_CONFIG.lineStyles.colors[lineNumber] || 
                    STADTBAHN_CONFIG.lineStyles.colors.default;

  return new ol.style.Style({
    stroke: new ol.style.Stroke({
      color: lineColor,
      width: STADTBAHN_CONFIG.lineStyles.width,
      lineCap: 'round',
      lineJoin: 'round'
    })
  });
}

function styleStationFeature(feature) {
  // Determine station state
  let state = 'default';
  
  if (StadtbahnState.selection.startStation === feature) {
    state = 'selected_start';
  } else if (StadtbahnState.selection.endStation === feature) {
    state = 'selected_end';
  } else if (StadtbahnState.interaction.hoveredStation === feature) {
    state = 'hover';
  }

  const style = STADTBAHN_CONFIG.stationStyles[state];

  return new ol.style.Style({
    image: new ol.style.Circle({
      radius: style.radius,
      fill: new ol.style.Fill({ color: style.fillColor }),
      stroke: new ol.style.Stroke({ 
        color: style.strokeColor,
        width: style.strokeWidth
      })
    }),
    zIndex: state === 'hover' ? 1000 : 100
  });
}

function createTrainMarkerStyle() {
  return new ol.style.Style({
    image: new ol.style.Circle({
      radius: STADTBAHN_CONFIG.trainMarker.radius,
      fill: new ol.style.Fill({ color: STADTBAHN_CONFIG.trainMarker.fillColor }),
      stroke: new ol.style.Stroke({ 
        color: STADTBAHN_CONFIG.trainMarker.strokeColor,
        width: STADTBAHN_CONFIG.trainMarker.strokeWidth
      })
    }),
    zIndex: 10000
  });
}

function styleSelectedRoute() {
  return new ol.style.Style({
    stroke: new ol.style.Stroke({
      color: '#FFD700',           // Gold highlight
      width: 6,
      lineCap: 'round',
      lineJoin: 'round',
      lineDash: [5, 5]           // Dashed line
    })
  });
}

// ============================================================================
// MAP INTERACTIONS
// ============================================================================

function setupMapInteractions() {
  console.log('[INTERACTION] Setting up station selection...');

  // Pointer move handler for station hover
  StadtbahnState.map.on('pointermove', (event) => {
    const pixel = event.pixel;
    let cursorStyle = '';
    let hoveredFeature = null;

    StadtbahnState.map.forEachFeatureAtPixel(pixel, (feature, layer) => {
      if (layer === StadtbahnState.layers.stations) {
        cursorStyle = 'pointer';
        hoveredFeature = feature;
        return true;
      }
    });

    StadtbahnState.map.getTargetElement().style.cursor = cursorStyle;

    if (StadtbahnState.interaction.hoveredStation !== hoveredFeature) {
      StadtbahnState.interaction.hoveredStation = hoveredFeature;
      StadtbahnState.layers.stations.changed(); // Trigger re-render
    }
  });

  // Click handler for station selection
  StadtbahnState.map.on('click', (event) => {
    const pixel = event.pixel;

    StadtbahnState.map.forEachFeatureAtPixel(pixel, (feature, layer) => {
      if (layer === StadtbahnState.layers.stations) {
        handleStationSelection(feature);
        return true;
      }
    });
  });

  console.log('[INTERACTION] ✓ Station selection listeners registered');
}

function handleStationSelection(station) {
  const properties = station.getProperties();
  const stationName = properties.name || properties.station_name || properties.id || 'Unbekannte Station';

  console.log('[SELECTION] Station clicked:', stationName);

  // If this station is already selected, deselect it
  if (StadtbahnState.selection.startStation === station) {
    console.log('[SELECTION] Deselecting start station');
    StadtbahnState.selection.startStation = null;
    clearSelectedRoute();
  } else if (StadtbahnState.selection.endStation === station) {
    console.log('[SELECTION] Deselecting end station');
    StadtbahnState.selection.endStation = null;
    clearSelectedRoute();
  } else if (!StadtbahnState.selection.startStation) {
    // First click: set as start
    StadtbahnState.selection.startStation = station;
    console.log('[SELECTION] Set start station:', stationName);
    updateSimulationStatus(`Start: ${stationName}`, 'status-ready');
  } else if (!StadtbahnState.selection.endStation) {
    // Second click: set as end
    StadtbahnState.selection.endStation = station;
    console.log('[SELECTION] Set end station:', stationName);
    updateSimulationStatus(`Start → Ende: ${stationName}`, 'status-ready');
    
    // Try to find and visualize the route
    findAndVisuializeRoute();
    
    // Enable start button
    document.getElementById('start-button').disabled = false;
  } else {
    // Replace start with new selection
    StadtbahnState.selection.startStation = station;
    StadtbahnState.selection.endStation = null;
    clearSelectedRoute();
    console.log('[SELECTION] Reset: Set new start station:', stationName);
    updateSimulationStatus(`Start: ${stationName}`, 'status-ready');
    document.getElementById('start-button').disabled = true;
  }

  // Refresh station layer
  StadtbahnState.layers.stations.changed();
}

function findAndVisuializeRoute() {
  const startCoord = StadtbahnState.selection.startStation.getGeometry().getCoordinates();
  const endCoord = StadtbahnState.selection.endStation.getGeometry().getCoordinates();

  console.log('[ROUTING] Finding route between stations...');

  // Find all line segments that pass near or through these stations
  let shortestPath = null;
  let shortestDistance = Infinity;

  for (const lineFeature of StadtbahnState.data.allLineFeatures) {
    const lineGeometry = lineFeature.getGeometry();
    if (lineGeometry.getType() !== 'LineString') continue;

    const lineCoords = lineGeometry.getCoordinates();
    
    // Find closest point on line to start station
    const startIndex = findNearestPointOnLine(startCoord, lineCoords);
    // Find closest point on line to end station
    const endIndex = findNearestPointOnLine(endCoord, lineCoords);

    if (startIndex !== -1 && endIndex !== -1) {
      const minIndex = Math.min(startIndex, endIndex);
      const maxIndex = Math.max(startIndex, endIndex);
      
      // Extract the path between the two indices
      const pathCoords = lineCoords.slice(minIndex, maxIndex + 1);
      const pathDistance = calculatePathDistance(pathCoords);

      if (pathDistance < shortestDistance) {
        shortestDistance = pathDistance;
        shortestPath = {
          coordinates: pathCoords,
          lineFeature: lineFeature,
          distance: pathDistance
        };
      }
    }
  }

  if (shortestPath) {
    StadtbahnState.selection.selectedRoute = shortestPath;
    visualizeRoute(shortestPath);
    console.log('[ROUTING] ✓ Route found:', Math.round(shortestPath.distance), 'meters');
  } else {
    console.warn('[ROUTING] ✗ No route found between stations');
    updateSimulationStatus('Fehler: Keine Route zwischen Stationen gefunden', 'status-error');
  }
}

function visualizeRoute(routeData) {
  const format = new ol.format.GeoJSON();
  const routeGeometry = new ol.geom.LineString(routeData.coordinates);
  
  const routeFeature = new ol.Feature({
    geometry: routeGeometry
  });
  routeFeature.setStyle(styleSelectedRoute());

  StadtbahnState.layers.routePath.getSource().clear();
  StadtbahnState.layers.routePath.getSource().addFeature(routeFeature);

  console.log('[ROUTING] Route visualization updated');
}

function clearSelectedRoute() {
  StadtbahnState.selection.selectedRoute = null;
  StadtbahnState.layers.routePath.getSource().clear();
  document.getElementById('start-button').disabled = true;
  console.log('[SELECTION] Route cleared');
}

function findNearestPointOnLine(point, lineCoordinates) {
  let minDistance = Infinity;
  let closestIndex = -1;

  for (let i = 0; i < lineCoordinates.length; i++) {
    const coord = lineCoordinates[i];
    const distance = Math.sqrt(
      Math.pow(coord[0] - point[0], 2) + Math.pow(coord[1] - point[1], 2)
    );

    if (distance < minDistance) {
      minDistance = distance;
      closestIndex = i;
    }
  }

  return closestIndex;
}

function calculatePathDistance(coordinates) {
  let total = 0;
  for (let i = 0; i < coordinates.length - 1; i++) {
    const dx = coordinates[i + 1][0] - coordinates[i][0];
    const dy = coordinates[i + 1][1] - coordinates[i][1];
    total += Math.sqrt(dx * dx + dy * dy);
  }
  return total;
}

// ============================================================================
// DATA LOADING
// ============================================================================

async function loadStadtbahnData() {
  console.log('[DATA] Loading line data...');
  updateSimulationStatus('Lade Linien...', 'status-running');

  try {
    const response = await fetch(STADTBAHN_CONFIG.dataFiles.lines);
    
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const geojsonData = await response.json();
    
    if (!geojsonData || !geojsonData.features || geojsonData.features.length === 0) {
      throw new Error('GeoJSON is empty');
    }

    const format = new ol.format.GeoJSON();
    const features = format.readFeatures(geojsonData, {
      dataProjection: 'EPSG:4326',
      featureProjection: 'EPSG:3857'
    });

    StadtbahnState.data.allLineFeatures = features;
    StadtbahnState.data.lineFeaturesByIndex = features;
    StadtbahnState.data.isLinesLoaded = true;

    StadtbahnState.layers.stadtbahnLines.getSource().addFeatures(features);
    populateLineSelector(features);

    const extent = StadtbahnState.layers.stadtbahnLines.getSource().getExtent();
    if (extent && extent.every(val => isFinite(val))) {
      StadtbahnState.view.fit(extent, { 
        padding: [80, 80, 80, 80], 
        duration: 1000,
        maxZoom: 15
      });
    }

    console.log('[DATA] ✓ Lines loaded:', features.length);
    checkDataLoadingComplete();

  } catch (error) {
    console.error('[DATA] ✗ Lines failed:', error);
    updateSimulationStatus('Fehler: Linien laden fehlgeschlagen', 'status-error');
    StadtbahnState.data.isLinesLoaded = false;
  }
}

async function loadStationData() {
  console.log('[DATA] Loading station data...');

  try {
    const response = await fetch(STADTBAHN_CONFIG.dataFiles.stations);
    
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const geojsonData = await response.json();
    
    if (!geojsonData || !geojsonData.features || geojsonData.features.length === 0) {
      throw new Error('GeoJSON is empty');
    }

    const format = new ol.format.GeoJSON();
    const features = format.readFeatures(geojsonData, {
      dataProjection: 'EPSG:4326',
      featureProjection: 'EPSG:3857'
    });

    StadtbahnState.data.stationFeatures = features;
    StadtbahnState.data.isStationsLoaded = true;

    StadtbahnState.layers.stations.getSource().addFeatures(features);

    console.log('[DATA] ✓ Stations loaded:', features.length);
    checkDataLoadingComplete();

  } catch (error) {
    console.error('[DATA] ✗ Stations failed:', error);
    StadtbahnState.data.isStationsLoaded = false;
  }
}

function checkDataLoadingComplete() {
  if (StadtbahnState.data.isLinesLoaded) {
    const lineCount = StadtbahnState.data.allLineFeatures.length;
    const stationCount = StadtbahnState.data.stationFeatures.length;
    
    updateSimulationStatus(`Bereit: ${lineCount} Linien, ${stationCount} Stationen`, 'status-ready');
    console.log('[DATA] ✓ All data loaded');
  }
}

function populateLineSelector(features) {
  const selector = document.getElementById('line-selector');
  selector.innerHTML = '';

  features.forEach((feature, index) => {
    const properties = feature.getProperties();
    const lineName = properties.name || properties.line || `Linie ${index + 1}`;
    
    const option = document.createElement('option');
    option.value = index;
    option.textContent = lineName;
    selector.appendChild(option);
  });

  if (features.length > 0) {
    selector.selectedIndex = 0;
  }
}

// ============================================================================
// STADTBAHN ANIMATION ENGINE
// ============================================================================

function startStadtbahnAnimation() {
  console.log('[SIMULATION] Start button clicked');

  if (!StadtbahnState.data.isLinesLoaded) {
    console.error('[SIMULATION] ✗ Data not loaded');
    return;
  }

  let animationCoordinates = null;

  // Use point-to-point route if stations selected, otherwise full line
  if (StadtbahnState.selection.startStation && StadtbahnState.selection.endStation && 
      StadtbahnState.selection.selectedRoute) {
    animationCoordinates = StadtbahnState.selection.selectedRoute.coordinates;
    console.log('[SIMULATION] Using point-to-point route:', animationCoordinates.length, 'points');
  } else {
    // Fallback: use selected line
    const selector = document.getElementById('line-selector');
    const selectedIndex = parseInt(selector.value);

    if (isNaN(selectedIndex) || !StadtbahnState.data.lineFeaturesByIndex[selectedIndex]) {
      console.error('[SIMULATION] Invalid selection');
      return;
    }

    const lineGeometry = StadtbahnState.data.lineFeaturesByIndex[selectedIndex].getGeometry();
    if (lineGeometry.getType() !== 'LineString') return;

    animationCoordinates = lineGeometry.getCoordinates();
    console.log('[SIMULATION] Using full line:', animationCoordinates.length, 'points');
  }

  if (!animationCoordinates || animationCoordinates.length < 2) {
    console.error('[SIMULATION] Invalid coordinates');
    return;
  }

  // Stop previous animation
  if (StadtbahnState.animation.isRunning) {
    stopStadtbahnAnimation();
  }

  // Create train marker
  const trainFeature = new ol.Feature({
    geometry: new ol.geom.Point(animationCoordinates[0])
  });
  trainFeature.setStyle(createTrainMarkerStyle());

  StadtbahnState.layers.trainMarker.getSource().clear();
  StadtbahnState.layers.trainMarker.getSource().addFeature(trainFeature);

  // Update state
  StadtbahnState.animation.isRunning = true;
  StadtbahnState.animation.trainFeature = trainFeature;
  StadtbahnState.animation.startTime = Date.now();

  // Update UI
  document.getElementById('start-button').disabled = true;
  document.getElementById('stop-button').disabled = false;
  updateSimulationStatus('Simulation läuft...', 'status-running');

  console.log('[SIMULATION] ✓ Animation started');
  animateTrainMovement(animationCoordinates);
}

function animateTrainMovement(coordinates) {
  const animate = () => {
    if (!StadtbahnState.animation.isRunning) return;

    const elapsed = Date.now() - StadtbahnState.animation.startTime;
    const progress = Math.min(elapsed / STADTBAHN_CONFIG.simulation.durationMs, 1.0);

    const currentPosition = getPositionAlongLine(coordinates, progress);

    StadtbahnState.animation.trainFeature.getGeometry().setCoordinates(currentPosition);

    StadtbahnState.view.animate({
      center: currentPosition,
      zoom: STADTBAHN_CONFIG.simulation.cameraFollowZoom,
      duration: STADTBAHN_CONFIG.simulation.cameraFollowSmoothing
    });

    if (progress < 1.0) {
      StadtbahnState.animation.animationFrameId = requestAnimationFrame(animate);
    } else {
      finishStadtbahnAnimation();
    }
  };

  animate();
}

function getPositionAlongLine(coordinates, progress) {
  let totalLength = 0;
  const segments = [];

  for (let i = 0; i < coordinates.length - 1; i++) {
    const start = coordinates[i];
    const end = coordinates[i + 1];
    const segmentLength = Math.sqrt(
      Math.pow(end[0] - start[0], 2) + Math.pow(end[1] - start[1], 2)
    );
    
    segments.push({ start, end, length: segmentLength });
    totalLength += segmentLength;
  }

  const targetDistance = totalLength * progress;
  let accumulatedDistance = 0;

  for (const segment of segments) {
    if (accumulatedDistance + segment.length >= targetDistance) {
      const segmentProgress = (targetDistance - accumulatedDistance) / segment.length;
      return [
        segment.start[0] + (segment.end[0] - segment.start[0]) * segmentProgress,
        segment.start[1] + (segment.end[1] - segment.start[1]) * segmentProgress
      ];
    }
    accumulatedDistance += segment.length;
  }

  return coordinates[coordinates.length - 1];
}

function stopStadtbahnAnimation() {
  console.log('[SIMULATION] Stopping animation');

  if (StadtbahnState.animation.animationFrameId) {
    cancelAnimationFrame(StadtbahnState.animation.animationFrameId);
    StadtbahnState.animation.animationFrameId = null;
  }

  StadtbahnState.layers.trainMarker.getSource().clear();
  StadtbahnState.animation.isRunning = false;

  document.getElementById('start-button').disabled = false;
  document.getElementById('stop-button').disabled = true;
  updateSimulationStatus('Bereit', 'status-ready');
}

function finishStadtbahnAnimation() {
  console.log('[SIMULATION] Animation complete');
  stopStadtbahnAnimation();
}

// ============================================================================
// UI CONTROLS
// ============================================================================

function setupUserInterface() {
  document.getElementById('start-button').addEventListener('click', startStadtbahnAnimation);
  document.getElementById('stop-button').addEventListener('click', stopStadtbahnAnimation);
  console.log('[UI] ✓ Event listeners registered');
}

function updateSimulationStatus(message, statusClass) {
  const statusElement = document.getElementById('simulation-status');
  statusElement.textContent = message;
  statusElement.className = statusClass;
}

// ============================================================================
// APPLICATION ENTRY POINT
// ============================================================================

async function initializeStadtbahnSimulator() {
  console.log('[APP] Starting Kiel Stadtbahn Simulator...');

  if (typeof ol === 'undefined') {
    console.error('[APP] ✗ OpenLayers not loaded');
    updateSimulationStatus('FEHLER: OpenLayers nicht geladen', 'status-error');
    return;
  }

  initializeMap();
  setupUserInterface();
  
  await Promise.all([
    loadStadtbahnData(),
    loadStationData()
  ]);

  console.log('[APP] ✓ Simulator ready');
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initializeStadtbahnSimulator);
} else {
  initializeStadtbahnSimulator();
}
