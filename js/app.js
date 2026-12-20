import { loadPlanFile, createDemoPlanCanvas, ScaleCalibrator } from './importer.js';
import { generateAisleLayout, getFootprintMeters, computeMetrics, nextItemId } from './calepinage.js';

const FALLBACK_CATALOG = [
  { id: 'gondole_double', label: 'Gondole double (133×100)', category: 'sec', width: 1.33, depth: 1.0, linearFaces: 2, color: '#2563eb' },
  { id: 'gondole_simple', label: 'Gondole simple (133×50)', category: 'sec', width: 1.33, depth: 0.5, linearFaces: 1, color: '#3b82f6' },
  { id: 'tete_gondole', label: 'Tête de gondole (100×50)', category: 'promo', width: 1.0, depth: 0.5, linearFaces: 1, color: '#f59e0b' }
];

const canvas = document.getElementById('planCanvas');
const ctx = canvas.getContext('2d');
const calibrator = new ScaleCalibrator();

const state = {
  catalog: [],
  plan: null,
  pixelsPerMeter: 40,
  activeTool: 'furniture', // 'furniture' | 'auto'
  rotation: 0,
  items: [],
  dragging: null,
  zoneDraft: null,
  previewItems: []
};

async function init() {
  state.catalog = await fetchCatalog();
  populateSelects();
  resetToDemoPlan();
  bindEvents();
  updateMetricsUI();
  render();
}

async function fetchCatalog() {
  try {
    const response = await fetch('./data/gondoles.json');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } catch (err) {
    console.warn('Chargement de gondoles.json impossible (serveur local requis), utilisation du catalogue de secours.', err);
    return FALLBACK_CATALOG;
  }
}

function populateSelects() {
  const selectFurniture = document.getElementById('selectFurniture');
  const selectAisleGondola = document.getElementById('selectAisleGondola');

  selectFurniture.innerHTML = '';
  selectAisleGondola.innerHTML = '';

  state.catalog.forEach((item) => {
    const opt = new Option(`${item.label}`, item.id);
    selectFurniture.add(opt);

    if (item.category === 'sec' || item.category === 'froid') {
      selectAisleGondola.add(new Option(item.label, item.id));
    }
  });

  updateFurnitureInfo();
}

function updateFurnitureInfo() {
  const tpl = getSelectedTemplate();
  if (!tpl) return;
  document.getElementById('furniturePreviewInfo').textContent =
    `Dimensions : ${tpl.width.toFixed(2)}m × ${tpl.depth.toFixed(2)}m • Faces linéaires : ${tpl.linearFaces}`;
}

function getSelectedTemplate() {
  const id = document.getElementById('selectFurniture').value;
  return state.catalog.find((c) => c.id === id) || state.catalog[0];
}

function resetToDemoPlan() {
  state.pixelsPerMeter = 40;
  const demo = createDemoPlanCanvas(state.pixelsPerMeter);
  applyPlanSurface(demo);
  updateScaleUI();
}

function applyPlanSurface(planData) {
  state.plan = planData;
  canvas.width = planData.width;
  canvas.height = planData.height;
  render();
}

function setTool(toolName) {
  calibrator.cancel();
  document.getElementById('btnCalibrate').classList.remove('calibrating');
  document.getElementById('btnCalibrate').textContent = "Calibrer l'échelle en 2 clics";

  state.activeTool = toolName;
  document.getElementById('btnToolFurniture').classList.toggle('active', toolName === 'furniture');
  document.getElementById('btnToolAuto').classList.toggle('active', toolName === 'auto');
  render();
}

function toggleRotation() {
  state.rotation = state.rotation === 0 ? 90 : 0;
  document.getElementById('btnRotate').textContent = `Orientation : ${state.rotation}° (Touche R)`;
}

function getMousePixels(evt) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: evt.clientX - rect.left,
    y: evt.clientY - rect.top
  };
}

function pixelsToMeters(ptPx) {
  return {
    x: ptPx.x / state.pixelsPerMeter,
    y: ptPx.y / state.pixelsPerMeter
  };
}

function findItemAtMeters(xm, ym) {
  for (let i = state.items.length - 1; i >= 0; i--) {
    const it = state.items[i];
    const { w, h } = getFootprintMeters(it);
    if (xm >= it.x && xm <= it.x + w && ym >= it.y && ym <= it.y + h) {
      return it;
    }
  }
  return null;
}

function currentAisleOptions() {
  return {
    gondolaTypeId: document.getElementById('selectAisleGondola').value,
    orientation: document.getElementById('selectAisleOrientation').value,
    aisleWidth: parseFloat(document.getElementById('inputAisleWidth').value) || 1.8,
    includeTG: document.getElementById('checkIncludeTG').checked
  };
}

function normalizeRect(p1, p2) {
  return {
    x: Math.min(p1.x, p2.x),
    y: Math.min(p1.y, p2.y),
    width: Math.abs(p2.x - p1.x),
    height: Math.abs(p2.y - p1.y)
  };
}

