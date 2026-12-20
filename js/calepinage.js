let uidCounter = 1;
let groupCounter = 1;

export function nextItemId() {
  return `item_${Date.now()}_${uidCounter++}`;
}

export function nextGroupId(prefix = 'row') {
  return `${prefix}_${Date.now()}_${groupCounter++}`;
}

export function getFootprintMeters(item) {
  const isRotated = item.rotation === 90;
  return {
    w: isRotated ? item.depth : item.width,
    h: isRotated ? item.width : item.depth
  };
}

export function getItemRect(item) {
  const { w, h } = getFootprintMeters(item);
  return { x: item.x, y: item.y, w, h };
}

export function boxesOverlap(a, b, clearance = 0.02) {
  return (
    a.x < b.x + b.w + clearance &&
    a.x + a.w + clearance > b.x &&
    a.y < b.y + b.h + clearance &&
    a.y + a.h + clearance > b.y
  );
}

export function findCollidingObstacle(rectM, obstaclesM = [], clearance = 0.03) {
  for (const obs of obstaclesM) {
    if (boxesOverlap(rectM, obs, clearance)) return obs;
  }
  return null;
}

export function generateAisleLayout(zone, options, catalog, obstaclesM = []) {
  const gondola = catalog.find((c) => c.id === options.gondolaTypeId) || catalog[0];
  const tg = catalog.find((c) => c.id === (options.tgTypeId || 'tete_gondole'));
  if (!gondola) return { items: [], avoidedObstacles: [] };

  const isHorizontal = options.orientation !== 'vertical';
  const dirX = isHorizontal ? 1 : 0;
  const dirY = isHorizontal ? 0 : 1;
  const aisleWidth = Math.max(0.6, Number(options.aisleWidth) || 1.8);
  const useTG = Boolean(options.includeTG && tg);
  const avoidPillars = options.avoidPillars !== false;

  const primarySpan = isHorizontal ? zone.width : zone.height;
  const secondarySpan = isHorizontal ? zone.height : zone.width;

  const tgReserve = useTG ? tg.depth * 2 : 0;
  const usableRowLength = primarySpan - tgReserve;
  const modulesPerRow = Math.floor(usableRowLength / gondola.width);
  if (modulesPerRow < 1) return { items: [], avoidedObstacles: [] };

  const rowPitch = gondola.depth + aisleWidth;
  const rowCount = Math.floor((secondarySpan + aisleWidth) / rowPitch);
  if (rowCount < 1) return { items: [], avoidedObstacles: [] };

  const totalPrimaryUsed = modulesPerRow * gondola.width + tgReserve;
  const totalSecondaryUsed = rowCount * gondola.depth + (rowCount - 1) * aisleWidth;
  const startPrimary = (primarySpan - totalPrimaryUsed) / 2;
  const startSecondary = (secondarySpan - totalSecondaryUsed) / 2;

  const items = [];
  const avoidedSet = new Set();
  const avoidedObstacles = [];

  const registerAvoided = (obs) => {
    const key = `${obs.x.toFixed(3)}_${obs.y.toFixed(3)}`;
    if (!avoidedSet.has(key)) {
      avoidedSet.add(key);
      avoidedObstacles.push(obs);
    }
  };

  for (let r = 0; r < rowCount; r++) {
    const groupId = nextGroupId('aisle');
    const secPos = startSecondary + r * rowPitch;
    let cursorPrimary = startPrimary;

    if (useTG) {
      const tgStart = buildEndcapItem(tg, zone, cursorPrimary, secPos, gondola.depth, isHorizontal, {
        groupId,
        groupRole: 'tg_start',
        dirX,
        dirY,
        color: options.tgColor || tg.color
      });
      const hit = avoidPillars ? findCollidingObstacle(getItemRect(tgStart), obstaclesM) : null;
      if (hit) registerAvoided(hit);
      else items.push(tgStart);
      cursorPrimary += tg.depth;
    }

    for (let m = 0; m < modulesPerRow; m++) {
      const x = isHorizontal ? zone.x + cursorPrimary : zone.x + secPos;
      const y = isHorizontal ? zone.y + secPos : zone.y + cursorPrimary;

      const modItem = {
        id: nextItemId(),
        groupId,
        groupRole: 'module',
        dirX,
        dirY,
        typeId: gondola.id,
        label: gondola.label,
        universeId: options.universeId || gondola.defaultUniverse || 'epicerie',
        x,
        y,
        width: gondola.width,
        depth: gondola.depth,
        rotation: isHorizontal ? 0 : 90,
        linearFaces: gondola.linearFaces,
        color: options.universeColor || gondola.color
      };

      const hit = avoidPillars ? findCollidingObstacle(getItemRect(modItem), obstaclesM) : null;
      if (hit) registerAvoided(hit);
      else items.push(modItem);

      cursorPrimary += gondola.width;
    }

    if (useTG) {
      const tgEnd = buildEndcapItem(tg, zone, cursorPrimary, secPos, gondola.depth, isHorizontal, {
        groupId,
        groupRole: 'tg_end',
        dirX,
        dirY,
        color: options.tgColor || tg.color
      });
      const hit = avoidPillars ? findCollidingObstacle(getItemRect(tgEnd), obstaclesM) : null;
      if (hit) registerAvoided(hit);
      else items.push(tgEnd);
    }
  }

  return { items, avoidedObstacles };
}

