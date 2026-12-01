export const PAPER_TEAR = {
  overall: 0.7,
  center: 0.6,
  columns: 26,
  rows: 30,
  pull: 0.034,
  spacing: 0.085,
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

export function paperCoverage(cells: ReadonlySet<number>) {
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
  const angle = Math.atan2(direction.y, direction.x);
  const sin = Math.sin(angle);
  const cos = Math.cos(angle);
  const scraps: number[] = [];
  for (const [id, cell] of paperTriangles.entries()) {
    if (cells.has(id)) continue;
    const x = cell.center.x - point.x;
    const y = cell.center.y - point.y;
    const length = (x * cos + y * sin) / (radius * 1.25);
    const width = (y * cos - x * sin) / radius;
    const edge = 0.83 + grain(id + 341) * 0.26;
    if (length * length + width * width > edge) continue;
    cells.add(id);
    scraps.push(id);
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
