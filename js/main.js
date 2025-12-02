/* js/main.js
   Merged main script: initializes Leaflet map, renders lines & stations,
   uses Worker (js/worker.js) to build graph and compute routes,
   and animates a moving marker along computed route.
*/

let map;
let routeLayer = null;
let movingMarker = null;
let worker = null;
let nodesReady = false;
let uiMarkers = [];
let currentStart = null;
let currentEnd = null;

/* ---------- Map init ---------- */
function initMap() {
  map = L.map('map', { zoomControl: true }).setView([54.3233, 10.1228], 13);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap contributors'
  }).addTo(map);

  map.on('click', e => {
    handleMapClick([e.latlng.lng, e.latlng.lat]);
  });

  const clearBtn = document.getElementById('clearBtn');
  if (clearBtn) clearBtn.addEventListener('click', clearRoute);
  const swapBtn = document.getElementById('swapBtn');
  if (swapBtn) swapBtn.addEventListener('click', swapStartEnd);
}

/* ---------- UI handlers (start/end selection) ---------- */
function handleMapClick(coordLonLat) {
  if (!nodesReady) {
    alert('Data still loading — please wait.');
    return;
  }
  if (!currentStart) {
    currentStart = { coord: coordLonLat };
    const m = L.circleMarker([coordLonLat[1], coordLonLat[0]], { radius:6, color:'#2b7', fill:true }).addTo(map).bindPopup('Start').openPopup();
    uiMarkers.push(m);
  } else if (!currentEnd) {
    currentEnd = { coord: coordLonLat };
    const m = L.circleMarker([coordLonLat[1], coordLonLat[0]], { radius:6, color:'#d33', fill:true }).addTo(map).bindPopup('End').openPopup();
    uiMarkers.push(m);
    requestRoute();
  } else {
    clearRoute();
    currentStart = { coord: coordLonLat };
    const m = L.circleMarker([coordLonLat[1], coordLonLat[0]], { radius:6, color:'#2b7', fill:true }).addTo(map).bindPopup('Start').openPopup();
    uiMarkers.push(m);
  }
}

function clearRoute() {
  uiMarkers.forEach(m => map.removeLayer(m));
  uiMarkers = [];
  if (routeLayer) { map.removeLayer(routeLayer); routeLayer = null; }
  if (movingMarker) { map.removeLayer(movingMarker); movingMarker = null; }
  currentStart = null; currentEnd = null;

  // reset station styles if present
  if (typeof stationsLayer !== 'undefined' && stationsLayer && stationsLayer.eachLayer) {
    stationsLayer.eachLayer(l => {
      if (stationsLayer.resetStyle) stationsLayer.resetStyle(l);
      else l.setStyle({ radius:5, fillColor:'#fff', color:'#222' });
    });
  }
}

function swapStartEnd() {
  if (!currentStart && !currentEnd) return;
  [currentStart, currentEnd] = [currentEnd, currentStart];
  uiMarkers.forEach(m => map.removeLayer(m));
  uiMarkers = [];
  if (currentStart) {
    const m = L.circleMarker([currentStart.coord[1], currentStart.coord[0]], { radius:6, color:'#2b7', fill:true }).addTo(map).bindPopup('Start');
    uiMarkers.push(m);
  }
  if (currentEnd) {
    const m = L.circleMarker([currentEnd.coord[1], currentEnd.coord[0]], { radius:6, color:'#d33', fill:true }).addTo(map).bindPopup('End');
    uiMarkers.push(m);
    requestRoute();
  }
}

/* ---------- Animation ---------- */
function requestRoute() {
  if (!worker || !currentStart || !currentEnd) return;
  const loader = document.getElementById('loader');
  if (loader) loader.style.display = 'block';
  worker.postMessage({ type: 'route', payload: { start: { coord: currentStart.coord }, end: { coord: currentEnd.coord } } });
}

