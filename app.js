// ── Globals ──────────────────────────────────────────────────────
let RDKitModule = null;

const $  = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

const elOverlay   = $('#loading-overlay');
const elInput     = $('#smiles-input');
const elBtn       = $('#analyze-btn');
const elError     = $('#error-msg');
const elResults   = $('#results');
const elMolCont   = $('#molecule-container');
const elTableBody = $('#properties-table tbody');
const elLipinski  = $('#lipinski');
const elStereo    = $('#stereo-results');

// ── Init RDKit ──────────────────────────────────────────────────
initRDKitModule().then(function (instance) {
  RDKitModule = instance;
  elOverlay.classList.add('hidden');
  elBtn.disabled = false;
  elInput.focus();
}).catch(function (err) {
  elOverlay.querySelector('p').textContent = '❌ Không tải được RDKit.js — hãy thử tải lại trang.';
  console.error(err);
});

// ── Events ──────────────────────────────────────────────────────
elBtn.addEventListener('click', analyze);
elInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') analyze(); });
$$('.chip').forEach(function (chip) {
  chip.addEventListener('click', function () {
    elInput.value = chip.dataset.smiles;
    analyze();
  });
});

// ── Main analysis ───────────────────────────────────────────────
function analyze() {
  var smiles = elInput.value.trim();
  if (!smiles) return;

  // Reset
  elError.classList.add('hidden');
  elResults.classList.add('hidden');

  // Parse molecule
  var mol = RDKitModule.get_mol(smiles);
  if (!mol || !mol.is_valid()) {
    showError('❌ SMILES không hợp lệ. Vui lòng kiểm tra lại chuỗi nhập.');
    if (mol) mol.delete();
    return;
  }

  // 1. Draw structure
  drawMolecule(mol);

  // 2. Compute properties
  computeProperties(mol, smiles);

  // 3. Stereochemistry
  analyzeStereo(mol);

  // Show results with animation
  elResults.classList.remove('hidden');
  elResults.querySelectorAll('.result-card').forEach(function (card, i) {
    card.classList.remove('fade-in');
    void card.offsetWidth; // reflow
    card.style.animationDelay = (i * 0.1) + 's';
    card.classList.add('fade-in');
  });

  // Scroll into view
  elResults.scrollIntoView({ behavior: 'smooth', block: 'start' });

  mol.delete();
}

// ── Draw molecule SVG ───────────────────────────────────────────
function drawMolecule(mol) {
  var opts = JSON.stringify({
    width: 450,
    height: 300,
    addStereoAnnotation: true,
    backgroundColour: [0, 0, 0, 0],
    bondLineWidth: 1.8,
    padding: 0.12,
    annotationFontScale: 0.7
  });

  var svg = mol.get_svg_with_highlights(opts);
  elMolCont.innerHTML = svg;
}

// ── Properties ──────────────────────────────────────────────────
function computeProperties(mol, smiles) {
  var descJson = mol.get_descriptors();
  var desc = JSON.parse(descJson);

  // Map descriptor keys to friendly Vietnamese labels
  var rows = [
    ['SMILES',                          smiles],
    ['Công thức phân tử (Formula)',     desc.MolFormula   || '—'],
    ['Khối lượng phân tử (MW)',         round(desc.exactmw  || desc.amw, 3)],
    ['LogP',                            round(desc.CrippenClogP, 3)],
    ['H-Bond Donors (HBD)',             desc.NumHBD       ?? '—'],
    ['H-Bond Acceptors (HBA)',          desc.NumHBA       ?? '—'],
    ['Diện tích bề mặt phân cực (TPSA)', round(desc.tpsa, 3)],
    ['Liên kết xoay (Rotatable Bonds)', desc.NumRotatableBonds ?? '—'],
    ['Số vòng (Rings)',                 desc.NumRings     ?? '—'],
    ['Số nguyên tử nặng',              desc.NumHeavyAtoms ?? '—']
  ];

  elTableBody.innerHTML = '';
  rows.forEach(function (r) {
    var tr = document.createElement('tr');
    tr.innerHTML = '<td>' + r[0] + '</td><td>' + r[1] + '</td>';
    elTableBody.appendChild(tr);
  });

  // Lipinski Rule of Five
  checkLipinski(desc);
}

function round(val, dp) {
  if (val == null || isNaN(val)) return '—';
  return Number(Number(val).toFixed(dp));
}

