// 1. Tab Switching & Responsive Sidebar
const tabBtns = document.querySelectorAll('.tab-btn');
const tabContents = document.querySelectorAll('.tab-content');
const sidebar = document.getElementById('sidebar');
const backdrop = document.getElementById('sidebar-backdrop');

function closeMobileSidebar() {
  sidebar.classList.remove('mobile-open');
  backdrop.classList.add('hidden');
}

function switchTab(tabId) {
  tabBtns.forEach(b => b.classList.toggle('active', b.dataset.tab === tabId));
  tabContents.forEach(c => c.classList.toggle('active', c.id === tabId));
  closeMobileSidebar();
  if (tabId === 'map-tab') setTimeout(() => map.invalidateSize(), 100);
}

tabBtns.forEach(btn => btn.addEventListener('click', () => switchTab(btn.dataset.tab)));

document.getElementById('toggle-sidebar').addEventListener('click', () => {
  if (window.innerWidth <= 640) {
    closeMobileSidebar();
    return;
  }
  sidebar.classList.toggle('collapsed');
  setTimeout(() => map.invalidateSize(), 260);
});

document.getElementById('mobile-menu-btn').addEventListener('click', () => {
  sidebar.classList.add('mobile-open');
  backdrop.classList.remove('hidden');
});

backdrop.addEventListener('click', closeMobileSidebar);

// 2. Initialize Map centered on Baguio City
const BAGUIO_CENTER = [16.4164, 120.5931];
const BAGUIO_FALLBACK_BOUNDS = L.latLngBounds([16.34, 120.51], [16.50, 120.68]);

const map = L.map('map', {
  minZoom: 11, // allows stepping back slightly to frame the whole city
  maxZoom: 18
}).setView(BAGUIO_CENTER, 12);

L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  attribution: '&copy; OpenStreetMap contributors'
}).addTo(map);

// Helper: ensure GeoJSON ring is clockwise (for even-odd hole masking)
function ensureClockwise(coords) {
  let area = 0;
  for (let i = 0, len = coords.length; i < len; i++) {
    const [x1, y1] = coords[i];
    const [x2, y2] = coords[(i + 1) % len];
    area += (x2 - x1) * (y2 + y1);
  }
  return area < 0 ? [...coords].reverse() : coords;
}

