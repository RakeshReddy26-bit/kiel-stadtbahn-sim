// --- main.js (patch) ---

// Render helpers (improved logging and visible style)
let stationsLayer = null;
let linesLayer = null;
const lineColorMap = {};

function getLineColor(key) {
  const palette = ['#1f78b4','#33a02c','#e31a1c','#ff7f00','#6a3d9a','#b15928','#a6cee3','#b2df8a','#fb9a99','#fdbf6f'];
  if (!key) return '#333';
  if (!lineColorMap[key]) {
    const i = Object.keys(lineColorMap).length % palette.length;
    lineColorMap[key] = palette[i];
  }
  return lineColorMap[key];
}

function renderData(stations, lines) {
  console.log('renderData: called');
  if (!lines || !lines.features) {
    console.warn('renderData: no lines FeatureCollection found:', lines);
  } else {
    console.log('renderData: line features count =', lines.features.length);
    if (lines.features.length > 0) {
      // sample coords from first LineString (safe log)
      const f0 = lines.features[0];
      if (f0 && f0.geometry && f0.geometry.coordinates && f0.geometry.coordinates.length) {
        console.log('renderData: sample line coords[0..2] =', f0.geometry.coordinates.slice(0,3));
      }
    }
  }
  if (!stations || !stations.features) {
    console.warn('renderData: no stations FeatureCollection found:', stations);
  } else {
    console.log('renderData: station features count =', stations.features.length);
    if (stations.features.length > 0) {
      const s0 = stations.features[0];
      if (s0 && s0.geometry && s0.geometry.coordinates) {
        console.log('renderData: sample station coord =', s0.geometry.coordinates);
      }
    }
  }

  // remove old layers if present
  if (linesLayer) { map.removeLayer(linesLayer); linesLayer = null; }
  if (stationsLayer) { map.removeLayer(stationsLayer); stationsLayer = null; }

  // create & add lines layer (explicit visible style)
  if (lines && lines.features && lines.features.length) {
    linesLayer = L.geoJSON(lines, {
      style: function(feature) {
        const key = (feature.properties && (feature.properties.id || feature.properties.name || feature.properties.line)) || null;
        return { color: getLineColor(key), weight: 4, opacity: 0.95 };
      },
      onEachFeature: function(feature, layer) {
        const name = feature.properties && (feature.properties.name || feature.properties.id || feature.properties.line) || 'Line';
        layer.bindPopup(name);
      }
    }).addTo(map);
    console.log('renderData: linesLayer added to map');
  } else {
    console.log('renderData: no lines to add (lines.features empty)');
  }

  // create & add stations layer
  if (stations && stations.features && stations.features.length) {
    stationsLayer = L.geoJSON(stations, {
      pointToLayer: function(feature, latlng) {
        return L.circleMarker(latlng, {
          radius: 5, weight: 1, color: '#222', fillColor: '#fff', fillOpacity: 0.95
        });
      },
      onEachFeature: function(feature, layer) {
        const label = feature.properties && (feature.properties.name || feature.properties.id) || 'Station';
        layer.bindTooltip(label, { direction: 'top' });
        layer.on('click', () => selectStation(feature, layer));
      }
    }).addTo(map);
    console.log('renderData: stationsLayer added to map');
  } else {
    console.log('renderData: no stations to add (stations.features empty)');
  }

  // update legend (if any)
  if (typeof addLineLegend === 'function') addLineLegend();
}