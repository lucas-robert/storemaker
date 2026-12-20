/**
 * Module isolé de nettoyage interactif de plan (PDF / Image) et d'extraction des poteaux porteurs.
 */

const CATEGORY_META = {
  wall: { label: 'Murs & côtés du bâtiment', defaultRemove: false },
  pillar: { label: 'Poteaux porteurs', defaultRemove: false },
  dimension: { label: 'Cotes périphériques', defaultRemove: false },
  furniture: { label: 'Gondoles & mobilier existant', defaultRemove: true },
  text: { label: 'Textes & symboles internes', defaultRemove: true }
};

export function analyzePlanElements(surfaceCanvas, pdfTextBoxes = []) {
  const width = surfaceCanvas.width;
  const height = surfaceCanvas.height;
  const ctx = surfaceCanvas.getContext('2d');
  const data = ctx.getImageData(0, 0, width, height).data;
  const totalPixels = width * height;

  const isInk = new Uint8Array(totalPixels);
  let planMinX = width, planMinY = height, planMaxX = 0, planMaxY = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const idx = i * 4;
      const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
      if (data[idx + 3] > 40 && lum < 232) {
        isInk[i] = 1;
        if (x < planMinX) planMinX = x;
        if (y < planMinY) planMinY = y;
        if (x > planMaxX) planMaxX = x;
        if (y > planMaxY) planMaxY = y;
      }
    }
  }

  const planW = Math.max(1, planMaxX - planMinX);
  const planH = Math.max(1, planMaxY - planMinY);
  const elements = [];
  let nextId = 1;

  // 1. Boîtes de texte vectoriel PDF
  const classifiedTextBoxes = pdfTextBoxes.map((tb) => {
    const looksNumericDim = /\d+([.,]\d+)?\s*(m|cm|mm)?/i.test(tb.text);
    const marginX = planW * 0.14;
    const marginY = planH * 0.14;
    const nearPerimeter =
      tb.x < planMinX + marginX ||
      tb.x + tb.w > planMaxX - marginX ||
      tb.y < planMinY + marginY ||
      tb.y + tb.h > planMaxY - marginY;

    const category = looksNumericDim && nearPerimeter ? 'dimension' : 'text';
    const el = {
      id: `txt_${nextId++}`,
      kind: 'rect',
      category,
      remove: CATEGORY_META[category].defaultRemove,
      x: Math.max(0, tb.x),
      y: Math.max(0, tb.y),
      w: Math.min(width - tb.x, tb.w),
      h: Math.min(height - tb.y, tb.h)
    };
    elements.push(el);
    return el;
  });

  // 2. Composantes connexes sur les traits du plan
  const visited = new Uint8Array(totalPixels);
  const queue = new Uint32Array(totalPixels);
  const maxDim = Math.max(width, height);

  for (let start = 0; start < totalPixels; start++) {
    if (!isInk[start] || visited[start]) continue;

    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    visited[start] = 1;

    let minX = width, minY = height, maxX = 0, maxY = 0;
    const pixels = [];

    while (head < tail) {
      const curr = queue[head++];
      pixels.push(curr);

      const cx = curr % width;
      const cy = (curr - cx) / width;
      if (cx < minX) minX = cx;
      if (cy < minY) minY = cy;
      if (cx > maxX) maxX = cx;
      if (cy > maxY) maxY = cy;

      for (let dy = -1; dy <= 1; dy++) {
        const ny = cy + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = cx + dx;
          if (nx < 0 || nx >= width) continue;
          const nIdx = ny * width + nx;
          if (isInk[nIdx] && !visited[nIdx]) {
            visited[nIdx] = 1;
            queue[tail++] = nIdx;
          }
        }
      }
    }

    if (pixels.length < 4) continue;

    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;
    const density = pixels.length / (bw * bh);
    const aspect = bw / bh;
    const cxCenter = minX + bw / 2;
    const cyCenter = minY + bh / 2;

    const insidePdfText =
      bw < planW * 0.25 &&
      bh < planH * 0.25 &&
      classifiedTextBoxes.some(
        (tb) => cxCenter >= tb.x && cxCenter <= tb.x + tb.w && cyCenter >= tb.y && cyCenter <= tb.y + tb.h
      );
    if (insidePdfText) continue;

    let category = 'furniture';
    if (bw > planW * 0.36 || bh > planH * 0.36) {
      category = 'wall';
    } else if (
      bw >= maxDim * 0.004 &&
      bw <= maxDim * 0.045 &&
      bh >= maxDim * 0.004 &&
      bh <= maxDim * 0.045 &&
      aspect >= 0.55 &&
      aspect <= 1.8 &&
      density >= 0.28
    ) {
      category = 'pillar';
    } else if (Math.max(bw, bh) < maxDim * 0.016 || pixels.length < 35) {
      category = 'text';
    }

    elements.push({
      id: `cmp_${nextId++}`,
      kind: 'pixels',
      category,
      remove: CATEGORY_META[category].defaultRemove,
      x: minX,
      y: minY,
      w: bw,
      h: bh,
      pixels: new Uint32Array(pixels)
    });
  }

  return elements;
}

