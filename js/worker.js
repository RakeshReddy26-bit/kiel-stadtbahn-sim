/* js/worker.js
   Worker: builds a lightweight station graph and handles shortest-path routing.
*/

const R = 6371000;

function haversine([lon1, lat1], [lon2, lat2]) {
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a = Math.sin(dLat/2)**2 + Math.cos(lat1*toRad) * Math.cos(lat2*toRad) * Math.sin(dLon/2)**2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
  return R * c;
}

let nodes = []; // array of { id, coord, props }
let nodesById = {}; // map id -> node
let adj = {};      // adjacency map

function addNode(id, coord, props = {}) {
  const node = { id: String(id), coord: coord, props: props };
  nodes.push(node);
  nodesById[node.id] = node; // populate mapping immediately to avoid undefined lookups later
  adj[node.id] = adj[node.id] || [];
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
    let startNode = start && start.id ? nodesById[start.id] : null;
    let endNode = end && end.id ? nodesById[end.id] : null;
    if (!startNode && start && start.coord) startNode = findNearestNodeByCoord(start.coord);
    if (!endNode && end && end.coord) endNode = findNearestNodeByCoord(end.coord);
    if (!startNode || !endNode) {
      postMessage({ type: 'route', ok: false, reason: 'no-nearest-node' });
      return;
    }
    const pathIds = dijkstra(startNode.id, endNode.id);
    if (!pathIds) {
      postMessage({ type: 'route', ok: false, reason: 'no-path' });
      return;
    }
    const coords = pathIds.map(id => nodesById[id].coord);
    postMessage({ type: 'route', ok: true, coords, nodeIds: pathIds });
  }
};
