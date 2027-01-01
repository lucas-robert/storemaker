/**
 * Format interne commun d'un plan, indépendant du fichier d'origine.
 * Le lecteur PDF le remplit aujourd'hui ; un lecteur DWG pourra remplir le même plus tard.
 *
 * Coordonnées : unités de page, origine en haut à gauche, y vers le bas.
 * La conversion en mètres est portée par l'échelle du projet, pas par la scène.
 */

export const CMD = { MOVE: 0, LINE: 1, CURVE: 2, CLOSE: 3 } as const;

/** Nombre de coordonnées consommées par commande (MOVE, LINE, CURVE, CLOSE). */
export const CMD_LEN = [2, 2, 6, 0] as const;

export const NONE = -1;

export interface Layer {
  name: string;
  /** Nombre de tracés et de textes portés par le calque. */
  count: number;
}

export interface SceneText {
  str: string;
  /** Point de départ de la ligne de base. */
  x: number;
  y: number;
  /** Angle en radians, sens horaire à l'écran. */
  angle: number;
  size: number;
  width: number;
  color: number;
  layer: number;
  clip: number;
  /** Nombre de tracés dessinés avant lui : un aplat posé ensuite le recouvre. */
  after: number;
}

/** Découpe : un tracé fermé, appliqué en plus de celui de son parent. */
export interface Clip {
  parent: number;
  path: number;
  evenOdd: boolean;
}

/**
 * Tracés rangés en colonnes : un plan réel en compte près d'un million,
 * un objet par tracé serait trop lourd.
 */
export interface Scene {
  width: number;
  height: number;
  layers: Layer[];
  coords: Float32Array;
  cmds: Uint8Array;
  /** Début de chaque tracé dans cmds et coords ; une case de plus que de tracés. */
  cmdStart: Uint32Array;
  coordStart: Uint32Array;
  /** Couleurs 0xRRGGBB, ou NONE. */
  stroke: Int32Array;
  fill: Int32Array;
  lineWidth: Float32Array;
  layer: Uint16Array;
  clip: Int32Array;
  /** x0, y0, x1, y1 par tracé. */
  bbox: Float32Array;
  clips: Clip[];
  texts: SceneText[];
}

export const pathCount = (s: Scene): number => s.stroke.length;

/** Construit une scène tracé par tracé, avec des tableaux qui grandissent. */
export class SceneBuilder {
  private coords = new Grow(Float32Array);
  private cmds = new Grow(Uint8Array);
  private cmdStart = new Grow(Uint32Array);
  private coordStart = new Grow(Uint32Array);
  private stroke = new Grow(Int32Array);
  private fill = new Grow(Int32Array);
  private lineWidth = new Grow(Float32Array);
  private layer = new Grow(Uint16Array);
  private clip = new Grow(Int32Array);
  private bbox = new Grow(Float32Array);
  private layers: Layer[] = [];
  private layerIndex = new Map<string, number>();
  readonly clips: Clip[] = [];
  readonly texts: SceneText[] = [];

  private x0 = Infinity;
  private y0 = Infinity;
  private x1 = -Infinity;
  private y1 = -Infinity;

  constructor(
    private width: number,
    private height: number,
  ) {
    this.begin();
  }

  layerOf(name: string): number {
    let i = this.layerIndex.get(name);
    if (i === undefined) {
      i = this.layers.push({ name, count: 0 }) - 1;
      this.layerIndex.set(name, i);
    }
    return i;
  }

  private begin() {
    this.cmdStart.push(this.cmds.length);
    this.coordStart.push(this.coords.length);
    this.x0 = this.y0 = Infinity;
    this.x1 = this.y1 = -Infinity;
  }

  private point(x: number, y: number) {
    this.coords.push(x);
    this.coords.push(y);
    if (x < this.x0) this.x0 = x;
    if (x > this.x1) this.x1 = x;
    if (y < this.y0) this.y0 = y;
    if (y > this.y1) this.y1 = y;
  }

  move(x: number, y: number) {
    this.cmds.push(CMD.MOVE);
    this.point(x, y);
  }
  line(x: number, y: number) {
    this.cmds.push(CMD.LINE);
    this.point(x, y);
  }
  curve(ax: number, ay: number, bx: number, by: number, x: number, y: number) {
    this.cmds.push(CMD.CURVE);
    this.point(ax, ay);
    this.point(bx, by);
    this.point(x, y);
  }
  close() {
    this.cmds.push(CMD.CLOSE);
  }

  /** Termine le tracé en cours et renvoie son numéro. */
  end(style: { stroke: number; fill: number; lineWidth: number; layer: number; clip: number }): number {
    this.stroke.push(style.stroke);
    this.fill.push(style.fill);
    this.lineWidth.push(style.lineWidth);
    this.layer.push(style.layer);
    this.clip.push(style.clip);
    this.bbox.push(this.x0);
    this.bbox.push(this.y0);
    this.bbox.push(this.x1);
    this.bbox.push(this.y1);
    if (style.stroke !== NONE || style.fill !== NONE) this.layers[style.layer].count++;
    this.begin();
    return this.stroke.length - 1;
  }

  text(t: Omit<SceneText, 'after'>) {
    this.texts.push({ ...t, after: this.stroke.length });
    this.layers[t.layer].count++;
  }

  build(): Scene {
    return {
      width: this.width,
      height: this.height,
      layers: this.layers,
      coords: this.coords.done(),
      cmds: this.cmds.done(),
      cmdStart: this.cmdStart.done(),
      coordStart: this.coordStart.done(),
      stroke: this.stroke.done(),
      fill: this.fill.done(),
      lineWidth: this.lineWidth.done(),
      layer: this.layer.done(),
      clip: this.clip.done(),
      bbox: this.bbox.done(),
      clips: this.clips,
      texts: this.texts,
    };
  }
}

type Typed = Float32Array | Uint8Array | Uint32Array | Int32Array | Uint16Array;

class Grow<T extends Typed> {
  private data: T;
  length = 0;
  constructor(private ctor: new (n: number) => T) {
    this.data = new ctor(1024);
  }
  push(v: number) {
    if (this.length === this.data.length) {
      const next = new this.ctor(this.data.length * 2);
      next.set(this.data as never);
      this.data = next;
    }
    this.data[this.length++] = v;
  }
  done(): T {
    return this.data.slice(0, this.length) as T;
  }
}

/** Parcourt les segments droits d'un tracé ; les courbes sont réduites à leur corde. */
export function eachSegment(
  s: Scene,
  path: number,
  fn: (ax: number, ay: number, bx: number, by: number) => void,
): void {
  let c = s.coordStart[path];
  let sx = 0, sy = 0, px = 0, py = 0;
  for (let i = s.cmdStart[path]; i < s.cmdStart[path + 1]; i++) {
    const cmd = s.cmds[i];
    if (cmd === CMD.CLOSE) {
      if (px !== sx || py !== sy) fn(px, py, sx, sy);
      px = sx;
      py = sy;
      continue;
    }
    const n = CMD_LEN[cmd];
    const x = s.coords[c + n - 2];
    const y = s.coords[c + n - 1];
    c += n;
    if (cmd === CMD.MOVE) {
      sx = x;
      sy = y;
    } else fn(px, py, x, y);
    px = x;
    py = y;
  }
}
