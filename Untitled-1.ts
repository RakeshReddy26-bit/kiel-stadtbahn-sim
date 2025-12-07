// js/worker.js
// Simple web worker for building a graph and running Dijkstra routing.
// If you want to use Turf for robust intersection detection, place turf.min.js in js/ and uncomment importScripts line.
// importScripts('js/turf.min.js');

const R = 6371000; // earth radius meters

function haversine([lon1, lat1], [lon2, lat2]) {
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a = Math.sin(dLat/2)**2 + Math.cos(lat1*toRad) * Math.cos(lat2*toRad) * Math.sin(dLon/2)**2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
  return R * c;
}

let nodes = []; // { id, coord: [lon,lat], props }
let adj = {};   // id -> [{to, weight, meta}]

function addNode(id, coord, props = {}) {
  nodes.push({ id, coord, props });
  adj[id] = adj[id] || [];
}

function addEdge(a, b, meta = {}) {
  const weight = haversine(nodesById[a].coord, nodesById[b].coord);
  adj[a].push({ to: b, weight, meta });
  adj[b].push({ to: a, weight, meta });
}

let nodesById = {}; // convenience map

function buildGraph(payload) {
  // payload: { stations: FeatureCollection (Point), lines: FeatureCollection (LineString) optional }
  nodes = [];
  adj = {};
  nodesById = {};
  const stations = payload.stations && payload.stations.features ? payload.stations.features : [];
  // Add stations as nodes
  stations.forEach((f, i) => {
    const id = f.properties && f.properties.id ? String(f.properties.id) : `s${i}`;
    const coord = f.geometry.coordinates;
    addNode(id, coord, f.properties || {});
  });

  // Build nodesById map immediately so edge construction can reference nodesById
  nodesById = {};
  nodes.forEach(n => nodesById[n.id] = n);

  // Add simple line-based edges: snap by closest station endpoints if lines provided
  const lines = payload.lines && payload.lines.features ? payload.lines.features : [];
  if (lines.length > 0 && nodes.length > 0) {
    // Build quick KNN: for each line, for each station, if it's near the line (10-50m), collect order by projection
    // Here we'll make a naive approach: for each line, project each station and keep those within 80m, then order by projection along line.
    lines.forEach((line) => {
      const coords = line.geometry.coordinates;
      // For each node, find nearest segment distance and projection index
      const nearby = [];
      nodes.forEach(n => {
        // compute min distance to line segments
        let minDist = Infinity;
        let bestK = 0;
        for (let i=0; i<coords.length-1; i++){
          const a = coords[i], b = coords[i+1];
          // project n.coord onto segment ab; compute distance (Haversine approx OK for local)
          const dist = pointToSegmentDistance(n.coord, a, b);
          if (dist < minDist) { minDist = dist; bestK = i; }
        }
        if (minDist <= 80) nearby.push({ nodeId: n.id, minDist, bestK });
      });
      // If no stations were close, skip. Otherwise order them by their position along line (approx by index)
      if (nearby.length <= 1) return;
      nearby.sort((A,B) => A.bestK - B.bestK);
      // Connect sequential nearby stations along this line
      for (let i=0; i<nearby.length-1; i++){
        const a = nearby[i].nodeId, b = nearby[i+1].nodeId;
        // Ensure nodes exist in adj
        adj[a] = adj[a] || [];
        adj[b] = adj[b] || [];
        const weight = haversine(nodesById[a].coord, nodesById[b].coord);
        adj[a].push({ to: b, weight, meta: { line: line.properties && line.properties.name } });
        adj[b].push({ to: a, weight, meta: { line: line.properties && line.properties.name } });
      }
    });
  } else {
    // If no lines or no stations, do nothing more.
  }
  postMessage({ type: 'built', nodesCount: nodes.length });
}

// helper: approximate perpendicular distance (meters) from point P to segment AB (lon/lat coords).
function pointToSegmentDistance(p, a, b) {
  // Convert to ENU by approximating lat/lon degrees to meters (approx)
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

// Simple Dijkstra; start and end can be node IDs or coordinates
function findNearestNodeByCoord(coord) {
  let best = null, bestDist = Infinity;
  nodes.forEach(n => {
    const d = haversine(coord, n.coord);
    if (d < bestDist) { bestDist = d; best = n; }
  });
  return best;
}

function dijkstra(startId, endId) {
  const Q = new Map(); // id -> dist
  const prev = {};
  nodes.forEach(n => Q.set(n.id, Infinity));
  Q.set(startId, 0);

  while (Q.size > 0) {
    // extract min
    let u = null, min = Infinity;
    for (const [k,v] of Q) if (v < min) { min = v; u = k; }
    if (u === null) break;
    Q.delete(u);
    if (u === endId) break;
    const neighbors = adj[u] || [];
    neighbors.forEach(e => {
      const alt = min + e.weight;
      if (alt < (Q.get(e.to) ?? Infinity)) {
        Q.set(e.to, alt);
        prev[e.to] = u;
      }
    });
  }
  // reconstruct path
  if (!(prev[endId] || startId === endId)) return null;
  const path = [];
  let u = endId;
  while (u) {
    path.push(u);
    if (u === startId) break;
    u = prev[u];
  }
  path.reverse();
  return path;
}

onmessage = function(ev) {
  const m = ev.data;
  if (m.type === 'build') {
    buildGraph(m.payload);
  } else if (m.type === 'route') {
    // route payload: { start: {id?|coord}, end: {id?|coord} }
    let startNode = m.payload.start && m.payload.start.id ? nodesById[m.payload.start.id] : null;
    let endNode = m.payload.end && m.payload.end.id ? nodesById[m.payload.end.id] : null;
    if (!startNode && m.payload.start && m.payload.start.coord) {
      startNode = findNearestNodeByCoord(m.payload.start.coord);
    }
    if (!endNode && m.payload.end && m.payload.end.coord) {
      endNode = findNearestNodeByCoord(m.payload.end.coord);
    }
    if (!startNode || !endNode) {
      postMessage({ type: 'route', ok: false, reason: 'no-nearest-node' });
      return;
    }
    const pathNodeIds = dijkstra(startNode.id, endNode.id);
    if (!pathNodeIds) {
      postMessage({ type: 'route', ok: false, reason: 'no-path' });
      return;
    }
    // Convert node ids to coordinates
    const coords = pathNodeIds.map(id => nodesById[id].coord);
    postMessage({ type: 'route', ok: true, coords, nodeIds: pathNodeIds });
  }
};