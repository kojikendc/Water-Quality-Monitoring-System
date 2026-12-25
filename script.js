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

// Barangay GeoJSON storage for instant spatial lookup
let barangayFeatures = [];
let baguioGeojsonState = 'loading'; // 'loading' | 'ready' | 'failed'

function findBarangayAt(lat, lng) {
  if (!window.turf || !barangayFeatures.length || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return null;
  }
  const pt = turf.point([lng, lat]); // GeoJSON / Turf order is [lng, lat]
  for (let i = 0; i < barangayFeatures.length; i++) {
    try {
      if (turf.booleanPointInPolygon(pt, barangayFeatures[i])) {
        const name = barangayFeatures[i].properties && barangayFeatures[i].properties.adm4_en;
        return name ? String(name).trim() : null;
      }
    } catch (err) {
      // Skip malformed feature geometry safely
    }
  }
  return null;
}

// 2b. Load baguio.geojson for city boundary & clean grey-out mask
fetch('baguio.geojson')
  .then(res => {
    if (!res.ok) throw new Error('baguio.geojson not found');
    return res.json();
  })
  .then(geojsonData => {
    barangayFeatures = (geojsonData.features || []).filter(
      f => f && f.geometry && (f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon')
    );
    baguioGeojsonState = 'ready';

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

    backfillLegacyBarangays();
  })
  .catch(() => {
    baguioGeojsonState = 'failed';
    map.fitBounds(BAGUIO_FALLBACK_BOUNDS);
    map.setMaxBounds(BAGUIO_FALLBACK_BOUNDS.pad(0.15));
    map.options.maxBoundsViscosity = 1.0;

    let changed = false;
    samples.forEach(s => {
      if (!s.barangay) {
        s.barangay = 'Unknown';
        changed = true;
      }
    });
    if (changed) renderAll();
  });

window.addEventListener('resize', () => {
  if (window.innerWidth > 640) closeMobileSidebar();
  setTimeout(() => map.invalidateSize(), 150);
});

// Status Color Map & PNSDW 2017 Standards (DOH AO 2017-0010)
const statusColors = {
  safe: '#0077b6',
  caution: '#f4a261',
  unsafe: '#e63946'
};

const STATUS_ORDER = {
  safe: 0,
  caution: 1,
  unsafe: 2
};

const STATUS_LABELS = {
  safe: 'Safe',
  caution: 'Caution',
  unsafe: 'Unsafe'
};

const PNSDW_THRESHOLDS = {
  ph: { validMin: 0, validMax: 14, unsafeMin: 6.5, unsafeMax: 8.5, safeMin: 6.8, safeMax: 8.2 },
  tds: { validMin: 0, cautionMin: 450, unsafeMax: 600 },
  turbidity: { validMin: 0, cautionMin: 3.0, unsafeMax: 5.0 }
};

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatNum(value) {
  if (!Number.isFinite(value)) return '—';
  return String(Number(value.toFixed(2)));
}

function getTodayLocalDate() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function validateWaterParams({ ph, tds, turbidity }) {
  const errors = [];
  const fieldErrors = {};

  if (!Number.isFinite(ph) || ph < PNSDW_THRESHOLDS.ph.validMin || ph > PNSDW_THRESHOLDS.ph.validMax) {
    const msg = 'pH must be a number between 0 and 14.';
    errors.push(msg);
    fieldErrors.ph = msg;
  }
  if (!Number.isFinite(tds) || tds < PNSDW_THRESHOLDS.tds.validMin) {
    const msg = 'TDS must be a non-negative number (mg/L).';
    errors.push(msg);
    fieldErrors.tds = msg;
  }
  if (!Number.isFinite(turbidity) || turbidity < PNSDW_THRESHOLDS.turbidity.validMin) {
    const msg = 'Turbidity must be a non-negative number (NTU).';
    errors.push(msg);
    fieldErrors.turbidity = msg;
  }

  return { valid: errors.length === 0, errors, fieldErrors };
}

function classifyWaterQuality({ ph, tds, turbidity }) {
  const validation = validateWaterParams({ ph, tds, turbidity });
  if (!validation.valid) {
    return { autoStatus: null, statusReasons: validation.errors };
  }

  const unsafeReasons = [];
  const cautionReasons = [];
  const { ph: phT, tds: tdsT, turbidity: turbT } = PNSDW_THRESHOLDS;

  if (ph < phT.unsafeMin || ph > phT.unsafeMax) {
    unsafeReasons.push(`pH ${formatNum(ph)} outside ${phT.unsafeMin}–${phT.unsafeMax}`);
  } else if (ph < phT.safeMin || ph > phT.safeMax) {
    cautionReasons.push(`pH ${formatNum(ph)} borderline (optimal ${phT.safeMin}–${phT.safeMax})`);
  }

  if (tds > tdsT.unsafeMax) {
    unsafeReasons.push(`TDS ${formatNum(tds)} mg/L > ${tdsT.unsafeMax} mg/L`);
  } else if (tds >= tdsT.cautionMin) {
    cautionReasons.push(`TDS ${formatNum(tds)} mg/L approaching ${tdsT.unsafeMax} mg/L`);
  }

  if (turbidity > turbT.unsafeMax) {
    unsafeReasons.push(`Turbidity ${formatNum(turbidity)} NTU > ${turbT.unsafeMax} NTU`);
  } else if (turbidity >= turbT.cautionMin) {
    cautionReasons.push(`Turbidity ${formatNum(turbidity)} NTU approaching ${turbT.unsafeMax} NTU`);
  }

  if (unsafeReasons.length > 0) {
    return { autoStatus: 'unsafe', statusReasons: [...unsafeReasons, ...cautionReasons] };
  }
  if (cautionReasons.length > 0) {
    return { autoStatus: 'caution', statusReasons: cautionReasons };
  }
  return { autoStatus: 'safe', statusReasons: ['Within PNSDW 2017 optimal range'] };
}

// Non-blocking Toast helper
let toastTimer = null;
function showToast(message, duration = 2800) {
  const toast = document.getElementById('map-toast');
  if (!toast) return;
  toast.textContent = message;
  toast.classList.remove('hidden');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.classList.add('hidden');
    toastTimer = null;
  }, duration);
}