function buildEndcapItem(tgTemplate, zone, primaryPos, secPos, rowThickness, isHorizontal, meta) {
  const tgRotation = isHorizontal ? 90 : 0;
  const centerOffset = (rowThickness - tgTemplate.width) / 2;
  const x = isHorizontal ? zone.x + primaryPos : zone.x + secPos + centerOffset;
  const y = isHorizontal ? zone.y + secPos + centerOffset : zone.y + primaryPos;

  return {
    id: nextItemId(),
    groupId: meta.groupId,
    groupRole: meta.groupRole,
    dirX: meta.dirX,
    dirY: meta.dirY,
    typeId: tgTemplate.id,
    label: tgTemplate.label,
    universeId: 'promo',
    x,
    y,
    width: tgTemplate.width,
    depth: tgTemplate.depth,
    rotation: tgRotation,
    linearFaces: tgTemplate.linearFaces,
    color: meta.color || tgTemplate.color
  };
}

export function generateWallLinear(startM, endM, options, catalog, obstaclesM = []) {
  const tpl = catalog.find((c) => c.id === options.furnitureTypeId) || catalog[0];
  if (!tpl) return { items: [], avoidedObstacles: [], snappedEnd: endM };

  const dxRaw = endM.x - startM.x;
  const dyRaw = endM.y - startM.y;
  const isHorizontal = Math.abs(dxRaw) >= Math.abs(dyRaw);

  const span = isHorizontal ? Math.abs(dxRaw) : Math.abs(dyRaw);
  const count = Math.floor(span / tpl.width);
  const snappedEnd = isHorizontal
    ? { x: startM.x + Math.sign(dxRaw || 1) * span, y: startM.y }
    : { x: startM.x, y: startM.y + Math.sign(dyRaw || 1) * span };

  if (count < 1) return { items: [], avoidedObstacles: [], snappedEnd };

  const dirSign = isHorizontal ? Math.sign(dxRaw || 1) : Math.sign(dyRaw || 1);
  const dirX = isHorizontal ? dirSign : 0;
  const dirY = isHorizontal ? 0 : dirSign;
  const flipSide = Boolean(options.flipSide);
  const avoidPillars = options.avoidPillars !== false;
  const groupId = nextGroupId('wall');

  const items = [];
  const avoidedObstacles = [];

  for (let i = 0; i < count; i++) {
    let x, y;
    if (isHorizontal) {
      x = dirSign > 0 ? startM.x + i * tpl.width : startM.x - (i + 1) * tpl.width;
      y = flipSide ? startM.y - tpl.depth : startM.y;
    } else {
      x = flipSide ? startM.x - tpl.depth : startM.x;
      y = dirSign > 0 ? startM.y + i * tpl.width : startM.y - (i + 1) * tpl.width;
    }

    const mod = {
      id: nextItemId(),
      groupId,
      groupRole: 'module',
      dirX,
      dirY,
      typeId: tpl.id,
      label: tpl.label,
      universeId: options.universeId || tpl.defaultUniverse || 'epicerie',
      x,
      y,
      width: tpl.width,
      depth: tpl.depth,
      rotation: isHorizontal ? 0 : 90,
      linearFaces: tpl.linearFaces,
      color: options.universeColor || tpl.color
    };

    const hit = avoidPillars ? findCollidingObstacle(getItemRect(mod), obstaclesM) : null;
    if (hit) avoidedObstacles.push(hit);
    else items.push(mod);
  }

  return { items, avoidedObstacles, snappedEnd };
}

