const PDF_POINTS_PER_METER = 72 / 0.0254;

export function detectScaleSuggestions(planData) {
  if (!planData?.surface) return [];
  const suggestions = [];
  const textBoxes = planData.textBoxes || [];

  // 1. Lecture du cartouche d'échelle PDF (ex: 1:100, 1/200, Échelle 1:50)
  if (planData.pdfRenderScale) {
    const scaleRegex = /(?:ech(?:elle|\.)?\s*:?\s*)?1\s*[:/]\s*(20|25|50|75|100|125|150|200|250|500)\b/i;
    for (const tb of textBoxes) {
      const match = tb.text.match(scaleRegex);
      if (match) {
        const denom = parseInt(match[1], 10);
        const ppm = (PDF_POINTS_PER_METER * planData.pdfRenderScale) / denom;
        if (ppm >= 4 && ppm <= 500) {
          suggestions.push({
            id: `cartouche_${denom}`,
            type: 'cartouche',
            label: `Cartouche PDF 1:${denom} (${ppm.toFixed(1)} px/m)`,
            ppm,
            meters: null,
            segment: null,
            score: 95
          });
          break;
        }
      }
    }
  }

  // 2. Appariement Texte de cote <-> Ligne de cote sur le dessin
  const ctx = planData.surface.getContext('2d');
  const { width, height } = planData.surface;
  const rgba = ctx.getImageData(0, 0, width, height).data;

  const isInkAt = (x, y) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return false;
    const idx = (y * width + x) * 4;
    if (rgba[idx + 3] < 40) return false;
    const lum = 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
    return lum < 232;
  };

  for (const tb of textBoxes) {
    const parsed = parseDimensionText(tb.text);
    if (!parsed) continue;

    const seg = findDimensionLineNearText(tb, isInkAt, width, height);
    if (!seg) continue;

    const distPx = Math.hypot(seg.p2.x - seg.p1.x, seg.p2.y - seg.p1.y);
    if (distPx < 65) continue;

    const ppm = distPx / parsed.meters;
    if (ppm < 4 || ppm > 450) continue;

    const score = Math.min(90, 40 + parsed.meters * 1.4 + (parsed.hasExplicitUnit ? 15 : 0));
    suggestions.push({
      id: `dim_${Math.round(seg.p1.x)}_${Math.round(seg.p1.y)}_${parsed.meters}`,
      type: 'dimension',
      label: `Cote "${tb.text}" → ${parsed.meters.toFixed(2)} m (${ppm.toFixed(1)} px/m)`,
      ppm,
      meters: parsed.meters,
      segment: seg,
      score
    });
  }

  suggestions.sort((a, b) => b.score - a.score);
  const unique = [];
  for (const s of suggestions) {
    const duplicate = unique.some((u) => Math.abs(u.ppm - s.ppm) / u.ppm < 0.015 && u.meters === s.meters);
    if (!duplicate) unique.push(s);
    if (unique.length >= 5) break;
  }

  return unique;
}

export function parseDimensionText(rawText) {
  if (!rawText) return null;
  const cleaned = rawText.trim();
  if (/1\s*[:/]\s*\d+/.test(cleaned)) return null;

  const match = cleaned.match(/(?:^|[:\s])(\d{1,5}(?:[.,]\d{1,3})?)\s*(mm|cm|m)?$/i);
  if (!match) return null;

  const num = parseFloat(match[1].replace(',', '.'));
  if (!Number.isFinite(num) || num <= 0) return null;

  const unit = (match[2] || '').toLowerCase();
  let meters = num;
  const hasExplicitUnit = Boolean(unit);

  if (unit === 'mm') {
    meters = num / 1000;
  } else if (unit === 'cm') {
    meters = num / 100;
  } else if (!unit) {
    if (num >= 3500) meters = num / 1000;
    else if (num >= 220) meters = num / 100;
    else meters = num;
  }

  if (meters < 1.5 || meters > 220) return null;
  return { meters, hasExplicitUnit };
}

function findDimensionLineNearText(tb, isInkAt, width, height) {
  const tcx = Math.round(tb.x + tb.w / 2);
  const tcy = Math.round(tb.y + tb.h / 2);
  const preferHorizontal = tb.w >= tb.h;

  const horiz = scanParallelDimensionSegment(tcx, tcy, tb, isInkAt, width, height, true);
  const vert = scanParallelDimensionSegment(tcx, tcy, tb, isInkAt, width, height, false);

  if (horiz && vert) return preferHorizontal ? horiz : vert;
  return horiz || vert;
}