// 2b. Load baguio.geojson for city boundary & clean grey-out mask
fetch('baguio.geojson')
  .then(res => {
    if (!res.ok) throw new Error('baguio.geojson not found');
    return res.json();
  })
  .then(geojsonData => {
    const baguioLayer = L.geoJSON(geojsonData, {
      style: {
        color: '#0077b6',
        weight: 1.5,
        opacity: 0.45,
        fillOpacity: 0
      },
      interactive: false
    }).addTo(map);

    const bounds = baguioLayer.getBounds();
    const viewBounds = bounds.pad(0.08);
    const lockedBounds = bounds.pad(0.25);

    const fittedZoom = map.getBoundsZoom(viewBounds, false);
    const targetZoom = Math.min(18, fittedZoom + 1); // one step in from the zoomed-out view

    map.setMinZoom(fittedZoom); // still allows zooming back out to that view if desired
    map.setMaxBounds(lockedBounds);
    map.options.maxBoundsViscosity = 1.0;
    map.setView(bounds.getCenter(), targetZoom);

    // Use Leaflet's SVG even-odd fill rule to mask outside Baguio cleanly
    const worldOuter = [
      [90, -180],
      [90, 180],
      [-90, 180],
      [-90, -180]
    ];
    const rings = [worldOuter];

    let maskSource = geojsonData;
    if (window.turf && geojsonData.features && geojsonData.features.length > 1) {
      try {
        const polys = geojsonData.features.filter(
          f => f.geometry && (f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon')
        );
        let merged = polys[0];
        for (let i = 1; i < polys.length; i++) {
          merged = turf.union(merged, polys[i]) || merged;
        }
        maskSource = merged;
      } catch (err) {
        maskSource = geojsonData;
      }
    }

    const features = maskSource.type === 'FeatureCollection'
      ? maskSource.features
      : [maskSource.type === 'Feature' ? maskSource : { geometry: maskSource }];

    features.forEach(f => {
      const g = f.geometry;
      if (!g) return;
      if (g.type === 'Polygon') {
        const ring = ensureClockwise(g.coordinates[0]).map(([lng, lat]) => [lat, lng]);
        rings.push(ring);
      } else if (g.type === 'MultiPolygon') {
        g.coordinates.forEach(poly => {
          const ring = ensureClockwise(poly[0]).map(([lng, lat]) => [lat, lng]);
          rings.push(ring);
        });
      }
    });

    const maskLayer = L.polygon(rings, {
      color: 'transparent',
      fillColor: '#1f242d',
      fillOpacity: 0.65,
      fillRule: 'evenodd',
      interactive: false
    }).addTo(map);

    if (maskLayer.bringToBack) {
      // Keep base tiles visible; pins stay on top via markersLayer
    }
  })
  .catch(() => {
    map.fitBounds(BAGUIO_FALLBACK_BOUNDS);
    map.setMaxBounds(BAGUIO_FALLBACK_BOUNDS.pad(0.15));
    map.options.maxBoundsViscosity = 1.0;
  });

window.addEventListener('resize', () => {
  if (window.innerWidth > 640) closeMobileSidebar();
  setTimeout(() => map.invalidateSize(), 150);
});

// Status Color Map
const statusColors = {
  safe: '#0077b6',
  caution: '#f4a261',
  unsafe: '#e63946'
};

// 3. Load / Save Data & Render Map + Table
let samples = JSON.parse(localStorage.getItem('baguio_water_samples')) || [
  {
    id: 1,
    name: 'Burnham Lake',
    lat: 16.4135,
    lng: 120.5905,
    status: 'caution',
    composition: 'pH: 6.6 | TDS: 240 ppm | Turbidity: 9 NTU'
  }
];

const markersLayer = L.layerGroup().addTo(map);

function renderAll() {
  localStorage.setItem('baguio_water_samples', JSON.stringify(samples));
  markersLayer.clearLayers();

  samples.forEach(s => {
    const color = statusColors[s.status] || '#6c757d';
    const marker = L.circleMarker([s.lat, s.lng], {
      radius: 10,
      fillColor: color,
      color: '#fff',
      weight: 2,
      fillOpacity: 0.9
    }).addTo(markersLayer);

    marker.bindTooltip(
      `<strong>${s.name}</strong><br>Status: ${s.status.toUpperCase()}<br>${s.composition}`,
      { direction: 'top', offset: [0, -8] }
    );

    marker.on('click', (e) => {
      L.DomEvent.stopPropagation(e);
      openEditModal(s.id);
    });
  });

  document.getElementById('stat-total').textContent = samples.length;
  document.getElementById('stat-safe').textContent = samples.filter(s => s.status === 'safe').length;
  document.getElementById('stat-caution').textContent = samples.filter(s => s.status === 'caution').length;
  document.getElementById('stat-unsafe').textContent = samples.filter(s => s.status === 'unsafe').length;

  renderTable();
}

function renderTable() {
  const query = (document.getElementById('search-input')?.value || '').toLowerCase();
  const filter = document.getElementById('status-filter')?.value || 'all';
  const tbody = document.getElementById('sample-table-body');
  tbody.innerHTML = '';

  const filtered = samples.filter(s => {
    const matchesText = s.name.toLowerCase().includes(query) || s.composition.toLowerCase().includes(query);
    const matchesStatus = filter === 'all' || s.status === filter;
    return matchesText && matchesStatus;
  });

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; color:#94a3b8; padding:2rem;">No matching water samples found.</td></tr>`;
    return;
  }

  filtered.forEach(s => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td class="loc-name">
        <div class="loc-cell">
          <button class="edit-icon-btn" onclick="openEditModal(${s.id})" title="Edit Record">
            <i class="bx bx-edit-alt"></i>
          </button>
          <span>${s.name}</span>
        </div>
      </td>
      <td class="coords">${s.lat.toFixed(4)}, ${s.lng.toFixed(4)}</td>
      <td><span class="badge ${s.status}">${s.status}</span></td>
      <td>${s.composition}</td>
      <td style="text-align:right">
        <button class="delete-btn" onclick="deleteSample(${s.id})" title="Delete Record">
          <i class="bx bx-trash"></i>
        </button>
      </td>
    `;
    tbody.appendChild(tr);
  });
}

// 4. Modal Controls (Add & Edit)
const modal = document.getElementById('sample-modal');
const form = document.getElementById('sample-form');
const modalIcon = document.getElementById('modal-icon');
const modalDeleteBtn = document.getElementById('modal-delete-btn');

function openModal(lat = '', lng = '') {
  form.reset();
  document.getElementById('edit-id').value = '';
  document.getElementById('modal-title').textContent = 'Add Water Sample';
  document.getElementById('modal-subtitle').textContent = 'Pin a new sample location on the Baguio City map.';
  document.getElementById('modal-submit-btn').textContent = 'Save Pin';
  modalIcon.classList.remove('edit-mode');
  modalIcon.innerHTML = '<i class="bx bx-droplet"></i>';
  modalDeleteBtn.classList.add('hidden');
  document.querySelector('input[name="status-choice"][value="safe"]').checked = true;

  if (lat !== '' && lng !== '') {
    document.getElementById('lat').value = lat;
    document.getElementById('lng').value = lng;
  }
  modal.classList.remove('hidden');
}

function openEditModal(id) {
  const sample = samples.find(s => s.id === id);
  if (!sample) return;
  document.getElementById('edit-id').value = sample.id;
  document.getElementById('name').value = sample.name;
  document.getElementById('lat').value = sample.lat;
  document.getElementById('lng').value = sample.lng;
  document.getElementById('composition').value = sample.composition;

  const radio = document.querySelector(`input[name="status-choice"][value="${sample.status}"]`);
  if (radio) radio.checked = true;

  document.getElementById('modal-title').textContent = 'Edit Water Sample';
  document.getElementById('modal-subtitle').textContent = 'Update findings or remove this pin from the map.';
  document.getElementById('modal-submit-btn').textContent = 'Update Record';
  modalIcon.classList.add('edit-mode');
  modalIcon.innerHTML = '<i class="bx bx-edit-alt"></i>';
  modalDeleteBtn.classList.remove('hidden');

  modal.classList.remove('hidden');
}

function closeModal() {
  modal.classList.add('hidden');
}

function deleteFromModal() {
  const editId = Number(document.getElementById('edit-id').value);
  if (!editId) return;
  deleteSample(editId);
  closeModal();
}

modal.addEventListener('click', (e) => {
  if (e.target === modal) closeModal();
});

map.on('click', (e) => {
  openModal(e.latlng.lat.toFixed(5), e.latlng.lng.toFixed(5));
});

// 5. Handle Form Submit (Add & Edit)
form.addEventListener('submit', (e) => {
  e.preventDefault();
  const editId = document.getElementById('edit-id').value;
  const status = document.querySelector('input[name="status-choice"]:checked').value;
  const record = {
    id: editId ? Number(editId) : Date.now(),
    name: document.getElementById('name').value,
    lat: parseFloat(document.getElementById('lat').value),
    lng: parseFloat(document.getElementById('lng').value),
    status,
    composition: document.getElementById('composition').value
  };

  if (editId) {
    const index = samples.findIndex(s => s.id === Number(editId));
    if (index !== -1) samples[index] = record;
  } else {
    samples.push(record);
  }

  closeModal();
  renderAll();
});

function deleteSample(id) {
  samples = samples.filter(s => s.id !== id);
  renderAll();
}

renderAll();