export function modifyRowGroupLength(allItems, groupId, delta, obstaclesM = [], avoidPillars = true) {
  const groupItems = allItems.filter((it) => it.groupId === groupId);
  const modules = groupItems.filter((it) => it.groupRole === 'module' || !it.groupRole);
  if (modules.length === 0) return { items: allItems, changed: false };

  const sample = modules[0];
  const dirX = sample.dirX ?? (sample.rotation === 0 ? 1 : 0);
  const dirY = sample.dirY ?? (sample.rotation === 0 ? 0 : 1);
  const step = sample.width;

  const project = (it) => it.x * dirX + it.y * dirY;
  const sortedModules = [...modules].sort((a, b) => project(a) - project(b));
  const lastMod = sortedModules[sortedModules.length - 1];
  const tgEnd = groupItems.find((it) => it.groupRole === 'tg_end');

  if (delta < 0) {
    if (sortedModules.length <= 1) return { items: allItems, changed: false };
    const updated = allItems
      .filter((it) => it.id !== lastMod.id)
      .map((it) => {
        if (tgEnd && it.id === tgEnd.id) {
          return { ...it, x: it.x - dirX * step, y: it.y - dirY * step };
        }
        return it;
      });
    return { items: updated, changed: true };
  }

  let jumpSteps = 1;
  let candidate = null;

  while (jumpSteps <= 3) {
    candidate = {
      ...lastMod,
      id: nextItemId(),
      x: lastMod.x + dirX * step * jumpSteps,
      y: lastMod.y + dirY * step * jumpSteps
    };
    const hit = avoidPillars ? findCollidingObstacle(getItemRect(candidate), obstaclesM) : null;
    if (!hit) break;
    jumpSteps += 1;
  }

  const shiftDist = step * jumpSteps;
  const updated = allItems.map((it) => {
    if (tgEnd && it.id === tgEnd.id) {
      return { ...it, x: it.x + dirX * shiftDist, y: it.y + dirY * shiftDist };
    }
    return it;
  });
  updated.push(candidate);
  return { items: updated, changed: true };
}

export function rotateItemsAroundCenter(targetItems) {
  if (!targetItems.length) return [];

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  targetItems.forEach((it) => {
    const r = getItemRect(it);
    if (r.x < minX) minX = r.x;
    if (r.y < minY) minY = r.y;
    if (r.x + r.w > maxX) maxX = r.x + r.w;
    if (r.y + r.h > maxY) maxY = r.y + r.h;
  });

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;

  return targetItems.map((it) => {
    const { w, h } = getFootprintMeters(it);
    const icx = it.x + w / 2;
    const icy = it.y + h / 2;

    const ncx = cx - (icy - cy);
    const ncy = cy + (icx - cx);
    const nw = h;
    const nh = w;

    const oldDx = it.dirX ?? (it.rotation === 0 ? 1 : 0);
    const oldDy = it.dirY ?? (it.rotation === 0 ? 0 : 1);

    return {
      ...it,
      x: ncx - nw / 2,
      y: ncy - nh / 2,
      rotation: it.rotation === 0 ? 90 : 0,
      dirX: -oldDy,
      dirY: oldDx
    };
  });
}

export function computeSnapAdjustment(movingItems, staticItems, thresholdM = 0.20) {
  if (!movingItems.length || !staticItems.length) return { dx: 0, dy: 0, guides: [] };

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  movingItems.forEach((it) => {
    const r = getItemRect(it);
    if (r.x < minX) minX = r.x;
    if (r.y < minY) minY = r.y;
    if (r.x + r.w > maxX) maxX = r.x + r.w;
    if (r.y + r.h > maxY) maxY = r.y + r.h;
  });

  let bestDx = 0;
  let bestDy = 0;
  let minAbsX = thresholdM;
  let minAbsY = thresholdM;
  let guideX = null;
  let guideY = null;

  const movingEdgesX = [minX, maxX];
  const movingEdgesY = [minY, maxY];

  for (const st of staticItems) {
    const sr = getItemRect(st);
    if (Math.hypot(sr.x - minX, sr.y - minY) > 18) continue;

    const staticEdgesX = [sr.x, sr.x + sr.w];
    const staticEdgesY = [sr.y, sr.y + sr.h];

    for (const mx of movingEdgesX) {
      for (const sx of staticEdgesX) {
        const diff = sx - mx;
        if (Math.abs(diff) < minAbsX) {
          minAbsX = Math.abs(diff);
          bestDx = diff;
          guideX = {
            x1: sx,
            y1: Math.min(minY, sr.y) - 0.4,
            x2: sx,
            y2: Math.max(maxY, sr.y + sr.h) + 0.4
          };
        }
      }
    }

    for (const my of movingEdgesY) {
      for (const sy of staticEdgesY) {
        const diff = sy - my;
        if (Math.abs(diff) < minAbsY) {
          minAbsY = Math.abs(diff);
          bestDy = diff;
          guideY = {
            x1: Math.min(minX, sr.x) - 0.4,
            y1: sy,
            x2: Math.max(maxX, sr.x + sr.w) + 0.4,
            y2: sy
          };
        }
      }
    }
  }

  const guides = [];
  if (guideX) guides.push(guideX);
  if (guideY) guides.push(guideY);
  return { dx: bestDx, dy: bestDy, guides };
}

