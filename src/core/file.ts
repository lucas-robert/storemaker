import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { RULES } from './layout/layout.ts';
import type { Project } from './project.ts';
import { CMD_LEN, pathCount, type Clip, type Layer, type Scene, type SceneText } from './scene.ts';

/**
 * Fichier .storemaker : une archive qui contient le fond de plan et tout ce qui a été réglé
 * dessus. Il se suffit à lui-même, le PDF d'origine n'est plus nécessaire.
 */
const FORMAT = 'storemaker';
const VERSION = 1;
/** Précision du fond de plan : un cinq-centième de point, soit 0,4 mm au 1/600. */
const STEP = 500;

interface Head {
  format: string;
  version: number;
  savedAt: string;
  project: Project;
  scene: { width: number; height: number; layers: Layer[]; clips: Clip[]; texts: SceneText[] };
}

export class FileError extends Error {}

export function save(project: Project, scene: Scene, now = new Date()): Uint8Array {
  const head: Head = {
    format: FORMAT,
    version: VERSION,
    savedAt: now.toISOString(),
    project,
    scene: { width: scene.width, height: scene.height, layers: scene.layers, clips: scene.clips, texts: scene.texts },
  };
  return zipSync(
    {
      'projet.json': strToU8(JSON.stringify(head)),
      'coords.bin': packCoords(scene.coords),
      'cmds.bin': scene.cmds,
      'cmdStart.bin': packInts(scene.cmdStart),
      'stroke.bin': packInts(scene.stroke),
      'fill.bin': packInts(scene.fill),
      'lineWidth.bin': packInts(scene.lineWidth.map((w) => Math.round(w * 1000))),
      'layer.bin': packInts(scene.layer),
      'clip.bin': packInts(scene.clip),
    },
    { level: 6 },
  );
}

export function load(data: Uint8Array): { project: Project; scene: Scene } {
  let files: Record<string, Uint8Array>;
  let head: Head;
  try {
    files = unzipSync(data);
    head = JSON.parse(strFromU8(files['projet.json']));
  } catch {
    throw new FileError('Ce fichier n’est pas un plan Storemaker, ou il est abîmé.');
  }
  if (head.format !== FORMAT) throw new FileError('Ce fichier n’est pas un plan Storemaker.');
  if (head.version > VERSION) throw new FileError('Ce fichier vient d’une version plus récente de Storemaker. Mets l’outil à jour pour l’ouvrir.');
  try {
    const cmds = files['cmds.bin'];
    const cmdStart = Uint32Array.from(unpackInts(files['cmdStart.bin']));
    const coords = unpackCoords(files['coords.bin']);
    const scene: Scene = {
      ...head.scene,
      coords,
      cmds,
      cmdStart,
      ...measure(cmds, cmdStart, coords),
      stroke: unpackInts(files['stroke.bin']),
      fill: unpackInts(files['fill.bin']),
      lineWidth: Float32Array.from(unpackInts(files['lineWidth.bin']), (w) => w / 1000),
      layer: Uint16Array.from(unpackInts(files['layer.bin'])),
      clip: unpackInts(files['clip.bin']),
    };
    const n = pathCount(scene);
    const whole = cmdStart.length === n + 1 && cmdStart[n] === cmds.length && scene.coordStart[n] === coords.length;
    if (!whole || [scene.fill, scene.lineWidth, scene.layer, scene.clip].some((a) => a.length !== n)) throw new Error('longueurs');
    // Les fichiers plus anciens n'ont ni zones, ni noms de zones, ni gondoles murales, ni familles.
    const zones = (head.project.zones ?? []).map((z) => ({ ...z, name: z.name ?? `Zone ${z.id.slice(1)}`, kind: z.kind ?? 'gondoles', aisle: z.kind ? z.aisle : Math.max(z.aisle, RULES.targetAisle) }));
    return { project: { ...head.project, zones, walls: head.project.walls ?? null, families: head.project.families ?? [], spread: head.project.spread ?? false }, scene };
  } catch {
    throw new FileError('Le fond de plan de ce fichier est incomplet. Exporte-le à nouveau depuis l’ordinateur d’origine.');
  }
}

/** Retrouve ce qui se déduit du dessin, pour ne pas l'écrire dans le fichier. */
function measure(cmds: Uint8Array, cmdStart: Uint32Array, coords: Float32Array) {
  const n = cmdStart.length - 1;
  const coordStart = new Uint32Array(n + 1);
  const bbox = new Float32Array(4 * n);
  let c = 0;
  for (let i = 0; i < n; i++) {
    coordStart[i] = c;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let k = cmdStart[i]; k < cmdStart[i + 1]; k++) {
      const end = c + CMD_LEN[cmds[k]];
      for (; c < end; c += 2) {
        const x = coords[c], y = coords[c + 1];
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
    bbox.set([x0, y0, x1, y1], 4 * i);
  }
  coordStart[n] = c;
  return { coordStart, bbox };
}

/** Écarts successifs, octets de même poids regroupés : le fichier se compresse bien mieux. */
function packInts(v: ArrayLike<number>, stride = 1): Uint8Array {
  const n = v.length;
  const out = new Uint8Array(4 * n);
  for (let i = 0; i < n; i++) {
    const d = (v[i] - (i >= stride ? v[i - stride] : 0)) | 0;
    const z = (d << 1) ^ (d >> 31);
    out[i] = z & 255;
    out[n + i] = (z >>> 8) & 255;
    out[2 * n + i] = (z >>> 16) & 255;
    out[3 * n + i] = z >>> 24;
  }
  return out;
}

function unpackInts(b: Uint8Array, stride = 1): Int32Array {
  const n = b.length / 4;
  const out = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const z = b[i] | (b[n + i] << 8) | (b[2 * n + i] << 16) | (b[3 * n + i] << 24);
    out[i] = ((z >>> 1) ^ -(z & 1)) + (i >= stride ? out[i - stride] : 0);
  }
  return out;
}

const packCoords = (c: Float32Array) => packInts(Int32Array.from(c, (v) => Math.round(v * STEP)), 2);
const unpackCoords = (b: Uint8Array) => Float32Array.from(unpackInts(b, 2), (v) => v / STEP);