// 3. Load / Normalize / Save Data & Render Map + Table
function parseMetric(rawVal, text, regex) {
  if (rawVal !== undefined && rawVal !== null && rawVal !== '') {
    const num = Number(rawVal);
    if (Number.isFinite(num)) return num;
  }
  if (typeof text === 'string') {
    const match = text.match(regex);
    if (match) {
      const parsed = Number(match[1]);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return null;
}

function normalizeSample(raw) {
  const safeRaw = raw && typeof raw === 'object' ? raw : {};
  const legacyComp = typeof safeRaw.composition === 'string' ? safeRaw.composition : '';
  const ph = parseMetric(safeRaw.ph, legacyComp, /pH\s*[:=]?\s*(-?\d+(?:\.\d+)?)/i);
  const tds = parseMetric(safeRaw.tds, legacyComp, /TDS\s*[:=]?\s*(-?\d+(?:\.\d+)?)/i);
  const turbidity = parseMetric(safeRaw.turbidity, legacyComp, /Turbidity\s*[:=]?\s*(-?\d+(?:\.\d+)?)/i);

  const override = safeRaw.override && typeof safeRaw.override === 'object' ? safeRaw.override : null;
  const legacyStatus = ['safe', 'caution', 'unsafe'].includes(safeRaw.status) ? safeRaw.status : 'caution';

  let autoStatus = ['safe', 'caution', 'unsafe'].includes(safeRaw.autoStatus) ? safeRaw.autoStatus : legacyStatus;
  let statusReasons = Array.isArray(safeRaw.statusReasons) ? safeRaw.statusReasons.filter(Boolean).map(String) : [];

  if (Number.isFinite(ph) && Number.isFinite(tds) && Number.isFinite(turbidity)) {
    const classified = classifyWaterQuality({ ph, tds, turbidity });
    if (classified.autoStatus) {
      autoStatus = classified.autoStatus;
      statusReasons = classified.statusReasons;
    }
  } else if (statusReasons.length === 0) {
    statusReasons = ['Incomplete PNSDW parameters (legacy record)'];
  }

  const effectiveStatus = (override && ['safe', 'caution', 'unsafe'].includes(override.status))
    ? override.status
    : autoStatus;

  const barangay = typeof safeRaw.barangay === 'string' && safeRaw.barangay.trim()
    ? safeRaw.barangay.trim()
    : '';
  const sampledAt = typeof safeRaw.sampledAt === 'string' ? safeRaw.sampledAt.trim() : '';

  let notes = typeof safeRaw.notes === 'string' ? safeRaw.notes : '';
  if (!notes && legacyComp) {
    const hasExtractedMetrics = Number.isFinite(ph) && Number.isFinite(tds) && Number.isFinite(turbidity);
    if (!hasExtractedMetrics) notes = legacyComp;
  }

  return {
    id: Number.isFinite(Number(safeRaw.id)) ? Number(safeRaw.id) : Date.now() + Math.floor(Math.random() * 1000),
    name: typeof safeRaw.name === 'string' && safeRaw.name.trim() ? safeRaw.name.trim() : 'Unnamed Site',
    barangay,
    lat: Number.isFinite(Number(safeRaw.lat)) ? Number(safeRaw.lat) : BAGUIO_CENTER[0],
    lng: Number.isFinite(Number(safeRaw.lng)) ? Number(safeRaw.lng) : BAGUIO_CENTER[1],
    ph,
    tds,
    turbidity,
    autoStatus,
    status: effectiveStatus,
    statusReasons,
    sampledAt,
    notes,
    override
  };
}

function loadSamples() {
  try {
    const raw = localStorage.getItem('baguio_water_samples');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map(normalizeSample);
      }
    }
  } catch (err) {
    // Fallback to default seed if stored JSON is corrupted
  }
  return [
    normalizeSample({
      id: 1,
      name: 'Burnham Lake',
      barangay: '',
      lat: 16.4135,
      lng: 120.5905,
      ph: 6.6,
      tds: 240,
      turbidity: 9,
      sampledAt: getTodayLocalDate(),
      notes: 'Default Baguio seed sample',
      override: null
    })
  ];
}

