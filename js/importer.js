const PDF_WORKER_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

if (window.pdfjsLib) {
  window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDF_WORKER_URL;
}

/**
 * Charge un fichier plan (PDF ou Image) et retourne un élément dessinable sur Canvas.
 */
export async function loadPlanFile(file, maxWidth = 1500) {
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
  const scale = Math.min(2.2, maxWidth / baseViewport.width);
  const viewport = page.getViewport({ scale });

  const offscreen = document.createElement('canvas');
  offscreen.width = Math.round(viewport.width);
  offscreen.height = Math.round(viewport.height);

  await page.render({
    canvasContext: offscreen.getContext('2d'),
    viewport
  }).promise;

  return {
    surface: offscreen,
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

        resolve({ surface: offscreen, width, height, name: file.name });
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Génère un fond de plan architectural témoin (coque vide 25m x 18m avec réserve et entrée).
 */
export function createDemoPlanCanvas(ppm = 40) {
  const margin = 60;
  const buildingW = 25 * ppm;
  const buildingH = 18 * ppm;

  const offscreen = document.createElement('canvas');
  offscreen.width = buildingW + margin * 2;
  offscreen.height = buildingH + margin * 2;
  const ctx = offscreen.getContext('2d');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, offscreen.width, offscreen.height);

  // Grille métrique légère
  ctx.strokeStyle = '#f1f5f9';
  ctx.lineWidth = 1;
  for (let x = margin; x <= margin + buildingW; x += ppm) {
    ctx.beginPath(); ctx.moveTo(x, margin); ctx.lineTo(x, margin + buildingH); ctx.stroke();
  }
  for (let y = margin; y <= margin + buildingH; y += ppm) {
    ctx.beginPath(); ctx.moveTo(margin, y); ctx.lineTo(margin + buildingW, y); ctx.stroke();
  }

  // Zone Réserve (4m à l'arrière Est)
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
  ctx.fillText('RÉSERVE (4m × 18m)', margin + buildingW - reserveW / 2, margin + buildingH / 2);

  // Murs périphériques du bâtiment
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 5;
  ctx.strokeRect(margin, margin, buildingW, buildingH);

  // Ouverture Entrée Clients (en bas à gauche)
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

  // Poteaux porteurs
  ctx.fillStyle = '#334155';
  [7, 14].forEach((xm) => {
    [6, 12].forEach((ym) => {
      const s = 0.4 * ppm;
      ctx.fillRect(margin + xm * ppm - s / 2, margin + ym * ppm - s / 2, s, s);
    });
  });

  // Lignes de cotes extérieures (pour tester le calibrage)
  ctx.strokeStyle = '#dc2626';
  ctx.fillStyle = '#dc2626';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(margin, margin - 22);
  ctx.lineTo(margin + buildingW, margin - 22);
  ctx.stroke();
  ctx.fillText('Cote totale : 25,00 m (Surface de vente : 21,00 m)', margin + buildingW / 2, margin - 30);

  ctx.save();
  ctx.translate(margin - 26, margin + buildingH / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillText('18,00 m', 0, 0);
  ctx.restore();

  return {
    surface: offscreen,
    width: offscreen.width,
    height: offscreen.height,
    name: 'Plan démo 25x18m'
  };
}

/**
 * Gestionnaire de calibrage d'échelle en 2 clics.
 */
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
}