function bindEvents() {
  document.getElementById('btnToolFurniture').addEventListener('click', () => setTool('furniture'));
  document.getElementById('btnToolAuto').addEventListener('click', () => setTool('auto'));
  document.getElementById('selectFurniture').addEventListener('change', updateFurnitureInfo);
  document.getElementById('btnRotate').addEventListener('click', toggleRotation);
  document.getElementById('btnResetDemoPlan').addEventListener('click', resetToDemoPlan);

  document.getElementById('inputPlanFile').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const loaded = await loadPlanFile(file);
      applyPlanSurface(loaded);
      document.getElementById('calibHint').textContent = `Plan "${loaded.name}" chargé. Pensez à calibrer l'échelle.`;
    } catch (err) {
      alert(err.message);
    }
  });

  const btnCalibrate = document.getElementById('btnCalibrate');
  btnCalibrate.addEventListener('click', () => {
    if (calibrator.active) {
      calibrator.cancel();
      btnCalibrate.classList.remove('calibrating');
      btnCalibrate.textContent = "Calibrer l'échelle en 2 clics";
    } else {
      calibrator.start();
      btnCalibrate.classList.add('calibrating');
      btnCalibrate.textContent = 'Cliquez le point 1 sur le plan...';
    }
    render();
  });

  document.getElementById('btnClearItems').addEventListener('click', () => {
    state.items = [];
    updateMetricsUI();
    render();
  });

  document.getElementById('btnExportJson').addEventListener('click', exportProjectJson);
  document.getElementById('btnImportJson').addEventListener('click', () => {
    document.getElementById('inputImportJson').click();
  });
  document.getElementById('inputImportJson').addEventListener('change', importProjectJson);

  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    if (e.key.toLowerCase() === 'r') {
      if (state.dragging) {
        state.dragging.item.rotation = state.dragging.item.rotation === 0 ? 90 : 0;
        render();
      } else {
        toggleRotation();
      }
    } else if (e.key === 'Escape') {
      calibrator.cancel();
      state.zoneDraft = null;
      state.previewItems = [];
      btnCalibrate.classList.remove('calibrating');
      btnCalibrate.textContent = "Calibrer l'échelle en 2 clics";
      render();
    }
  });

  canvas.addEventListener('mousedown', onCanvasMouseDown);
  canvas.addEventListener('mousemove', onCanvasMouseMove);
  window.addEventListener('mouseup', onCanvasMouseUp);

  canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const posM = pixelsToMeters(getMousePixels(e));
    const hit = findItemAtMeters(posM.x, posM.y);
    if (hit) {
      state.items = state.items.filter((i) => i.id !== hit.id);
      updateMetricsUI();
      render();
    }
  });
}

function onCanvasMouseDown(e) {
  if (e.button !== 0) return;
  const posPx = getMousePixels(e);
  const posM = pixelsToMeters(posPx);

  if (calibrator.active) {
    const step = calibrator.addPoint(posPx);
    render();

    const btnCalibrate = document.getElementById('btnCalibrate');
    if (!step.ready) {
      btnCalibrate.textContent = 'Cliquez le point 2 sur le plan...';
      return;
    }

    setTimeout(() => {
      const raw = prompt('Distance réelle entre ces 2 points (en mètres) :', '25');
      const meters = parseFloat((raw || '').replace(',', '.'));
      if (meters > 0) {
        const oldPpm = state.pixelsPerMeter;
        const newPpm = ScaleCalibrator.computePixelsPerMeter(step.distancePx, meters);

        state.items.forEach((it) => {
          it.x = (it.x * oldPpm) / newPpm;
          it.y = (it.y * oldPpm) / newPpm;
        });

        state.pixelsPerMeter = newPpm;
        updateScaleUI();
        document.getElementById('calibHint').textContent = 'Échelle mise à jour avec succès.';
      }
      calibrator.cancel();
      btnCalibrate.classList.remove('calibrating');
      btnCalibrate.textContent = "Calibrer l'échelle en 2 clics";
      render();
    }, 30);
    return;
  }

  const hit = findItemAtMeters(posM.x, posM.y);
  if (hit && state.activeTool === 'furniture') {
    state.dragging = {
      item: hit,
      offsetX: posM.x - hit.x,
      offsetY: posM.y - hit.y
    };
    return;
  }

  if (state.activeTool === 'auto') {
    state.zoneDraft = { start: posM, current: posM };
    state.previewItems = [];
    return;
  }

  const tpl = getSelectedTemplate();
  if (!tpl) return;

  const tempItem = {
    id: nextItemId(),
    typeId: tpl.id,
    label: tpl.label,
    x: 0,
    y: 0,
    width: tpl.width,
    depth: tpl.depth,
    rotation: state.rotation,
    linearFaces: tpl.linearFaces,
    color: tpl.color
  };
  const { w, h } = getFootprintMeters(tempItem);
  tempItem.x = posM.x - w / 2;
  tempItem.y = posM.y - h / 2;

  state.items.push(tempItem);
  updateMetricsUI();
  render();
}