let samples = loadSamples();

function backfillLegacyBarangays() {
  let changed = false;
  samples.forEach(s => {
    if (!s.barangay || s.barangay === 'Unknown') {
      const matched = findBarangayAt(s.lat, s.lng);
      const nextBarangay = matched || 'Unknown';
      if (s.barangay !== nextBarangay) {
        s.barangay = nextBarangay;
        changed = true;
      }
    }
  });
  if (changed) renderAll();
}

const markersLayer = L.layerGroup().addTo(map);
const tableSort = { key: null, direction: 'asc' };

function updateSortIndicators() {
  document.querySelectorAll('th.sortable').forEach(th => {
    const key = th.dataset.sort;
    const icon = th.querySelector('.sort-icon');
    if (tableSort.key === key) {
      const isAsc = tableSort.direction === 'asc';
      th.setAttribute('aria-sort', isAsc ? 'ascending' : 'descending');
      th.classList.add('sort-active');
      if (icon) {
        icon.classList.remove('bx-sort', 'bx-sort-up', 'bx-sort-down');
        icon.classList.add(isAsc ? 'bx-sort-up' : 'bx-sort-down');
      }
    } else {
      th.setAttribute('aria-sort', 'none');
      th.classList.remove('sort-active');
      if (icon) {
        icon.classList.remove('bx-sort-up', 'bx-sort-down');
        icon.classList.add('bx-sort');
      }
    }
  });
}

