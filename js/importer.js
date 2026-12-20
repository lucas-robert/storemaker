const PDF_WORKER_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

if (window.pdfjsLib) {
  window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDF_WORKER_URL;
}

export async function loadPlanFile(file, maxWidth = 1600) {
  if (!file) throw new Error('Aucun fichier sélectionné.');

  if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
    return renderPdfFirstPage(file, maxWidth);
  }
  return loadRasterImage(file, maxWidth);
}

async function renderPdfFirstPage(file, maxWidth) {
  if (!window.pdfjsLib) {
    throw new Error('La librairie PDF.js est indisponible.');
  }
  const buffer = await file.arrayBuffer();
  const pdf = await window.pdfjsLib.getDocument({ data: buffer }).promise;
  const page = await pdf.getPage(1);

  const baseViewport = page.getViewport({ scale: 1 });
  const scale = Math.min(2.4, maxWidth / baseViewport.width);
  const viewport = page.getViewport({ scale });

  const offscreen = document.createElement('canvas');
  offscreen.width = Math.round(viewport.width);
  offscreen.height = Math.round(viewport.height);

  await page.render({
    canvasContext: offscreen.getContext('2d'),
    viewport
  }).promise;

  const textContent = await page.getTextContent();
  const textBoxes = textContent.items
    .filter((item) => item.str && item.str.trim().length > 0)
    .map((item) => {
      const tx = window.pdfjsLib.Util.transform(viewport.transform, item.transform);
      const fontHeight = Math.hypot(tx[2], tx[3]) || 10;
      const angle = Math.atan2(tx[1], tx[0]);
      const spanPx = Math.max(8, Math.round((item.width || 0) * viewport.scale));
      const isVertical = Math.abs(Math.sin(angle)) > 0.7;

      const x = isVertical ? Math.round(tx[4] - fontHeight) : Math.round(tx[4]);
      const y = isVertical ? Math.round(tx[5] - spanPx) : Math.round(tx[5] - fontHeight);
      const w = isVertical ? Math.round(fontHeight * 1.3) : spanPx;
      const h = isVertical ? spanPx : Math.round(fontHeight * 1.3);

      return {
        text: item.str.trim(),
        x: x - 2,
        y: y - 2,
        w: w + 4,
        h: h + 4
      };
    });

  return {
    surface: offscreen,
    rawSurface: offscreen,
    textBoxes,
    pillarsPx: [],
    pdfRenderScale: viewport.scale,
    width: offscreen.width,
    height: offscreen.height,
    name: file.name
  };
}

function loadRasterImage(file, maxWidth) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Impossible de lire le fichier image.'));
    reader.onload = (e) => {
      const img = new Image();
      img.onerror = () => reject(new Error('Format image non reconnu.'));
      img.onload = () => {
        const ratio = img.width > maxWidth ? maxWidth / img.width : 1;
        const width = Math.round(img.width * ratio);
        const height = Math.round(img.height * ratio);

        const offscreen = document.createElement('canvas');
        offscreen.width = width;
        offscreen.height = height;
        offscreen.getContext('2d').drawImage(img, 0, 0, width, height);

        resolve({
          surface: offscreen,
          rawSurface: offscreen,
          textBoxes: [],
          pillarsPx: [],
          pdfRenderScale: null,
          width,
          height,
          name: file.name
        });
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  });
}