function animateRoute(coords) {
  const loader = document.getElementById('loader');
  if (loader) loader.style.display = 'none';
  if (routeLayer) map.removeLayer(routeLayer);
  const latlngs = coords.map(c => [c[1], c[0]]);
  routeLayer = L.polyline(latlngs, { color: '#ff7800', weight: 5, opacity: 0.95 }).addTo(map);
  map.fitBounds(routeLayer.getBounds(), { padding: [50,50] });

  if (movingMarker) map.removeLayer(movingMarker);
  movingMarker = L.marker(latlngs[0], { riseOnHover:true }).addTo(map);

  const dists = [0];
  for (let i=1;i<latlngs.length;i++){
    dists[i] = dists[i-1] + map.distance(latlngs[i-1], latlngs[i]);
  }
  const total = dists[dists.length-1];
  const speedMetersPerSec = parseFloat(document.getElementById('speedSelect')?.value) || 10;
  const duration = Math.max(1000, total / speedMetersPerSec * 1000);

  let startTs = null;
  function step(ts) {
    if (!startTs) startTs = ts;
    const elapsed = ts - startTs;
    const frac = Math.min(1, elapsed / duration);
    const targetDist = frac * total;
    let i = 0;
    while (i < dists.length - 1 && dists[i+1] < targetDist) i++;
    const denom = (dists[i+1] - dists[i]) || 1;
    const segFrac = (targetDist - dists[i]) / denom;
    const lat = latlngs[i][0] + (latlngs[i+1][0] - latlngs[i][0]) * segFrac;
    const lng = latlngs[i][1] + (latlngs[i+1][1] - latlngs[i][1]) * segFrac;
    movingMarker.setLatLng([lat, lng]);
    if ((elapsed % 250) < 16) {
      map.panTo([lat, lng], { animate: true, duration: 0.22 });
    }
    if (frac < 1) requestAnimationFrame(step);
  }
  requestAnimationFrame(step);
}

/* ---------- Rendering helpers (lines & stations) ---------- */
// --- Data loading + rendering (main.js) ---

// global layers
let linesLayer = null;
let stationsLayer = null;
const lineColorMap = {}; // routeKey -> color

// deterministic palette chooser
function pickColorForKey(key) {
  const palette = [
    '#1f78b4','#33a02c','#e31a1c','#ff7f00',
    '#6a3d9a','#b15928','#a6cee3','#b2df8a',
    '#fb9a99','#fdbf6f'
  ];
  if (!key) return '#333';
  if (!lineColorMap[key]) {
    lineColorMap[key] = palette[Object.keys(lineColorMap).length % palette.length];
  }
  return lineColorMap[key];
}

// Render lines and stations; show each line with its own color
function renderData(stations, lines) {
  console.log('renderData: called');
  console.log('renderData: lines.features =', (lines && lines.features) ? lines.features.length : 0);
  console.log('renderData: stations.features =', (stations && stations.features) ? stations.features.length : 0);

  // defensive: if there's an existing layer for lines/stations, remove it once
  if (linesLayer) { map.removeLayer(linesLayer); linesLayer = null; }
  if (stationsLayer) { map.removeLayer(stationsLayer); stationsLayer = null; }

  // Build lineColorMap keys by extracting route id/name from each feature so legend/order is stable
  if (lines && Array.isArray(lines.features)) {
    lines.features.forEach((f, idx) => {
      // pick property name here that identifies the route; adjust if your GeoJSON uses a different prop
      const key = (f.properties && (f.properties.id || f.properties.line_id || f.properties.name)) || `line-${idx}`;
      pickColorForKey(key); // ensure mapping exists
    });
  }

  // Add all lines in a single L.geoJSON call (this draws all features)
  if (lines && Array.isArray(lines.features) && lines.features.length) {
    linesLayer = L.geoJSON(lines, {
      style: function(feature) {
        // pick the same key we used above
        const key = (feature.properties && (feature.properties.id || feature.properties.line_id || feature.properties.name)) || null;
        return {
          color: pickColorForKey(key),
          weight: 4,
          opacity: 0.95
        };
      },
      onEachFeature: function(feature, layer) {
        const name = (feature.properties && (feature.properties.name || feature.properties.id || feature.properties.line_id)) || 'Line';
        layer.bindPopup(name);
      }
    }).addTo(map);

    console.log('renderData: linesLayer added (features):', lines.features.length);
  } else {
    console.warn('renderData: no line features to render');
  }

  // Add stations (points)
  if (stations && Array.isArray(stations.features) && stations.features.length) {
    stationsLayer = L.geoJSON(stations, {
      pointToLayer: function(feature, latlng) {
        return L.circleMarker(latlng, {
          radius: 5,
          fillColor: '#fff',
          color: '#222',
          weight: 1,
          fillOpacity: 0.95
        });
      },
      onEachFeature: function(feature, layer) {
        const label = (feature.properties && (feature.properties.name || feature.properties.id)) || 'Stop';
        layer.bindTooltip(label, { direction: 'top' });
        layer.on('click', () => {
          // use station feature click to select start/end
          selectStation(feature, layer);
        });
      }
    }).addTo(map);
    console.log('renderData: stationsLayer added (features):', stations.features.length);
  }

  // rebuild legend so user can see all lines and colors (simple DOM control)
  addLineLegend();
}

