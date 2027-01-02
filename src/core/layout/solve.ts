/**
 * Les deux calculs de placement, chacun sur une seule dimension et en centimètres entiers :
 * où vont les rangées dans la largeur, où passent les allées transversales dans la longueur.
 * Une allée ne contient jamais de poteau : tout poteau tombe donc forcément dans une rangée.
 */

export interface Span {
  from: number;
  to: number;
}

const merged = (spans: Span[]): Span[] => {
  const out: Span[] = [];
  for (const s of [...spans].sort((a, b) => a.from - b.from)) {
    const last = out[out.length - 1];
    if (last && s.from <= last.to) last.to = Math.max(last.to, s.to);
    else out.push({ ...s });
  }
  return out;
};

/** Pour chaque position, jusqu'où on peut avancer sans rencontrer de poteau. */
function clearUntil(size: number, posts: Span[]): Int32Array {
  const out = new Int32Array(size + 1).fill(size);
  let next = size;
  const taken = new Uint8Array(size + 1);
  for (const p of posts) taken.fill(1, Math.max(0, p.from), Math.min(size, Math.max(0, p.to)));
  for (let i = size; i >= 0; i--) {
    if (taken[i]) next = i;
    out[i] = next;
  }
  return out;
}

export interface Edge {
  /** Distance minimale entre le bord de la zone et la première rangée. */
  min: number;
  want: number;
  /** Vrai si cette distance est une allée, qui prend sa part de l'espace restant. */
  aisle: boolean;
}

export interface RowsProblem {
  size: number;
  posts: Span[];
  start: Edge;
  end: Edge;
  /** Profondeurs des deux faces de la rangée n (à partir de 0). */
  faces: (n: number) => [number, number];
  /** Largeur minimale et largeur souhaitée de l'allée qui précède la rangée n. */
  gap: (n: number) => { min: number; want: number };
  /** En dessous, un élément devant un poteau ne sert plus à rien. */
  minDepth: number;
}

/**
 * Choisit le nombre de rangées et leur place pour que les allées soient au plus près de la
 * largeur visée, égales entre elles, en gardant si possible un élément sur chaque face devant les poteaux.
 */
export function placeRows(p: RowsProblem): number[] | null {
  // Une allée plus large que cela laisserait entrer une rangée de plus. Les rangées
  // palettes peuvent faire mentir ce raisonnement : on recommence alors sans limite.
  return solveRows(p, 2 * Math.max(p.gap(1).want, 220) + 160) ?? solveRows(p, p.size);
}

/** Poids d'un élément perdu devant un poteau, en cm² d'écart à la largeur visée. */
const MISSING = 10000;

function solveRows(p: RowsProblem, widest: number): number[] | null {
  const { size } = p;
  const clear = clearUntil(size, p.posts);
  const edgeCost = (e: Edge, g: number) => (g - e.want) ** 2 * (e.aisle ? 1 : 50);
  const layers: Int32Array[] = [];
  let best: { n: number; end: number; cost: number } | null = null;
  let prev: Float64Array | null = null;

  for (let n = 0; ; n++) {
    const [a, b] = p.faces(n);
    const depth = a + b;
    const cost = new Float64Array(size + 1).fill(Infinity);
    const back = new Int32Array(size + 1).fill(-1);
    const own = new Float64Array(size + 1);
    let any = false;
    /** Un poteau au milieu de la rangée laisse la même profondeur aux deux faces. */
    for (let s = 0; s <= size - depth; s++) {
      let c = 0, k = 0;
      for (const q of p.posts) {
        if (q.to <= s || q.from >= s + depth) continue;
        k++;
        c += 0.5 * ((q.from + q.to) / 2 - (s + a)) ** 2;
        if (q.from < s + a && q.from - s < p.minDepth) c += MISSING;
        if (q.to > s + a && s + depth - q.to < p.minDepth) c += MISSING;
      }
      if (k) own[s] = c / k;
    }
    if (n === 0) {
      for (let s = p.start.min; s <= Math.min(clear[0], size - depth); s++) {
        cost[s + depth] = edgeCost(p.start, s) + own[s];
        back[s + depth] = 0;
        any = true;
      }
    } else {
      const { min, want } = p.gap(n);
      for (let e = 0; e <= size; e++) {
        const c = prev![e];
        if (c === Infinity) continue;
        const last = Math.min(clear[e], e + widest, size - depth);
        // Cette boucle tourne des dizaines de millions de fois : rien d'autre que du calcul ici.
        for (let s = e + min; s <= last; s++) {
          const off = s - e - want;
          const v = c + off * off + own[s];
          if (v < cost[s + depth]) {
            cost[s + depth] = v;
            back[s + depth] = e;
            any = true;
          }
        }
      }
    }
    if (!any) break;
    layers.push(back);
    let end = -1, low = Infinity;
    for (let e = 0; e <= size - p.end.min; e++) {
      if (cost[e] === Infinity || clear[e] < size) continue;
      const v = cost[e] + edgeCost(p.end, size - e);
      if (v < low) {
        low = v;
        end = e;
      }
    }
    if (end >= 0 && (!best || low < best.cost)) best = { n, end, cost: low };
    prev = cost;
  }
  if (!best) return null;
  const starts: number[] = [];
  for (let n = best.n, e = best.end; n >= 0; n--) {
    const [a, b] = p.faces(n);
    starts.unshift(e - a - b);
    e = layers[n][e];
  }
  return starts;
}

