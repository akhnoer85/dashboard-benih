// =============================================
// CONFIG
// =============================================
const SHEET_ID = '1ChOyNNf11ShtPyxOIoYKcPzc9G6dLSDa0oxYC30fe60';
const csvUrl = (sheet) =>
  `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:csv&sheet=${sheet}`;

// Komoditas config: nama, warna, ikon
const KOMODITAS = [
  { key: 'KAKAO',        label: 'Kakao',        color: '#6d4c41', icon: 'bi-circle-fill' },
  { key: 'KOPI',         label: 'Kopi',         color: '#795548', icon: 'bi-circle-fill' },
  { key: 'JAMBU METE',   label: 'Jambu Mete',   color: '#f57c00', icon: 'bi-circle-fill' },
  { key: 'PALA',         label: 'Pala',         color: '#388e3c', icon: 'bi-circle-fill' },
  { key: 'LADA',         label: 'Lada',         color: '#7b1fa2', icon: 'bi-circle-fill' },
  { key: 'KELAPA',       label: 'Kelapa',       color: '#0288d1', icon: 'bi-circle-fill' },
  { key: 'TEBU',         label: 'Tebu',         color: '#fbc02d', icon: 'bi-circle-fill' },
];

// Koordinat provinsi Indonesia
const PROV_COORDS = {
  'ACEH': [4.695, 96.749],
  'BALI': [-8.340, 115.092],
  'BANTEN': [-6.405, 106.064],
  'BENGKULU': [-3.577, 102.346],
  'DAERAH ISTIMEWA YOGYAKARTA': [-7.875, 110.426],
  'GORONTALO': [0.543, 123.056],
  'JAMBI': [-1.610, 103.613],
  'JAWA BARAT': [-7.090, 107.668],
  'JAWA TENGAH': [-7.150, 110.140],
  'JAWA TIMUR': [-7.536, 112.238],
  'KALIMANTAN BARAT': [0.253, 109.341],
  'KALIMANTAN SELATAN': [-3.092, 115.283],
  'KALIMANTAN TENGAH': [-1.681, 113.382],
  'KALIMANTAN TIMUR': [0.538, 116.419],
  'KALIMANTAN UTARA': [3.007, 116.041],
  'KEPULAUAN BANGKA BELITUNG': [-2.741, 106.440],
  'KEPULAUAN RIAU': [3.945, 108.142],
  'LAMPUNG': [-4.558, 105.406],
  'MALUKU': [-3.238, 130.145],
  'MALUKU UTARA': [1.570, 127.808],
  'NUSA TENGGARA BARAT': [-8.652, 117.361],
  'NUSA TENGGARA TIMUR': [-8.657, 121.079],
  'PAPUA': [-4.269, 138.080],
  'PAPUA BARAT': [-1.336, 133.174],
  'RIAU': [0.293, 101.706],
  'SULAWESI BARAT': [-2.844, 119.232],
  'SULAWESI SELATAN': [-3.668, 119.974],
  'SULAWESI TENGAH': [-1.430, 121.445],
  'SULAWESI TENGGARA': [-4.144, 122.174],
  'SULAWESI UTARA': [1.493, 124.846],
  'SUMATERA BARAT': [-0.939, 100.319],
  'SUMATERA SELATAN': [-3.319, 103.914],
  'SUMATERA UTARA': [2.115, 99.545],
  'DKI JAKARTA': [-6.200, 106.816],
};

// =============================================
// STATE
// =============================================
let nasionalData = [];
let provData = [];
let map, markersLayer;
let chartBar, chartPie;
let dtTable;
let activeKomoditasMap = 'KAKAO';
let activeKomoditasTable = 'KAKAO';

// =============================================
// UTILITIES
// =============================================
function parseNum(str) {
  if (!str) return 0;
  // Indonesian format: dot = thousands separator, comma = decimal
  // e.g. "139.535.000" → 139535000, "236.360,00" → 236360.00, "44,54" → 44.54
  const s = String(str).trim().replace(/\./g, '').replace(',', '.');
  return parseFloat(s) || 0;
}

function fmt(n) {
  if (!n && n !== 0) return '-';
  if (n >= 1_000_000_000) return (n / 1_000_000_000).toFixed(2) + ' M';
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(2) + ' Jt';
  if (n >= 1_000) return (n / 1_000).toFixed(1) + ' Rb';
  return n.toLocaleString('id-ID');
}

