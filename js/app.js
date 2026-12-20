import { loadPlanFile, createDemoPlanCanvas, ScaleCalibrator } from './importer.js';
import { detectScaleSuggestions, drawCalibrationMagnifier } from './precalibrator.js';
import { openPlanCleanerModal } from './plan-cleaner.js';
import {
  generateAisleLayout,
  generateWallLinear,
  modifyRowGroupLength,
  rotateItemsAroundCenter,
  computeSnapAdjustment,
  detectClearanceAlerts,
  getFootprintMeters,
  getItemRect,
  findCollidingObstacle,
  computeMetrics,
  nextItemId
} from './calepinage.js';

const FALLBACK_DATA = {
  universes: [
    { id: 'epicerie', label: 'Épicerie / Sec', color: '#2563eb' },
    { id: 'frais', label: 'Frais & Libre-Service', color: '#0891b2' },
    { id: 'liquides', label: 'Liquides & Cave', color: '#7c3aed' },
    { id: 'non_alim', label: 'Non-Alimentaire / Bazar', color: '#475569' },
    { id: 'promo', label: 'Zone Promo & TG', color: '#d97706' },
    { id: 'encaissement', label: 'Accueil & Caisses', color: '#059669' }
  ],
  furniture: [
    { id: 'gondole_double', label: 'Gondole double centrale (133×100)', category: 'aisle', defaultUniverse: 'epicerie', width: 1.33, depth: 1.0, linearFaces: 2, color: '#2563eb' },
    { id: 'gondole_simple', label: 'Gondole murale simple (133×50)', category: 'wall', defaultUniverse: 'epicerie', width: 1.33, depth: 0.5, linearFaces: 1, color: '#3b82f6' },
    { id: 'tete_gondole', label: 'Tête de gondole TG (100×50)', category: 'promo', defaultUniverse: 'promo', width: 1.0, depth: 0.5, linearFaces: 1, color: '#d97706' },
    { id: 'vitrine_froid', label: 'Vitrine froid positif murale (250×95)', category: 'wall', defaultUniverse: 'frais', width: 2.5, depth: 0.95, linearFaces: 1, color: '#0891b2' },
    { id: 'bac_promo', label: 'Îlot / Bac promo carré (120×120)', category: 'promo', defaultUniverse: 'promo', width: 1.2, depth: 1.2, linearFaces: 4, color: '#ea580c' },
    { id: 'meuble_caisse', label: 'Meuble caisse sortie (260×120)', category: 'checkout', defaultUniverse: 'encaissement', width: 2.6, depth: 1.2, linearFaces: 0, color: '#059669' }
  ]
};

class HistoryManager {
  constructor(limit = 50) {
    this.limit = limit;
    this.undoStack = [];
    this.redoStack = [];
  }

  record(snapshot) {
    this.undoStack.push(JSON.stringify(snapshot));
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack = [];
  }

  undo(currentSnapshot) {
    if (!this.undoStack.length) return null;
    this.redoStack.push(JSON.stringify(currentSnapshot));
    return JSON.parse(this.undoStack.pop());
  }

  redo(currentSnapshot) {
    if (!this.redoStack.length) return null;
    this.undoStack.push(JSON.stringify(currentSnapshot));
    return JSON.parse(this.redoStack.pop());
  }
}

const workspace = document.getElementById('workspace');
const canvas = document.getElementById('planCanvas');
const ctx = canvas.getContext('2d');
const calibrator = new ScaleCalibrator();
const history = new HistoryManager();

const state = {
  universes: [],
  catalog: [],
  plan: null,
  pixelsPerMeter: 40,
  view: { zoom: 1, panX: 24, panY: 24 },
  isSpacePressed: false,
  panning: null,
  activeTool: 'auto',
  rotation: 0,
  flipWallSide: false,
  pmrMinWidth: 1.40,
  items: [],
  selectedIds: new Set(),
  dragging: null,
  snapGuides: [],
  zoneDraft: null,
  wallDraft: null,
  previewItems: [],
  previewAvoided: [],
  totalAvoidedCount: 0,
  precalibSuggestions: [],
  activeSuggestion: null,
  cursorScreen: null,
  snappedCalibPx: null
};

async function init() {
  const data = await fetchCatalogData();
  state.universes = data.universes;
  state.catalog = data.furniture;

  setupViewportObserver();
  populateSelects();
  bindEvents();
  resetToDemoPlan();
  refreshAllUI();
}

async function fetchCatalogData() {
  try {
    const response = await fetch('./data/gondoles.json');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const json = await response.json();
    if (Array.isArray(json)) {
      return { universes: FALLBACK_DATA.universes, furniture: json };
    }
    return json;
  } catch (err) {
    console.warn('Utilisation du catalogue intégré de secours.', err);
    return FALLBACK_DATA;
  }
}

function setupViewportObserver() {
  const resize = () => {
    canvas.width = workspace.clientWidth;
    canvas.height = workspace.clientHeight;
    render();
  };
  new ResizeObserver(resize).observe(workspace);
  resize();
}

