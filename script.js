// 1. Tab Switching
const tabBtns = document.querySelectorAll('.tab-btn');
const tabContents = document.querySelectorAll('.tab-content');

function switchTab(tabId) {
  tabBtns.forEach(b => b.classList.toggle('active', b.dataset.tab === tabId));
  tabContents.forEach(c => c.classList.toggle('active', c.id === tabId));
  if (tabId === 'map-tab') map.invalidateSize();
}
tabBtns.forEach(btn => btn.addEventListener('click', () => switchTab(btn.dataset.tab)));

// Toggle Sidebar Collapse
const sidebar = document.getElementById('sidebar');
document.getElementById('toggle-sidebar').addEventListener('click', () => {
  sidebar.classList.toggle('collapsed');
  setTimeout(() => map.invalidateSize(), 260);
});

// 2. Initialize Map centered on CAR (exact bounds locked after GeoJSON loads)
const map = L.map('map', {
  minZoom: 8,
  maxZoom: 18
}).setView([17.3, 121.0], 8);

L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  attribution: '&copy; OpenStreetMap contributors'
}).addTo(map);

// 2b. Load car.geojson for exact borders & grey-out mask
fetch('car.geojson')
  .then(res => res.json())
  .then(geojsonData => {
    const carLayer = L.geoJSON(geojsonData, {
      style: {
        color: '#0077b6',
        weight: 2.5,
        fillOpacity: 0
      },
      interactive: false
    }).addTo(map);

    const carBounds = carLayer.getBounds().pad(0.06);
    map.fitBounds(carBounds);
    map.setMaxBounds(carBounds);
    map.options.maxBoundsViscosity = 1.0;

    const worldRing = [
      [90, -180],
      [90, 180],
      [-90, 180],
      [-90, -180]
    ];
    const holes = [];

    const features = geojsonData.type === 'FeatureCollection'
      ? geojsonData.features
      : [geojsonData.type === 'Feature' ? geojsonData : { geometry: geojsonData }];

    features.forEach(f => {
      const g = f.geometry;
      if (!g) return;
      if (g.type === 'Polygon') {
        holes.push(g.coordinates[0].map(([lng, lat]) => [lat, lng]));
      } else if (g.type === 'MultiPolygon') {
        g.coordinates.forEach(poly => {
          holes.push(poly[0].map(([lng, lat]) => [lat, lng]));
        });
      }
    });

    L.polygon([worldRing, ...holes], {
      color: 'transparent',
      fillColor: '#1f242d',
      fillOpacity: 0.72,
      interactive: false
    }).addTo(map);
  })
  .catch(err => console.error('Failed to load car.geojson:', err));

// Status Color Map
const statusColors = {
  safe: '#0077b6',
  caution: '#f4a261',
  unsafe: '#e63946'
};

// 3. Load / Save Data & Render Map + Table
let samples = JSON.parse(localStorage.getItem('car_water_samples')) || [
  {
    id: 1,
    name: 'Sample River near Baguio',
    lat: 16.412,
    lng: 120.593,
    status: 'caution',
    composition: 'pH: 6.4 | TDS: 320 ppm | Coliform: Present'
  }
];

const markersLayer = L.layerGroup().addTo(map);

function renderAll() {
  localStorage.setItem('car_water_samples', JSON.stringify(samples));
  markersLayer.clearLayers();

  // Render Map Pins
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

  // Update Summary Stat Cards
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
  document.getElementById('modal-subtitle').textContent = 'Pin a new sample location on the CAR map.';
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