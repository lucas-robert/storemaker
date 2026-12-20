let uidCounter = 1;

export function nextItemId() {
  return `item_${Date.now()}_${uidCounter++}`;
}

/**
 * Retourne l'emprise réelle (en mètres) d'un meuble selon sa rotation (0° ou 90°).
 */
export function getFootprintMeters(item) {
  const isRotated = item.rotation === 90;
  return {
    w: isRotated ? item.depth : item.width,
    h: isRotated ? item.width : item.depth
  };
}

/**
 * Génère automatiquement des rangées de gondoles centrées dans une zone rectangulaire (en mètres),
 * en respectant la largeur d'allée libre et l'ajout optionnel de Têtes de Gondole (TG).
 */
export function generateAisleLayout(zone, options, catalog) {
  const gondola = catalog.find((c) => c.id === options.gondolaTypeId) || catalog[0];
  const tg = catalog.find((c) => c.id === (options.tgTypeId || 'tete_gondole'));
  if (!gondola) return [];

  const isHorizontal = options.orientation !== 'vertical';
  const aisleWidth = Math.max(0.6, Number(options.aisleWidth) || 1.8);
  const useTG = Boolean(options.includeTG && tg);

  // Axe principal = longueur des linéaires | Axe secondaire = empilement des allées
  const primarySpan = isHorizontal ? zone.width : zone.height;
  const secondarySpan = isHorizontal ? zone.height : zone.width;

  const tgReserve = useTG ? tg.depth * 2 : 0;
  const usableRowLength = primarySpan - tgReserve;
  const modulesPerRow = Math.floor(usableRowLength / gondola.width);

  if (modulesPerRow < 1) return [];

  const rowPitch = gondola.depth + aisleWidth;
  const rowCount = Math.floor((secondarySpan + aisleWidth) / rowPitch);

  if (rowCount < 1) return [];

  // Centrage automatique du bloc d'allées dans la zone tracée
  const totalPrimaryUsed = modulesPerRow * gondola.width + tgReserve;
  const totalSecondaryUsed = rowCount * gondola.depth + (rowCount - 1) * aisleWidth;

  const startPrimary = (primarySpan - totalPrimaryUsed) / 2;
  const startSecondary = (secondarySpan - totalSecondaryUsed) / 2;

  const generated = [];

  for (let r = 0; r < rowCount; r++) {
    const secPos = startSecondary + r * rowPitch;
    let cursorPrimary = startPrimary;

    // TG de début de rangée
    if (useTG) {
      generated.push(buildAisleItem(tg, zone, cursorPrimary, secPos, gondola.depth, isHorizontal));
      cursorPrimary += tg.depth;
    }

    // Modules linéaires de la rangée
    for (let m = 0; m < modulesPerRow; m++) {
      const x = isHorizontal ? zone.x + cursorPrimary : zone.x + secPos;
      const y = isHorizontal ? zone.y + secPos : zone.y + cursorPrimary;

      generated.push({
        id: nextItemId(),
        typeId: gondola.id,
        label: gondola.label,
        x,
        y,
        width: gondola.width,
        depth: gondola.depth,
        rotation: isHorizontal ? 0 : 90,
        linearFaces: gondola.linearFaces,
        color: gondola.color
      });

      cursorPrimary += gondola.width;
    }

    // TG de fin de rangée
    if (useTG) {
      generated.push(buildAisleItem(tg, zone, cursorPrimary, secPos, gondola.depth, isHorizontal));
    }
  }

  return generated;
}

function buildAisleItem(tgTemplate, zone, primaryPos, secPos, rowThickness, isHorizontal) {
  const tgRotation = isHorizontal ? 90 : 0;
  const centerOffset = (rowThickness - tgTemplate.width) / 2;

  const x = isHorizontal ? zone.x + primaryPos : zone.x + secPos + centerOffset;
  const y = isHorizontal ? zone.y + secPos + centerOffset : zone.y + primaryPos;

  return {
    id: nextItemId(),
    typeId: tgTemplate.id,
    label: tgTemplate.label,
    x,
    y,
    width: tgTemplate.width,
    depth: tgTemplate.depth,
    rotation: tgRotation,
    linearFaces: tgTemplate.linearFaces,
    color: tgTemplate.color
  };
}

/**
 * Calcule les indicateurs métiers GMS sur l'ensemble des meubles implantés.
 */
export function computeMetrics(items) {
  return items.reduce(
    (acc, item) => {
      acc.count += 1;
      acc.linearGround += item.width;
      acc.linearDeveloped += item.width * (item.linearFaces ?? 1);
      acc.footprintArea += item.width * item.depth;
      return acc;
    },
    { count: 0, linearGround: 0, linearDeveloped: 0, footprintArea: 0 }
  );
}