function populateSelects() {
  const selUni = document.getElementById('selectUniverse');
  const selSelUni = document.getElementById('selectSelUniverse');
  const selFurn = document.getElementById('selectFurniture');
  const selAisle = document.getElementById('selectAisleGondola');

  selUni.innerHTML = '';
  selSelUni.innerHTML = '';
  selFurn.innerHTML = '';
  selAisle.innerHTML = '';

  state.universes.forEach((u) => {
    selUni.add(new Option(u.label, u.id));
    selSelUni.add(new Option(u.label, u.id));
  });

  state.catalog.forEach((item) => {
    selFurn.add(new Option(item.label, item.id));
    if (item.category === 'aisle' || item.category === 'wall' || item.category === 'sec' || item.category === 'froid') {
      selAisle.add(new Option(item.label, item.id));
    }
  });

  syncUniverseToFurniture();
}

function syncUniverseToFurniture() {
  const tpl = getSelectedTemplate();
  if (!tpl) return;
  if (tpl.defaultUniverse) {
    document.getElementById('selectUniverse').value = tpl.defaultUniverse;
  }
  document.getElementById('furniturePreviewInfo').textContent =
    `${tpl.width.toFixed(2)}m × ${tpl.depth.toFixed(2)}m • ${tpl.linearFaces} face(s) linéaire(s)`;
}

function getSelectedTemplate() {
  const id = document.getElementById('selectFurniture').value;
  return state.catalog.find((c) => c.id === id) || state.catalog[0];
}

function getUniverseById(id) {
  return state.universes.find((u) => u.id === id) || state.universes[0];
}

function getPillarsInMeters() {
  const ppm = state.pixelsPerMeter;
  return (state.plan?.pillarsPx || []).map((p) => ({
    x: p.x / ppm,
    y: p.y / ppm,
    w: p.w / ppm,
    h: p.h / ppm
  }));
}

function snapshotState() {
  return {
    pixelsPerMeter: state.pixelsPerMeter,
    items: state.items,
    totalAvoidedCount: state.totalAvoidedCount
  };
}

function saveHistory() {
  history.record(snapshotState());
  updateHistoryButtons();
}

function restoreSnapshot(snap) {
  if (!snap) return;
  state.pixelsPerMeter = snap.pixelsPerMeter;
  state.items = snap.items;
  state.totalAvoidedCount = snap.totalAvoidedCount || 0;
  state.selectedIds.clear();
  refreshAllUI();
}

function updateHistoryButtons() {
  document.getElementById('btnUndo').disabled = history.undoStack.length === 0;
  document.getElementById('btnRedo').disabled = history.redoStack.length === 0;
}

function resetToDemoPlan() {
  state.pixelsPerMeter = 40;
  const demo = createDemoPlanCanvas(state.pixelsPerMeter);
  applyPlanSurface(demo, true);
}

function applyPlanSurface(planData, fitView = true) {
  state.plan = planData;
  if (fitView) fitPlanToViewport();
  runPrecalibrationAnalysis();
  refreshAllUI();
}

function fitPlanToViewport() {
  if (!state.plan) return;
  const pad = 40;
  const availW = Math.max(200, canvas.width - pad * 2);
  const availH = Math.max(200, canvas.height - pad * 2);
  const zoom = Math.min(1.25, availW / state.plan.width, availH / state.plan.height);

  state.view.zoom = zoom;
  state.view.panX = Math.round((canvas.width - state.plan.width * zoom) / 2);
  state.view.panY = Math.round((canvas.height - state.plan.height * zoom) / 2);
  updateZoomBadge();
  render();
}

function zoomAtScreenPoint(factor, screenPt) {
  const worldX = (screenPt.x - state.view.panX) / state.view.zoom;
  const worldY = (screenPt.y - state.view.panY) / state.view.zoom;
  const nextZoom = Math.min(4.5, Math.max(0.2, state.view.zoom * factor));

  state.view.zoom = nextZoom;
  state.view.panX = screenPt.x - worldX * nextZoom;
  state.view.panY = screenPt.y - worldY * nextZoom;
  updateZoomBadge();
  render();
}

function updateZoomBadge() {
  document.getElementById('btnZoomFit').textContent = `${Math.round(state.view.zoom * 100)}%`;
}

function runPrecalibrationAnalysis() {
  const banner = document.getElementById('precalibBanner');
  const sel = document.getElementById('selectPrecalibSuggestion');
  state.precalibSuggestions = detectScaleSuggestions(state.plan);

  if (!state.precalibSuggestions.length) {
    state.activeSuggestion = null;
    banner.hidden = true;
    return;
  }

  sel.innerHTML = '';
  state.precalibSuggestions.forEach((s, idx) => {
    sel.add(new Option(s.label, String(idx)));
  });
  state.activeSuggestion = state.precalibSuggestions[0];
  banner.hidden = false;
  render();
}

function applyScalePixelsPerMeter(newPpm, message) {
  if (!newPpm || newPpm <= 0) return;
  saveHistory();
  const oldPpm = state.pixelsPerMeter;
  state.items = state.items.map((it) => ({
    ...it,
    x: (it.x * oldPpm) / newPpm,
    y: (it.y * oldPpm) / newPpm
  }));
  state.pixelsPerMeter = newPpm;
  if (message) document.getElementById('calibHint').textContent = message;
  refreshAllUI();
}