function onCanvasMouseMove(e) {
  const posM = pixelsToMeters(getMousePixels(e));

  if (state.dragging) {
    state.dragging.item.x = posM.x - state.dragging.offsetX;
    state.dragging.item.y = posM.y - state.dragging.offsetY;
    render();
    return;
  }

  if (state.zoneDraft) {
    state.zoneDraft.current = posM;
    const rectM = normalizeRect(state.zoneDraft.start, state.zoneDraft.current);
    state.previewItems = generateAisleLayout(rectM, currentAisleOptions(), state.catalog);
    render();
  }
}

function onCanvasMouseUp() {
  if (state.dragging) {
    state.dragging = null;
  }

  if (state.zoneDraft) {
    if (state.previewItems.length > 0) {
      state.items.push(...state.previewItems);
      updateMetricsUI();
    }
    state.zoneDraft = null;
    state.previewItems = [];
    render();
  }
}

function updateScaleUI() {
  document.getElementById('scaleBadge').textContent = `Échelle : ${state.pixelsPerMeter.toFixed(1)} px / m`;
}

function updateMetricsUI() {
  const stats = computeMetrics(state.items);
  document.getElementById('statCount').textContent = stats.count;
  document.getElementById('statLinearGround').textContent = `${stats.linearGround.toFixed(2)} m`;
  document.getElementById('statLinearDev').textContent = `${stats.linearDeveloped.toFixed(2)} m`;
  document.getElementById('statFootprint').textContent = `${stats.footprintArea.toFixed(2)} m²`;
}

function exportProjectJson() {
  const payload = {
    version: '2.0-modular',
    pixelsPerMeter: state.pixelsPerMeter,
    items: state.items
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'implantation-magasin.json';
  a.click();
  URL.revokeObjectURL(url);
}

function importProjectJson(e) {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (evt) => {
    try {
      const data = JSON.parse(evt.target.result);
      if (Array.isArray(data.items)) {
        state.items = data.items;
        if (data.pixelsPerMeter > 0) {
          state.pixelsPerMeter = data.pixelsPerMeter;
          updateScaleUI();
        }
        updateMetricsUI();
        render();
      }
    } catch {
      alert('Fichier JSON invalide.');
    }
  };
  reader.readAsText(file);
}

function render() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  if (state.plan?.surface) {
    ctx.drawImage(state.plan.surface, 0, 0);
  }

  state.items.forEach((item) => drawFurnitureItem(item, 0.85));

  if (state.zoneDraft) {
    const rectM = normalizeRect(state.zoneDraft.start, state.zoneDraft.current);
    const ppm = state.pixelsPerMeter;

    ctx.save();
    ctx.fillStyle = 'rgba(37, 99, 235, 0.08)';
    ctx.strokeStyle = '#2563eb';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.fillRect(rectM.x * ppm, rectM.y * ppm, rectM.width * ppm, rectM.height * ppm);
    ctx.strokeRect(rectM.x * ppm, rectM.y * ppm, rectM.width * ppm, rectM.height * ppm);
    ctx.restore();

    state.previewItems.forEach((item) => drawFurnitureItem(item, 0.5));

    ctx.fillStyle = '#1e3a8a';
    ctx.font = 'bold 12px sans-serif';
    ctx.fillText(
      `Zone : ${rectM.width.toFixed(2)}m × ${rectM.height.toFixed(2)}m (${state.previewItems.length} meubles)`,
      rectM.x * ppm + 6,
      rectM.y * ppm - 8
    );
  }

  if (calibrator.points.length > 0) {
    ctx.save();
    ctx.fillStyle = '#dc2626';
    calibrator.points.forEach((pt) => {
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 5, 0, Math.PI * 2);
      ctx.fill();
    });
    if (calibrator.points.length === 2) {
      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(calibrator.points[0].x, calibrator.points[0].y);
      ctx.lineTo(calibrator.points[1].x, calibrator.points[1].y);
      ctx.stroke();
    }
    ctx.restore();
  }
}

function drawFurnitureItem(item, alpha = 0.85) {
  const ppm = state.pixelsPerMeter;
  const { w, h } = getFootprintMeters(item);
  const xPx = item.x * ppm;
  const yPx = item.y * ppm;
  const wPx = w * ppm;
  const hPx = h * ppm;

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = item.color || '#2563eb';
  ctx.fillRect(xPx, yPx, wPx, hPx);

  ctx.globalAlpha = 1;
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 1.2;
  ctx.strokeRect(xPx, yPx, wPx, hPx);

  if (item.linearFaces === 2) {
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.beginPath();
    if (item.rotation === 0) {
      ctx.moveTo(xPx, yPx + hPx / 2);
      ctx.lineTo(xPx + wPx, yPx + hPx / 2);
    } else {
      ctx.moveTo(xPx + wPx / 2, yPx);
      ctx.lineTo(xPx + wPx / 2, yPx + hPx);
    }
    ctx.stroke();
  }

  if (wPx > 32 && hPx > 15) {
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 10px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${item.width}m`, xPx + wPx / 2, yPx + hPx / 2);
  }
  ctx.restore();
}

init();