function fmtHA(n) {
  return n ? n.toLocaleString('id-ID', { maximumFractionDigits: 1 }) + ' HA' : '-';
}

function getKomoditasColor(key) {
  const k = KOMODITAS.find(x => x.key === key || key.includes(x.key));
  return k ? k.color : '#888';
}

// =============================================
// FETCH CSV
// =============================================
function fetchCSV(sheet) {
  return new Promise((resolve, reject) => {
    Papa.parse(csvUrl(sheet), {
      download: true,
      skipEmptyLines: true,
      complete: (res) => resolve(res.data),
      error: reject
    });
  });
}

// =============================================
// PARSE REKAP_NASIONAL
// =============================================
function parseNasional(rows) {
  const komoditasNames = ['KAKAO','KOPI','JAMBU METE','PALA','LADA','KELAPA',
                          'TEBU OVERBOOKING','TEBU KBD'];
  const result = [];
  for (const row of rows) {
    const nama = String(row[2] || '').trim().toUpperCase();
    if (komoditasNames.some(k => nama.includes(k))) {
      const volKontrak = parseNum(row[3]);
      const sudahTanamBtg = parseNum(row[6]);
      const kawasanHA = parseNum(row[5]);
      const sudahTanamHA = parseNum(row[8]);
      const targetMei = parseNum(row[9]);
      const targetJuni = parseNum(row[10]);

      // Normalize key
      let key = nama.includes('TEBU') ? 'TEBU' : nama;
      if (nama.includes('JAMBU')) key = 'JAMBU METE';

      result.push({ nama, key, volKontrak, sudahTanamBtg, kawasanHA, sudahTanamHA, targetMei, targetJuni });
    }
  }
  return result;
}

// =============================================
// PARSE REKAP_PER_PROV
// =============================================
// Column mapping (0-indexed, after multi-row headers):
// Col 1: Provinsi
// Kakao:     vol=2,  salur=3,  kawasan=4
// Jambu Mete:vol=8,  salur=9,  kawasan=10
// Pala:      vol=14, salur=15, kawasan=16
// Lada:      vol=20, salur=21, kawasan=22
// Kopi:      vol=26, salur=27, kawasan=28
// Kelapa:    vol=32, salur=33, kawasan=34
// Tebu:      vol=38, salur=39, kawasan=40

const PROV_COLS = {
  'KAKAO':      { vol: 2,  salur: 3,  kawasan: 4  },
  'JAMBU METE': { vol: 8,  salur: 9,  kawasan: 10 },
  'PALA':       { vol: 14, salur: 15, kawasan: 16 },
  'LADA':       { vol: 20, salur: 21, kawasan: 22 },
  'KOPI':       { vol: 26, salur: 27, kawasan: 28 },
  'KELAPA':     { vol: 32, salur: 33, kawasan: 34 },
  'TEBU':       { vol: 38, salur: 39, kawasan: 40 },
};

function parseProv(rows) {
  const result = [];
  // Find data rows: col[1] should be a province name (non-empty, not a header keyword)
  const skipWords = ['provinsi','no','komoditi','volume','total','jumlah','kawasan','salur',
                     'benih','kontrak','satuan','keterangan','realisasi','target'];
  for (const row of rows) {
    const provName = String(row[1] || '').trim().toUpperCase();
    if (!provName || provName.length < 3) continue;
    if (skipWords.some(w => provName.toLowerCase().includes(w))) continue;
    if (/^\d+$/.test(provName)) continue;

    const entry = { provinsi: provName };
    for (const [kom, cols] of Object.entries(PROV_COLS)) {
      entry[kom] = {
        vol:     parseNum(row[cols.vol]),
        salur:   parseNum(row[cols.salur]),
        kawasan: parseNum(row[cols.kawasan]),
      };
    }
    // Only add if at least one komoditas has data
    const hasData = Object.values(entry).some(v => typeof v === 'object' && (v.vol || v.kawasan));
    if (hasData) result.push(entry);
  }
  return result;
}