function setTool(toolName) {
  cancelCalibration();
  state.zoneDraft = null;
  state.wallDraft = null;
  state.previewItems = [];
  state.previewAvoided = [];
  state.activeTool = toolName;

  const mapping = {
    select: 'btnToolSelect',
    furniture: 'btnToolFurniture',
    wall: 'btnToolWall',
    auto: 'btnToolAuto'
  };
  Object.entries(mapping).forEach(([key, btnId]) => {
    document.getElementById(btnId).classList.toggle('active', key === toolName);
  });

  if (toolName === 'wall') {
    const wallCandidate = state.catalog.find((c) => c.category === 'wall');
    if (wallCandidate) {
      document.getElementById('selectFurniture').value = wallCandidate.id;
      syncUniverseToFurniture();
    }
  }
  render();
}

function cancelCalibration() {
  calibrator.cancel();
  state.snappedCalibPx = null;
  const btn = document.getElementById('btnCalibrate');
  btn.classList.remove('calibrating');
  btn.textContent = 'Calibrer en 2 clics (Loupe + Aimant)';
}

function toggleRotation() {
  if (state.selectedIds.size > 0) {
    rotateCurrentSelection();
    return;
  }
  state.rotation = state.rotation === 0 ? 90 : 0;
  document.getElementById('btnRotate').textContent = `Angle : ${state.rotation}° (R)`;
}

function toggleWallSide() {
  state.flipWallSide = !state.flipWallSide;
  document.getElementById('btnFlipWallSide').textContent = state.flipWallSide ? 'Côté mur : B (F)' : 'Côté mur : A (F)';
  if (state.wallDraft) updateWallPreview();
}

function getScreenPos(evt) {
  const rect = canvas.getBoundingClientRect();
  return { x: evt.clientX - rect.left, y: evt.clientY - rect.top };
}

function screenToPlanPx(screenPt) {
  return {
    x: (screenPt.x - state.view.panX) / state.view.zoom,
    y: (screenPt.y - state.view.panY) / state.view.zoom
  };
}

