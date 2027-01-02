import { clusters } from './detect/columns.ts';
import { centre, turn, type Pt, type Rect } from './geometry.ts';

/** Files de poteaux, dans le repère du bâtiment tourné de `angle`. */
export interface PostFiles {
  u: number[];
  v: number[];
  angle: number;
}

/** La ligne la plus proche, si elle est à portée. */
export function nearestLine(lines: number[], v: number, reach: number): number | null {
  let best: number | null = null;
  for (const l of lines) if (Math.abs(l - v) <= reach && (best === null || Math.abs(l - v) < Math.abs(best - v))) best = l;
  return best;
}

/** Une file passe par deux poteaux au moins, à 35 cm près. */
export function postFiles(posts: Rect[], angle: number, metresPerUnit: number): PostFiles {
  const at = posts.map((r) => turn(centre(r), angle));
  const tol = 0.35 / metresPerUnit;
  return { u: clusters(at.map((p) => p.x), tol), v: clusters(at.map((p) => p.y), tol), angle };
}

/** Ramène un point sur les files à portée, chaque sens à part : au croisement si les deux y sont. */
export function snapToFiles(files: PostFiles, p: Pt, reach: number): { at: Pt; u: number | null; v: number | null } {
  const q = turn(p, files.angle);
  const u = nearestLine(files.u, q.x, reach), v = nearestLine(files.v, q.y, reach);
  return { at: turn({ x: u ?? q.x, y: v ?? q.y }, -files.angle), u, v };
}