function scanParallelDimensionSegment(tcx, tcy, tb, isInkAt, width, height, horizontal) {
  const maxOffset = 38;
  let bestSeg = null;
  let bestDistToText = Infinity;

  for (let offset = -maxOffset; offset <= maxOffset; offset++) {
    const fixedCoord = horizontal ? tcy + offset : tcx + offset;
    if (fixedCoord < 2 || fixedCoord >= (horizontal ? height - 2 : width - 2)) continue;

    const insideTextBand = horizontal
      ? fixedCoord >= tb.y + 2 && fixedCoord <= tb.y + tb.h - 2
      : fixedCoord >= tb.x + 2 && fixedCoord <= tb.x + tb.w - 2;
    if (insideTextBand) continue;

    const bandHasInk = (varCoord) => {
      return horizontal
        ? isInkAt(varCoord, fixedCoord) || isInkAt(varCoord, fixedCoord - 1) || isInkAt(varCoord, fixedCoord + 1)
        : isInkAt(fixedCoord, varCoord) || isInkAt(fixedCoord - 1, varCoord) || isInkAt(fixedCoord + 1, varCoord);
    };

    const centerCoord = horizontal ? tcx : tcy;
    if (!bandHasInk(centerCoord)) continue;

    const maxLim = horizontal ? width - 2 : height - 2;
    const startC = traceLineEnd(centerCoord, -1, 1, bandHasInk);
    const endC = traceLineEnd(centerCoord, 1, maxLim, bandHasInk);
    const segLen = endC - startC;

    const minLen = horizontal ? Math.max(65, tb.w * 1.4) : Math.max(65, tb.h * 1.4);
    if (segLen < minLen) continue;

    const dist = Math.abs(offset);
    if (dist < bestDistToText) {
      bestDistToText = dist;
      bestSeg = horizontal
        ? { p1: { x: startC, y: fixedCoord }, p2: { x: endC, y: fixedCoord } }
        : { p1: { x: fixedCoord, y: startC }, p2: { x: fixedCoord, y: endC } };
    }
  }

  return bestSeg;
}

function traceLineEnd(origin, step, limit, bandHasInk) {
  let lastInk = origin;
  let gap = 0;
  let curr = origin;

  while (curr !== limit) {
    curr += step;
    if (bandHasInk(curr)) {
      lastInk = curr;
      gap = 0;
    } else {
      gap += 1;
      if (gap > 2) break;
    }
  }
  return lastInk;
}

export function drawCalibrationMagnifier(ctx, planSurface, screenPos, snappedPlanPx, canvasW, canvasH) {
  if (!planSurface || !screenPos || !snappedPlanPx) return;

  const radius = 58;
  const zoom = 4;
  let cx = screenPos.x + 78;
  let cy = screenPos.y - 78;
  if (cx + radius + 10 > canvasW) cx = screenPos.x - 78;
  if (cy - radius - 10 < 0) cy = screenPos.y + 78;

  const sampleRadius = radius / zoom;

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);

  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.shadowColor = 'rgba(15, 23, 42, 0.35)';
  ctx.shadowBlur = 14;
  ctx.fill();
  ctx.shadowBlur = 0;

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius - 2, 0, Math.PI * 2);
  ctx.clip();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(
    planSurface,
    snappedPlanPx.x - sampleRadius,
    snappedPlanPx.y - sampleRadius,
    sampleRadius * 2,
    sampleRadius * 2,
    cx - radius,
    cy - radius,
    radius * 2,
    radius * 2
  );

  ctx.strokeStyle = snappedPlanPx.snapped ? '#16a34a' : '#dc2626';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cx - radius, cy);
  ctx.lineTo(cx + radius, cy);
  ctx.moveTo(cx, cy - radius);
  ctx.lineTo(cx, cy + radius);
  ctx.stroke();
  ctx.restore();

  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.lineWidth = 3;
  ctx.strokeStyle = snappedPlanPx.snapped ? '#16a34a' : '#0f172a';
  ctx.stroke();

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 10px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(snappedPlanPx.snapped ? 'AIMANTÉ COIN ×4' : 'LOUPE ×4', cx, cy + radius + 14);
  ctx.restore();
}
