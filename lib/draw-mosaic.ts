const SHAPES = [
  [2, 2],
  [2, 1],
  [1, 1],
  [1, 2],
  [2, 1],
  [1, 1],
  [1, 1],
  [1, 2],
  [2, 2],
  [2, 1],
  [1, 1],
  [2, 1],
  [1, 1],
] as const;

export type MosaicPosition = {
  column: string;
  row: string;
};

export function buildGiftMosaic(
  total: number,
  columns: number,
): MosaicPosition[] {
  const occupied = new Set<number>();
  let firstOpenCell = 0;

  return Array.from({ length: total }, (_, index) => {
    while (occupied.has(firstOpenCell)) firstOpenCell++;
    const x = firstOpenCell % columns;
    const y = Math.floor(firstOpenCell / columns);
    const [preferredWidth, height] = SHAPES[index % SHAPES.length];
    const width = Math.min(
      columns === 3 && index % 2 === 1 ? 1 : preferredWidth,
      columns - x,
    );
    const cells = (w: number, h: number) =>
      Array.from(
        { length: w * h },
        (_, cell) =>
          firstOpenCell + Math.floor(cell / w) * columns + (cell % w),
      );
    const [w, h] = [
      [width, height],
      [width, 1],
      [1, height],
      [1, 1],
    ].find(([w, h]) => cells(w, h).every((cell) => !occupied.has(cell)))!;
    for (const cell of cells(w, h)) occupied.add(cell);
    return { column: `${x + 1} / span ${w}`, row: `${y + 1} / span ${h}` };
  });
}

export type CollageImage = { ratio: number; flexible: boolean };
export type CollageBox = {
  left: number;
  top: number;
  width: number;
  height: number;
};

// Each group has an affine width/height relationship that includes the gaps.
// This lets both rows and stacks fit exactly without stretching fixed images.
type CollageGroup = {
  ratio: number;
  gapOffset: number;
} & (
  { slot: number } | { direction: "row" | "column"; children: CollageGroup[] }
);

function joinGroups(
  direction: "row" | "column",
  children: CollageGroup[],
): CollageGroup {
  if (children.length === 1) return children[0];
  if (direction === "row") {
    return {
      direction,
      children,
      ratio: children.reduce((sum, child) => sum + child.ratio, 0),
      gapOffset:
        children.reduce((sum, child) => sum + child.gapOffset, 0) +
        children.length -
        1,
    };
  }
  const ratio = 1 / children.reduce((sum, child) => sum + 1 / child.ratio, 0);
  return {
    direction,
    children,
    ratio,
    gapOffset:
      ratio *
      (children.reduce((sum, child) => sum + child.gapOffset / child.ratio, 0) -
        children.length +
        1),
  };
}

function placeGroup(
  group: CollageGroup,
  box: CollageBox,
  gap: number,
  boxes: CollageBox[],
) {
  if ("slot" in group) {
    boxes[group.slot] = box;
    return;
  }
  let offset = 0;
  for (const child of group.children) {
    const horizontal = group.direction === "row";
    const width = horizontal
      ? child.ratio * box.height + child.gapOffset * gap
      : box.width;
    const height = horizontal
      ? box.height
      : (box.width - child.gapOffset * gap) / child.ratio;
    placeGroup(
      child,
      {
        left: box.left + (horizontal ? offset : 0),
        top: box.top + (horizontal ? 0 : offset),
        width,
        height,
      },
      gap,
      boxes,
    );
    offset += (horizontal ? width : height) + gap;
  }
}

function columnPatterns(count: number): number[][] {
  if (count === 0) return [[]];
  return [1, 2, 3]
    .filter((length) => length <= count)
    .flatMap((length) =>
      columnPatterns(count - length).map((tail) => [length, ...tail]),
    );
}

