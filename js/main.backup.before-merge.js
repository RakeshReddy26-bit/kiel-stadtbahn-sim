/* js/main.js
   Main thread app: initializes Leaflet map, spawns worker, loads GeoJSON async,
   handles clicks to pick start/end, and animates returned routes.
*/

let map;
let routeLayer = null;
let movingMarker = null;
let worker = null;
let nodesReady = false;
let uiMarkers = [];
let currentStart = null;
let currentEnd = null;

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

function setupWorkerAndLoadData() {
  worker = new Worker('js/worker.js');
  worker.onmessage = (ev) => {
    const m = ev.data;
    if (m.type === 'built') {
      nodesReady = true;
      const loader = document.getElementById('loader');
      if (loader) loader.style.display = 'none';
      console.log('Graph built (nodes):', m.nodesCount);
    } else if (m.type === 'route') {
      const loader = document.getElementById('loader');
      if (loader) loader.style.display = 'none';
      if (m.ok && m.coords) animateRoute(m.coords);
      else alert('No route found: ' + (m.reason || 'unknown'));
    }
  };

  const loader = document.getElementById('loader');
  if (loader) loader.style.display = 'block';
  Promise.all([
    fetch('data/stations.geojson').then(r => r.json()).catch(() => ({ type: 'FeatureCollection', features: [] })),
    fetch('data/lines.geojson').then(r => r.json()).catch(() => ({ type: 'FeatureCollection', features: [] }))
  ]).then(([stations, lines]) => {
    worker.postMessage({ type: 'build', payload: { stations, lines } });
  }).catch(err => {
    const loader = document.getElementById('loader');
    if (loader) loader.style.display = 'none';
    console.error('Data load failed', err);
  });
}

document.addEventListener('DOMContentLoaded', () => {
  initMap();
  setupWorkerAndLoadData();
});
