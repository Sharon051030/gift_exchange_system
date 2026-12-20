import { describe, expect, it } from "vitest";
import { buildGiftCollage, buildGiftMosaic } from "../lib/draw-mosaic";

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

describe("proportional gift collage", () => {
  it.each([320, 760, 1440])(
    "fills a %ipx wall with consistent gaps",
    (width) => {
      const patterns = [
        { ratio: 1, flexible: false },
        { ratio: 1, flexible: true },
        { ratio: 0.75, flexible: false },
        { ratio: 0.75, flexible: false },
        { ratio: 4 / 3, flexible: true },
        { ratio: 0.5625, flexible: false },
        { ratio: 1600 / 1406, flexible: true },
        { ratio: 1, flexible: false },
        { ratio: 0.5625, flexible: false },
      ];
      const gap = Math.max(7, Math.min(12, Math.round(width / 115)));
      for (const count of [1, 2, 3, 8, 15, 30, 51]) {
        const images = Array.from(
          { length: count },
          (_, index) => patterns[index % patterns.length],
        );
        const { boxes, height } = buildGiftCollage(images, width, 800);
        expect(boxes).toHaveLength(count);
        expect(
          Math.max(...boxes.map((box) => box.left + box.width)),
        ).toBeCloseTo(width);
        expect(
          Math.max(...boxes.map((box) => box.top + box.height)),
        ).toBeCloseTo(height);
        for (const [index, box] of boxes.entries()) {
          expect(box.width).toBeGreaterThan(0);
          expect(box.height).toBeGreaterThan(0);
          expect(box.left).toBeGreaterThanOrEqual(-0.001);
          expect(box.top).toBeGreaterThanOrEqual(-0.001);
          if (!images[index].flexible)
            expect(box.width / box.height).toBeCloseTo(images[index].ratio, 8);
          for (const other of boxes.slice(index + 1)) {
            const horizontalGap = Math.max(
              other.left - box.left - box.width,
              box.left - other.left - other.width,
            );
            const verticalGap = Math.max(
              other.top - box.top - box.height,
              box.top - other.top - other.height,
            );
            expect(Math.max(horizontalGap, verticalGap)).toBeGreaterThanOrEqual(
              gap - 0.001,
            );
          }
        }
      }
    },
  );
});
