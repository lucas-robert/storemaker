import type { Rect } from '../geometry.ts';
import type { Role } from '../roles.ts';
import { eachSegment, NONE, pathCount, type Scene } from '../scene.ts';
import type { Direction } from './zones.ts';

/**
 * Sens des rayons dessinés par l'architecte dans ce rectangle. La façade d'un élément est
 * plus longue que sa profondeur : le sens qui totalise le plus de traits est celui des rangées.
 * Sans rayons à cet endroit, les rangées suivent le grand côté.
 */
export function currentDirection(s: Scene, roles: Role[], r: Rect): Direction {
  let h = 0, v = 0;
  for (let i = 0; i < pathCount(s); i++) {
    if (roles[s.layer[i]] !== 'gondole' || (s.stroke[i] === NONE && s.fill[i] === NONE)) continue;
    if (s.bbox[4 * i] > r.x1 || s.bbox[4 * i + 2] < r.x0 || s.bbox[4 * i + 1] > r.y1 || s.bbox[4 * i + 3] < r.y0) continue;
    eachSegment(s, i, (ax, ay, bx, by) => {
      const mx = (ax + bx) / 2, my = (ay + by) / 2;
      if (mx < r.x0 || mx > r.x1 || my < r.y0 || my > r.y1) return;
      const dx = Math.abs(bx - ax), dy = Math.abs(by - ay);
      if (dy < dx * 0.02) h += dx;
      else if (dx < dy * 0.02) v += dy;
    });
  }
  const size = Math.max(r.x1 - r.x0, r.y1 - r.y0);
  if (Math.max(h, v) > size && Math.abs(h - v) > 0.1 * (h + v)) return h > v ? 'horizontal' : 'vertical';
  return r.x1 - r.x0 >= r.y1 - r.y0 ? 'horizontal' : 'vertical';
}