function screenToMeters(screenPt) {
  const px = screenToPlanPx(screenPt);
  return {
    x: px.x / state.pixelsPerMeter,
    y: px.y / state.pixelsPerMeter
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

function selectItemOrGroup(hitItem, forceSingle = false) {
  state.selectedIds.clear();
  if (!hitItem) {
    updateSelectionPanel();
    return;
  }
  const byGroup = document.getElementById('checkGroupSelect').checked && !forceSingle;
  if (byGroup && hitItem.groupId) {
    state.items.forEach((it) => {
      if (it.groupId === hitItem.groupId) state.selectedIds.add(it.id);
    });
  } else {
    state.selectedIds.add(hitItem.id);
  }
  updateSelectionPanel();
}

function getSelectedItems() {
  return state.items.filter((it) => state.selectedIds.has(it.id));
}

function getActiveSelectedGroupId() {
  const selected = getSelectedItems();
  if (!selected.length) return null;
  const gId = selected[0].groupId;
  if (!gId) return null;
  return selected.every((it) => it.groupId === gId) ? gId : null;
}

function updateSelectionPanel() {
  const panel = document.getElementById('selectionPanel');
  const selected = getSelectedItems();
  if (!selected.length) {
    panel.hidden = true;
    return;
  }
  panel.hidden = false;
  const groupId = getActiveSelectedGroupId();
  document.getElementById('selCountLabel').textContent = groupId
    ? `Rangée • ${selected.length} éléments`
    : `${selected.length} meuble`;
  document.getElementById('selGroupControls').style.display = groupId ? 'grid' : 'none';
  document.getElementById('btnSelUngroup').disabled = !groupId;

  if (selected[0].universeId) {
    document.getElementById('selectSelUniverse').value = selected[0].universeId;
  }
}

function rotateCurrentSelection() {
  const selected = getSelectedItems();
  if (!selected.length) return;
  saveHistory();
  const rotatedMap = new Map(rotateItemsAroundCenter(selected).map((it) => [it.id, it]));
  state.items = state.items.map((it) => rotatedMap.get(it.id) || it);
  refreshAllUI();
}

function deleteCurrentSelection() {
  if (!state.selectedIds.size) return;
  saveHistory();
  state.items = state.items.filter((it) => !state.selectedIds.has(it.id));
  state.selectedIds.clear();
  refreshAllUI();
}

function currentAisleOptions() {
  const uni = getUniverseById(document.getElementById('selectUniverse').value);
  return {
    gondolaTypeId: document.getElementById('selectAisleGondola').value,
    orientation: document.getElementById('selectAisleOrientation').value,
    aisleWidth: parseFloat(document.getElementById('inputAisleWidth').value) || 1.8,
    includeTG: document.getElementById('checkIncludeTG').checked,
    avoidPillars: document.getElementById('checkAvoidPillars').checked,
    universeId: uni.id,
    universeColor: uni.color
  };
}

function currentWallOptions() {
  const uni = getUniverseById(document.getElementById('selectUniverse').value);
  return {
    furnitureTypeId: document.getElementById('selectFurniture').value,
    flipSide: state.flipWallSide,
    avoidPillars: document.getElementById('checkAvoidPillars').checked,
    universeId: uni.id,
    universeColor: uni.color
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

function updateWallPreview() {
  if (!state.wallDraft) return;
  const res = generateWallLinear(
    state.wallDraft.start,
    state.wallDraft.current,
    currentWallOptions(),
    state.catalog,
    getPillarsInMeters()
  );
  state.previewItems = res.items;
  state.previewAvoided = res.avoidedObstacles;
  state.wallDraft.snappedEnd = res.snappedEnd;
  render();
}

function bindEvents() {
  document.getElementById('btnToolSelect').addEventListener('click', () => setTool('select'));
  document.getElementById('btnToolFurniture').addEventListener('click', () => setTool('furniture'));
  document.getElementById('btnToolWall').addEventListener('click', () => setTool('wall'));
  document.getElementById('btnToolAuto').addEventListener('click', () => setTool('auto'));

  document.getElementById('selectFurniture').addEventListener('change', syncUniverseToFurniture);
  document.getElementById('btnRotate').addEventListener('click', toggleRotation);
  document.getElementById('btnFlipWallSide').addEventListener('click', toggleWallSide);
  document.getElementById('btnResetDemoPlan').addEventListener('click', resetToDemoPlan);

  document.getElementById('btnUndo').addEventListener('click', () => {
    restoreSnapshot(history.undo(snapshotState()));
    updateHistoryButtons();
  });
  document.getElementById('btnRedo').addEventListener('click', () => {
    restoreSnapshot(history.redo(snapshotState()));
    updateHistoryButtons();
  });
  document.getElementById('btnZoomIn').addEventListener('click', () =>
    zoomAtScreenPoint(1.2, { x: canvas.width / 2, y: canvas.height / 2 })
  );
  document.getElementById('btnZoomOut').addEventListener('click', () =>
    zoomAtScreenPoint(1 / 1.2, { x: canvas.width / 2, y: canvas.height / 2 })
  );
  document.getElementById('btnZoomFit').addEventListener('click', fitPlanToViewport);

  document.getElementById('inputPlanFile').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const loaded = await loadPlanFile(file);
      const cleaned = await openPlanCleanerModal(loaded);
      applyPlanSurface(cleaned, true);
      document.getElementById('calibHint').textContent =
        `Plan "${loaded.name}" importé (${cleaned.pillarsPx?.length || 0} poteaux actifs).`;
    } catch (err) {
      alert(err.message);
    } finally {
      e.target.value = '';
    }
  });

  document.getElementById('btnReopenCleaner').addEventListener('click', async () => {
    if (!state.plan) return;
    const cleaned = await openPlanCleanerModal(state.plan);
    applyPlanSurface(cleaned, false);
  });

  document.getElementById('selectPrecalibSuggestion').addEventListener('change', (e) => {
    const idx = parseInt(e.target.value, 10);
    state.activeSuggestion = state.precalibSuggestions[idx] || null;
    render();
  });

  document.getElementById('btnApplyPrecalib').addEventListener('click', () => {
    if (!state.activeSuggestion) return;
    applyScalePixelsPerMeter(
      state.activeSuggestion.ppm,
      `Échelle pré-calibrée appliquée : ${state.activeSuggestion.label}`
    );
    document.getElementById('precalibBanner').hidden = true;
    state.activeSuggestion = null;
    render();
  });

  document.getElementById('btnManualFromBanner').addEventListener('click', () => {
    document.getElementById('precalibBanner').hidden = true;
    state.activeSuggestion = null;
    startManualCalibration();
  });

  document.getElementById('btnDismissPrecalib').addEventListener('click', () => {
    document.getElementById('precalibBanner').hidden = true;
    state.activeSuggestion = null;
    render();
  });

  document.getElementById('btnCalibrate').addEventListener('click', () => {
    if (calibrator.active) cancelCalibration();
    else startManualCalibration();
    render();
  });

  document.getElementById('btnRowExtend').addEventListener('click', () => {
    const gId = getActiveSelectedGroupId();
    if (!gId) return;
    saveHistory();
    const res = modifyRowGroupLength(
      state.items,
      gId,
      1,
      getPillarsInMeters(),
      document.getElementById('checkAvoidPillars').checked
    );
    if (res.changed) {
      state.items = res.items;
      const sample = state.items.find((i) => i.groupId === gId);
      selectItemOrGroup(sample, false);
      refreshAllUI();
    }
  });

  document.getElementById('btnRowShrink').addEventListener('click', () => {
    const gId = getActiveSelectedGroupId();
    if (!gId) return;
    saveHistory();
    const res = modifyRowGroupLength(state.items, gId, -1, getPillarsInMeters(), false);
    if (res.changed) {
      state.items = res.items;
      const sample = state.items.find((i) => i.groupId === gId);
      selectItemOrGroup(sample, false);
      refreshAllUI();
    }
  });

  document.getElementById('btnSelRotate').addEventListener('click', rotateCurrentSelection);
  document.getElementById('btnSelUngroup').addEventListener('click', () => {
    if (!state.selectedIds.size) return;
    saveHistory();
    state.items = state.items.map((it) => (state.selectedIds.has(it.id) ? { ...it, groupId: null } : it));
    updateSelectionPanel();
    refreshAllUI();
  });
  document.getElementById('btnSelDelete').addEventListener('click', deleteCurrentSelection);

  document.getElementById('selectSelUniverse').addEventListener('change', (e) => {
    if (!state.selectedIds.size) return;
    const uni = getUniverseById(e.target.value);
    saveHistory();
    state.items = state.items.map((it) =>
      state.selectedIds.has(it.id) ? { ...it, universeId: uni.id, color: uni.color } : it
    );
    refreshAllUI();
  });

  document.getElementById('checkPmrAlerts').addEventListener('change', refreshAllUI);

  document.getElementById('btnClearItems').addEventListener('click', () => {
    if (!state.items.length) return;
    saveHistory();
    state.items = [];
    state.selectedIds.clear();
    state.totalAvoidedCount = 0;
    refreshAllUI();
  });

  document.getElementById('btnExportJson').addEventListener('click', exportProjectJson);
  document.getElementById('btnImportJson').addEventListener('click', () =>
    document.getElementById('inputImportJson').click()
  );
  document.getElementById('inputImportJson').addEventListener('change', importProjectJson);

  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;

    if (e.code === 'Space') {
      state.isSpacePressed = true;
      canvas.style.cursor = 'grab';
      e.preventDefault();
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) restoreSnapshot(history.redo(snapshotState()));
      else restoreSnapshot(history.undo(snapshotState()));
      updateHistoryButtons();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      restoreSnapshot(history.redo(snapshotState()));
      updateHistoryButtons();
      return;
    }

    const k = e.key.toLowerCase();
    if (k === 'v') setTool('select');
    else if (k === 'p') setTool('furniture');
    else if (k === 'm') setTool('wall');
    else if (k === 'a') setTool('auto');
    else if (k === 'r') toggleRotation();
    else if (k === 'f') toggleWallSide();
    else if (e.key === 'Delete' || e.key === 'Backspace') deleteCurrentSelection();
    else if (e.key === 'Escape') {
      cancelCalibration();
      state.zoneDraft = null;
      state.wallDraft = null;
      state.previewItems = [];
      state.selectedIds.clear();
      updateSelectionPanel();
      render();
    }
  });

  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space') {
      state.isSpacePressed = false;
      canvas.style.cursor = 'crosshair';
    }
  });

  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      zoomAtScreenPoint(factor, getScreenPos(e));
    },
    { passive: false }
  );

  canvas.addEventListener('mousedown', onCanvasMouseDown);
  canvas.addEventListener('mousemove', onCanvasMouseMove);
  window.addEventListener('mouseup', onCanvasMouseUp);

  canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const posM = screenToMeters(getScreenPos(e));
    const hit = findItemAtMeters(posM.x, posM.y);
    if (hit) {
      selectItemOrGroup(hit, e.altKey);
      deleteCurrentSelection();
    }
  });
}