// =============================================
// RENDER STAT CARDS
// =============================================
function renderStatCards() {
  const container = document.getElementById('statsCards');
  const icons = { 'KAKAO':'🍫','KOPI':'☕','JAMBU METE':'🌿','PALA':'🌱',
                  'LADA':'🫑','KELAPA':'🥥','TEBU':'🌾' };
  const bgColors = {
    'KAKAO':'#fff8f5','KOPI':'#f9f6f3','JAMBU METE':'#fff8ee',
    'PALA':'#f2fbf4','LADA':'#faf5ff','KELAPA':'#f0f8ff','TEBU':'#fffbee'
  };

  // Group TEBU entries
  const grouped = {};
  for (const d of nasionalData) {
    const k = d.key;
    if (!grouped[k]) grouped[k] = { ...d, volKontrak: 0, sudahTanamBtg: 0, kawasanHA: 0, sudahTanamHA: 0 };
    grouped[k].volKontrak += d.volKontrak;
    grouped[k].sudahTanamBtg += d.sudahTanamBtg;
    grouped[k].kawasanHA += d.kawasanHA;
    grouped[k].sudahTanamHA += d.sudahTanamHA;
  }

  let html = '';
  for (const [key, d] of Object.entries(grouped)) {
    const pct = d.kawasanHA > 0 ? Math.min((d.sudahTanamHA / d.kawasanHA * 100), 999) : 0;
    const color = getKomoditasColor(key);
    const bg = bgColors[key] || '#fff';
    const kom = KOMODITAS.find(x => x.key === key);
    const label = kom ? kom.label : key;
    html += `
    <div class="col-sm-6 col-md-4 col-xl-3">
      <div class="card card-stat p-3" style="background:${bg}; border-left:4px solid ${color};">
        <div class="d-flex align-items-center mb-2">
          <span style="font-size:1.8rem; margin-right:10px;">${icons[key] || '🌿'}</span>
          <div>
            <div class="fw-bold" style="color:${color};">${label}</div>
            <div class="text-muted small">Kawasan: <strong>${fmtHA(d.kawasanHA)}</strong></div>
          </div>
        </div>
        <div class="small mb-1">
          <span class="text-muted">Kontrak:</span> <strong>${fmt(d.volKontrak)}</strong> btg/mata
        </div>
        <div class="small mb-2">
          <span class="text-muted">Sudah Tanam:</span> <strong>${fmtHA(d.sudahTanamHA)}</strong>
        </div>
        <div class="progress" style="height:10px;">
          <div class="progress-bar ${pct > 100 ? 'progress-bar-over' : 'progress-bar-custom'}"
               style="width:${Math.min(pct,100)}%;" title="${pct.toFixed(1)}%"></div>
        </div>
        <div class="text-end small mt-1" style="color:${color}; font-weight:600;">${pct.toFixed(1)}%</div>
      </div>
    </div>`;
  }
  container.innerHTML = html;
}

// =============================================
// RENDER CHARTS
// =============================================
function renderCharts() {
  // Group & aggregate nasional
  const grouped = {};
  for (const d of nasionalData) {
    const k = d.key;
    if (!grouped[k]) grouped[k] = { vol: 0, tanam: 0, kawasan: 0 };
    grouped[k].vol += d.volKontrak;
    grouped[k].tanam += d.sudahTanamBtg;
    grouped[k].kawasan += d.kawasanHA;
  }

  const labels = KOMODITAS.map(k => k.label);
  const keys   = KOMODITAS.map(k => k.key);
  const colors = KOMODITAS.map(k => k.color);

  const volData   = keys.map(k => grouped[k]?.vol    || 0);
  const tanamData = keys.map(k => grouped[k]?.tanam  || 0);
  const kawData   = keys.map(k => grouped[k]?.kawasan || 0);

  // Bar chart
  const ctxBar = document.getElementById('chartBar').getContext('2d');
  if (chartBar) chartBar.destroy();
  chartBar = new Chart(ctxBar, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label: 'Volume Kontrak',
          data: volData,
          backgroundColor: colors.map(c => c + 'aa'),
          borderColor: colors,
          borderWidth: 2,
          borderRadius: 6,
        },
        {
          label: 'Sudah Tanam',
          data: tanamData,
          backgroundColor: colors.map(c => c + '55'),
          borderColor: colors,
          borderWidth: 2,
          borderRadius: 6,
          borderDash: [5,3],
        }
      ]
    },
    options: {
      responsive: true,
      plugins: {
        legend: { position: 'top' },
        tooltip: {
          callbacks: {
            label: (ctx) => ` ${ctx.dataset.label}: ${fmt(ctx.parsed.y)}`
          }
        }
      },
      scales: {
        y: {
          ticks: {
            callback: (v) => fmt(v)
          }
        }
      }
    }
  });

  // Pie chart
  const ctxPie = document.getElementById('chartPie').getContext('2d');
  if (chartPie) chartPie.destroy();
  chartPie = new Chart(ctxPie, {
    type: 'doughnut',
    data: {
      labels,
      datasets: [{
        data: kawData,
        backgroundColor: colors,
        borderWidth: 2,
        borderColor: '#fff',
      }]
    },
    options: {
      responsive: true,
      plugins: {
        legend: { position: 'right', labels: { boxWidth: 14, font: { size: 11 } } },
        tooltip: {
          callbacks: {
            label: (ctx) => ` ${ctx.label}: ${fmtHA(ctx.parsed)}`
          }
        }
      }
    }
  });
}

