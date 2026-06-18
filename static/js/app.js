// =============================================
// CONFIG
// =============================================
const SHEET_ID = '1ChOyNNf11ShtPyxOIoYKcPzc9G6dLSDa0oxYC30fe60';
const csvUrl = (sheet) =>
  `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:csv&sheet=${sheet}`;

// Komoditas config
const KOMODITAS = [
  { key: 'KAKAO',      label: 'Kakao',      color: '#6d4c41', sheet: 'Kakao'          },
  { key: 'KOPI',       label: 'Kopi',       color: '#795548', sheet: 'Kopi'           },
  { key: 'JAMBU METE', label: 'Jambu Mete', color: '#f57c00', sheet: 'jambu_mete'     },
  { key: 'PALA',       label: 'Pala',       color: '#388e3c', sheet: 'Pala'           },
  { key: 'LADA',       label: 'Lada',       color: '#7b1fa2', sheet: 'Lada'           },
  { key: 'KELAPA',     label: 'Kelapa',     color: '#0288d1', sheet: 'Kelapa'         },
  { key: 'TEBU',       label: 'Tebu',       color: '#fbc02d', sheet: 'TEBU_OB_dan_KBD'},
];

// =============================================
// STATE
// =============================================
let nasionalData = [];
let provData = [];
let detailPoints = [];   // {komoditas, type, lat, lng, provinsi, kabupaten, kecamatan, desa, luas}
let map, layerPerbenihan, layerKawasan;
let chartBar, chartPie;
let dtTable;
let activeKomoditasMap   = 'ALL';
let activeKomoditasTable = 'KAKAO';
let activeKomoditasDrill = 'ALL';
let showPerbenihan = true;

// Drill-down state
const DRILL_LEVELS = ['provinsi','kabupaten','kecamatan','desa'];
let drillLevel = 0;   // 0=provinsi,1=kabupaten,2=kecamatan,3=desa
let drillPath  = {};  // {provinsi:'...', kabupaten:'...', kecamatan:'...'}
let showKawasan = true;

// =============================================
// UTILITIES
// =============================================
function parseNum(str) {
  if (!str) return 0;
  // Indonesian format: dot=thousands, comma=decimal
  const s = String(str).trim().replace(/\./g, '').replace(',', '.');
  return parseFloat(s) || 0;
}

function parseCoord(str) {
  if (!str || String(str).trim() === '') return null;
  const s = String(str).trim().replace(/\s+/g, ' ');
  // Format: "lat, lng" or "lat lng" or "-6.886944, 113.077500"
  const parts = s.split(/[,\s]+/).filter(Boolean);
  if (parts.length >= 2) {
    const lat = parseFloat(parts[0]);
    const lng = parseFloat(parts[1]);
    if (!isNaN(lat) && !isNaN(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
      // Sanity check: Indonesia bounds
      if (lat >= -12 && lat <= 8 && lng >= 94 && lng <= 142) {
        return [lat, lng];
      }
    }
  }
  return null;
}

function fmt(n) {
  if (!n && n !== 0) return '-';
  if (n >= 1_000_000_000) return (n / 1_000_000_000).toFixed(2) + ' M';
  if (n >= 1_000_000)     return (n / 1_000_000).toFixed(2) + ' Jt';
  if (n >= 1_000)         return (n / 1_000).toFixed(1) + ' Rb';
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
// CACHE (localStorage, TTL 60 menit)
// =============================================
const CACHE_KEY = 'benih_detail_v2';
const CACHE_TTL = 60 * 60 * 1000; // 1 jam

function saveCache(points) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ ts: Date.now(), points }));
  } catch(e) { /* quota exceeded — skip */ }
}

