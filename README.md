# Kiel Stadtbahn Simulator

An interactive map of Kiel's planned light-rail network. Pick two stations, watch
a train animate along the route between them.

`Vue 3` · `OpenLayers` · `Vite` · `GeoJSON`

## What it does

- Renders Stadtbahn lines and stations on an interactive OpenLayers map
- Click any two stations to compute and draw the route between them
- Animates a train marker along that route in real time
- **Fully keyboard-navigable and screen-reader accessible** — station selection,
  route display and animation state are all announced, so the simulation is not
  mouse-only

## Run it

Requires Node.js 18+.

```bash
git clone https://github.com/RakeshReddy26-bit/kiel-stadtbahn-sim.git
cd kiel-stadtbahn-sim/kiel-stadtbahn-vue
npm install
mkdir -p public/data && cp ../data/*.geojson public/data/
npm run dev
```

Then open the URL Vite prints (usually http://localhost:5173).

## Build

```bash
npm run build      # output in dist/
npm run preview    # serve the production build locally
```

## Data

Network geometry is stored as GeoJSON in `data/` — lines and stations as
separate feature collections, loaded at runtime rather than compiled into the
bundle, so the network can be edited without rebuilding.