function startManualCalibration() {
  calibrator.start();
  const btn = document.getElementById('btnCalibrate');
  btn.classList.add('calibrating');
  btn.textContent = 'Viser le point 1 (coin aimanté)...';
}

function onCanvasMouseDown(e) {
  const screenPt = getScreenPos(e);

  if (e.button === 1 || (e.button === 0 && state.isSpacePressed)) {
    state.panning = {
      startX: screenPt.x,
      startY: screenPt.y,
      origPanX: state.view.panX,
      origPanY: state.view.panY
    };
    canvas.style.cursor = 'grabbing';
    e.preventDefault();
    return;
  }

  if (e.button !== 0) return;

  const rawPlanPx = screenToPlanPx(screenPt);
  const posM = screenToMeters(screenPt);

  if (calibrator.active) {
    const snapped = ScaleCalibrator.snapToPlanCorner(state.plan?.surface, rawPlanPx);
    const step = calibrator.addPoint({ x: snapped.x, y: snapped.y });
    render();

    const btn = document.getElementById('btnCalibrate');
    if (!step.ready) {
      btn.textContent = 'Viser le point 2 (coin aimanté)...';
      return;
    }

    setTimeout(() => {
      const raw = prompt('Distance réelle entre ces 2 points (en mètres) :', '25');
      const meters = parseFloat((raw || '').replace(',', '.'));
      if (meters > 0) {
        const newPpm = ScaleCalibrator.computePixelsPerMeter(step.distancePx, meters);
        document.getElementById('precalibBanner').hidden = true;
        state.activeSuggestion = null;
        applyScalePixelsPerMeter(newPpm, `Échelle calibrée : ${newPpm.toFixed(1)} px/m.`);
      }
      cancelCalibration();
      render();
    }, 30);
    return;
  }

  const hit = findItemAtMeters(posM.x, posM.y);
  if (hit && (state.activeTool === 'select' || state.activeTool === 'furniture')) {
    if (!state.selectedIds.has(hit.id) || e.altKey) {
      selectItemOrGroup(hit, e.altKey);
    }
    state.dragging = {
      startMouseM: posM,
      preDragSnapshot: snapshotState(),
      initialPositions: new Map(getSelectedItems().map((it) => [it.id, { x: it.x, y: it.y }])),
      moved: false
    };
    render();
    return;
  }

  if (state.activeTool === 'select') {
    state.selectedIds.clear();
    updateSelectionPanel();
    render();
    return;
  }

  if (state.activeTool === 'wall') {
    if (!state.wallDraft) {
      state.wallDraft = { start: posM, current: posM, snappedEnd: posM };
      updateWallPreview();
    } else {
      if (state.previewItems.length > 0) {
        saveHistory();
        state.items.push(...state.previewItems);
        state.totalAvoidedCount += state.previewAvoided.length;
        selectItemOrGroup(state.previewItems[0], false);
      }
      state.wallDraft = null;
      state.previewItems = [];
      state.previewAvoided = [];
      refreshAllUI();
    }
    return;
  }

  if (state.activeTool === 'auto') {
    state.zoneDraft = { start: posM, current: posM };
    state.previewItems = [];
    state.previewAvoided = [];
    return;
  }

  const tpl = getSelectedTemplate();
  if (!tpl) return;
  const uni = getUniverseById(document.getElementById('selectUniverse').value);

  const newItem = {
    id: nextItemId(),
    groupId: null,
    typeId: tpl.id,
    label: tpl.label,
    universeId: uni.id,
    x: 0,
    y: 0,
    width: tpl.width,
    depth: tpl.depth,
    rotation: state.rotation,
    linearFaces: tpl.linearFaces,
    color: uni.color
  };
  const { w, h } = getFootprintMeters(newItem);
  newItem.x = posM.x - w / 2;
  newItem.y = posM.y - h / 2;

  if (document.getElementById('checkSnap').checked) {
    const snap = computeSnapAdjustment([newItem], state.items);
    newItem.x += snap.dx;
    newItem.y += snap.dy;
  }

  saveHistory();
  state.items.push(newItem);
  selectItemOrGroup(newItem, true);
  refreshAllUI();
}

