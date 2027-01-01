import { dist, type Pt } from '../geometry.ts';
import { visibleTexts } from '../visible.ts';
import type { Scene, SceneText } from '../scene.ts';

const mid = (t: SceneText): Pt => ({
  x: t.x + (Math.cos(t.angle) * t.width) / 2 + (Math.sin(t.angle) * t.size) / 3,
  y: t.y + (Math.sin(t.angle) * t.width) / 2 - (Math.cos(t.angle) * t.size) / 3,
});

export interface Label extends Pt {
  text: string;
  size: number;
  layer: number;
}

/** Recolle les mots que le PDF découpe : « 4 » + « UP », « Surface de » + « Vente ». */
export function labels(s: Scene): Label[] {
  const out: (Label & { ex: number; ey: number; angle: number })[] = [];
  for (const t of visibleTexts(s)) {
    const ex = t.x + Math.cos(t.angle) * t.width, ey = t.y + Math.sin(t.angle) * t.width;
    const m = mid(t);
    const last = out[out.length - 1];
    if (last && last.layer === t.layer && Math.abs(last.angle - t.angle) < 0.02 && Math.abs(last.size - t.size) < 0.1 * t.size) {
      const along = (t.x - last.ex) * Math.cos(t.angle) + (t.y - last.ey) * Math.sin(t.angle);
      const off = Math.abs(-(t.x - last.ex) * Math.sin(t.angle) + (t.y - last.ey) * Math.cos(t.angle));
      if (off < 0.2 * t.size && along > -0.3 * t.size && along < 0.9 * t.size) {
        const gap = along > 0.12 * t.size && !last.text.endsWith(' ') ? ' ' : '';
        last.text += gap + t.str;
        last.x = (last.x + m.x) / 2;
        last.y = (last.y + m.y) / 2;
        last.ex = ex;
        last.ey = ey;
        continue;
      }
    }
    out.push({ text: t.str, x: m.x, y: m.y, size: t.size, layer: t.layer, ex, ey, angle: t.angle });
  }
  return out.map(({ text, x, y, size, layer }) => ({ text: text.trim(), x, y, size, layer }));
}

/** Échelle écrite dans le cartouche (« 1/600 »), la plus grosse si plusieurs. */
export function writtenScale(list: Label[]): number | null {
  let best: { n: number; size: number } | null = null;
  for (const l of list) {
    const m = /(?:^|[^\d/])1\s*[/:]\s*(\d{2,4})(?!\d|\s*[/:]\s*\d)/.exec(l.text);
    const n = m && Number(m[1]);
    if (n && [20, 25, 50, 75, 100, 125, 150, 200, 250, 300, 400, 500, 600, 750, 800, 1000, 1250, 2000].includes(n)) {
      if (!best || l.size > best.size) best = { n, size: l.size };
    }
  }
  return best?.n ?? null;
}

/** Surface de vente annoncée sur le plan, avec l'endroit où elle est écrite. */
export function salesArea(list: Label[], width: number): (Pt & { m2: number | null }) | null {
  const titles = list
    .filter((l) => /surface (?:de )?vente|surface accessible/i.test(l.text))
    .sort((a, b) => b.size - a.size);
  if (!titles.length) return null;
  const number = (t: string): number => {
    const m = /(\d{1,3}(?:[ .\u00a0]\d{3})|\d{3,5})(?:[.,]\d+)?/.exec(t);
    return m ? Number(m[1].replace(/\D/g, '')) : 0;
  };
  for (const t of titles) {
    const near = list
      .filter((l) => dist(l, t) < Math.max(6 * t.size, width * 0.02) && number(l.text) >= 100 && Math.abs(l.size - t.size) < 0.3 * t.size)
      .sort((a, b) => dist(a, t) - dist(b, t))[0];
    if (near) return { x: t.x, y: t.y, m2: number(near.text) };
  }
  return { x: titles[0].x, y: titles[0].y, m2: null };
}
