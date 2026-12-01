export const PAPER_TEAR = {
  overall: 0.7,
  center: 0.6,
  columns: 26,
  rows: 30,
  pull: 0.034,
  spacing: 0.085,
  scatterMs: 360,
  margin: 0.36,
  enterMs: 620,
  returnMs: 320,
} as const;

export type PaperPoint = { x: number; y: number };
type Triangle = {
  vertices: [number, number, number];
  center: PaperPoint;
  area: number;
  middle: boolean;
};

function grain(index: number) {
  const noise = Math.sin(index * 143.27 + 2.17) * 10093.7482;
  return noise - Math.floor(noise);
}

const { columns, rows } = PAPER_TEAR;
export const paperVertices: PaperPoint[] = Array.from(
  { length: (columns + 1) * (rows + 1) },
  (_, index) => {
    const x = index % (columns + 1);
    const y = Math.floor(index / (columns + 1));
    return {
      x:
        (x + (x === 0 || x === columns ? 0 : (grain(index) - 0.5) * 0.78)) /
        columns,
      y:
        (y + (y === 0 || y === rows ? 0 : (grain(index + 107) - 0.5) * 0.78)) /
        rows,
    };
  },
);

function triangle(...vertices: Triangle["vertices"]): Triangle {
  const [a, b, c] = vertices.map((vertex) => paperVertices[vertex]);
  const center = { x: (a.x + b.x + c.x) / 3, y: (a.y + b.y + c.y) / 3 };
  return {
    vertices,
    center,
    area: Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) / 2,
    middle:
      center.x >= 0.25 &&
      center.x <= 0.75 &&
      center.y >= 0.22 &&
      center.y <= 0.76,
  };
}

export const paperTriangles = Array.from(
  { length: columns * rows },
  (_, index) => {
    const a = index + Math.floor(index / columns);
    const b = a + 1;
    const c = a + columns + 1;
    const d = c + 1;
    return grain(index + 731) < 0.5
      ? [triangle(a, c, b), triangle(b, c, d)]
      : [triangle(a, c, d), triangle(a, d, b)];
  },
).flat();

const middleArea = paperTriangles.reduce(
  (area, cell) => area + (cell.middle ? cell.area : 0),
  0,
);

const tearEdges = paperTriangles.map((_, id) => 0.83 + grain(id + 341) * 0.26);

export function confirmationProgress({
  overall,
  center,
}: {
  overall: number;
  center: number;
}) {
  return Math.min(1, overall / PAPER_TEAR.overall, center / PAPER_TEAR.center);
}

export function paperCoverage(cells: Iterable<number>) {
  let overall = 0;
  let center = 0;
  for (const id of cells) {
    const cell = paperTriangles[id];
    if (!cell) continue;
    overall += cell.area;
    if (cell.middle) center += cell.area;
  }
  return {
    overall,
    center: center / middleArea,
    complete:
      overall >= PAPER_TEAR.overall && center / middleArea >= PAPER_TEAR.center,
  };
}

export function isCompletedTear(value: unknown) {
  return (
    Array.isArray(value) &&
    value.length <= paperTriangles.length &&
    value.every(
      (id) => Number.isInteger(id) && id >= 0 && id < paperTriangles.length,
    ) &&
    paperCoverage(new Set<number>(value)).complete
  );
}

export function tearPaper(
  cells: Set<number>,
  point: PaperPoint,
  direction: PaperPoint,
  radius: number,
) {
  const sin = direction.y;
  const cos = direction.x;
  const scraps: number[] = [];
  const reach = radius * 1.32;
  const left = Math.max(0, Math.floor((point.x - reach) * columns) - 1);
  const right = Math.min(
    columns - 1,
    Math.floor((point.x + reach) * columns) + 1,
  );
  const top = Math.max(0, Math.floor((point.y - reach) * rows) - 1);
  const bottom = Math.min(rows - 1, Math.floor((point.y + reach) * rows) + 1);
  for (let row = top; row <= bottom; row++) {
    for (let column = left; column <= right; column++) {
      const first = (row * columns + column) * 2;
      for (let id = first; id <= first + 1; id++) {
        if (cells.has(id)) continue;
        const cell = paperTriangles[id];
        const x = cell.center.x - point.x;
        const y = cell.center.y - point.y;
        const length = (x * cos + y * sin) / (radius * 1.25);
        const width = (y * cos - x * sin) / radius;
        if (length * length + width * width > tearEdges[id]) continue;
        cells.add(id);
        scraps.push(id);
      }
    }
  }
  return scraps;
}

type Edge = [number, number];

export function paperEdges(cells: Iterable<number>) {
  const edges = new Map<number, Edge>();
  for (const id of cells) {
    const [a, b, c] = paperTriangles[id].vertices;
    for (const [start, end] of [
      [a, b],
      [b, c],
      [c, a],
    ] as Edge[]) {
      const key =
        Math.min(start, end) * paperVertices.length + Math.max(start, end);
      if (!edges.delete(key)) edges.set(key, [start, end]);
    }
  }
  return [...edges.values()];
}
