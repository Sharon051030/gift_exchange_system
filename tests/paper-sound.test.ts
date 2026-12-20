import { expect, it } from "vitest";
import { createPaperTearSamples } from "../lib/paper-sound";

it("generates a short audible fibre-noise sample with a soft start and finish", () => {
  let state = 17;
  const random = () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  const samples = createPaperTearSamples(48000, 0.19, random);
  expect(samples.length).toBe(9120);
  expect(samples.every(Number.isFinite)).toBe(true);
  expect(Math.abs(samples[0])).toBe(0);
  expect(Math.abs(samples[samples.length - 1])).toBe(0);
  expect(Math.max(...samples.map(Math.abs))).toBeCloseTo(0.84);
  const rms = Math.sqrt(
    samples.reduce((sum, value) => sum + value ** 2, 0) / samples.length,
  );
  expect(rms).toBeGreaterThan(0.04);
});