function loadCache() {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const { ts, points } = JSON.parse(raw);
    if (Date.now() - ts > CACHE_TTL) { localStorage.removeItem(CACHE_KEY); return null; }
    return points;
  } catch(e) { return null; }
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
      const volKontrak   = parseNum(row[3]);
      const sudahTanamBtg = parseNum(row[6]);
      const kawasanHA    = parseNum(row[5]);
      const sudahTanamHA = parseNum(row[8]);
      const targetMei    = parseNum(row[9]);
      const targetJuni   = parseNum(row[10]);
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
    const hasData = Object.values(entry).some(v => typeof v === 'object' && (v.vol || v.kawasan));
    if (hasData) result.push(entry);
  }
  return result;
}

// =============================================
// PARSE DETAIL KOORDINAT dari sheet komoditas
// =============================================
function parseDetailCoords(rows, komoditasKey) {
  if (!rows || rows.length < 2) return [];

  // Row 0 = header, find column indices by name
  const headers = rows[0].map(h => String(h).trim().toLowerCase());

  const iKoordPerbenihan = headers.indexOf('titik_koordinat_perbenihan');
  const iKoordKawasan    = headers.indexOf('titik_koordinat_kawasan');
  const iProvPerbenihan  = headers.indexOf('provinsi_perbenihan');
  const iKabPerbenihan   = headers.indexOf('kabupaten_perbenihan');
  const iKecPerbenihan   = headers.indexOf('kecamatan_perbenihan');
  const iDesaPerbenihan  = headers.indexOf('desa_perbenihan');
  const iProvKawasan     = headers.indexOf('provinsi_kawasan');
  const iKabKawasan      = headers.indexOf('kabupaten_kawasan');
  const iKecKawasan      = headers.indexOf('kecamatan_kawasan');
  const iDesaKawasan     = headers.indexOf('desa_kawasan');
  const iLuasKawasan     = headers.indexOf('cpcl_kawasan_ha');
  const iJenis           = headers.indexOf('jenis_komoditas');
  const iNamaPenyedia    = headers.indexOf('nama_penyedia');

  // Fallback: col R=17, col AI=34
  const colPerbenihan = iKoordPerbenihan >= 0 ? iKoordPerbenihan : 17;
  const colKawasan    = iKoordKawasan >= 0    ? iKoordKawasan    : 35;

  const seenPerbenihan = new Set();
  const points = [];

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    const jenis = iJenis >= 0 ? String(row[iJenis] || '').trim() : '';

    // --- Titik Perbenihan ---
    const coordsP = parseCoord(row[colPerbenihan]);
    if (coordsP) {
      const key = coordsP.join(',');
      if (!seenPerbenihan.has(key)) {
        seenPerbenihan.add(key);
        points.push({
          komoditas:  komoditasKey,
          jenis,
          type:       'perbenihan',
          lat:        coordsP[0],
          lng:        coordsP[1],
          provinsi:   iProvPerbenihan  >= 0 ? String(row[iProvPerbenihan]  || '').trim() : '',
          kabupaten:  iKabPerbenihan   >= 0 ? String(row[iKabPerbenihan]   || '').trim() : '',
          kecamatan:  iKecPerbenihan   >= 0 ? String(row[iKecPerbenihan]   || '').trim() : '',
          desa:       iDesaPerbenihan  >= 0 ? String(row[iDesaPerbenihan]  || '').trim() : '',
          penyedia:   iNamaPenyedia    >= 0 ? String(row[iNamaPenyedia]    || '').trim() : '',
          luas:       0,
        });
      }
    }

    // --- Titik Kawasan ---
    const coordsK = parseCoord(row[colKawasan]);
    if (coordsK) {
      points.push({
        komoditas:  komoditasKey,
        jenis,
        type:       'kawasan',
        lat:        coordsK[0],
        lng:        coordsK[1],
        provinsi:   iProvKawasan  >= 0 ? String(row[iProvKawasan]  || '').trim() : '',
        kabupaten:  iKabKawasan   >= 0 ? String(row[iKabKawasan]   || '').trim() : '',
        kecamatan:  iKecKawasan   >= 0 ? String(row[iKecKawasan]   || '').trim() : '',
        desa:       iDesaKawasan  >= 0 ? String(row[iDesaKawasan]  || '').trim() : '',
        penyedia:   '',
        luas:       iLuasKawasan  >= 0 ? parseNum(row[iLuasKawasan]) : 0,
      });
    }
  }
  return points;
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
  const grouped = {};
  for (const d of nasionalData) {
    const k = d.key;
    if (!grouped[k]) grouped[k] = { ...d, volKontrak: 0, sudahTanamBtg: 0, kawasanHA: 0, sudahTanamHA: 0 };
    grouped[k].volKontrak    += d.volKontrak;
    grouped[k].sudahTanamBtg += d.sudahTanamBtg;
    grouped[k].kawasanHA     += d.kawasanHA;
    grouped[k].sudahTanamHA  += d.sudahTanamHA;
  }
  let html = '';
  for (const [key, d] of Object.entries(grouped)) {
    const pct = d.kawasanHA > 0 ? Math.min((d.sudahTanamHA / d.kawasanHA * 100), 999) : 0;
    const color = getKomoditasColor(key);
    const bg    = bgColors[key] || '#fff';
    const kom   = KOMODITAS.find(x => x.key === key);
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
        <div class="small mb-1"><span class="text-muted">Kontrak:</span> <strong>${fmt(d.volKontrak)}</strong> btg/mata</div>
        <div class="small mb-2"><span class="text-muted">Sudah Tanam:</span> <strong>${fmtHA(d.sudahTanamHA)}</strong></div>
        <div class="progress" style="height:10px;">
          <div class="${pct > 100 ? 'progress-bar-over' : 'progress-bar-custom'} progress-bar"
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
  const grouped = {};
  for (const d of nasionalData) {
    const k = d.key;
    if (!grouped[k]) grouped[k] = { vol: 0, tanam: 0, kawasan: 0 };
    grouped[k].vol     += d.volKontrak;
    grouped[k].tanam   += d.sudahTanamBtg;
    grouped[k].kawasan += d.kawasanHA;
  }
  const labels  = KOMODITAS.map(k => k.label);
  const keys    = KOMODITAS.map(k => k.key);
  const colors  = KOMODITAS.map(k => k.color);
  const volData = keys.map(k => grouped[k]?.vol    || 0);
  const tanamData = keys.map(k => grouped[k]?.tanam  || 0);
  const kawData = keys.map(k => grouped[k]?.kawasan || 0);

  const ctxBar = document.getElementById('chartBar').getContext('2d');
  if (chartBar) chartBar.destroy();
  chartBar = new Chart(ctxBar, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        { label: 'Volume Kontrak', data: volData,   backgroundColor: colors.map(c => c+'aa'), borderColor: colors, borderWidth: 2, borderRadius: 6 },
        { label: 'Sudah Tanam',    data: tanamData, backgroundColor: colors.map(c => c+'44'), borderColor: colors, borderWidth: 2, borderRadius: 6 }
      ]
    },
    options: {
      responsive: true,
      plugins: { legend: { position: 'top' }, tooltip: { callbacks: { label: ctx => ` ${ctx.dataset.label}: ${fmt(ctx.parsed.y)}` } } },
      scales: { y: { ticks: { callback: v => fmt(v) } } }
    }
  });

  const ctxPie = document.getElementById('chartPie').getContext('2d');
  if (chartPie) chartPie.destroy();
  chartPie = new Chart(ctxPie, {
    type: 'doughnut',
    data: { labels, datasets: [{ data: kawData, backgroundColor: colors, borderWidth: 2, borderColor: '#fff' }] },
    options: {
      responsive: true,
      plugins: {
        legend: { position: 'right', labels: { boxWidth: 14, font: { size: 11 } } },
        tooltip: { callbacks: { label: ctx => ` ${ctx.label}: ${fmtHA(ctx.parsed)}` } }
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
    const pct     = d.kawasan > 0 ? (d.tanam / d.kawasan * 100) : 0;
    const pctCapped = Math.min(pct, 100);
    const isOver  = pct > 100;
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
        <div class="${isOver?'progress-bar-over':'progress-bar-custom'} progress-bar" style="width:${pctCapped}%;"></div>
      </div>
    </div>`;
  }
  container.innerHTML = html;
}

// =============================================
// LEAFLET MAP — DETAIL TITIK KOORDINAT
// =============================================
function initMap() {
  map = L.map('map').setView([-2.5, 118], 5);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '© OpenStreetMap contributors',
    maxZoom: 19
  }).addTo(map);

  layerPerbenihan = L.layerGroup().addTo(map);
  layerKawasan    = L.layerGroup().addTo(map);

  renderDetailMarkers();
}

function makeIcon(color, shape) {
  // shape: 'circle' (perbenihan) or 'diamond' (kawasan)
  const svg = shape === 'perbenihan'
    ? `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16">
         <circle cx="8" cy="8" r="6" fill="${color}" stroke="white" stroke-width="2"/>
       </svg>`
    : `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16">
         <polygon points="8,1 15,8 8,15 1,8" fill="${color}" stroke="white" stroke-width="2"/>
       </svg>`;
  return L.divIcon({
    html: svg,
    className: '',
    iconSize: [16, 16],
    iconAnchor: [8, 8],
  });
}

function renderDetailMarkers() {
  layerPerbenihan.clearLayers();
  layerKawasan.clearLayers();

  let pts = detailPoints;
  if (activeKomoditasMap !== 'ALL') {
    pts = pts.filter(p => p.komoditas === activeKomoditasMap);
  }

  for (const pt of pts) {
    if (!pt.lat || !pt.lng) continue;
    const color = getKomoditasColor(pt.komoditas);
    const kom   = KOMODITAS.find(x => x.key === pt.komoditas);
    const komLabel = kom ? kom.label : pt.komoditas;

    const popup = `
      <div style="min-width:220px; font-size:0.85rem;">
        <div style="background:${color};color:#fff;padding:6px 10px;border-radius:6px 6px 0 0;font-weight:700;">
          ${pt.type === 'perbenihan' ? '🌱 Perbenihan' : '🌳 Kawasan'} — ${komLabel}
          ${pt.jenis ? `<span style="font-size:0.75rem;opacity:0.85"> (${pt.jenis})</span>` : ''}
        </div>
        <div style="padding:8px 10px; line-height:1.7;">
          ${pt.provinsi  ? `<b>Provinsi:</b> ${pt.provinsi}<br/>`  : ''}
          ${pt.kabupaten ? `<b>Kab/Kota:</b> ${pt.kabupaten}<br/>` : ''}
          ${pt.kecamatan ? `<b>Kecamatan:</b> ${pt.kecamatan}<br/>`: ''}
          ${pt.desa      ? `<b>Desa:</b> ${pt.desa}<br/>`          : ''}
          ${pt.penyedia  ? `<b>Penyedia:</b> ${pt.penyedia}<br/>`  : ''}
          ${pt.luas      ? `<b>Luas:</b> ${fmtHA(pt.luas)}<br/>`   : ''}
          <b>Koordinat:</b> ${pt.lat.toFixed(5)}, ${pt.lng.toFixed(5)}
        </div>
      </div>`;

    const marker = L.marker([pt.lat, pt.lng], { icon: makeIcon(color, pt.type) })
                    .bindPopup(popup, { maxWidth: 280 });

    if (pt.type === 'perbenihan') {
      layerPerbenihan.addLayer(marker);
    } else {
      layerKawasan.addLayer(marker);
    }
  }

  // Update counter badges
  updateLayerCounts();
}

function updateLayerCounts() {
  let pts = detailPoints;
  if (activeKomoditasMap !== 'ALL') pts = pts.filter(p => p.komoditas === activeKomoditasMap);
  const cP = pts.filter(p => p.type === 'perbenihan').length;
  const cK = pts.filter(p => p.type === 'kawasan').length;
  const elP = document.getElementById('countPerbenihan');
  const elK = document.getElementById('countKawasan');
  if (elP) elP.textContent = cP.toLocaleString('id-ID');
  if (elK) elK.textContent = cK.toLocaleString('id-ID');
}

// =============================================
// FILTER & LAYER CONTROLS (MAP)
// =============================================
function renderMapControls() {
  const container = document.getElementById('mapFilterButtons');

  // Komoditas filter
  const allBtn = `<button class="btn btn-sm btn-komoditas ${activeKomoditasMap==='ALL'?'active':''}"
    style="background:#eee;color:#333;border-color:#ccc;" data-key="ALL">Semua</button>`;
  const komBtns = KOMODITAS.map(k => `
    <button class="btn btn-sm btn-komoditas ${activeKomoditasMap===k.key?'active':''}"
            style="background:${k.color}22;color:${k.color};border-color:${k.color}55;"
            data-key="${k.key}">${k.label}</button>`).join('');

  // Layer toggle
  const layerBtns = `
    <div class="ms-auto d-flex gap-2 align-items-center flex-wrap">
      <button id="btnPerbenihan" onclick="toggleLayer('perbenihan')"
        class="btn btn-sm ${showPerbenihan?'btn-success':'btn-outline-success'}">
        🌱 Perbenihan <span class="badge bg-light text-dark ms-1" id="countPerbenihan">-</span>
      </button>
      <button id="btnKawasan" onclick="toggleLayer('kawasan')"
        class="btn btn-sm ${showKawasan?'btn-warning':'btn-outline-warning'}" style="color:#333;">
        🌳 Kawasan <span class="badge bg-light text-dark ms-1" id="countKawasan">-</span>
      </button>
    </div>`;

  container.innerHTML = `<div class="d-flex flex-wrap gap-2 w-100 align-items-center">
    ${allBtn}${komBtns}${layerBtns}
  </div>`;

  container.querySelectorAll('.btn-komoditas').forEach(btn => {
    btn.addEventListener('click', () => {
      container.querySelectorAll('.btn-komoditas').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      activeKomoditasMap = btn.dataset.key;
      renderDetailMarkers();
    });
  });
}

function toggleLayer(type) {
  if (type === 'perbenihan') {
    showPerbenihan = !showPerbenihan;
    if (showPerbenihan) map.addLayer(layerPerbenihan);
    else                map.removeLayer(layerPerbenihan);
    document.getElementById('btnPerbenihan').className =
      `btn btn-sm ${showPerbenihan?'btn-success':'btn-outline-success'}`;
  } else {
    showKawasan = !showKawasan;
    if (showKawasan) map.addLayer(layerKawasan);
    else             map.removeLayer(layerKawasan);
    document.getElementById('btnKawasan').className =
      `btn btn-sm ${showKawasan?'btn-warning':'btn-outline-warning'}`;
    document.getElementById('btnKawasan').style.color = '#333';
  }
}

// =============================================
// TABLE FILTER BUTTONS
// =============================================
function renderTableFilterButtons() {
  const container = document.getElementById('tableFilterButtons');
  container.innerHTML = KOMODITAS.map(k => `
    <button class="btn btn-sm btn-komoditas ${activeKomoditasTable===k.key?'active':''}"
            style="background:${k.color}22;color:${k.color};border-color:${k.color}55;"
            data-key="${k.key}">${k.label}</button>`).join('');
  container.querySelectorAll('.btn-komoditas').forEach(btn => {
    btn.addEventListener('click', () => {
      container.querySelectorAll('.btn-komoditas').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      activeKomoditasTable = btn.dataset.key;
      renderTable(btn.dataset.key);
    });
  });
}

// =============================================
// DATATABLE
// =============================================
function renderTable(komKey) {
  const thead = document.getElementById('tabelHead');
  thead.innerHTML = `<tr>
    <th>No</th><th>Provinsi</th><th>Volume Kontrak</th>
    <th>Salur Benih</th><th>Kawasan (HA)</th><th>Progress</th>
  </tr>`;

  const rows = provData.map((p, i) => {
    const d   = p[komKey] || { vol: 0, salur: 0, kawasan: 0 };
    const pct = d.vol > 0 ? Math.min((d.salur / d.vol) * 100, 100) : 0;
    return [
      i + 1, p.provinsi,
      d.vol   ? fmt(d.vol)   : '-',
      d.salur ? fmt(d.salur) : '-',
      d.kawasan ? fmtHA(d.kawasan) : '-',
      `<div class="progress" style="height:14px;min-width:80px;">
        <div class="progress-bar-custom progress-bar" style="width:${pct}%;">${pct.toFixed(0)}%</div>
      </div>`
    ];
  });

  if ($.fn.DataTable.isDataTable('#tabelProvinsi')) {
    $('#tabelProvinsi').DataTable().destroy();
  }
  const tbody = document.getElementById('tabelBody');
  tbody.innerHTML = rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('');
  dtTable = $('#tabelProvinsi').DataTable({
    pageLength: 15,
    language: { url: 'https://cdn.datatables.net/plug-ins/1.13.6/i18n/id.json' },
    columnDefs: [{ orderable: false, targets: [5] }],
  });
}

// =============================================
// DRILL-DOWN WILAYAH
// =============================================

const DRILL_LABELS = {
  provinsi:  { title: 'Provinsi',   icon: '🗺️',  badge: '#1a6b3a', next: 'kabupaten' },
  kabupaten: { title: 'Kabupaten',  icon: '🏛️',  badge: '#0288d1', next: 'kecamatan' },
  kecamatan: { title: 'Kecamatan', icon: '🏘️',  badge: '#f57c00', next: 'desa'      },
  desa:      { title: 'Desa/Kelurahan', icon: '🏡', badge: '#7b1fa2', next: null     },
};

function getDrillData() {
  // Use kawasan points for hierarchy (they have the richest location data)
  let pts = detailPoints.filter(p => p.type === 'kawasan');
  if (activeKomoditasDrill !== 'ALL') {
    pts = pts.filter(p => p.komoditas === activeKomoditasDrill);
  }
  // Apply drill path filter
  if (drillPath.provinsi)  pts = pts.filter(p => norm(p.provinsi)  === norm(drillPath.provinsi));
  if (drillPath.kabupaten) pts = pts.filter(p => norm(p.kabupaten) === norm(drillPath.kabupaten));
  if (drillPath.kecamatan) pts = pts.filter(p => norm(p.kecamatan) === norm(drillPath.kecamatan));
  return pts;
}

function norm(s) { return String(s || '').trim().toUpperCase(); }

function aggregateByLevel(pts, levelKey) {
  const map = {};
  for (const p of pts) {
    const key = norm(p[levelKey]);
    if (!key || key === '-' || key === '') continue;
    if (!map[key]) {
      map[key] = {
        name:      String(p[levelKey] || '').trim(),
        count:     0,
        luas:      0,
        komoditas: new Set(),
      };
    }
    map[key].count++;
    if (p.luas) map[key].luas += p.luas;
    map[key].komoditas.add(p.komoditas);
  }
  // Convert to sorted array
  return Object.values(map)
    .filter(r => r.name)
    .sort((a, b) => a.name.localeCompare(b.name));
}

function renderDrillBreadcrumb() {
  const ol = document.getElementById('drillBreadcrumb');
  const levels = DRILL_LEVELS.slice(0, drillLevel + 1);
  let html = `<li class="breadcrumb-item">
    <a href="#" onclick="drillTo(-1);return false;">🇮🇩 Indonesia</a>
  </li>`;
  const pathKeys = ['provinsi','kabupaten','kecamatan'];
  for (let i = 0; i < drillLevel; i++) {
    const val = drillPath[pathKeys[i]];
    if (!val) break;
    if (i < drillLevel - 1) {
      html += `<li class="breadcrumb-item">
        <a href="#" onclick="drillTo(${i});return false;">${val}</a>
      </li>`;
    } else {
      html += `<li class="breadcrumb-item active">${val}</li>`;
    }
  }
  ol.innerHTML = html;
}

function renderDrillLevelInfo(count, total) {
  const levelKey = DRILL_LEVELS[drillLevel];
  const info     = DRILL_LABELS[levelKey];
  const nextInfo = info.next ? DRILL_LABELS[info.next] : null;
  document.getElementById('drillLevelInfo').innerHTML = `
    <div class="d-flex align-items-center gap-3 flex-wrap mb-1">
      <span class="drill-level-badge" style="background:${info.badge};color:#fff;">
        ${info.icon} Level: ${info.title}
      </span>
      <span class="text-muted small">
        <strong>${count}</strong> ${info.title.toLowerCase()} ditemukan
        &nbsp;|&nbsp; Total kawasan: <strong>${fmtHA(total)}</strong>
      </span>
      ${nextInfo ? `<span class="text-muted small fst-italic">Klik baris untuk lihat ${nextInfo.title}</span>` : ''}
    </div>`;
}

function renderDrillTable() {
  const levelKey = DRILL_LEVELS[drillLevel];
  const info     = DRILL_LABELS[levelKey];
  const isLeaf   = !info.next;

  const pts  = getDrillData();
  const rows = aggregateByLevel(pts, levelKey);

  // Total
  const totalLuas = rows.reduce((s, r) => s + r.luas, 0);

  renderDrillBreadcrumb();
  renderDrillLevelInfo(rows.length, totalLuas);

  // Head
  document.getElementById('drillHead').innerHTML = `<tr>
    <th>${info.icon} ${info.title}</th>
    <th class="text-center">Titik Kawasan</th>
    <th class="text-end">Total Luas (HA)</th>
    <th>Komoditas</th>
  </tr>`;

  // Body
  const rowClass = isLeaf ? 'drill-row-leaf' : 'drill-row-clickable';
  const onClickAttr = isLeaf ? '' : `onclick="drillDown('${levelKey}', this)"`;

  document.getElementById('drillBody').innerHTML = rows.length
    ? rows.map(r => {
        const komTags = [...r.komoditas].map(k => {
          const kom = KOMODITAS.find(x => x.key === k);
          return kom
            ? `<span class="kom-tag" style="background:${kom.color};">${kom.label}</span>`
            : '';
        }).join('');
        return `<tr class="${rowClass}" ${onClickAttr} data-name="${r.name.replace(/"/g,'&quot;')}">
          <td>${r.name}</td>
          <td class="text-center">${r.count.toLocaleString('id-ID')}</td>
          <td class="text-end">${r.luas ? fmtHA(r.luas) : '-'}</td>
          <td>${komTags}</td>
        </tr>`;
      }).join('')
    : `<tr><td colspan="4" class="text-center text-muted py-4">Tidak ada data untuk filter ini.</td></tr>`;
}

// Called when clicking a row
function drillDown(levelKey, trEl) {
  const name = trEl.dataset.name;
  const nextLevel = DRILL_LEVELS.indexOf(levelKey) + 1;
  if (nextLevel >= DRILL_LEVELS.length) return;

  drillPath[levelKey] = name;
  drillLevel = nextLevel;
  renderDrillTable();

  // Scroll into view
  document.getElementById('drillBreadcrumbNav').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// Called from breadcrumb — go back to level i (0-based path index, -1 = root)
function drillTo(pathIdx) {
  if (pathIdx < 0) {
    // Root
    drillLevel = 0;
    drillPath  = {};
  } else {
    // pathIdx 0=stay at provinsi level showing kabupaten, etc.
    drillLevel = pathIdx + 1;
    const keys = ['provinsi','kabupaten','kecamatan'];
    for (let i = pathIdx + 1; i < keys.length; i++) delete drillPath[keys[i]];
  }
  renderDrillTable();
}

function renderDrillFilterButtons() {
  const container = document.getElementById('drillFilterButtons');
  const allBtn = `<button class="btn btn-sm btn-komoditas ${activeKomoditasDrill==='ALL'?'active':''}"
    style="background:#eee;color:#333;border-color:#ccc;" data-key="ALL">Semua Komoditas</button>`;
  const komBtns = KOMODITAS.map(k => `
    <button class="btn btn-sm btn-komoditas ${activeKomoditasDrill===k.key?'active':''}"
            style="background:${k.color}22;color:${k.color};border-color:${k.color}55;"
            data-key="${k.key}">${k.label}</button>`).join('');
  container.innerHTML = allBtn + komBtns;
  container.querySelectorAll('.btn-komoditas').forEach(btn => {
    btn.addEventListener('click', () => {
      container.querySelectorAll('.btn-komoditas').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      activeKomoditasDrill = btn.dataset.key;
      drillLevel = 0;
      drillPath  = {};
      renderDrillTable();
    });
  });
}

// =============================================
// LAST UPDATED
// =============================================
function setLastUpdated() {
  const now = new Date();
  document.getElementById('lastUpdated').textContent =
    'Diperbarui: ' + now.toLocaleString('id-ID', {
      day:'2-digit', month:'long', year:'numeric', hour:'2-digit', minute:'2-digit'
    });
}

// =============================================
// MAIN INIT
// =============================================
async function init() {
  try {
    // Step 1: Load ringkasan nasional + per provinsi
    const [rowsNasional, rowsProv] = await Promise.all([
      fetchCSV('REKAP_NASIONAL'),
      fetchCSV('REKAP_PER_PROV'),
    ]);
    nasionalData = parseNasional(rowsNasional);
    provData     = parseProv(rowsProv);

    renderStatCards();
    renderCharts();
    renderProgress();
    setLastUpdated();

    // Step 2: Render map & table (pakai data provinsi dulu)
    initMap();
    renderMapControls();
    renderTableFilterButtons();
    renderTable(activeKomoditasTable);

    // Drill-down: tampilkan filter segera, tabel loading
    renderDrillFilterButtons();
    document.getElementById('drillBreadcrumb').innerHTML =
      `<li class="breadcrumb-item active">🇮🇩 Indonesia</li>`;
    document.getElementById('drillLevelInfo').innerHTML = '';
    document.getElementById('drillHead').innerHTML = '';
    document.getElementById('drillBody').innerHTML =
      `<tr><td colspan="4" class="text-center text-muted py-4">
        <div class="spinner-border spinner-border-sm text-success me-2"></div>
        Memuat data koordinat wilayah...
      </td></tr>`;

    // Step 3: Load detail koordinat — cek cache dulu
    const cached = loadCache();
    if (cached) {
      // Cache hit: langsung pakai, tidak perlu fetch
      detailPoints = cached;
      renderDetailMarkers();
      renderDrillFilterButtons();
      renderDrillTable();
    } else {
      // Cache miss: fetch semua sheet lalu simpan
      document.querySelector('#loadingOverlay .fw-semibold').textContent =
        'Memuat titik koordinat detail (pertama kali, ~10 detik)...';

      const sheetFetches = KOMODITAS.map(k =>
        fetchCSV(k.sheet).then(rows => parseDetailCoords(rows, k.key)).catch(() => [])
      );
      const allPoints = await Promise.all(sheetFetches);
      detailPoints = allPoints.flat();
      saveCache(detailPoints);

      renderDetailMarkers();
      renderDrillFilterButtons();
      renderDrillTable();
    }

    // Hide loading
    document.getElementById('loadingOverlay').style.opacity = '0';
    setTimeout(() => document.getElementById('loadingOverlay').style.display = 'none', 300);

  } catch (err) {
    console.error('Error:', err);
    document.getElementById('loadingOverlay').innerHTML = `
      <div class="text-center text-danger">
        <i class="bi bi-exclamation-triangle-fill fs-1"></i>
        <div class="mt-2 fw-bold">Gagal memuat data</div>
        <div class="small text-muted mt-1">${err.message || 'Periksa koneksi internet.'}</div>
        <button class="btn btn-sm btn-success mt-3" onclick="location.reload()">
          <i class="bi bi-arrow-clockwise me-1"></i>Coba Lagi
        </button>
      </div>`;
  }
}

document.addEventListener('DOMContentLoaded', init);
