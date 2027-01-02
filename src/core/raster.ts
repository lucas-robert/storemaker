import { CMD, CMD_LEN, NONE, type Scene } from './scene.ts';

/** Grille d'occupation du plan, pour raisonner sur les surfaces plutôt que sur les traits. */
export class Grid {
  readonly w: number;
  readonly h: number;
  readonly data: Uint8Array;

  constructor(
    readonly x0: number,
    readonly y0: number,
    x1: number,
    y1: number,
    /** Côté d'une case, en unités de page. */
    readonly cell: number,
    data?: Uint8Array,
  ) {
    this.w = Math.max(1, Math.ceil((x1 - x0) / cell));
    this.h = Math.max(1, Math.ceil((y1 - y0) / cell));
    this.data = data ?? new Uint8Array(this.w * this.h);
  }

  blank(): Grid {
    return new Grid(this.x0, this.y0, this.x0 + this.w * this.cell, this.y0 + this.h * this.cell, this.cell);
  }

  col = (x: number): number => Math.floor((x - this.x0) / this.cell);
  row = (y: number): number => Math.floor((y - this.y0) / this.cell);
  x = (c: number): number => this.x0 + (c + 0.5) * this.cell;
  y = (r: number): number => this.y0 + (r + 0.5) * this.cell;

  at(x: number, y: number): number {
    const c = this.col(x), r = this.row(y);
    return c < 0 || r < 0 || c >= this.w || r >= this.h ? 0 : this.data[r * this.w + c];
  }

  /** Trace un segment ; les bits de v s'ajoutent à ceux déjà posés, pour superposer plusieurs familles de traits. */
  line(ax: number, ay: number, bx: number, by: number, v = 1): void {
    const dx = (bx - ax) / this.cell, dy = (by - ay) / this.cell;
    const n = Math.min(20000, Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)))));
    const cx = (ax - this.x0) / this.cell, cy = (ay - this.y0) / this.cell;
    for (let i = 0; i <= n; i++) {
      const c = Math.floor(cx + (dx * i) / n), r = Math.floor(cy + (dy * i) / n);
      if (c >= 0 && r >= 0 && c < this.w && r < this.h) this.data[r * this.w + c] |= v;
    }
  }

  /** Cases qui portent au moins un des bits demandés. */
  pick(bits: number): Grid {
    const out = this.blank();
    for (let i = 0; i < this.data.length; i++) out.data[i] = this.data[i] & bits ? 1 : 0;
    return out;
  }

  /** Remplit un polygone (pair-impair) ; les cases dont le centre est dedans prennent la valeur v. */
  polygon(rings: ArrayLike<number>[], v = 1): void {
    let lo = Infinity, hi = -Infinity;
    for (const p of rings)
      for (let i = 1; i < p.length; i += 2) {
        if (p[i] < lo) lo = p[i];
        if (p[i] > hi) hi = p[i];
      }
    const r0 = Math.max(0, this.row(lo)), r1 = Math.min(this.h - 1, this.row(hi));
    const xs: number[] = [];
    for (let r = r0; r <= r1; r++) {
      const y = this.y(r);
      xs.length = 0;
      for (const p of rings) {
        const n = p.length;
        for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
          const ya = p[j + 1], yb = p[i + 1];
          if (ya > y !== yb > y) xs.push(p[j] + ((y - ya) / (yb - ya)) * (p[i] - p[j]));
        }
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const c0 = Math.max(0, Math.ceil((xs[k] - this.x0) / this.cell - 0.5));
        const c1 = Math.min(this.w - 1, Math.floor((xs[k + 1] - this.x0) / this.cell - 0.5));
        if (c1 >= c0) this.data.fill(v, r * this.w + c0, r * this.w + c1 + 1);
      }
    }
  }

  /** Épaissit les cases occupées d'un carré de rayon n cases. */
  dilate(n: number): Grid {
    return this.morph(n, 1);
  }

  /** Amincit les cases occupées d'un carré de rayon n cases. */
  erode(n: number): Grid {
    return this.morph(n, 0);
  }

  private morph(n: number, target: 0 | 1): Grid {
    const { w, h } = this;
    const tmp = new Uint8Array(w * h);
    const out = this.blank();
    // Une case est proche de la cible si la dernière cible vue, dans un sens ou l'autre, est à n cases au plus.
    const pass = (src: Uint8Array, dst: Uint8Array, len: number, count: number, step: number, next: number) => {
      for (let k = 0; k < count; k++) {
        const base = k * next;
        let last = -Infinity;
        for (let i = 0; i < len; i++) {
          if (src[base + i * step] === target) last = i;
          dst[base + i * step] = i - last <= n ? target : target ^ 1;
        }
        last = Infinity;
        for (let i = len - 1; i >= 0; i--) {
          if (src[base + i * step] === target) last = i;
          if (last - i <= n) dst[base + i * step] = target;
        }
      }
    };
    pass(this.data, tmp, w, h, 1, w);
    pass(tmp, out.data, h, w, w, 1);
    return out;
  }

  /** Cases libres (0) reliées au point de départ. */
  flood(x: number, y: number): Grid {
    const out = this.blank();
    const c = this.col(x), r = this.row(y);
    if (c < 0 || r < 0 || c >= this.w || r >= this.h || this.data[r * this.w + c]) return out;
    fill(this, r * this.w + c, 0, out.data, 1);
    return out;
  }

  /** Groupes de cases occupées qui se touchent par un côté. */
  components(): Component[] {
    const seen = new Uint8Array(this.data.length);
    const list: Component[] = [];
    for (let i = 0; i < this.data.length; i++) {
      if (!this.data[i] || seen[i]) continue;
      const cells = fill(this, i, 1, seen, 1);
      let c0 = Infinity, c1 = -1, r0 = Infinity, r1 = -1;
      for (const p of cells) {
        const c = p % this.w, r = (p / this.w) | 0;
        if (c < c0) c0 = c;
        if (c > c1) c1 = c;
        if (r < r0) r0 = r;
        if (r > r1) r1 = r;
      }
      list.push({
        cells,
        x0: this.x0 + c0 * this.cell,
        y0: this.y0 + r0 * this.cell,
        x1: this.x0 + (c1 + 1) * this.cell,
        y1: this.y0 + (r1 + 1) * this.cell,
      });
    }
    return list;
  }

  count(): number {
    let n = 0;
    for (const v of this.data) if (v) n++;
    return n;
  }
}