function checkLipinski(desc) {
  var mw   = desc.exactmw || desc.amw || 0;
  var logp = desc.CrippenClogP || 0;
  var hbd  = desc.NumHBD  || 0;
  var hba  = desc.NumHBA  || 0;

  var violations = 0;
  var details = [];

  if (mw > 500)  { violations++; details.push('MW = ' + round(mw,1) + ' > 500'); }
  if (logp > 5)  { violations++; details.push('LogP = ' + round(logp,2) + ' > 5'); }
  if (hbd > 5)   { violations++; details.push('HBD = ' + hbd + ' > 5'); }
  if (hba > 10)  { violations++; details.push('HBA = ' + hba + ' > 10'); }

  var pass = violations <= 1;

  elLipinski.className = 'lipinski-box ' + (pass ? 'pass' : 'fail');
  elLipinski.innerHTML =
    '<strong>' + (pass ? '✅' : '⚠️') + ' Quy tắc Lipinski (Rule of Five)</strong>' +
    (violations === 0
      ? 'Phân tử tuân thủ tất cả tiêu chí — tiềm năng uống (oral bioavailability) tốt.'
      : violations + ' vi phạm: ' + details.join(', ') + '.');

  elLipinski.classList.remove('hidden');
}

// ── Stereochemistry ─────────────────────────────────────────────
function analyzeStereo(mol) {
  var molBlock = mol.get_molblock();
  // Re-parse from molblock to get stereo info
  var mol2 = RDKitModule.get_mol(molBlock);
  var stereoJson = mol2.get_stereo_tags();
  mol2.delete();

  var html = '';

  // Use SMILES-based approach for chiral center detection
  var smiles = mol.get_smiles();
  var hasChiral = smiles.indexOf('@') !== -1;
  var hasEZ = smiles.indexOf('/') !== -1 || smiles.indexOf('\\') !== -1;

  // R/S Centers
  html += '<div class="stereo-group"><h3>🔬 Trung tâm lập thể (R/S)</h3>';
  if (hasChiral) {
    // Get CIP codes via the stereo annotation method
    var opts = JSON.stringify({ addStereoAnnotation: true });
    var svg = mol.get_svg_with_highlights(opts);
    // Extract R/S from annotated SMILES
    var cipSmiles = mol.get_smiles();
    var centers = extractChiralFromSmiles(cipSmiles);
    if (centers.length > 0) {
      centers.forEach(function (c) {
        html += '<div class="stereo-item">Nguyên tử vị trí ' + c.idx + ': cấu hình <strong>' + c.config + '</strong></div>';
      });
    } else {
      html += '<div class="stereo-item">Phát hiện trung tâm bất đối — sử dụng ký hiệu @/@@ trong SMILES để xác định R/S.</div>';
    }
  } else {
    html += '<p class="stereo-none">ℹ️ Không có trung tâm lập thể (chiral center).</p>';
  }
  html += '</div>';

  // E/Z Bonds
  html += '<div class="stereo-group"><h3>🔗 Liên kết đôi E/Z</h3>';
  if (hasEZ) {
    html += '<div class="stereo-item">Phát hiện liên kết đôi có cấu hình hình học (E/Z) trong phân tử.</div>';
  } else {
    html += '<p class="stereo-none">ℹ️ Không có liên kết đôi có cấu hình E/Z.</p>';
  }
  html += '</div>';

  elStereo.innerHTML = html;
}

function extractChiralFromSmiles(smiles) {
  var results = [];
  var atomIdx = 0;
  for (var i = 0; i < smiles.length; i++) {
    var ch = smiles[i];
    if (ch === '[') {
      var end = smiles.indexOf(']', i);
      var token = smiles.substring(i, end + 1);
      if (token.indexOf('@@') !== -1) {
        results.push({ idx: atomIdx, config: '@@  (Clockwise)' });
      } else if (token.indexOf('@') !== -1) {
        results.push({ idx: atomIdx, config: '@  (Anti-clockwise)' });
      }
      atomIdx++;
      i = end;
    } else if (ch.match(/[A-Z]/)) {
      atomIdx++;
    }
  }
  return results;
}

// ── Helpers ─────────────────────────────────────────────────────
function showError(msg) {
  elError.textContent = msg;
  elError.classList.remove('hidden');
}
