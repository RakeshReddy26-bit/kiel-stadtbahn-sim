// Main UI and map logic — keeps heavy preprocessing in worker.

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

  document.getElementById('clearBtn').addEventListener('click', clearRoute);
  document.getElementById('swapBtn').addEventListener('click', swapStartEnd);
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
  document.getElementById('loader').style.display = 'block';
  worker.postMessage({ type: 'route', payload: { start: { coord: currentStart.coord }, end: { coord: currentEnd.coord } } });
}

function animateRoute(coords) {
  document.getElementById('loader').style.display = 'none';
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
  const speedMetersPerSec = parseFloat(document.getElementById('speedSelect').value) || 10;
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
    // pan periodically to reduce cost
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
      document.getElementById('loader').style.display = 'none';
      console.log('Graph built (nodes):', m.nodesCount);
    } else if (m.type === 'route') {
      document.getElementById('loader').style.display = 'none';
      if (m.ok && m.coords) animateRoute(m.coords);
      else alert('No route found: ' + (m.reason || 'unknown'));
    }
  };

  document.getElementById('loader').style.display = 'block';
  Promise.all([
    fetch('data/stations.geojson').then(r => r.json()).catch(() => ({ type: 'FeatureCollection', features: [] })),
    fetch('data/lines.geojson').then(r => r.json()).catch(() => ({ type: 'FeatureCollection', features: [] }))
  ]).then(([stations, lines]) => {
    worker.postMessage({ type: 'build', payload: { stations, lines } });
  }).catch(err => {
    document.getElementById('loader').style.display = 'none';
    console.error('Data load failed', err);
  });
}

document.addEventListener('DOMContentLoaded', () => {
  initMap();
  setupWorkerAndLoadData();
});

// js/worker.js
// Worker: builds a lightweight station graph and handles shortest-path routing.
// Uses a simple haversine distance and Dijkstra; designed to keep heavy work off main thread.

const R = 6371000;

function haversine([lon1, lat1], [lon2, lat2]) {
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a = Math.sin(dLat/2)**2 + Math.cos(lat1*toRad) * Math.cos(lat2*toRad) * Math.sin(dLon/2)**2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
  return R * c;
}

let nodes = []; // array of { id, coord: [lon,lat], props }
let adj = {};   // id -> [{to, weight, meta}]
let nodesById = {};

function addNode(id, coord, props = {}) {
  nodes.push({ id, coord, props });
  adj[id] = adj[id] || [];
}

function buildGraph(payload) {
  nodes = [];
  adj = {};
  nodesById = {};

  const stations = payload.stations && payload.stations.features ? payload.stations.features : [];
  stations.forEach((f, i) => {
    const id = f.properties && f.properties.id ? String(f.properties.id) : `s${i}`;
    addNode(id, f.geometry.coordinates, f.properties || {});
  });

  // If lines provided, connect stations that are near each line sequentially
  const lines = payload.lines && payload.lines.features ? payload.lines.features : [];
  if (lines.length && nodes.length) {
    // Naive approach: for each line, find stations within threshold and connect them in order
    lines.forEach(line => {
      const coords = line.geometry.coordinates;
      const nearby = [];
      nodes.forEach(n => {
        let minDist = Infinity, bestIdx = 0;
        for (let i=0;i<coords.length-1;i++){
          const d = pointToSegmentDistance(n.coord, coords[i], coords[i+1]);
          if (d < minDist) { minDist = d; bestIdx = i; }
        }
        if (minDist <= 80) nearby.push({ id: n.id, idx: bestIdx });
      });
      if (nearby.length < 2) return;
      nearby.sort((a,b) => a.idx - b.idx);
      for (let i=0;i<nearby.length-1;i++){
        const a = nearby[i].id, b = nearby[i+1].id;
        const weight = haversine(nodesById[a].coord, nodesById[b].coord);
        adj[a] = adj[a] || [];
        adj[b] = adj[b] || [];
        adj[a].push({ to: b, weight, meta: { line: line.properties && line.properties.name }});
        adj[b].push({ to: a, weight, meta: { line: line.properties && line.properties.name }});
      }
    });
  }

  // create nodesById map and also ensure isolated nodes have adj entries
  nodes.forEach(n => {
    nodesById[n.id] = n;
    adj[n.id] = adj[n.id] || [];
  });

  postMessage({ type: 'built', nodesCount: nodes.length });
}

// approximate distance (meters) from point p to segment a-b (lon,lat)
function pointToSegmentDistance(p, a, b) {
  const metersPerDegLat = 111320;
  const latAvg = (p[1] + a[1] + b[1]) / 3;
  const metersPerDegLon = 111320 * Math.cos(latAvg * Math.PI/180);
  const px = (p[0] - a[0]) * metersPerDegLon;
  const py = (p[1] - a[1]) * metersPerDegLat;
  const bx = (b[0] - a[0]) * metersPerDegLon;
  const by = (b[1] - a[1]) * metersPerDegLat;
  const t = Math.max(0, Math.min(1, (px*bx + py*by) / (bx*bx + by*by || 1)));
  const projx = a[0]*metersPerDegLon + bx * t;
  const projy = a[1]*metersPerDegLat + by * t;
  const dx = (p[0]*metersPerDegLon) - projx;
  const dy = (p[1]*metersPerDegLat) - projy;
  return Math.sqrt(dx*dx + dy*dy);
}

function findNearestNodeByCoord(coord) {
  let best = null, bestDist = Infinity;
  nodes.forEach(n => {
    const d = haversine(coord, n.coord);
    if (d < bestDist) { bestDist = d; best = n; }
  });
  return best;
}

function dijkstra(startId, endId) {
  const dist = {};
  const prev = {};
  const Q = new Set();

  nodes.forEach(n => {
    dist[n.id] = Infinity;
    Q.add(n.id);
  });
  dist[startId] = 0;

  while (Q.size) {
    // extract min
    let u = null, min = Infinity;
    for (const id of Q) {
      if (dist[id] < min) { min = dist[id]; u = id; }
    }
    if (!u) break;
    Q.delete(u);
    if (u === endId) break;
    (adj[u] || []).forEach(e => {
      const alt = dist[u] + e.weight;
      if (alt < dist[e.to]) {
        dist[e.to] = alt;
        prev[e.to] = u;
      }
    });
  }

  if (!prev[endId] && startId !== endId) return null;
  const path = [];
  let cur = endId;
  while (cur) {
    path.push(cur);
    if (cur === startId) break;
    cur = prev[cur];
  }
  path.reverse();
  return path;
}

onmessage = (ev) => {
  const m = ev.data;
  if (m.type === 'build') {
    buildGraph(m.payload);
  } else if (m.type === 'route') {
    const { start, end } = m.payload;
    const startNode = findNearestNodeByCoord(start.coord);
    const endNode = findNearestNodeByCoord(end.coord);
    if (!startNode || !endNode) {
      postMessage({ type: 'route', ok: false, reason: 'Invalid start or end coordinates' });
      return;
    }
    const path = dijkstra(startNode.id, endNode.id);
    if (!path) {
      postMessage({ type: 'route', ok: false, reason: 'No path found' });
      return;
    }
    const coords = path.map(id => nodesById[id].coord);
    postMessage({ type: 'route', ok: true, coords });
  }
};