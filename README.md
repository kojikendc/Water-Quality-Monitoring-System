# Water Quality Monitoring Dashboard

An interactive, mobile-responsive web dashboard for tracking and visualizing water quality sample data (pH, TDS, turbidity, and potability status) using Leaflet.js and GeoJSON boundaries.

## Latest Updates & Branches

This repository maintains two separate geographic versions across branches so neither overwrites the other:

| Branch | Scope | Boundary File | Key Notes |
| :--- | :--- | :--- | :--- |
| **`responsive-baguio-version`** | Baguio City (PSGC: `1430300000`) | `baguio.geojson` | Latest active build. Mobile-responsive sidebar/layout, frosted-glass CRUD modal, locked city framing, and runtime `turf.union` masking to eliminate interior dark-patch artifacts. |
| **`car-version`** | Cordillera Administrative Region (CAR) | `car.geojson` | Frozen regional baseline preserved for reference or future restoration. |
| **`main`** | Default / Active Deployment | — | Tracks the currently published version served on GitHub Pages. |

### Recent Changelog
* **Baguio Mask Fix (`responsive-baguio-version`):** Implemented an in-memory `turf.union` polygon merge for `baguio.geojson` so SVG `evenodd` masking cleanly greys out only the area outside Baguio City without inverting interior barangays (such as Bakakeng Norte).
* **Map Framing & Controls:** Locked map bounds to Baguio City with `zoomSnap: 0.25` and kept exterior masking non-interactive (`maskPane` with `pointer-events: none`) so clicking anywhere inside the city still drops a sample pin.
* **Branch Cleanup:** Separated `car.geojson` (kept on `car-version`) from `baguio.geojson` (used on `responsive-baguio-version`).

---

## Features

* **Interactive Map:** Click anywhere inside the boundary to add a water sample pin; hover to inspect lab findings; click an existing pin to edit or delete.
* **Color-Coded Status Pins:**
  * **Safe / Potable** (`#0077b6`)
  * **Caution / Needs Treatment** (`#f4a261`)
  * **Unsafe / Dangerous** (`#e63946`)
* **Data Compilation Tab:** Summary stat cards, live search and status filtering, and a sortable/editable table synced with the map.
* **Local Persistence:** Records are saved automatically in browser `localStorage`.
* **Mobile-Responsive UI:** Collapsible desktop sidebar, slide-out mobile drawer, and frosted-glass modal dialogs.

---

## Tech Stack

* **Frontend:** HTML5, CSS3 (Flexbox / Grid), Vanilla JavaScript
* **Mapping & Spatial Processing:** [Leaflet.js](https://leafletjs.com/) (`1.9.4`), [Turf.js](https://turfjs.org/) (`6.x`), OpenStreetMap tiles
* **Icons:** [Boxicons](https://boxicons.com/) (`2.1.4`)

---

## Project Structure

```text
├── index.html       # App layout, sidebar, map/table tabs, and modal
├── style.css        # Responsive styles, stat cards, and frosted-glass modal UI
├── script.js        # Map initialization, GeoJSON masking, CRUD logic, and storage
└── baguio.geojson   # Baguio City boundary (or car.geojson on car-version)
