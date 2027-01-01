import { clipBox } from '../core/raster.ts';
import { CMD, CMD_LEN, NONE, pathCount, type Scene } from '../core/scene.ts';
import type { View } from './messages.ts';

type Ctx = OffscreenCanvasRenderingContext2D;

const css = (c: number) => `#${c.toString(16).padStart(6, '0')}`;

function trace(ctx: Ctx, s: Scene, path: number) {
  let c = s.coordStart[path];
  for (let i = s.cmdStart[path]; i < s.cmdStart[path + 1]; i++) {
    const cmd = s.cmds[i], p = s.coords;
    if (cmd === CMD.MOVE) ctx.moveTo(p[c], p[c + 1]);
    else if (cmd === CMD.LINE) ctx.lineTo(p[c], p[c + 1]);
    else if (cmd === CMD.CURVE) ctx.bezierCurveTo(p[c], p[c + 1], p[c + 2], p[c + 3], p[c + 4], p[c + 5]);
    else ctx.closePath();
    c += CMD_LEN[cmd];
  }
}

/**
 * Dessine la partie visible du plan. Rend la main régulièrement, pour abandonner
 * un dessin devenu inutile quand l'utilisateur continue de se déplacer.
 */
export async function drawScene(
  canvas: OffscreenCanvas,
  s: Scene,
  view: View,
  shown: boolean[],
  stale: () => boolean,
): Promise<boolean> {
  const ctx = canvas.getContext('2d')!;
  const { k } = view;
  const reset = () => ctx.setTransform(k, 0, 0, k, -view.x * k, -view.y * k);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  reset();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const vx1 = view.x + canvas.width / k, vy1 = view.y + canvas.height / k;
  const tiny = 0.35 / k;
  let clip: number = NONE;
  let stroke = -2, width = -1, open = false, batched = 0;

  const flush = () => {
    if (open) ctx.stroke();
    open = false;
    batched = 0;
  };
  const setClip = (next: number) => {
    flush();
    ctx.restore();
    ctx.save();
    reset();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let c = next; c !== NONE; c = s.clips[c].parent) {
      ctx.beginPath();
      trace(ctx, s, s.clips[c].path);
      ctx.clip(s.clips[c].evenOdd ? 'evenodd' : 'nonzero');
    }
    clip = next;
    stroke = -2;
    width = -1;
  };

  // Les textes sont dessinés à leur tour : ceux qu'un aplat recouvre restent cachés, comme à l'impression.
  let next = 0;
  const writeUpTo = (path: number) => {
    for (; next < s.texts.length && s.texts[next].after <= path; next++) {
      const t = s.texts[next];
      const px = t.size * k;
      if (!shown[t.layer] || px < 3) continue;
      const far = t.width + t.size;
      if (t.x + far < view.x || t.y + far < view.y || t.x - far > vx1 || t.y - far > vy1) continue;
      if (t.clip !== clip) setClip(t.clip);
      flush();
      ctx.save();
      ctx.translate(t.x, t.y);
      ctx.rotate(t.angle);
      // Une police très petite est mal rendue par le navigateur : on écrit grand puis on réduit.
      const z = t.size / 20;
      ctx.scale(z, z);
      ctx.font = '20px Arial, Helvetica, sans-serif';
      ctx.fillStyle = css(t.color);
      // Les polices du PDF ne sont pas embarquées : on cale la largeur sur celle d'origine.
      ctx.fillText(t.str, 0, 0, t.width / z || undefined);
      ctx.restore();
    }
  };

  let clock = performance.now();
  const n = pathCount(s);
  for (let i = 0; i < n; i++) {
    if ((i & 4095) === 0 && performance.now() - clock > 40) {
      await new Promise((r) => setTimeout(r));
      if (stale()) return false;
      clock = performance.now();
    }
    if (next < s.texts.length && s.texts[next].after <= i) writeUpTo(i);
    if (!shown[s.layer[i]] || (s.stroke[i] === NONE && s.fill[i] === NONE)) continue;
    const x0 = s.bbox[4 * i], y0 = s.bbox[4 * i + 1], x1 = s.bbox[4 * i + 2], y1 = s.bbox[4 * i + 3];
    if (x1 < view.x || y1 < view.y || x0 > vx1 || y0 > vy1) continue;
    if (x1 - x0 < tiny && y1 - y0 < tiny) continue;
    if (s.clip[i] !== clip) {
      const box = clipBox(s, s.clip[i]);
      if (box && (box[2] < view.x || box[3] < view.y || box[0] > vx1 || box[1] > vy1)) continue;
      setClip(s.clip[i]);
    }
    if (s.fill[i] !== NONE) {
      flush();
      ctx.beginPath();
      trace(ctx, s, i);
      ctx.fillStyle = css(s.fill[i]);
      ctx.fill('evenodd');
    }
    if (s.stroke[i] !== NONE) {
      const w = Math.max(s.lineWidth[i], 0.6 / k);
      if (stroke !== s.stroke[i] || width !== w || batched > 400) {
        flush();
        stroke = s.stroke[i];
        width = w;
        ctx.strokeStyle = css(stroke);
        ctx.lineWidth = w;
      }
      if (!open) ctx.beginPath();
      open = true;
      batched++;
      trace(ctx, s, i);
    }
  }
  writeUpTo(n);
  flush();
  ctx.restore();
  return true;
}