// =============================================
// RENDER PROGRESS BARS
// =============================================
function renderProgress() {
  const container = document.getElementById('progressBars');
  const grouped = {};
  for (const d of nasionalData) {
    const k = d.key;
    if (!grouped[k]) grouped[k] = { kawasan: 0, tanam: 0 };
    grouped[k].kawasan += d.kawasanHA;
    grouped[k].tanam   += d.sudahTanamHA;
  }

  let html = '';
  for (const kom of KOMODITAS) {
    const d = grouped[kom.key] || { kawasan: 0, tanam: 0 };
    const pct = d.kawasan > 0 ? (d.tanam / d.kawasan * 100) : 0;
    const pctCapped = Math.min(pct, 100);
    const isOver = pct > 100;
    html += `
    <div class="mb-3">
      <div class="d-flex justify-content-between align-items-center mb-1">
        <span class="fw-semibold small" style="color:${kom.color};">${kom.label}</span>
        <span class="small text-muted">
          ${fmtHA(d.tanam)} / ${fmtHA(d.kawasan)}
          <span class="fw-bold ms-2" style="color:${isOver?'#e67e22':kom.color};">${pct.toFixed(1)}%</span>
        </span>
      </div>
      <div class="progress">
        <div class="${isOver ? 'progress-bar-over' : 'progress-bar-custom'} progress-bar"
             style="width:${pctCapped}%;"></div>
      </div>
    </div>`;
  }
  container.innerHTML = html;
}

// =============================================
// LEAFLET MAP
// =============================================
function initMap() {
  map = L.map('map').setView([-2.5, 118], 5);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '© OpenStreetMap contributors',
    maxZoom: 18
  }).addTo(map);
  markersLayer = L.layerGroup().addTo(map);
  renderMapMarkers();
}

function renderMapMarkers() {
  markersLayer.clearLayers();
  const kom = PROV_COLS[activeKomoditasMap] ? activeKomoditasMap : 'KAKAO';
  const cols = PROV_COLS[kom];

  for (const prov of provData) {
    const coords = findCoords(prov.provinsi);
    if (!coords) continue;
    const d = prov[kom] || { kawasan: 0, salur: 0 };
    if (!d.kawasan && !d.vol) continue;

    const radius = Math.max(8, Math.min(35, Math.sqrt(d.kawasan) * 0.6));
    const color = getKomoditasColor(kom);

    const circle = L.circleMarker(coords, {
      radius,
      fillColor: color,
      color: '#fff',
      weight: 2,
      opacity: 1,
      fillOpacity: 0.75,
    });

    const popupContent = `
      <div style="min-width:200px;">
        <div style="background:${color};color:#fff;padding:6px 10px;border-radius:6px 6px 0 0;font-weight:700;">
          ${prov.provinsi}
        </div>
        <div style="padding:8px 10px;font-size:0.85rem;">
          <b>Komoditas:</b> ${activeKomoditasMap}<br/>
          <b>Volume Kontrak:</b> ${fmt(d.vol)} btg/mata<br/>
          <b>Salur Benih:</b> ${fmt(d.salur)} btg/mata<br/>
          <b>Kawasan:</b> ${fmtHA(d.kawasan)}
        </div>
      </div>`;

    circle.bindPopup(popupContent);
    circle.addTo(markersLayer);
  }
}

function findCoords(provName) {
  // Exact match first
  if (PROV_COORDS[provName]) return PROV_COORDS[provName];
  // Partial match
  for (const [key, coords] of Object.entries(PROV_COORDS)) {
    if (provName.includes(key) || key.includes(provName)) return coords;
  }
  return null;
}

