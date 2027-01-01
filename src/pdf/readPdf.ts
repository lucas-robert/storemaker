import type * as PdfJs from 'pdfjs-dist';
import { NONE, SceneBuilder, type Scene } from '../core/scene.ts';

type Mat = [number, number, number, number, number, number];

const mul = (m: Mat, n: ArrayLike<number>): Mat => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];

interface State {
  m: Mat;
  stroke: number;
  fill: number;
  lineWidth: number;
  clip: number;
  fontSize: number;
  charSpacing: number;
  wordSpacing: number;
  hScale: number;
  invisible: boolean;
}

/** Calque attribué aux tracés que le fichier ne range nulle part. */
export const NO_LAYER = 'Sans calque';

const color = (c: unknown): number =>
  typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c) ? parseInt(c.slice(1), 16) : 0x808080;

export interface PdfResult {
  scene: Scene;
  pages: number;
}

/** Lit une page de PDF vectoriel et la convertit au format interne. */
export async function readPdf(
  pdfjs: typeof PdfJs,
  data: Uint8Array,
  pageNumber = 1,
  progress: (step: string) => void = () => {},
): Promise<PdfResult> {
  const task = pdfjs.getDocument({ data, verbosity: 0, disableFontFace: true, useSystemFonts: false });
  const doc = await task.promise;
  try {
    const page = await doc.getPage(pageNumber);
    const names = new Map<string, string>();
    const config = await doc.getOptionalContentConfig();
    for (const [id, group] of config as unknown as Iterable<[string, { name: string | null }]>) {
      names.set(id, (group.name ?? '').trim() || NO_LAYER);
    }
    progress('Lecture des tracés');
    // ANY : sinon pdf.js retire les calques masqués, que l'utilisateur peut vouloir revoir.
    const ops = await page.getOperatorList({ intent: 'any' });
    progress('Conversion du plan');
    const viewport = page.getViewport({ scale: 1 });
    const scene = convert(pdfjs.OPS, ops, viewport.transform as Mat, viewport.width, viewport.height, names);
    return { scene, pages: doc.numPages };
  } finally {
    await task.destroy();
  }
}

interface Glyph {
  unicode: string;
  width: number;
  isSpace: boolean;
}