document.querySelectorAll('.sort-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const key = btn.dataset.sort;
    if (!key) return;
    if (tableSort.key === key) {
      tableSort.direction = tableSort.direction === 'asc' ? 'desc' : 'asc';
    } else {
      tableSort.key = key;
      tableSort.direction = 'asc';
    }
    renderTable();
  });
});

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

    const barangayLabel = s.barangay || 'Unknown';
    const dateLabel = s.sampledAt || '—';
    const metricsLine = `pH: ${formatNum(s.ph)} | TDS: ${formatNum(s.tds)} mg/L | Turbidity: ${formatNum(s.turbidity)} NTU`;
    const reasonsLine = (s.statusReasons && s.statusReasons.length) ? s.statusReasons.join('; ') : '';

    marker.bindTooltip(
      `<strong>${escapeHtml(s.name)}</strong><br>` +
      `Barangay: ${escapeHtml(barangayLabel)}<br>` +
      `Date: ${escapeHtml(dateLabel)}<br>` +
      `Status: ${escapeHtml((STATUS_LABELS[s.status] || s.status).toUpperCase())}<br>` +
      `${escapeHtml(metricsLine)}` +
      (reasonsLine ? `<br><small>${escapeHtml(reasonsLine)}</small>` : ''),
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
  const query = (document.getElementById('search-input')?.value || '').trim().toLowerCase();
  const filter = document.getElementById('status-filter')?.value || 'all';
  const tbody = document.getElementById('sample-table-body');
  tbody.innerHTML = '';

  updateSortIndicators();

  const filtered = samples.filter(s => {
    const barangayText = s.barangay || 'Unknown';
    const reasonsText = (s.statusReasons || []).join(' ');
    const haystack = [s.name, barangayText, s.notes || '', s.sampledAt || '', reasonsText].join(' ').toLowerCase();
    const matchesText = !query || haystack.includes(query);
    const matchesStatus = filter === 'all' || s.status === filter;
    return matchesText && matchesStatus;
  });

  const sorted = [...filtered];
  if (tableSort.key) {
    const dir = tableSort.direction === 'asc' ? 1 : -1;
    const key = tableSort.key;
    sorted.sort((a, b) => {
      if (key === 'ph' || key === 'tds' || key === 'turbidity') {
        const aVal = a[key];
        const bVal = b[key];
        const aMissing = !Number.isFinite(aVal);
        const bMissing = !Number.isFinite(bVal);
        if (aMissing && bMissing) return 0;
        if (aMissing) return 1;
        if (bMissing) return -1;
        return (aVal - bVal) * dir;
      }
      if (key === 'status') {
        const aRank = STATUS_ORDER[a.status] ?? 99;
        const bRank = STATUS_ORDER[b.status] ?? 99;
        return (aRank - bRank) * dir;
      }
      if (key === 'sampledAt') {
        const aDate = a.sampledAt || '';
        const bDate = b.sampledAt || '';
        if (!aDate && !bDate) return 0;
        if (!aDate) return 1;
        if (!bDate) return -1;
        return aDate.localeCompare(bDate) * dir;
      }
      const aStr = key === 'barangay' ? (a.barangay || 'Unknown') : String(a[key] || '');
      const bStr = key === 'barangay' ? (b.barangay || 'Unknown') : String(b[key] || '');
      return aStr.localeCompare(bStr, undefined, { sensitivity: 'base' }) * dir;
    });
  }

  if (sorted.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8" style="text-align:center; color:#94a3b8; padding:2rem;">No matching water samples found.</td></tr>`;
    return;
  }

  sorted.forEach(s => {
    const tr = document.createElement('tr');
    const barangayLabel = s.barangay || 'Unknown';
    const dateLabel = s.sampledAt || '—';
    const statusLabel = STATUS_LABELS[s.status] || s.status;
    const reasonText = (s.statusReasons && s.statusReasons.length) ? s.statusReasons.join('; ') : '';

    tr.innerHTML = `
      <td class="loc-name">
        <div class="loc-cell">
          <button class="edit-icon-btn" onclick="openEditModal(${s.id})" title="Edit Record" aria-label="Edit ${escapeHtml(s.name)}">
            <i class="bx bx-edit-alt"></i>
          </button>
          <div class="loc-meta">
            <span>${escapeHtml(s.name)}</span>
            <span class="coords-sub">${s.lat.toFixed(4)}, ${s.lng.toFixed(4)}</span>
          </div>
        </div>
      </td>
      <td>${escapeHtml(barangayLabel)}</td>
      <td class="num-cell">${formatNum(s.ph)}</td>
      <td class="num-cell">${formatNum(s.tds)}</td>
      <td class="num-cell">${formatNum(s.turbidity)}</td>
      <td>
        <span class="badge ${escapeHtml(s.status)}" title="${escapeHtml(reasonText)}">${escapeHtml(statusLabel)}</span>
        ${reasonText ? `<div class="status-reason-sub">${escapeHtml(reasonText)}</div>` : ''}
      </td>
      <td class="date-cell">${escapeHtml(dateLabel)}</td>
      <td style="text-align:right">
        <button class="delete-btn" onclick="deleteSample(${s.id})" title="Delete Record" aria-label="Delete ${escapeHtml(s.name)}">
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
const phInput = document.getElementById('ph');
const tdsInput = document.getElementById('tds');
const turbidityInput = document.getElementById('turbidity');
const latInput = document.getElementById('lat');
const lngInput = document.getElementById('lng');
const nameInput = document.getElementById('name');
const barangayInput = document.getElementById('barangay');
const sampledAtInput = document.getElementById('sampled-at');
const notesInput = document.getElementById('notes');
const validationErrorEl = document.getElementById('form-validation-error');
const validationErrorTextEl = document.getElementById('form-validation-error-text');
const coordsHintEl = document.getElementById('coords-hint');
const autoStatusBox = document.getElementById('auto-status-box');
const autoStatusBadge = document.getElementById('auto-status-badge');
const autoStatusReason = document.getElementById('auto-status-reason');
const autoStatusOverride = document.getElementById('auto-status-override');

function hideValidationBanner() {
  if (validationErrorTextEl) validationErrorTextEl.textContent = '';
  validationErrorEl.classList.add('hidden');
}

function setCoordsOutsideWarning(isOutside) {
  if (coordsHintEl) coordsHintEl.classList.toggle('hidden', !isOutside);
  barangayInput.classList.toggle('input-warning', isOutside);
}

function clearFormErrors() {
  hideValidationBanner();
  setCoordsOutsideWarning(false);
  [nameInput, latInput, lngInput, phInput, tdsInput, turbidityInput].forEach(el => {
    el.classList.remove('input-invalid');
  });
}

function showFormErrors(errors, badFields = []) {
  if (validationErrorTextEl) {
    validationErrorTextEl.textContent = errors.join(' ');
  } else {
    validationErrorEl.textContent = errors.join(' ');
  }
  validationErrorEl.classList.remove('hidden');
  badFields.forEach(el => el.classList.add('input-invalid'));
  validationErrorEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function setStatusBoxState(stateClass, iconClass, badgeText, reasonText) {
  autoStatusBox.classList.remove('pending', 'invalid', 'safe', 'caution', 'unsafe');
  autoStatusBadge.classList.remove('pending', 'invalid', 'safe', 'caution', 'unsafe');
  autoStatusBox.classList.add(stateClass);
  autoStatusBadge.classList.add(stateClass);
  autoStatusBadge.innerHTML = `<i class="bx ${iconClass}"></i> ${escapeHtml(badgeText)}`;
  autoStatusReason.textContent = reasonText;
}

function updateLiveStatusPreview() {
  phInput.classList.remove('input-invalid');
  tdsInput.classList.remove('input-invalid');
  turbidityInput.classList.remove('input-invalid');

  const phRaw = phInput.value.trim();
  const tdsRaw = tdsInput.value.trim();
  const turbRaw = turbidityInput.value.trim();

  if (phRaw === '' || tdsRaw === '' || turbRaw === '') {
    setStatusBoxState(
      'pending',
      'bx-info-circle',
      'Pending',
      'Enter pH, TDS, and Turbidity to compute PNSDW 2017 status.'
    );
    return;
  }

  const ph = Number(phRaw);
  const tds = Number(tdsRaw);
  const turbidity = Number(turbRaw);
  const validation = validateWaterParams({ ph, tds, turbidity });

  if (!validation.valid) {
    if (validation.fieldErrors.ph) phInput.classList.add('input-invalid');
    if (validation.fieldErrors.tds) tdsInput.classList.add('input-invalid');
    if (validation.fieldErrors.turbidity) turbidityInput.classList.add('input-invalid');
    setStatusBoxState('invalid', 'bx-error-circle', 'Invalid Input', validation.errors.join(' '));
    return;
  }

  const { autoStatus, statusReasons } = classifyWaterQuality({ ph, tds, turbidity });
  const iconMap = {
    safe: 'bx-check-circle',
    caution: 'bx-error',
    unsafe: 'bx-x-circle'
  };
  setStatusBoxState(
    autoStatus,
    iconMap[autoStatus],
    STATUS_LABELS[autoStatus],
    statusReasons.join('; ')
  );
}

function updateBarangayFromCoords() {
  latInput.classList.remove('input-invalid');
  lngInput.classList.remove('input-invalid');
  if (latInput.value.trim() === '' || lngInput.value.trim() === '') {
    barangayInput.value = '';
    setCoordsOutsideWarning(false);
    return;
  }
  if (!barangayFeatures.length) {
    setCoordsOutsideWarning(false);
    return;
  }
  const lat = Number(latInput.value);
  const lng = Number(lngInput.value);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    setCoordsOutsideWarning(false);
    return;
  }
  const matched = findBarangayAt(lat, lng);
  if (matched) {
    barangayInput.value = matched;
    setCoordsOutsideWarning(false);
  } else {
    barangayInput.value = 'Outside Baguio City';
    setCoordsOutsideWarning(true);
  }
}

nameInput.addEventListener('input', () => {
  nameInput.classList.remove('input-invalid');
  hideValidationBanner();
});
[phInput, tdsInput, turbidityInput].forEach(el => {
  el.addEventListener('input', () => {
    hideValidationBanner();
    updateLiveStatusPreview();
  });
});
[latInput, lngInput].forEach(el => {
  el.addEventListener('input', () => {
    hideValidationBanner();
    updateBarangayFromCoords();
  });
});

function openModal(lat = '', lng = '', barangay = '') {
  form.reset();
  clearFormErrors();
  document.getElementById('edit-id').value = '';
  document.getElementById('modal-title').textContent = 'Add Water Sample';
  document.getElementById('modal-subtitle').textContent = 'Pin a new spring or sample location on the Baguio City map.';
  document.getElementById('modal-submit-btn').textContent = 'Save Pin';
  modalIcon.classList.remove('edit-mode');
  modalIcon.innerHTML = '<i class="bx bx-droplet"></i>';
  modalDeleteBtn.classList.add('hidden');
  autoStatusOverride.classList.add('hidden');
  autoStatusOverride.textContent = '';

  sampledAtInput.value = getTodayLocalDate();
  barangayInput.value = barangay;

  if (lat !== '' && lng !== '') {
    latInput.value = lat;
    lngInput.value = lng;
    if (!barangay && barangayFeatures.length) {
      const matched = findBarangayAt(Number(lat), Number(lng));
      barangayInput.value = matched || 'Outside Baguio City';
      setCoordsOutsideWarning(!matched);
    }
  }

  updateLiveStatusPreview();
  modal.classList.remove('hidden');
}

function openEditModal(id) {
  const sample = samples.find(s => s.id === id);
  if (!sample) return;
  clearFormErrors();
  document.getElementById('edit-id').value = sample.id;
  nameInput.value = sample.name;
  barangayInput.value = sample.barangay || 'Unknown';
  sampledAtInput.value = sample.sampledAt || '';
  latInput.value = sample.lat;
  lngInput.value = sample.lng;
  phInput.value = Number.isFinite(sample.ph) ? sample.ph : '';
  tdsInput.value = Number.isFinite(sample.tds) ? sample.tds : '';
  turbidityInput.value = Number.isFinite(sample.turbidity) ? sample.turbidity : '';
  notesInput.value = sample.notes || '';

  if (sample.override && sample.override.status) {
    autoStatusOverride.textContent = `Override active: ${STATUS_LABELS[sample.override.status] || sample.override.status}`;
    autoStatusOverride.classList.remove('hidden');
  } else {
    autoStatusOverride.classList.add('hidden');
    autoStatusOverride.textContent = '';
  }

  document.getElementById('modal-title').textContent = 'Edit Water Sample';
  document.getElementById('modal-subtitle').textContent = 'Update findings or remove this pin from the map.';
  document.getElementById('modal-submit-btn').textContent = 'Update Record';
  modalIcon.classList.add('edit-mode');
  modalIcon.innerHTML = '<i class="bx bx-edit-alt"></i>';
  modalDeleteBtn.classList.remove('hidden');

  updateLiveStatusPreview();
  modal.classList.remove('hidden');
}

function closeModal() {
  modal.classList.add('hidden');
  clearFormErrors();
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
  if (baguioGeojsonState === 'loading') {
    showToast('Loading Baguio City boundaries, please try again.');
    return;
  }
  const lat = e.latlng.lat;
  const lng = e.latlng.lng;
  if (baguioGeojsonState === 'ready') {
    const barangay = findBarangayAt(lat, lng);
    if (!barangay) {
      showToast('Please select a location inside Baguio City.');
      return;
    }
    openModal(lat.toFixed(5), lng.toFixed(5), barangay);
    return;
  }
  openModal(lat.toFixed(5), lng.toFixed(5), 'Unknown');
});

// 5. Handle Form Submit (Add & Edit)
form.addEventListener('submit', (e) => {
  e.preventDefault();
  clearFormErrors();

  const editId = document.getElementById('edit-id').value;
  const existing = editId ? samples.find(s => s.id === Number(editId)) : null;

  const name = nameInput.value.trim();
  const lat = Number(latInput.value);
  const lng = Number(lngInput.value);
  const phRaw = phInput.value.trim();
  const tdsRaw = tdsInput.value.trim();
  const turbRaw = turbidityInput.value.trim();
  const ph = phRaw === '' ? NaN : Number(phRaw);
  const tds = tdsRaw === '' ? NaN : Number(tdsRaw);
  const turbidity = turbRaw === '' ? NaN : Number(turbRaw);

  const errors = [];
  const badFields = [];

  if (!name) {
    errors.push('Spring / Site Name is required.');
    badFields.push(nameInput);
  }
  const latValid = latInput.value.trim() !== '' && Number.isFinite(lat) && lat >= -90 && lat <= 90;
  const lngValid = lngInput.value.trim() !== '' && Number.isFinite(lng) && lng >= -180 && lng <= 180;

  if (!latValid) {
    errors.push('Latitude must be a valid number between -90 and 90.');
    badFields.push(latInput);
  }
  if (!lngValid) {
    errors.push('Longitude must be a valid number between -180 and 180.');
    badFields.push(lngInput);
  }

  let matchedBarangay = null;
  if (latValid && lngValid && baguioGeojsonState === 'ready') {
    matchedBarangay = findBarangayAt(lat, lng);
    if (!matchedBarangay) {
      errors.push('Coordinates must be inside Baguio City.');
      badFields.push(latInput, lngInput);
      barangayInput.value = 'Outside Baguio City';
      setCoordsOutsideWarning(true);
    }
  }

  const paramCheck = validateWaterParams({ ph, tds, turbidity });
  if (!paramCheck.valid) {
    if (paramCheck.fieldErrors.ph) badFields.push(phInput);
    if (paramCheck.fieldErrors.tds) badFields.push(tdsInput);
    if (paramCheck.fieldErrors.turbidity) badFields.push(turbidityInput);
    errors.push(...paramCheck.errors);
  }

  if (errors.length > 0) {
    updateLiveStatusPreview();
    if (badFields[0]) badFields[0].focus({ preventScroll: true });
    showFormErrors(errors, badFields);
    return;
  }

  const { autoStatus, statusReasons } = classifyWaterQuality({ ph, tds, turbidity });
  const override = existing ? (existing.override ?? null) : null;
  const effectiveStatus = (override && ['safe', 'caution', 'unsafe'].includes(override.status))
    ? override.status
    : autoStatus;

  let barangay = matchedBarangay || barangayInput.value.trim();
  const coordsUnchanged = existing
    && Math.abs(existing.lat - lat) < 1e-7
    && Math.abs(existing.lng - lng) < 1e-7;

  if (matchedBarangay) {
    barangay = matchedBarangay;
  } else if (coordsUnchanged && existing.barangay) {
    barangay = existing.barangay;
  } else if (!barangay || barangay === 'Outside Baguio City') {
    barangay = 'Unknown';
  }

  const sampledAt = sampledAtInput.value.trim();
  const notes = notesInput.value.trim();

  const record = {
    id: existing ? existing.id : Date.now(),
    name,
    barangay,
    lat,
    lng,
    ph,
    tds,
    turbidity,
    autoStatus,
    status: effectiveStatus,
    statusReasons,
    sampledAt,
    notes,
    override
  };

  if (existing) {
    const index = samples.findIndex(s => s.id === existing.id);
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