function onCanvasMouseMove(e) {
  const screenPt = getScreenPos(e);
  state.cursorScreen = screenPt;

  if (state.panning) {
    state.view.panX = state.panning.origPanX + (screenPt.x - state.panning.startX);
    state.view.panY = state.panning.origPanY + (screenPt.y - state.panning.startY);
    render();
    return;
  }

  if (calibrator.active) {
    const rawPx = screenToPlanPx(screenPt);
    state.snappedCalibPx = ScaleCalibrator.snapToPlanCorner(state.plan?.surface, rawPx);
    render();
    return;
  }

  const posM = screenToMeters(screenPt);

  if (state.dragging) {
    const rawDx = posM.x - state.dragging.startMouseM.x;
    const rawDy = posM.y - state.dragging.startMouseM.y;
    if (!state.dragging.moved) {
      if (Math.hypot(rawDx, rawDy) < 0.015) return;
      history.record(state.dragging.preDragSnapshot);
      updateHistoryButtons();
      state.dragging.moved = true;
    }

    const movingPreview = [];
    const staticItems = [];
    state.items.forEach((it) => {
      const initPos = state.dragging.initialPositions.get(it.id);
      if (initPos) {
        movingPreview.push({ ...it, x: initPos.x + rawDx, y: initPos.y + rawDy });
      } else {
        staticItems.push(it);
      }
    });

    let snapDx = 0;
    let snapDy = 0;
    state.snapGuides = [];
    if (document.getElementById('checkSnap').checked) {
      const snap = computeSnapAdjustment(movingPreview, staticItems);
      snapDx = snap.dx;
      snapDy = snap.dy;
      state.snapGuides = snap.guides;
    }

    state.items.forEach((it) => {
      const initPos = state.dragging.initialPositions.get(it.id);
      if (initPos) {
        it.x = initPos.x + rawDx + snapDx;
        it.y = initPos.y + rawDy + snapDy;
      }
    });

    refreshStatusBarOnly();
    render();
    return;
  }

  if (state.wallDraft) {
    state.wallDraft.current = posM;
    updateWallPreview();
    return;
  }

  if (state.zoneDraft) {
    state.zoneDraft.current = posM;
    const rectM = normalizeRect(state.zoneDraft.start, state.zoneDraft.current);
    const res = generateAisleLayout(rectM, currentAisleOptions(), state.catalog, getPillarsInMeters());
    state.previewItems = res.items;
    state.previewAvoided = res.avoidedObstacles;
    render();
  }
}

function onCanvasMouseUp() {
  if (state.panning) {
    state.panning = null;
    canvas.style.cursor = state.isSpacePressed ? 'grab' : 'crosshair';
    return;
  }

  if (state.dragging) {
    state.dragging = null;
    state.snapGuides = [];
    refreshAllUI();
    return;
  }

  if (state.zoneDraft) {
    if (state.previewItems.length > 0) {
      saveHistory();
      state.items.push(...state.previewItems);
      state.totalAvoidedCount += state.previewAvoided.length;
    }
    state.zoneDraft = null;
    state.previewItems = [];
    state.previewAvoided = [];
    refreshAllUI();
  }
}

function refreshAllUI() {
  document.getElementById('scaleBadge').textContent = `Échelle : ${state.pixelsPerMeter.toFixed(1)} px/m`;
  document.getElementById('pillarBadge').textContent = `${state.plan?.pillarsPx?.length || 0} poteaux actifs`;
  updateHistoryButtons();
  updateSelectionPanel();
  refreshStatusBarOnly();
  render();
}