export interface Component {
  cells: number[];
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

function fill(g: Grid, start: number, value: 0 | 1, seen: Uint8Array, mark: number): number[] {
  const { w, h, data } = g;
  const q = [start];
  seen[start] = mark;
  for (let k = 0; k < q.length; k++) {
    const p = q[k], c = p % w;
    const go = (n: number) => {
      if (!seen[n] && (data[n] ? 1 : 0) === value) {
        seen[n] = mark;
        q.push(n);
      }
    };
    if (c > 0) go(p - 1);
    if (c < w - 1) go(p + 1);
    if (p >= w) go(p - w);
    if (p < w * (h - 1)) go(p + w);
  }
  return q;
}

/** Contours d'un tracé, courbes découpées en petits segments. */
export function rings(s: Scene, path: number): number[][] {
  const out: number[][] = [];
  let cur: number[] = [];
  let c = s.coordStart[path];
  for (let i = s.cmdStart[path]; i < s.cmdStart[path + 1]; i++) {
    const cmd = s.cmds[i];
    if (cmd === CMD.MOVE) {
      if (cur.length >= 6) out.push(cur);
      cur = [s.coords[c], s.coords[c + 1]];
    } else if (cmd === CMD.LINE) cur.push(s.coords[c], s.coords[c + 1]);
    else if (cmd === CMD.CURVE) {
      const n = cur.length;
      const px = cur[n - 2], py = cur[n - 1];
      for (let k = 1; k <= 6; k++) {
        const t = k / 6, u = 1 - t;
        const a = u * u * u, b = 3 * u * u * t, d = 3 * u * t * t, e = t * t * t;
        cur.push(
          a * px + b * s.coords[c] + d * s.coords[c + 2] + e * s.coords[c + 4],
          a * py + b * s.coords[c + 1] + d * s.coords[c + 3] + e * s.coords[c + 5],
        );
      }
    }
    c += CMD_LEN[cmd];
  }
  if (cur.length >= 6) out.push(cur);
  return out;
}

/** Rectangle visible à travers une découpe, ou null si tout est visible. */
export function clipBox(s: Scene, clip: number): [number, number, number, number] | null {
  if (clip === NONE) return null;
  let x0 = -Infinity, y0 = -Infinity, x1 = Infinity, y1 = Infinity;
  for (let k = clip; k !== NONE; k = s.clips[k].parent) {
    const p = 4 * s.clips[k].path;
    x0 = Math.max(x0, s.bbox[p]);
    y0 = Math.max(y0, s.bbox[p + 1]);
    x1 = Math.min(x1, s.bbox[p + 2]);
    y1 = Math.min(y1, s.bbox[p + 3]);
  }
  return [x0, y0, x1, y1];
}

export function invert(g: Grid): Grid {
  const out = g.blank();
  for (let i = 0; i < g.data.length; i++) out.data[i] = g.data[i] ? 0 : 1;
  return out;
}
