import type { Pt, Rect } from '../core/geometry.ts';
import type { Project } from '../core/project.ts';
import type { Role } from '../core/roles.ts';
import type { Layer } from '../core/scene.ts';

/** Portion de plan à dessiner : coin haut gauche en unités de page, et pixels par unité. */
export interface View {
  x: number;
  y: number;
  k: number;
}

export type Request =
  | { type: 'open'; id: number; name: string; data: ArrayBuffer }
  | { type: 'read'; id: number; project: Project; freshOutline: boolean }
  | { type: 'save'; id: number; project: Project }
  | { type: 'spread'; id: number; project: Project }
  | { type: 'direction'; id: number; roles: Role[]; rect: Rect }
  | { type: 'keeps'; id: number }
  | { type: 'corners'; id: number; roles: Role[]; shown: boolean[]; scale: number; rect: Rect }
  | { type: 'snap'; id: number; at: Pt; reach: number }
  | { type: 'draw'; id: number; view: View; width: number; height: number; shown: boolean[] };

export interface Opened {
  project: Project;
  layers: Layer[];
  width: number;
  height: number;
  pages: number;
}

export type Reply =
  | { id: number; ok: true; value: unknown }
  | { id: number; ok: false; error: string }
  | { id: 0; step: string };
