import { expect, it } from "vitest";
import {
  isCompletedTear,
  paperCoverage,
  paperTriangles,
  tearPaper,
} from "../lib/paper-tear";

it("measures the area of distinct triangles and also requires exposure near the portrait center", () => {
  const outside = paperTriangles.flatMap((triangle, id) =>
    triangle.middle ? [] : [id],
  );
  expect(paperCoverage(new Set(outside)).overall).toBeGreaterThan(0.7);
  expect(isCompletedTear(outside)).toBe(false);
  expect(isCompletedTear([...outside, ...outside])).toBe(false);
  expect(isCompletedTear(paperTriangles.map((_, id) => id))).toBe(true);
});

it("tears an irregular patch only once and can reach the threshold by visiting new areas", () => {
  const removed = new Set<number>();
  const start = { x: 0.18, y: 0.31 };
  const direction = { x: 1, y: 0 };
  expect(tearPaper(removed, start, direction, 0.13).length).toBeGreaterThan(5);
  expect(tearPaper(removed, start, direction, 0.13)).toEqual([]);
  expect(paperCoverage(removed).complete).toBe(false);
  for (let index = 0; index < 25; index++) {
    tearPaper(
      removed,
      { x: (index % 5) * 0.2 + 0.1, y: Math.floor(index / 5) * 0.2 + 0.1 },
      direction,
      0.175,
    );
    if (paperCoverage(removed).complete) break;
  }
  const progress = paperCoverage(removed);
  expect(progress.complete).toBe(true);
  expect(progress.overall).toBeLessThan(0.9);
});