// simple legend control (re-creates on every render)
function addLineLegend() {
  if (map._lineLegend) { map.removeControl(map._lineLegend); map._lineLegend = null; }
  const legend = L.control({ position: 'bottomright' });
  legend.onAdd = function() {
    const div = L.DomUtil.create('div', 'line-legend');
    div.style.background = 'rgba(255,255,255,0.95)';
    div.style.padding = '6px';
    div.style.borderRadius = '6px';
    const entries = Object.keys(lineColorMap).map(k => {
      const color = lineColorMap[k];
      return `<div style="display:flex;align-items:center;margin:2px 0;">
                <span style="width:16px;height:10px;margin-right:6px;background:${color};border:1px solid #ccc;"></span>
                <span style="font-size:12px">${k}</span>
              </div>`;
    }).join('');
    div.innerHTML = entries || '<div style="opacity:0.8">No lines</div>';
    return div;
  };
  legend.addTo(map);
  map._lineLegend = legend;
}

/* ---------- Station selection (start/end) ---------- */
function selectStation(feature, layer) {
  if (!stationsLayer) return;
  stationsLayer.eachLayer(l => {
    if (stationsLayer.resetStyle) stationsLayer.resetStyle(l);
    else l.setStyle({ radius:5, fillColor:'#fff', color:'#222' });
  });

  layer.setStyle({ radius:7, fillColor: '#ff0', color:'#000' });

  const id = (feature.properties && feature.properties.id) || null;
  const coord = feature.geometry && feature.geometry.coordinates ? feature.geometry.coordinates : null;

  if (!currentStart) {
    currentStart = id ? { id, coord } : { coord };
    layer.bindPopup('Start: ' + (feature.properties && (feature.properties.name || id) || '')).openPopup();
  } else if (!currentEnd) {
    currentEnd = id ? { id, coord } : { coord };
    layer.bindPopup('End: ' + (feature.properties && (feature.properties.name || id) || '')).openPopup();
    if (worker) {
      worker.postMessage({ type: 'route', payload: { start: currentStart.id ? { id: currentStart.id } : { coord: currentStart.coord }, end: currentEnd.id ? { id: currentEnd.id } : { coord: currentEnd.coord } } });
    }
  } else {
    clearRoute();
    currentStart = id ? { id, coord } : { coord };
    layer.bindPopup('Start: ' + (feature.properties && (feature.properties.name || id) || '')).openPopup();
  }
}

/* ---------- Worker setup & data loading ---------- */
function setupWorkerAndLoadData() {
  worker = new Worker('js/worker.js');
  worker.onmessage = (ev) => {
    const m = ev.data;
    if (m.type === 'built') {
      console.log('Graph built (nodes):', m.nodesCount);
      nodesReady = true;
      const loader = document.getElementById('loader');
      if (loader) loader.style.display = 'none';
    } else if (m.type === 'route') {
      if (m.ok) animateRoute(m.coords);
      else console.warn('Route not found:', m.reason);
    } else if (m.type === 'debug') {
      console.log('Worker debug:', m.msg);
    }
  };

  const loader = document.getElementById('loader');
  if (loader) loader.style.display = 'block';

  Promise.all([
    fetch('data/stations.geojson').then(r => { console.log('fetch stations', r.status); return r.json(); }),
    fetch('data/lines.geojson').then(r => { console.log('fetch lines', r.status); return r.json(); })
  ]).then(([stations, lines]) => {
    // Debug logs so you can see counts and sample coords
    console.log('setupWorkerAndLoadData: stations.features:', (stations.features||[]).length);
    console.log('setupWorkerAndLoadData: lines.features:', (lines.features||[]).length);
    if (lines.features && lines.features.length) {
      console.log('sample line 0 coords:', lines.features[0].geometry && lines.features[0].geometry.coordinates && lines.features[0].geometry.coordinates.slice(0,3));
    }

    // Render everything on the map (draws all features)
    renderData(stations, lines);

    // THEN send the data to worker to build a routing graph (worker handles routing)
    worker.postMessage({ type: 'build', payload: { stations, lines } });
  }).catch(err => {
    console.error('data fetch failed', err);
    if (loader) loader.style.display = 'none';
  });
}

/* ---------- DOM Ready ---------- */
document.addEventListener('DOMContentLoaded', () => {
  initMap();
  setupWorkerAndLoadData();
});
