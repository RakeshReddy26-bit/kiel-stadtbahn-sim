cat > /Users/rakeshreddy/Documents/kiel-stadtbahn-sim/README.md <<'EOF'
# Kiel Stadtbahn Simulator

A Vue.js web application that visualizes the Kiel light rail network and animates a train moving between selected stations.

## What It Does

- View Stadtbahn lines and stations on an interactive map
- Click two stations to see the route between them
- Watch a train marker animate along the route
- Fully accessible with keyboard navigation and screen reader support

## Tech Stack

- **Vue.js 3** - Frontend framework
- **OpenLayers** - Interactive mapping
- **Vite** - Build tool
- **GeoJSON** - Geographic data format

---

## HOW TO OPEN AND RUN

### Prerequisites (Install First)

1. **Install Node.js** - Download from [nodejs.org](https://nodejs.org/)
   - Click "LTS" version
   - Run the installer and follow the steps
   - Verify installation: Open terminal and type `node --version`

2. **Install Git** - Download from [git-scm.com](https://git-scm.com/)
   - Run the installer and follow the steps
   - Verify installation: Open terminal and type `git --version`

### Step 1: Get the Code

Open **Terminal** (Mac/Linux) or **PowerShell** (Windows) and run:

```bash
git clone https://github.com/RakeshReddy26-bit/kiel-stadtbahn-sim.git
cd kiel-stadtbahn-sim/kiel-stadtbahn-vue

##Step 2: Install Dependencies
npm install


##Step 3: Copy Data Files
mkdir -p public/data
cp ../data/lines.geojson public/data/
cp ../data/stations.geojson public/data/

##Step 4: Start the Application
npm run dev

##How to Use the Application
# 1 Map loads with colored lines (Stadtbahn routes) and white circles (stations)
# 2 Click a station - it turns green (start point)
# 3 Click another station - it turns red (end point)
# 4 Gold dashed line shows the route between them
# 5 Click "▶ START SIMULATION" - train animates along the route
# 6 Click "⏹ STOP SIMULATION" - stops the animation


##Keyboard Navigation
# Tab - Move between buttons and selects
# Enter/Space - Click buttons
# Arrow Keys - Change dropdown selection