export function createDemoPlanCanvas(ppm = 40) {
  const margin = 72;
  const buildingW = 25 * ppm;
  const buildingH = 18 * ppm;

  const offscreen = document.createElement('canvas');
  offscreen.width = buildingW + margin * 2;
  offscreen.height = buildingH + margin * 2;
  const ctx = offscreen.getContext('2d');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, offscreen.width, offscreen.height);

  ctx.strokeStyle = '#f1f5f9';
  ctx.lineWidth = 1;
  for (let x = margin; x <= margin + buildingW; x += ppm) {
    ctx.beginPath(); ctx.moveTo(x, margin); ctx.lineTo(x, margin + buildingH); ctx.stroke();
  }
  for (let y = margin; y <= margin + buildingH; y += ppm) {
    ctx.beginPath(); ctx.moveTo(margin, y); ctx.lineTo(margin + buildingW, y); ctx.stroke();
  }

  const reserveW = 4 * ppm;
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(margin + buildingW - reserveW, margin, reserveW, buildingH);
  ctx.strokeStyle = '#64748b';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(margin + buildingW - reserveW, margin);
  ctx.lineTo(margin + buildingW - reserveW, margin + buildingH);
  ctx.stroke();

  ctx.fillStyle = '#64748b';
  ctx.font = 'bold 13px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('RÉSERVE (4,00 m × 18,00 m)', margin + buildingW - reserveW / 2, margin + buildingH / 2);

  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 5;
  ctx.strokeRect(margin, margin, buildingW, buildingH);

  const doorW = 3 * ppm;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(margin + 1.5 * ppm, margin + buildingH);
  ctx.lineTo(margin + 1.5 * ppm + doorW, margin + buildingH);
  ctx.stroke();

  ctx.fillStyle = '#16a34a';
  ctx.font = 'bold 12px sans-serif';
  ctx.fillText('ENTRÉE / SORTIE CLIENTS (3,00 m)', margin + 1.5 * ppm + doorW / 2, margin + buildingH + 22);

  const pillarsPx = [];
  ctx.fillStyle = '#1e293b';
  [7, 14].forEach((xm) => {
    [6, 12].forEach((ym) => {
      const s = Math.round(0.45 * ppm);
      const px = Math.round(margin + xm * ppm - s / 2);
      const py = Math.round(margin + ym * ppm - s / 2);
      ctx.fillRect(px, py, s, s);
      pillarsPx.push({ x: px, y: py, w: s, h: s });
    });
  });

  const topDimY = margin - 24;
  ctx.strokeStyle = '#dc2626';
  ctx.fillStyle = '#dc2626';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(margin, topDimY);
  ctx.lineTo(margin + buildingW, topDimY);
  ctx.moveTo(margin, topDimY - 6);
  ctx.lineTo(margin, topDimY + 6);
  ctx.moveTo(margin + buildingW, topDimY - 6);
  ctx.lineTo(margin + buildingW, topDimY + 6);
  ctx.stroke();
  ctx.font = 'bold 12px sans-serif';
  ctx.fillText('25,00 m', margin + buildingW / 2, topDimY - 8);

  const leftDimX = margin - 24;
  ctx.beginPath();
  ctx.moveTo(leftDimX, margin);
  ctx.lineTo(leftDimX, margin + buildingH);
  ctx.moveTo(leftDimX - 6, margin);
  ctx.lineTo(leftDimX + 6, margin);
  ctx.moveTo(leftDimX - 6, margin + buildingH);
  ctx.lineTo(leftDimX + 6, margin + buildingH);
  ctx.stroke();

  ctx.save();
  ctx.translate(leftDimX - 10, margin + buildingH / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillText('18,00 m', 0, 0);
  ctx.restore();

  const textBoxes = [
    {
      text: '25,00 m',
      x: margin + buildingW / 2 - 30,
      y: topDimY - 20,
      w: 60,
      h: 16
    },
    {
      text: '18,00 m',
      x: leftDimX - 24,
      y: margin + buildingH / 2 - 30,
      w: 16,
      h: 60
    }
  ];

  return {
    surface: offscreen,
    rawSurface: offscreen,
    textBoxes,
    pillarsPx,
    pdfRenderScale: null,
    width: offscreen.width,
    height: offscreen.height,
    name: 'Plan témoin 25m × 18m'
  };
}

export class ScaleCalibrator {
  constructor() {
    this.active = false;
    this.points = [];
  }

  start() {
    this.active = true;
    this.points = [];
  }

  cancel() {
    this.active = false;
    this.points = [];
  }

  addPoint(pointPx) {
    if (!this.active) return { ready: false };
    this.points.push(pointPx);

    if (this.points.length < 2) {
      return { ready: false, count: this.points.length };
    }

    const [p1, p2] = this.points;
    const distancePx = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    return { ready: true, distancePx };
  }

  static computePixelsPerMeter(distancePx, realMeters) {
    if (!realMeters || realMeters <= 0 || distancePx <= 0) {
      throw new Error('Distance invalide pour le calibrage.');
    }
    return distancePx / realMeters;
  }

  static snapToPlanCorner(surfaceCanvas, ptPx, radius = 13) {
    if (!surfaceCanvas) return { x: ptPx.x, y: ptPx.y, snapped: false };
    const cx = Math.round(ptPx.x);
    const cy = Math.round(ptPx.y);
    const w = surfaceCanvas.width;
    const h = surfaceCanvas.height;

    const x0 = Math.max(1, cx - radius);
    const y0 = Math.max(1, cy - radius);
    const x1 = Math.min(w - 2, cx + radius);
    const y1 = Math.min(h - 2, cy + radius);
    const rw = x1 - x0 + 3;
    const rh = y1 - y0 + 3;
    if (rw <= 3 || rh <= 3) return { x: ptPx.x, y: ptPx.y, snapped: false };

    const ctx = surfaceCanvas.getContext('2d');
    const img = ctx.getImageData(x0 - 1, y0 - 1, rw, rh).data;

    const darkness = (lx, ly) => {
      const idx = (ly * rw + lx) * 4;
      const alpha = img[idx + 3] / 255;
      const lum = 0.299 * img[idx] + 0.587 * img[idx + 1] + 0.114 * img[idx + 2];
      return (255 - lum) * alpha;
    };

    let bestScore = 38;
    let bestX = ptPx.x;
    let bestY = ptPx.y;
    let snapped = false;

    for (let py = y0; py <= y1; py++) {
      const ly = py - (y0 - 1);
      for (let px = x0; px <= x1; px++) {
        const lx = px - (x0 - 1);
        const dCenter = darkness(lx, ly);
        if (dCenter < 45) continue;

        const gx = Math.abs(darkness(lx + 1, ly) - darkness(lx - 1, ly));
        const gy = Math.abs(darkness(lx, ly + 1) - darkness(lx, ly - 1));
        const distPenalty = Math.hypot(px - ptPx.x, py - ptPx.y) * 1.6;
        const cornerBonus = Math.min(gx, gy) * 0.45;
        const score = dCenter * 0.4 + (gx + gy) * 0.25 + cornerBonus - distPenalty;

        if (score > bestScore) {
          bestScore = score;
          bestX = px;
          bestY = py;
          snapped = true;
        }
      }
    }

    return { x: bestX, y: bestY, snapped };
  }
}