function layoutBand(
  images: CollageImage[],
  pattern: number[],
  width: number,
  gap: number,
  factor: number,
) {
  const leaves: CollageGroup[] = images.map((image, slot) => ({
    slot,
    ratio: image.ratio * (image.flexible ? factor : 1),
    gapOffset: 0,
  }));
  let start = 0;
  const columns = pattern.map((length, index) => {
    const group = leaves.slice(start, start + length);
    start += length;
    if (length === 3) {
      return index % 2 === 0
        ? joinGroups("column", [group[0], joinGroups("row", group.slice(1))])
        : joinGroups("column", [
            joinGroups("row", group.slice(0, 2)),
            group[2],
          ]);
    }
    return joinGroups("column", group);
  });
  const root = joinGroups("row", columns);
  const height = (width - root.gapOffset * gap) / root.ratio;
  const boxes: CollageBox[] = [];
  placeGroup(root, { left: 0, top: 0, width, height }, gap, boxes);
  return { boxes, height };
}

function bestBand(
  images: CollageImage[],
  width: number,
  gap: number,
  targetHeight: number,
) {
  const patterns = columnPatterns(images.length);
  let best:
    | { boxes: CollageBox[]; height: number; score: number; pattern: number[] }
    | undefined;
  for (const factor of [1, 0.72, 1.35, 1.75]) {
    for (const pattern of patterns) {
      const { boxes, height } = layoutBand(images, pattern, width, gap, factor);
      const shortest = Math.min(
        ...boxes.map((box) => Math.min(box.width, box.height)),
      );
      if (shortest <= 0) continue;
      const areas = boxes.map((box) => box.width * box.height);
      const averageArea =
        areas.reduce((sum, area) => sum + area, 0) / areas.length;
      const variety = Math.sqrt(
        areas.reduce(
          (sum, area) => sum + Math.log(area / averageArea) ** 2,
          0,
        ) / areas.length,
      );
      const minimum = width < 520 ? 64 : 94;
      const score =
        3 * Math.abs(Math.log(height / targetHeight)) +
        3 * Math.max(0, 1 - shortest / minimum) +
        Math.abs(variety - 0.53) +
        0.22 * Math.abs(Math.log(factor));
      if (!best || score < best.score) best = { boxes, height, score, pattern };
    }
  }
  const preferred = best!;
  if (!images.some((image) => image.flexible)) return preferred;

  // Refine the adjustable patterns to the available height, leaving every
  // fixed aspect ratio and gutter untouched.
  let low = 0.55;
  let high = 2.25;
  const tall = layoutBand(images, preferred.pattern, width, gap, low);
  const short = layoutBand(images, preferred.pattern, width, gap, high);
  if (targetHeight > tall.height || targetHeight < short.height)
    return preferred;
  for (let step = 0; step < 16; step++) {
    const mid = (low + high) / 2;
    const candidate = layoutBand(images, preferred.pattern, width, gap, mid);
    if (candidate.height > targetHeight) low = mid;
    else high = mid;
  }
  const fitted = layoutBand(
    images,
    preferred.pattern,
    width,
    gap,
    (low + high) / 2,
  );
  return fitted.boxes.every(
    (box) => Math.min(box.width, box.height) >= (width < 520 ? 48 : 70),
  )
    ? fitted
    : preferred;
}

export function buildGiftCollage(
  images: CollageImage[],
  width: number,
  availableHeight: number,
) {
  if (!images.length || width <= 0) return { boxes: [], height: 0 };
  const gap = Math.max(7, Math.min(12, Math.round(width / 115)));
  const limit = Math.max(3, Math.min(11, Math.floor(width / 83)));
  const bandCount = Math.ceil(images.length / limit);
  const targetTile = width < 520 ? 100 : width < 1000 ? 130 : 180;
  const targetHeight =
    (Math.max(availableHeight, (images.length * targetTile ** 2) / width) -
      (bandCount - 1) * gap) /
    bandCount;
  const boxes: CollageBox[] = [];
  let top = 0;
  for (let band = 0; band < bandCount; band++) {
    const count = Math.ceil(
      (images.length - boxes.length) / (bandCount - band),
    );
    const result = bestBand(
      images.slice(boxes.length, boxes.length + count),
      width,
      gap,
      targetHeight,
    );
    boxes.push(...result.boxes.map((box) => ({ ...box, top: box.top + top })));
    top += result.height + gap;
  }
  return { boxes, height: top - gap };
}