// =============================================
// FILTER BUTTONS
// =============================================
function renderFilterButtons(containerId, activeKey, onClick) {
  const container = document.getElementById(containerId);
  container.innerHTML = KOMODITAS.map(k => `
    <button class="btn btn-sm btn-komoditas ${activeKey === k.key ? 'active' : ''}"
            style="background:${k.color}22; color:${k.color}; border-color:${k.color}55;"
            data-key="${k.key}">
      ${k.label}
    </button>`
  ).join('');
  container.querySelectorAll('.btn-komoditas').forEach(btn => {
    btn.addEventListener('click', () => {
      container.querySelectorAll('.btn-komoditas').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      onClick(btn.dataset.key);
    });
  });
}

// =============================================
// DATATABLE
// =============================================
function renderTable(komKey) {
  const thead = document.getElementById('tabelHead');
  const tbody = document.getElementById('tabelBody');

  thead.innerHTML = `<tr>
    <th>No</th>
    <th>Provinsi</th>
    <th>Volume Kontrak</th>
    <th>Salur Benih</th>
    <th>Kawasan (HA)</th>
    <th>Progress</th>
  </tr>`;

  const rows = provData.map((p, i) => {
    const d = p[komKey] || { vol: 0, salur: 0, kawasan: 0 };
    const pct = d.vol > 0 ? Math.min((d.salur / d.vol) * 100, 100) : 0;
    return [
      i + 1,
      p.provinsi,
      d.vol ? fmt(d.vol) : '-',
      d.salur ? fmt(d.salur) : '-',
      d.kawasan ? fmtHA(d.kawasan) : '-',
      `<div class="progress" style="height:14px; min-width:80px;">
        <div class="progress-bar-custom progress-bar" style="width:${pct}%;">${pct.toFixed(0)}%</div>
      </div>`
    ];
  });

  // Destroy existing DataTable
  if ($.fn.DataTable.isDataTable('#tabelProvinsi')) {
    $('#tabelProvinsi').DataTable().destroy();
  }

  tbody.innerHTML = rows.map(r => `<tr>${r.map((c,i) => `<td>${c}</td>`).join('')}</tr>`).join('');

  dtTable = $('#tabelProvinsi').DataTable({
    pageLength: 15,
    language: {
      url: 'https://cdn.datatables.net/plug-ins/1.13.6/i18n/id.json'
    },
    columnDefs: [{ orderable: false, targets: [5] }],
  });
}

// =============================================
// LAST UPDATED
// =============================================
function setLastUpdated() {
  const now = new Date();
  const str = now.toLocaleString('id-ID', {
    day: '2-digit', month: 'long', year: 'numeric',
    hour: '2-digit', minute: '2-digit'
  });
  document.getElementById('lastUpdated').textContent = 'Diperbarui: ' + str;
}

// =============================================
// MAIN INIT
// =============================================
async function init() {
  try {
    const [rowsNasional, rowsProv] = await Promise.all([
      fetchCSV('REKAP_NASIONAL'),
      fetchCSV('REKAP_PER_PROV'),
    ]);

    nasionalData = parseNasional(rowsNasional);
    provData     = parseProv(rowsProv);

    renderStatCards();
    renderCharts();
    renderProgress();
    initMap();
    setLastUpdated();

    // Map filter buttons
    renderFilterButtons('mapFilterButtons', activeKomoditasMap, (key) => {
      activeKomoditasMap = key;
      renderMapMarkers();
    });

    // Table filter buttons
    renderFilterButtons('tableFilterButtons', activeKomoditasTable, (key) => {
      activeKomoditasTable = key;
      renderTable(key);
    });

    renderTable(activeKomoditasTable);

    // Hide loading
    document.getElementById('loadingOverlay').style.opacity = '0';
    setTimeout(() => document.getElementById('loadingOverlay').style.display = 'none', 300);

  } catch (err) {
    console.error('Error loading data:', err);
    document.getElementById('loadingOverlay').innerHTML = `
      <div class="text-center text-danger">
        <i class="bi bi-exclamation-triangle-fill fs-1"></i>
        <div class="mt-2 fw-bold">Gagal memuat data</div>
        <div class="small text-muted mt-1">${err.message || 'Periksa koneksi internet Anda.'}</div>
        <button class="btn btn-sm btn-success mt-3" onclick="location.reload()">
          <i class="bi bi-arrow-clockwise me-1"></i>Coba Lagi
        </button>
      </div>`;
  }
}

document.addEventListener('DOMContentLoaded', init);