function refreshStatusBarOnly() {
  const stats = computeMetrics(state.items, state.universes);
  document.getElementById('statCount').textContent = stats.count;
  document.getElementById('statGroups').textContent = stats.groupCount;
  document.getElementById('statLinearGround').textContent = `${stats.linearGround.toFixed(2)} m`;
  document.getElementById('statLinearDev').textContent = `${stats.linearDeveloped.toFixed(2)} m`;
  document.getElementById('statFootprint').textContent = `${stats.footprintArea.toFixed(2)} m²`;
  document.getElementById('statAvoided').textContent = state.totalAvoidedCount;

  const container = document.getElementById('universeBreakdown');
  if (!stats.byUniverse.length || stats.linearDeveloped <= 0) {
    container.innerHTML = '<p class="hint">Aucun linéaire implanté pour le moment.</p>';
  } else {
    container.innerHTML = stats.byUniverse
      .sort((a, b) => b.linearDeveloped - a.linearDeveloped)
      .map((u) => {
        const pct = Math.min(100, (u.linearDeveloped / stats.linearDeveloped) * 100);
        return `
          <div class="breakdown-item">
            <div class="breakdown-head">
              <span>${u.label}</span>
              <span>${u.linearDeveloped.toFixed(1)} m (${Math.round(pct)}%)</span>
            </div>
            <div class="breakdown-bar-bg">
              <div class="breakdown-bar-fill" style="width:${pct.toFixed(1)}%;background:${u.color}"></div>
            </div>
          </div>`;
      })
      .join('');
  }

  const pmrBadge = document.getElementById('pmrStatusBadge');
  if (!document.getElementById('checkPmrAlerts').checked) {
    pmrBadge.className = 'pmr-ok';
    pmrBadge.textContent = 'Contrôle PMR masqué';
    return;
  }
  const alerts = detectClearanceAlerts(state.items, getPillarsInMeters(), state.pmrMinWidth);
  if (alerts.length === 0) {
    pmrBadge.className = 'pmr-ok';
    pmrBadge.textContent = `✓ PMR conforme (≥ ${state.pmrMinWidth.toFixed(2)} m)`;
  } else {
    pmrBadge.className = 'pmr-warn';
    pmrBadge.textContent = `⚠ ${alerts.length} passage(s) < ${state.pmrMinWidth.toFixed(2)} m`;
  }
}

function exportProjectJson() {
  const payload = {
    version: '3.0-cad-gms',
    pixelsPerMeter: state.pixelsPerMeter,
    totalAvoidedCount: state.totalAvoidedCount,
    items: state.items
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'storemaker-implantation-v3.json';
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
        saveHistory();
        state.items = data.items;
        if (data.pixelsPerMeter > 0) state.pixelsPerMeter = data.pixelsPerMeter;
        state.totalAvoidedCount = data.totalAvoidedCount || 0;
        state.selectedIds.clear();
        refreshAllUI();
      }
    } catch {
      alert('Fichier JSON invalide.');
    }
  };
  reader.readAsText(file);
  e.target.value = '';
}