export function buildCleanedCanvas(sourceCanvas, elements, manualZones = []) {
  const out = document.createElement('canvas');
  out.width = sourceCanvas.width;
  out.height = sourceCanvas.height;
  const ctx = out.getContext('2d');
  ctx.drawImage(sourceCanvas, 0, 0);

  const imgData = ctx.getImageData(0, 0, out.width, out.height);
  const data = imgData.data;
  const totalPixels = out.width * out.height;

  const protectedMask = new Uint8Array(totalPixels);
  elements.forEach((el) => {
    if (!el.remove && el.kind === 'pixels') {
      for (let i = 0; i < el.pixels.length; i++) {
        protectedMask[el.pixels[i]] = 1;
      }
    }
  });

  elements.forEach((el) => {
    if (!el.remove) return;
    if (el.kind === 'pixels') {
      for (let i = 0; i < el.pixels.length; i++) {
        const p = el.pixels[i];
        if (!protectedMask[p]) {
          const idx = p * 4;
          data[idx] = 255;
          data[idx + 1] = 255;
          data[idx + 2] = 255;
        }
      }
    } else if (el.kind === 'rect') {
      const x0 = Math.max(0, Math.floor(el.x));
      const y0 = Math.max(0, Math.floor(el.y));
      const x1 = Math.min(out.width, Math.ceil(el.x + el.w));
      const y1 = Math.min(out.height, Math.ceil(el.y + el.h));
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const p = y * out.width + x;
          if (!protectedMask[p]) {
            const idx = p * 4;
            data[idx] = 255;
            data[idx + 1] = 255;
            data[idx + 2] = 255;
          }
        }
      }
    }
  });

  const sourceData = sourceCanvas.getContext('2d').getImageData(0, 0, out.width, out.height).data;
  manualZones.forEach((zone) => {
    if (zone.action === 'pillar') return; // Les poteaux manuels sont conservés tels quels
    const x0 = Math.max(0, Math.floor(zone.x));
    const y0 = Math.max(0, Math.floor(zone.y));
    const x1 = Math.min(out.width, Math.ceil(zone.x + zone.w));
    const y1 = Math.min(out.height, Math.ceil(zone.y + zone.h));

    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const idx = (y * out.width + x) * 4;
        if (zone.action === 'erase') {
          data[idx] = 255;
          data[idx + 1] = 255;
          data[idx + 2] = 255;
        } else if (zone.action === 'keep') {
          data[idx] = sourceData[idx];
          data[idx + 1] = sourceData[idx + 1];
          data[idx + 2] = sourceData[idx + 2];
          data[idx + 3] = sourceData[idx + 3];
        }
      }
    }
  });

  ctx.putImageData(imgData, 0, 0);
  return out;
}

export function extractActivePillarsPx(elements, manualZones = []) {
  const pillars = [];
  elements.forEach((el) => {
    if (!el.remove && el.category === 'pillar') {
      pillars.push({ x: el.x, y: el.y, w: el.w, h: el.h });
    }
  });
  manualZones.forEach((z) => {
    if (z.action === 'pillar') {
      pillars.push({ x: z.x, y: z.y, w: z.w, h: z.h });
    }
  });
  return pillars;
}