/** Exportée pour les tests : ne dépend que de la liste d'opérations de pdf.js. */
export function convert(
  OPS: typeof PdfJs.OPS,
  ops: { fnArray: ArrayLike<number>; argsArray: ArrayLike<unknown> },
  base: Mat,
  width: number,
  height: number,
  layerNames: Map<string, string>,
): Scene {
  const b = new SceneBuilder(width, height);
  const noLayer = b.layerOf(NO_LAYER);
  let st: State = {
    m: base,
    stroke: 0,
    fill: 0,
    lineWidth: 1,
    clip: NONE,
    fontSize: 1,
    charSpacing: 0,
    wordSpacing: 0,
    hScale: 1,
    invisible: false,
  };
  const stack: State[] = [];
  const marks: number[] = [];
  let layer = noLayer;
  let pendingClip: '' | 'nz' | 'eo' = '';
  let tm: Mat = [1, 0, 0, 1, 0, 0];
  let lineX = 0, lineY = 0, tx = 0, ty = 0, leading = 0;

  const strokes = new Set<number>([OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  const fills = new Set<number>([OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);

  /** Décode le tracé compact de pdf.js : 0 aller, 1 ligne, 2 cubique, 3 quadratique, 4 fermer. */
  const emit = (d: ArrayLike<number>, m: Mat) => {
    const X = (x: number, y: number) => m[0] * x + m[2] * y + m[4];
    const Y = (x: number, y: number) => m[1] * x + m[3] * y + m[5];
    let cx = 0, cy = 0;
    for (let i = 0; i < d.length; ) {
      const op = d[i++];
      if (op === 0 || op === 1) {
        cx = d[i++];
        cy = d[i++];
        if (op === 0) b.move(X(cx, cy), Y(cx, cy));
        else b.line(X(cx, cy), Y(cx, cy));
      } else if (op === 2) {
        const [ax, ay, bx, by, x, y] = [d[i], d[i + 1], d[i + 2], d[i + 3], d[i + 4], d[i + 5]];
        i += 6;
        b.curve(X(ax, ay), Y(ax, ay), X(bx, by), Y(bx, by), X(x, y), Y(x, y));
        cx = x;
        cy = y;
      } else if (op === 3) {
        const [qx, qy, x, y] = [d[i], d[i + 1], d[i + 2], d[i + 3]];
        i += 4;
        const ax = cx + (2 / 3) * (qx - cx), ay = cy + (2 / 3) * (qy - cy);
        const bx = x + (2 / 3) * (qx - x), by = y + (2 / 3) * (qy - y);
        b.curve(X(ax, ay), Y(ax, ay), X(bx, by), Y(bx, by), X(x, y), Y(x, y));
        cx = x;
        cy = y;
      } else if (op === 4) b.close();
      else throw new Error(`Tracé PDF inconnu (${op})`);
    }
  };

  for (let i = 0; i < ops.fnArray.length; i++) {
    const args = ops.argsArray[i] as never[];
    switch (ops.fnArray[i]) {
      case OPS.save:
        stack.push(st);
        st = { ...st };
        break;
      case OPS.restore:
        st = stack.pop() ?? st;
        break;
      case OPS.transform:
        st.m = mul(st.m, args);
        break;
      case OPS.paintFormXObjectBegin:
        stack.push(st);
        st = { ...st };
        if (args[0]) st.m = mul(st.m, args[0]);
        break;
      case OPS.paintFormXObjectEnd:
        st = stack.pop() ?? st;
        break;
      case OPS.setStrokeRGBColor:
        st.stroke = color(args[0]);
        break;
      case OPS.setFillRGBColor:
        st.fill = color(args[0]);
        break;
      case OPS.setFillColorN:
        st.fill = patternColor(args as unknown[]);
        break;
      case OPS.setStrokeColorN:
        st.stroke = patternColor(args as unknown[]);
        break;
      case OPS.setLineWidth:
        st.lineWidth = args[0];
        break;
      case OPS.clip:
        pendingClip = 'nz';
        break;
      case OPS.eoClip:
        pendingClip = 'eo';
        break;
      case OPS.beginMarkedContent:
        marks.push(layer);
        break;
      case OPS.beginMarkedContentProps: {
        marks.push(layer);
        const props = args[1] as { type?: string; id?: string; ids?: string[] } | null;
        if ((args[0] as string) === 'OC' && props) {
          const id = props.id ?? props.ids?.[0];
          const name = id && layerNames.get(id);
          if (name) layer = b.layerOf(name);
        }
        break;
      }
      case OPS.endMarkedContent:
        layer = marks.pop() ?? noLayer;
        break;
      case OPS.constructPath: {
        const op = args[0] as number;
        const d = (args[1] as (ArrayLike<number> | null)[])[0];
        if (!d || !d.length) {
          pendingClip = '';
          break;
        }
        const scale = Math.sqrt(Math.abs(st.m[0] * st.m[3] - st.m[1] * st.m[2]));
        const stroke = strokes.has(op) ? st.stroke : NONE;
        const fill = fills.has(op) ? st.fill : NONE;
        if (stroke !== NONE || fill !== NONE) {
          emit(d, st.m);
          b.end({ stroke, fill, lineWidth: st.lineWidth * scale, layer, clip: st.clip });
        }
        if (pendingClip) {
          emit(d, st.m);
          const path = b.end({ stroke: NONE, fill: NONE, lineWidth: 0, layer, clip: NONE });
          st.clip = b.clips.push({ parent: st.clip, path, evenOdd: pendingClip === 'eo' }) - 1;
          pendingClip = '';
        }
        break;
      }
      case OPS.beginText:
        tm = [1, 0, 0, 1, 0, 0];
        lineX = lineY = tx = ty = 0;
        break;
      case OPS.setTextMatrix:
        tm = Array.from(args[0] as ArrayLike<number>) as Mat;
        lineX = lineY = tx = ty = 0;
        break;
      case OPS.setLeading:
        leading = args[0];
        break;
      case OPS.moveText:
      case OPS.setLeadingMoveText:
        if (ops.fnArray[i] === OPS.setLeadingMoveText) leading = -args[1];
        tx = lineX += args[0];
        ty = lineY += args[1];
        break;
      case OPS.nextLine:
        tx = lineX;
        ty = lineY -= leading;
        break;
      case OPS.setFont:
        st.fontSize = args[1];
        break;
      case OPS.setCharSpacing:
        st.charSpacing = args[0];
        break;
      case OPS.setWordSpacing:
        st.wordSpacing = args[0];
        break;
      case OPS.setHScale:
        st.hScale = (args[0] as number) / 100;
        break;
      case OPS.setTextRenderingMode:
        st.invisible = (args[0] as number) === 3;
        break;
      case OPS.showText: {
        let str = '';
        let adv = 0;
        for (const g of args[0] as (Glyph | number)[]) {
          if (typeof g === 'number') adv -= (g * st.fontSize) / 1000;
          else {
            str += g.unicode;
            adv += (g.width * st.fontSize) / 1000 + st.charSpacing + (g.isSpace ? st.wordSpacing : 0);
          }
        }
        adv *= st.hScale;
        const m = mul(st.m, tm);
        if (str.trim() && !st.invisible) {
          b.text({
            str,
            x: m[0] * tx + m[2] * ty + m[4],
            y: m[1] * tx + m[3] * ty + m[5],
            angle: Math.atan2(m[1] * Math.sign(st.fontSize), m[0] * Math.sign(st.fontSize)),
            size: Math.abs(st.fontSize) * Math.hypot(m[2], m[3]),
            width: Math.abs(adv) * Math.hypot(m[0], m[1]),
            color: st.fill,
            layer,
            clip: st.clip,
          });
        }
        tx += adv;
        break;
      }
    }
  }
  return b.build();
}

/** Un motif répété n'est pas redessiné : on garde sa couleur, éclaircie vers le blanc. */
function patternColor(args: unknown[]): number {
  const inner = args[2] as { argsArray?: unknown[][] } | undefined;
  const c = typeof args[1] === 'string' ? args[1] : inner?.argsArray?.[0]?.[0];
  const v = color(c);
  const mix = (n: number) => Math.round(255 - (255 - n) * 0.25);
  return (mix(v >> 16) << 16) | (mix((v >> 8) & 255) << 8) | mix(v & 255);
}
