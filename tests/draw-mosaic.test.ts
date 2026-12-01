import { describe, expect, it } from "vitest";
import { buildGiftMosaic } from "../lib/draw-mosaic";

describe("draw mosaic", () => {
  it.each([3, 5, 8])(
    "packs every gift in order without overlap at %i columns",
    (columns) => {
      for (const total of [1, 30, 51]) {
        const grid = buildGiftMosaic(total, columns);
        expect(grid).toHaveLength(total);
        expect(buildGiftMosaic(total, columns)).toEqual(grid);
        expect(buildGiftMosaic(total + 1, columns).slice(0, total)).toEqual(
          grid,
        );
        const used = new Set<number>();
        let previous = -1;
        const shapes = new Set<string>();
        for (const { column, row } of grid) {
          const [x, w] = column.split(" / span ").map(Number);
          const [y, h] = row.split(" / span ").map(Number);
          const first = (y - 1) * columns + x - 1;
          expect(first).toBeGreaterThan(previous);
          expect(x + w - 1).toBeLessThanOrEqual(columns);
          previous = first;
          shapes.add(`${w}x${h}`);
          for (let dy = 0; dy < h; dy++)
            for (let dx = 0; dx < w; dx++) {
              const cell = first + dy * columns + dx;
              expect(used.has(cell)).toBe(false);
              used.add(cell);
            }
        }
        if (total > 1) expect(shapes.size).toBeGreaterThan(1);
      }
    },
  );
});