export function openPlanCleanerModal(planData) {
  return new Promise((resolve) => {
    const modal = document.getElementById('cleanerModal');
    const previewCanvas = document.getElementById('cleanerCanvas');
    const ctx = previewCanvas.getContext('2d');

    const rawSurface = planData.rawSurface || planData.surface;
    previewCanvas.width = rawSurface.width;
    previewCanvas.height = rawSurface.height;

    const elements = analyzePlanElements(rawSurface, planData.textBoxes || []);
    const manualZones = [];
    let interactionMode = 'toggle'; // 'toggle' | 'erase_rect' | 'keep_rect' | 'pillar_rect'
    let showCleanPreview = false;
    let draftRect = null;

    modal.hidden = false;
    syncCategoryCheckboxes();
    updateCounters();
    renderCleaner();

    function syncCategoryCheckboxes() {
      modal.querySelectorAll('[data-clean-cat]').forEach((cb) => {
        const cat = cb.dataset.cleanCat;
        cb.checked = CATEGORY_META[cat]?.defaultRemove ?? false;
        cb.onchange = () => {
          elements.forEach((el) => {
            if (el.category === cat) el.remove = cb.checked;
          });
          updateCounters();
          renderCleaner();
        };
      });
    }

    function updateCounters() {
      const toRemove = elements.filter((e) => e.remove).length;
      const pillarsCount = extractActivePillarsPx(elements, manualZones).length;
      document.getElementById('cleanerSummary').textContent =
        `${toRemove} éléments à supprimer (rouge) • ${pillarsCount} poteaux actifs détectés pour l'évitement automatique`;
    }

    function getCanvasPos(evt) {
      const rect = previewCanvas.getBoundingClientRect();
      return {
        x: ((evt.clientX - rect.left) * previewCanvas.width) / rect.width,
        y: ((evt.clientY - rect.top) * previewCanvas.height) / rect.height
      };
    }

    function findSmallestElementAt(x, y) {
      let best = null;
      let bestArea = Infinity;
      const pad = 4;
      for (const el of elements) {
        if (x >= el.x - pad && x <= el.x + el.w + pad && y >= el.y - pad && y <= el.y + el.h + pad) {
          const area = el.w * el.h;
          if (area < bestArea) {
            bestArea = area;
            best = el;
          }
        }
      }
      return best;
    }

    function renderCleaner() {
      ctx.clearRect(0, 0, previewCanvas.width, previewCanvas.height);

      if (showCleanPreview) {
        const cleaned = buildCleanedCanvas(rawSurface, elements, manualZones);
        ctx.drawImage(cleaned, 0, 0);
        return;
      }

      ctx.drawImage(rawSurface, 0, 0);

      elements.forEach((el) => {
        ctx.save();
        if (el.remove) {
          ctx.fillStyle = 'rgba(220, 38, 38, 0.22)';
          ctx.strokeStyle = 'rgba(220, 38, 38, 0.85)';
          ctx.lineWidth = 1.4;
        } else if (el.category === 'pillar') {
          ctx.fillStyle = 'rgba(37, 99, 235, 0.22)';
          ctx.strokeStyle = '#1d4ed8';
          ctx.lineWidth = 2.4;
        } else {
          ctx.fillStyle = 'rgba(22, 163, 74, 0.10)';
          ctx.strokeStyle = 'rgba(22, 163, 74, 0.78)';
          ctx.lineWidth = 1.4;
        }
        ctx.fillRect(el.x, el.y, el.w, el.h);
        ctx.strokeRect(el.x, el.y, el.w, el.h);
        ctx.restore();
      });

      manualZones.forEach((z) => {
        ctx.save();
        ctx.setLineDash([5, 3]);
        ctx.lineWidth = 2;
        if (z.action === 'erase') {
          ctx.strokeStyle = '#b91c1c';
          ctx.fillStyle = 'rgba(220,38,38,0.28)';
        } else if (z.action === 'pillar') {
          ctx.strokeStyle = '#1d4ed8';
          ctx.fillStyle = 'rgba(37,99,235,0.28)';
        } else {
          ctx.strokeStyle = '#15803d';
          ctx.fillStyle = 'rgba(22,163,74,0.22)';
        }
        ctx.fillRect(z.x, z.y, z.w, z.h);
        ctx.strokeRect(z.x, z.y, z.w, z.h);
        ctx.restore();
      });

      if (draftRect) {
        ctx.save();
        ctx.strokeStyle =
          interactionMode === 'erase_rect' ? '#dc2626' : interactionMode === 'pillar_rect' ? '#2563eb' : '#16a34a';
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 4]);
        ctx.strokeRect(draftRect.x, draftRect.y, draftRect.w, draftRect.h);
        ctx.restore();
      }
    }

    const modeButtons = modal.querySelectorAll('[data-clean-tool]');
    modeButtons.forEach((btn) => {
      btn.onclick = () => {
        interactionMode = btn.dataset.cleanTool;
        showCleanPreview = false;
        document.getElementById('btnCleanerPreview').classList.remove('active');
        modeButtons.forEach((b) => b.classList.toggle('active', b === btn));
        renderCleaner();
      };
    });

    const onMouseDown = (e) => {
      if (e.button !== 0 || showCleanPreview) return;
      const pos = getCanvasPos(e);

      if (interactionMode === 'toggle') {
        const hit = findSmallestElementAt(pos.x, pos.y);
        if (hit) {
          hit.remove = !hit.remove;
          updateCounters();
          renderCleaner();
        }
        return;
      }

      draftRect = { startX: pos.x, startY: pos.y, x: pos.x, y: pos.y, w: 0, h: 0 };
    };

    const onMouseMove = (e) => {
      if (!draftRect) return;
      const pos = getCanvasPos(e);
      draftRect.x = Math.min(draftRect.startX, pos.x);
      draftRect.y = Math.min(draftRect.startY, pos.y);
      draftRect.w = Math.abs(pos.x - draftRect.startX);
      draftRect.h = Math.abs(pos.y - draftRect.startY);
      renderCleaner();
    };

    const onMouseUp = () => {
      if (!draftRect) return;
      if (draftRect.w > 4 && draftRect.h > 4) {
        const action =
          interactionMode === 'erase_rect'
            ? 'erase'
            : interactionMode === 'pillar_rect'
              ? 'pillar'
              : 'keep';
        manualZones.push({
          x: draftRect.x,
          y: draftRect.y,
          w: draftRect.w,
          h: draftRect.h,
          action
        });
        updateCounters();
      }
      draftRect = null;
      renderCleaner();
    };

    previewCanvas.addEventListener('mousedown', onMouseDown);
    previewCanvas.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);

    document.getElementById('btnCleanerUndoZone').onclick = () => {
      manualZones.pop();
      updateCounters();
      renderCleaner();
    };

    const btnPreview = document.getElementById('btnCleanerPreview');
    btnPreview.onclick = () => {
      showCleanPreview = !showCleanPreview;
      btnPreview.classList.toggle('active', showCleanPreview);
      btnPreview.textContent = showCleanPreview ? 'Retour sélection' : 'Aperçu nettoyé';
      renderCleaner();
    };

    function cleanupAndClose(result) {
      previewCanvas.removeEventListener('mousedown', onMouseDown);
      previewCanvas.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      showCleanPreview = false;
      btnPreview.classList.remove('active');
      btnPreview.textContent = 'Aperçu nettoyé';
      modal.hidden = true;
      resolve(result);
    }

    document.getElementById('btnCleanerSkip').onclick = () => {
      const pillarsPx = planData.pillarsPx?.length
        ? planData.pillarsPx
        : extractActivePillarsPx(elements, manualZones);
      cleanupAndClose({ ...planData, pillarsPx });
    };

    document.getElementById('btnCleanerConfirm').onclick = () => {
      const cleanedSurface = buildCleanedCanvas(rawSurface, elements, manualZones);
      const keptTextBoxes = (planData.textBoxes || []).filter((tb) => {
        const cx = tb.x + tb.w / 2;
        const cy = tb.y + tb.h / 2;
        const erasedByElement = elements.some(
          (el) => el.remove && el.kind === 'rect' && cx >= el.x && cx <= el.x + el.w && cy >= el.y && cy <= el.y + el.h
        );
        return !erasedByElement;
      });
      const pillarsPx = extractActivePillarsPx(elements, manualZones);
      cleanupAndClose({
        ...planData,
        rawSurface,
        surface: cleanedSurface,
        textBoxes: keptTextBoxes,
        pillarsPx
      });
    };
  });
}
