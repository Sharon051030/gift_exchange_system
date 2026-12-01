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
