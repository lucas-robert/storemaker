import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { expect, it } from 'vitest';
import { NO_LAYER, readPdf } from '../src/pdf/readPdf.ts';

/** Petit PDF écrit à la main : deux calques, une matrice, une découpe et un texte. */
function pdf(): Uint8Array {
  const draw = [
    '/OC /M BDC 1 0 0 RG 2 w 10 20 m 110 20 l S EMC',
    '/OC /P BDC q 2 0 0 2 0 0 cm 0 0 1 rg 10 10 5 5 re f Q EMC',
    'q 0 0 50 50 re W n 0 0 m 200 200 l S Q',
    'BT /F 12 Tf 30 60 Td (4 UP) Tj ET',
  ].join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R /OCProperties << /OCGs [6 0 R 7 0 R] /D << /OFF [7 0 R] >> >> >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents 4 0 R /Resources << /Font << /F 5 0 R >> /Properties << /M 6 0 R /P 7 0 R >> >> >>',
    `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /OCG /Name (MURS) >>',
    '<< /Type /OCG /Name (POTEAUX) >>',
  ];
  let out = '%PDF-1.5\n';
  const at = objects.map((o, i) => {
    const pos = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return pos;
  });
  const xref = out.length;
  out += `xref\n0 ${at.length + 1}\n0000000000 65535 f \n${at.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer << /Size ${at.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(out);
}

it('convertit tracés, calques, découpes et textes', async () => {
  const { scene: s, pages } = await readPdf(pdfjs as never, pdf());
  expect(pages).toBe(1);
  expect([s.width, s.height]).toEqual([200, 100]);
  const layer = (name: string) => s.layers.findIndex((l) => l.name === name);

  const wall = s.layer.indexOf(layer('MURS'));
  expect(s.stroke[wall]).toBe(0xff0000);
  expect(s.lineWidth[wall]).toBe(2);
  // L'origine passe du bas de la page au haut.
  expect([...s.bbox.slice(4 * wall, 4 * wall + 4)]).toEqual([10, 80, 110, 80]);

  // Un calque éteint dans le PDF est lu quand même.
  const post = s.layer.indexOf(layer('POTEAUX'));
  expect(s.fill[post]).toBe(0x0000ff);
  expect([...s.bbox.slice(4 * post, 4 * post + 4)]).toEqual([20, 70, 30, 80]);

  const clipped = [...s.clip].findIndex((c, i) => c >= 0 && s.stroke[i] >= 0);
  expect(s.layers[s.layer[clipped]].name).toBe(NO_LAYER);
  const box = 4 * s.clips[s.clip[clipped]].path;
  expect([...s.bbox.slice(box, box + 4)]).toEqual([0, 50, 50, 100]);

  const text = s.texts.map((t) => t.str).join('');
  expect(text).toBe('4 UP');
  expect(s.texts[0]).toMatchObject({ x: 30, y: 40 });
  expect(s.texts[0].size).toBeCloseTo(12);
});