export function detectClearanceAlerts(items, obstaclesM = [], minPmrM = 1.40, criticalM = 0.90) {
  const minContactIgnore = 0.18;
  const pairBest = new Map();

  const registerAlert = (key, alertObj) => {
    const prev = pairBest.get(key);
    if (!prev || alertObj.gap < prev.gap) pairBest.set(key, alertObj);
  };

  const rects = items.map((it) => ({
    ...getItemRect(it),
    id: it.id,
    groupKey: it.groupId || it.id
  }));

  const pillarRects = obstaclesM.map((p, idx) => ({
    x: p.x,
    y: p.y,
    w: p.w,
    h: p.h,
    id: `pillar_${idx}`,
    groupKey: `pillar_${idx}`
  }));

  const allTargets = [...rects, ...pillarRects];

  for (let i = 0; i < rects.length; i++) {
    const a = rects[i];
    for (let j = i + 1; j < allTargets.length; j++) {
      const b = allTargets[j];
      if (a.groupKey === b.groupKey) continue;

      const pairKey = a.groupKey < b.groupKey ? `${a.groupKey}|${b.groupKey}` : `${b.groupKey}|${a.groupKey}`;

      const overlapY0 = Math.max(a.y, b.y);
      const overlapY1 = Math.min(a.y + a.h, b.y + b.h);
      if (overlapY1 - overlapY0 > 0.20) {
        const gapX = a.x + a.w <= b.x ? b.x - (a.x + a.w) : b.x + b.w <= a.x ? a.x - (b.x + b.w) : -1;
        if (gapX > minContactIgnore && gapX < minPmrM) {
          const midY = (overlapY0 + overlapY1) / 2;
          const x1 = a.x + a.w <= b.x ? a.x + a.w : b.x + b.w;
          const x2 = a.x + a.w <= b.x ? b.x : a.x;
          registerAlert(`${pairKey}_H`, {
            x1, y1: midY, x2, y2: midY,
            gap: gapX,
            severity: gapX < criticalM ? 'critical' : 'warning'
          });
        }
      }

      const overlapX0 = Math.max(a.x, b.x);
      const overlapX1 = Math.min(a.x + a.w, b.x + b.w);
      if (overlapX1 - overlapX0 > 0.20) {
        const gapY = a.y + a.h <= b.y ? b.y - (a.y + a.h) : b.y + b.h <= a.y ? a.y - (b.y + b.h) : -1;
        if (gapY > minContactIgnore && gapY < minPmrM) {
          const midX = (overlapX0 + overlapX1) / 2;
          const y1 = a.y + a.h <= b.y ? a.y + a.h : b.y + b.h;
          const y2 = a.y + a.h <= b.y ? b.y : a.y;
          registerAlert(`${pairKey}_V`, {
            x1: midX, y1, x2: midX, y2,
            gap: gapY,
            severity: gapY < criticalM ? 'critical' : 'warning'
          });
        }
      }
    }
  }

  return Array.from(pairBest.values());
}

export function computeMetrics(items, universes = []) {
  const groups = new Set();
  const uniMap = new Map();

  universes.forEach((u) => {
    uniMap.set(u.id, { id: u.id, label: u.label, color: u.color, linearDeveloped: 0, count: 0 });
  });

  const totals = items.reduce(
    (acc, item) => {
      acc.count += 1;
      if (item.groupId) groups.add(item.groupId);
      const linDev = item.width * (item.linearFaces ?? 1);
      acc.linearGround += item.width;
      acc.linearDeveloped += linDev;
      acc.footprintArea += item.width * item.depth;

      const uId = item.universeId || 'epicerie';
      if (!uniMap.has(uId)) {
        uniMap.set(uId, { id: uId, label: uId, color: item.color || '#2563eb', linearDeveloped: 0, count: 0 });
      }
      const entry = uniMap.get(uId);
      entry.linearDeveloped += linDev;
      entry.count += 1;

      return acc;
    },
    { count: 0, linearGround: 0, linearDeveloped: 0, footprintArea: 0 }
  );

  return {
    ...totals,
    groupCount: groups.size,
    byUniverse: Array.from(uniMap.values()).filter((u) => u.count > 0)
  };
}
