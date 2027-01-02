import { NONE, SceneBuilder, type Scene } from '../src/core/scene.ts';

/**
 * Magasin inventé, au 1/200 sur une page en points.
 * Surface de 40 × 30 m, poteaux tous les 10 m, un croisement laissé vide.
 */
export const SCALE = (200 * 0.0254) / 72;
export const M = 1 / SCALE;
export const OX = 20 * M;
export const OY = 15 * M;

export const MISSING = { x: 20, y: 20 };

export function shop(opts: { columnLayer?: string; hiddenColumn?: boolean; stray?: boolean; fresh?: boolean; wall?: boolean } = {}): Scene {
  const b = new SceneBuilder(90 * M, 65 * M);
  const style = (layer: string, stroke = 0x333333) => ({ stroke, fill: NONE, lineWidth: 0.2, layer: b.layerOf(layer), clip: NONE });
  const line = (layer: string, x0: number, y0: number, x1: number, y1: number, stroke?: number) => {
    b.move(OX + x0 * M, OY + y0 * M);
    b.line(OX + x1 * M, OY + y1 * M);
    b.end(style(layer, stroke));
  };
  const rect = (layer: string, x0: number, y0: number, x1: number, y1: number) => {
    line(layer, x0, y0, x1, y0);
    line(layer, x1, y0, x1, y1);
    line(layer, x1, y1, x0, y1);
    line(layer, x0, y1, x0, y0);
  };
  const text = (layer: string, str: string, x: number, y: number, size: number) =>
    b.text({ str, x: OX + x * M, y: OY + y * M, angle: 0, size: size * M, width: str.length * size * 0.5 * M, color: 0, layer: b.layerOf(layer), clip: NONE });

  // Murs doubles de 20 cm, avec une porte de 1,80 m à droite.
  rect('MURS', -0.2, -0.2, 40.2, 30.2);
  line('MURS', 0, 0, 40, 0);
  line('MURS', 0, 30, 40, 30);
  line('MURS', 0, 0, 0, 30);
  line('MURS', 40, 0, 40, 14);
  line('MURS', 40, 15.8, 40, 30);

  const profile = (layer: string, x: number, y: number) => rect(layer, x - 0.1, y - 0.2, x + 0.1, y + 0.2);
  for (let x = 0; x <= 40; x += 10)
    for (let y = 0; y <= 30; y += 10) {
      const miss = x === MISSING.x && y === MISSING.y;
      if (!miss) profile(opts.columnLayer ?? 'POTEAUX', x, y);
      else if (opts.hiddenColumn) profile('DIVERS', x, y);
    }
  if (opts.stray) profile('POTEAUX', 14.3, 6.1);

  // Une double face de 9 éléments, avec sa séparation centrale.
  for (let i = 0; i < 9; i++) {
    rect('RAYONS', 24 + i * 1.33, 4, 24 + (i + 1) * 1.33, 4.5);
    rect('RAYONS', 24 + i * 1.33, 4.5, 24 + (i + 1) * 1.33, 5);
  }
  // Une caisse, et un meuble froid sans éléments de 1,33 m.
  rect('CAISSES', 5, 26, 6.5, 28);
  for (let i = 0; i < 4; i++) rect('DIVERS', 4, 3 + i * 2, 6.2, 5 + i * 2);

  if (opts.fresh) {
    // Îlot froid dessiné en gris sur un calque de cotes, à côté d'une cote en couleur.
    rect('COTATIONS', 12, 22, 20, 24);
    for (const x of [13, 16, 19]) line('COTATIONS', x, 22, x, 24);
    line('COTATIONS', 12, 21, 20, 21, 0x00a040);
    line('COTATIONS', 12, 21, 12, 24, 0x00a040);
    // Meuble mural froid, aussi étroit qu'une gondole : seul son nom le distingue.
    rect('COTATIONS', 22, 24, 28, 24.9);
    text('TEXTES', 'Saucissons', 23, 24.6, 0.4);
    // Stand de service : un plan de travail entouré de comptoirs.
    rect('DIVERS', 26, 14, 32, 16);
    rect('DIVERS', 25, 11.5, 33, 13);
    rect('DIVERS', 25, 17, 33, 18.6);
    text('TEXTES', 'Charcuterie', 27, 12.4, 0.4);
    text('TEXTES', 'Fromage', 27, 18, 0.4);
    text('TEXTES', 'Ilot chaud', 27, 15.2, 0.4);
    // Lanterneaux du toit, au-dessus des rayons.
    for (let i = 0; i < 90; i++) rect('LANTERNEAUX', 10 + (i % 3) * 8, 7, 11 + (i % 3) * 8, 8);
  }

  if (opts.wall) {
    const closed = (x0: number, y0: number, x1: number, y1: number) => {
      b.move(OX + x0 * M, OY + y0 * M);
      b.line(OX + x1 * M, OY + y0 * M);
      b.line(OX + x1 * M, OY + y1 * M);
      b.line(OX + x0 * M, OY + y1 * M);
      b.close();
      b.end(style('DIVERS'));
    };
    // Meuble froid mural : trois caissons, et deux portes ouvertes dos à dos tous les 1,25 m.
    for (let i = 0; i < 3; i++) closed(20.2 + i * 2.5, 0.1, 22.7 + i * 2.5, 1);
    for (let i = 0; i < 6; i++) for (const d of [-0.04, 0.02]) closed(20.8 + i * 1.25 + d, 1.02, 20.82 + i * 1.25 + d, 1.62);
    // Étagères à palettes : les mêmes battants, mais pris dans les caissons.
    for (let i = 0; i < 4; i++) {
      closed(10 + i * 1.33, 9, 11.33 + i * 1.33, 9.7);
      closed(10 + i * 1.33, 9.7, 11.33 + i * 1.33, 10.4);
      closed(10 + i * 1.33, 9.72, 10.02 + i * 1.33, 10.38);
    }
    // Meuble en L dessiné d'un simple contour, dans l'angle en bas à droite.
    line('RAYONS', 38.4, 18, 39.6, 18);
    line('RAYONS', 38.4, 18, 38.4, 28.4);
    line('RAYONS', 38.4, 28.4, 29, 28.4);
    line('RAYONS', 29, 28.4, 29, 29.6);
    line('RAYONS', 29, 29.6, 39.6, 29.6);
    line('RAYONS', 39.6, 29.6, 39.6, 18);
  }

  text('TEXTES', 'Surface de vente', 16, 14, 1);
  text('TEXTES', '1 200 m²', 17, 15.4, 1);
  text('TEXTES', 'Echelle 1/200', 45, 40, 0.8);
  text('ISSUES DE SECOURS', '4', 41, 15, 0.6);
  text('ISSUES DE SECOURS', 'UP', 41.4, 15, 0.6);
  text('ISSUES DE SECOURS', 'H2', 41, 16.2, 0.8);
  return b.build();
}