export interface Segment {
  from: number;
  /** Nombre d'éléments entiers, puis largeur de l'élément plus étroit qui finit la rangée (0 si aucun). */
  full: number;
  filler: number;
}

export interface CutsProblem {
  size: number;
  /** Bornes dans lesquelles un meuble peut se trouver. */
  from: number;
  to: number;
  posts: Span[];
  cross: number;
  element: number;
  fillers: number[];
  head: number;
  most: number;
}

export const segmentLength = (p: { element: number; head: number }, s: { full: number; filler: number }): number =>
  2 * p.head + s.full * p.element + s.filler;

/**
 * Découpe la longueur en tronçons séparés par des allées transversales : d'abord le plus
 * d'éléments entiers, ensuite le moins de poteaux dans les têtes et des tronçons équilibrés.
 */
export function placeCuts(p: CutsProblem): Segment[] | null {
  const { to } = p;
  const posts = merged(p.posts.map((q) => ({ from: Math.max(q.from, p.from), to: Math.min(q.to, to) })).filter((q) => q.to > q.from));
  const clear = clearUntil(Math.max(to, 0), posts);
  const shapes: { full: number; filler: number; length: number }[] = [];
  for (let full = 1; full <= p.most; full++)
    for (const filler of [0, ...p.fillers]) if (full + (filler ? 1 : 0) <= p.most) shapes.push({ full, filler, length: segmentLength(p, { full, filler }) });

  const own = (s: number, full: number, filler: number, length: number) => {
    let c = 1e5 + 0.01 * length * length;
    for (const q of posts) {
      if (q.to <= s || q.from >= s + length) continue;
      if (q.from < s + p.head || q.to > s + length - p.head) c += 20000;
      c += 200 * (Math.floor((q.to - 1 - s - p.head) / p.element) - Math.floor((q.from - s - p.head) / p.element));
    }
    return full * 1e9 + filler * 100 - c;
  };
  const start = new Float64Array(to + 1).fill(-Infinity);
  const startFrom = new Int32Array(to + 1).fill(-1);
  const end = new Float64Array(to + 1).fill(-Infinity);
  const endShape = new Int32Array(to + 1).fill(-1);
  for (let s = p.from; s <= Math.min(to, clear[p.from] ?? -1); s++) start[s] = -((s - p.from) ** 2);
  for (let x = p.from; x <= to; x++) {
    // Les positions sont vues dans l'ordre : ce qui arrive en x est déjà définitif.
    if (start[x] > -Infinity)
      for (let k = 0; k < shapes.length; k++) {
        const { full, filler, length } = shapes[k];
        if (x + length > to) continue;
        const v = start[x] + own(x, full, filler, length);
        if (v > end[x + length]) {
          end[x + length] = v;
          endShape[x + length] = k;
        }
      }
    if (end[x] > -Infinity)
      for (let s = x + p.cross; s <= Math.min(to, clear[x], x + p.cross + 700); s++) {
        const v = end[x] - 0.1 * (s - x - p.cross) ** 2;
        if (v > start[s]) {
          start[s] = v;
          startFrom[s] = x;
        }
      }
  }
  let last = -1, high = -Infinity;
  for (let e = p.from; e <= to; e++) {
    if (end[e] === -Infinity || clear[e] < to) continue;
    const v = end[e] - (to - e) ** 2;
    if (v > high) {
      high = v;
      last = e;
    }
  }
  const out: Segment[] = [];
  for (let e = last; e >= 0; ) {
    const { full, filler, length } = shapes[endShape[e]];
    out.unshift({ from: e - length, full, filler });
    e = startFrom[e - length];
  }
  return out.length ? out : null;
}
