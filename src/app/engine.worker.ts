/// <reference lib="webworker" />
import * as pdfjs from 'pdfjs-dist';
// @ts-expect-error : pdf.js ne publie pas de types pour ce module
import * as pdfWorker from 'pdfjs-dist/build/pdf.worker.mjs';
import { load, save } from '../core/file.ts';
import type { Pt } from '../core/geometry.ts';
import { furnitureCorners } from '../core/layout/attract.ts';
import { currentDirection } from '../core/layout/direction.ts';
import { spreadFamilies } from '../core/layout/spread.ts';
import { findKeeps } from '../core/layout/walls.ts';
import type { Project } from '../core/project.ts';
import { openPlan, readPlan } from '../core/readPlan.ts';
import { pathCount, type Scene } from '../core/scene.ts';
import { readPdf } from '../pdf/readPdf.ts';
import { drawScene } from './draw.ts';
import type { Opened, Reply, Request } from './messages.ts';

// Le lecteur PDF tourne ici même : le plan n'est recopié nulle part et l'écran reste fluide.
(globalThis as Record<string, unknown>).pdfjsWorker = pdfWorker;

let scene: Scene | null = null;
let lastDraw = 0;

const post = (r: Reply, transfer: Transferable[] = []) => self.postMessage(r, { transfer });
const step = (text: string) => post({ id: 0, step: text });
const need = (): Scene => {
  if (!scene) throw new Error('Aucun plan ouvert.');
  return scene;
};

self.onmessage = async ({ data: m }: MessageEvent<Request>) => {
  try {
    const transfer: Transferable[] = [];
    let value: unknown;
    if (m.type === 'open') value = await open(m.name, new Uint8Array(m.data));
    else if (m.type === 'read') value = readPlan(need(), m.project, m.freshOutline);
    else if (m.type === 'save') {
      const file = save(m.project, need());
      transfer.push(file.buffer);
      value = file;
    } else if (m.type === 'direction') value = currentDirection(need(), m.roles, m.rect);
    else if (m.type === 'spread') value = spreadFamilies(m.project);
    else if (m.type === 'keeps') value = findKeeps(need());
    else if (m.type === 'corners') {
      const list = furnitureCorners(need(), m.roles, m.shown, m.scale, m.rect);
      transfer.push(list.buffer);
      value = list;
    } else if (m.type === 'snap') value = snap(need(), m.at, m.reach);
    else if (m.type === 'draw') {
      lastDraw = m.id;
      const canvas = new OffscreenCanvas(m.width, m.height);
      const done = await drawScene(canvas, need(), m.view, m.shown, () => lastDraw !== m.id);
      if (done) {
        const image = canvas.transferToImageBitmap();
        transfer.push(image);
        value = image;
      } else value = null;
    }
    post({ id: m.id, ok: true, value }, transfer);
  } catch (e) {
    post({ id: m.id, ok: false, error: message(e) });
  }
};

function message(e: unknown): string {
  const err = e as { name?: string; message?: string };
  if (err.name === 'PasswordException') return 'Ce PDF est protégé par un mot de passe. Enregistre-le sans mot de passe, puis ouvre-le ici.';
  if (err.name === 'InvalidPDFException') return 'Ce fichier n’est pas un PDF lisible.';
  return err.message || 'Erreur inconnue.';
}

async function open(name: string, data: Uint8Array): Promise<Opened> {
  const title = name.replace(/\.[^.]+$/, '');
  let project: Project;
  let next: Scene;
  let pages = 1;
  if (data[0] === 0x50 && data[1] === 0x4b) {
    step('Ouverture du plan nettoyé');
    ({ project, scene: next } = load(data));
  } else {
    step('Ouverture du PDF');
    const pdf = await readPdf(pdfjs, data, 1, step);
    next = pdf.scene;
    pages = pdf.pages;
    if (pathCount(next) < 50) {
      throw new Error('Ce PDF contient une image et non un dessin. Demande à l’architecte un PDF exporté depuis son logiciel de dessin.');
    }
    step('Recherche des poteaux, murs, issues et meubles');
    project = openPlan(next, title);
  }
  scene = next;
  return { project, layers: next.layers, width: next.width, height: next.height, pages };
}

/** Extrémité de trait la plus proche, pour mesurer de coin à coin. */
function snap(s: Scene, at: Pt, reach: number): Pt | null {
  let best: Pt | null = null, d = reach;
  for (let i = 0; i < pathCount(s); i++) {
    if (s.stroke[i] < 0 || s.bbox[4 * i] > at.x + d || s.bbox[4 * i + 2] < at.x - d || s.bbox[4 * i + 1] > at.y + d || s.bbox[4 * i + 3] < at.y - d) continue;
    for (let c = s.coordStart[i]; c < s.coordStart[i + 1]; c += 2) {
      const e = Math.hypot(s.coords[c] - at.x, s.coords[c + 1] - at.y);
      if (e < d) {
        d = e;
        best = { x: s.coords[c], y: s.coords[c + 1] };
      }
    }
  }
  return best;
}
