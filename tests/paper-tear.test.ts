import { expect, it } from "vitest";
import {
  confirmationProgress,
  isCompletedTear,
  paperCoverage,
  paperTriangles,
  tearPaper,
} from "../lib/paper-tear";

it("fills the confirmation meter once both thresholds are met and caps it while unwrapping continues", () => {
  expect(confirmationProgress({ overall: 0, center: 0 })).toBe(0);
  expect(confirmationProgress({ overall: 0.8, center: 0.3 })).toBe(0.5);
  expect(confirmationProgress({ overall: 0.7, center: 0.6 })).toBe(1);
  expect(confirmationProgress({ overall: 0.95, center: 0.9 })).toBe(1);
});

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
