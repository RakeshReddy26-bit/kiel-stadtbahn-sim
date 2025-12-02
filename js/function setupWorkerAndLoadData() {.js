function setupWorkerAndLoadData() {
  worker = new Worker('js/worker.js');
  worker.onmessage = (ev) => {
    const m = ev.data;
    if (m.type === 'built') {
      nodesReady = true;
      document.getElementById('loader')?.style && (document.getElementById('loader').style.display = 'none');
      console.log('Graph built (nodes):', m.nodesCount);
    } else if (m.type === 'route') {
      const loader = document.getElementById('loader');
      if (loader) loader.style.display = 'none';
      if (m.ok && m.coords) animateRoute(m.coords);
      else console.warn('Worker route failed:', m.reason);
    } else if (m.type === 'debug') {
      console.log('Worker debug:', m.msg);
    }
  };

  console.log('setupWorkerAndLoadData: fetching data files...');
  const loader = document.getElementById('loader');
  if (loader) loader.style.display = 'block';

  Promise.all([
    fetch('data/stations.geojson').then(r => { console.log('fetched stations status', r.status); return r.json(); }).catch(e => { console.error('fetch stations failed', e); return { type:'FeatureCollection', features:[] }; }),
    fetch('data/lines.geojson').then(r => { console.log('fetched lines status', r.status); return r.json(); }).catch(e => { console.error('fetch lines failed', e); return { type:'FeatureCollection', features:[] }; })
  ])
  .then(([stations, lines]) => {
    console.log('setupWorkerAndLoadData: fetched files, calling renderData()');
    renderData(stations, lines);

    // after rendering, send raw geojson to worker to build graph
    console.log('setupWorkerAndLoadData: posting build payload to worker...');
    worker.postMessage({ type: 'build', payload: { stations, lines } });
  })
  .catch(err => {
    console.error('setupWorkerAndLoadData: load error', err);
    if (loader) loader.style.display = 'none';
  });
}