function render() {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  ctx.save();
  ctx.setTransform(state.view.zoom, 0, 0, state.view.zoom, state.view.panX, state.view.panY);

  const ppm = state.pixelsPerMeter;
  const obstaclesM = getPillarsInMeters();

  if (state.plan?.surface) {
    ctx.drawImage(state.plan.surface, 0, 0);
  }

  obstaclesM.forEach((p) => {
    ctx.save();
    ctx.strokeStyle = 'rgba(37, 99, 235, 0.55)';
    ctx.lineWidth = 1.5 / state.view.zoom;
    ctx.strokeRect(p.x * ppm, p.y * ppm, p.w * ppm, p.h * ppm);
    ctx.restore();
  });

  if (state.activeSuggestion?.segment) {
    const { p1, p2 } = state.activeSuggestion.segment;
    ctx.save();
    ctx.strokeStyle = '#06b6d4';
    ctx.lineWidth = 5 / state.view.zoom;
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.stroke();

    ctx.fillStyle = '#0891b2';
    [p1, p2].forEach((pt) => {
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 6 / state.view.zoom, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.restore();
  }

  state.items.forEach((item) => {
    const isSelected = state.selectedIds.has(item.id);
    const hitsPillar = Boolean(findCollidingObstacle(getItemRect(item), obstaclesM, 0.01));
    drawFurnitureItem(item, 0.88, isSelected, hitsPillar);
  });

  if (state.zoneDraft) {
    const rectM = normalizeRect(state.zoneDraft.start, state.zoneDraft.current);
    ctx.save();
    ctx.fillStyle = 'rgba(37, 99, 235, 0.08)';
    ctx.strokeStyle = '#2563eb';
    ctx.lineWidth = 2 / state.view.zoom;
    ctx.setLineDash([6 / state.view.zoom, 4 / state.view.zoom]);
    ctx.fillRect(rectM.x * ppm, rectM.y * ppm, rectM.width * ppm, rectM.height * ppm);
    ctx.strokeRect(rectM.x * ppm, rectM.y * ppm, rectM.width * ppm, rectM.height * ppm);
    ctx.restore();

    state.previewItems.forEach((item) => drawFurnitureItem(item, 0.52, false, false));
    drawAvoidedPillars(state.previewAvoided);

    ctx.fillStyle = '#1e3a8a';
    ctx.font = `bold ${Math.max(10, 12 / state.view.zoom)}px sans-serif`;
    ctx.fillText(
      `Zone ${rectM.width.toFixed(2)}m × ${rectM.height.toFixed(2)}m • ${state.previewItems.length} meubles (${state.previewAvoided.length} poteaux évités)`,
      rectM.x * ppm + 6,
      rectM.y * ppm - 8
    );
  }

  if (state.wallDraft) {
    const s = state.wallDraft.start;
    const e = state.wallDraft.snappedEnd || state.wallDraft.current;
    ctx.save();
    ctx.strokeStyle = '#0891b2';
    ctx.lineWidth = 2.5 / state.view.zoom;
    ctx.setLineDash([6 / state.view.zoom, 4 / state.view.zoom]);
    ctx.beginPath();
    ctx.moveTo(s.x * ppm, s.y * ppm);
    ctx.lineTo(e.x * ppm, e.y * ppm);
    ctx.stroke();
    ctx.restore();

    state.previewItems.forEach((item) => drawFurnitureItem(item, 0.55, false, false));
    drawAvoidedPillars(state.previewAvoided);
  }

  if (state.snapGuides.length > 0) {
    ctx.save();
    ctx.strokeStyle = '#0ea5e9';
    ctx.lineWidth = 1.6 / state.view.zoom;
    ctx.setLineDash([4 / state.view.zoom, 3 / state.view.zoom]);
    state.snapGuides.forEach((g) => {
      ctx.beginPath();
      ctx.moveTo(g.x1 * ppm, g.y1 * ppm);
      ctx.lineTo(g.x2 * ppm, g.y2 * ppm);
      ctx.stroke();
    });
    ctx.restore();
  }

  if (document.getElementById('checkPmrAlerts').checked && state.items.length > 0) {
    const alerts = detectClearanceAlerts(state.items, obstaclesM, state.pmrMinWidth);
    alerts.forEach((al) => drawPmrAlertArrow(al));
  }

  if (calibrator.active) {
    ctx.save();
    calibrator.points.forEach((pt) => {
      ctx.fillStyle = '#dc2626';
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 5 / state.view.zoom, 0, Math.PI * 2);
      ctx.fill();
    });
    if (calibrator.points.length === 1 && state.snappedCalibPx) {
      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 2 / state.view.zoom;
      ctx.setLineDash([5 / state.view.zoom, 4 / state.view.zoom]);
      ctx.beginPath();
      ctx.moveTo(calibrator.points[0].x, calibrator.points[0].y);
      ctx.lineTo(state.snappedCalibPx.x, state.snappedCalibPx.y);
      ctx.stroke();
    }
    if (state.snappedCalibPx) {
      ctx.strokeStyle = state.snappedCalibPx.snapped ? '#16a34a' : '#dc2626';
      ctx.lineWidth = 2 / state.view.zoom;
      ctx.beginPath();
      ctx.arc(state.snappedCalibPx.x, state.snappedCalibPx.y, 7 / state.view.zoom, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  ctx.restore();

  if (calibrator.active && state.cursorScreen && state.snappedCalibPx) {
    drawCalibrationMagnifier(
      ctx,
      state.plan?.surface,
      state.cursorScreen,
      state.snappedCalibPx,
      canvas.width,
      canvas.height
    );
  }
}

function drawAvoidedPillars(avoidedList) {
  const ppm = state.pixelsPerMeter;
  avoidedList.forEach((obs) => {
    ctx.save();
    ctx.fillStyle = 'rgba(249, 115, 22, 0.28)';
    ctx.strokeStyle = '#ea580c';
    ctx.lineWidth = 2.5 / state.view.zoom;
    ctx.strokeRect(obs.x * ppm - 3, obs.y * ppm - 3, obs.w * ppm + 6, obs.h * ppm + 6);
    ctx.fillRect(obs.x * ppm - 3, obs.y * ppm - 3, obs.w * ppm + 6, obs.h * ppm + 6);
    ctx.restore();
  });
}

function drawPmrAlertArrow(al) {
  const ppm = state.pixelsPerMeter;
  const x1 = al.x1 * ppm;
  const y1 = al.y1 * ppm;
  const x2 = al.x2 * ppm;
  const y2 = al.y2 * ppm;
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  const color = al.severity === 'critical' ? '#dc2626' : '#d97706';

  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.2 / state.view.zoom;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();

  const label = `${al.gap.toFixed(2)}m`;
  const fontPx = Math.max(9, 10.5 / state.view.zoom);
  ctx.font = `bold ${fontPx}px sans-serif`;
  const tw = ctx.measureText(label).width + 8 / state.view.zoom;
  const th = fontPx + 5 / state.view.zoom;

  ctx.fillStyle = color;
  ctx.fillRect(mx - tw / 2, my - th / 2, tw, th);
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, mx, my);
  ctx.restore();
}

function drawFurnitureItem(item, alpha = 0.88, isSelected = false, hitsPillar = false) {
  const ppm = state.pixelsPerMeter;
  const { w, h } = getFootprintMeters(item);
  const xPx = item.x * ppm;
  const yPx = item.y * ppm;
  const wPx = w * ppm;
  const hPx = h * ppm;

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = hitsPillar ? '#dc2626' : item.color || '#2563eb';
  ctx.fillRect(xPx, yPx, wPx, hPx);

  ctx.globalAlpha = 1;
  ctx.strokeStyle = isSelected ? '#facc15' : '#0f172a';
  ctx.lineWidth = (isSelected ? 2.8 : 1.1) / state.view.zoom;
  ctx.strokeRect(xPx, yPx, wPx, hPx);

  if (item.linearFaces === 2) {
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 1 / state.view.zoom;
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

  if (wPx * state.view.zoom > 30 && hPx * state.view.zoom > 14) {
    ctx.fillStyle = '#ffffff';
    ctx.font = `bold ${Math.max(8, 9.5 / state.view.zoom)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${item.width}m`, xPx + wPx / 2, yPx + hPx / 2);
  }
  ctx.restore();
}

init();
