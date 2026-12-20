import { expect, it } from "vitest";
import {
  parkScrap,
  paperTextureFit,
  scrapPose,
  type PaperFrame,
  type Scrap,
} from "../components/paper-renderer";

it("keeps the complete texture when the paper matches the source aspect ratio", () => {
  expect(paperTextureFit(360, 640, 900, 1600)).toEqual({ x: 1, y: 1 });
  expect(paperTextureFit(480, 640, 1080, 1440)).toEqual({ x: 1, y: 1 });
  expect(paperTextureFit(640, 480, 1600, 1200)).toEqual({ x: 1, y: 1 });
});

it("extends only the extra edge space when the photo frame has a different ratio", () => {
  expect(paperTextureFit(400, 400, 1200, 1600)).toEqual({ x: 4 / 3, y: 1 });
  expect(paperTextureFit(400, 800, 1600, 1600)).toEqual({ x: 1, y: 2 });
});

const frame: PaperFrame = {
  intact: [],
  edges: [],
  scraps: [],
  grab: null,
  time: 100,
  field: { left: -0.13, right: 1.13, top: -0.27, bottom: 1.27 },
  reducedMotion: false,
};

it("scatters a new scrap toward the rim immediately and keeps a parked position within reach", () => {
  const scrap: Scrap = {
    cells: [],
    edges: [],
    born: frame.time,
    origin: { x: 0.5, y: 0.49 },
    direction: { x: 0, y: 1 },
  };
  expect(scrapPose(scrap, frame).y).toBeGreaterThan(0.9);
  expect(parkScrap({ x: 1.9, y: -0.15 }, frame.field)).toEqual({
    x: 1.13,
    y: -0.15,
  });
  const movedFromCenter = parkScrap({ x: 0.5, y: 0.45 }, frame.field);
  expect(movedFromCenter.y).toBeLessThan(0.13);
});

it("uses the moved position even when the tear clock is frozen", () => {
  const scrap: Scrap = {
    cells: [],
    edges: [],
    born: frame.time,
    origin: { x: 0.5, y: 0.5 },
    direction: { x: 1, y: 0 },
  };
  const pose = scrapPose(scrap, frame);
  scrap.moved = { position: { x: -0.11, y: 0.25 }, age: pose.age, held: false };
  expect(scrapPose(scrap, frame)).toMatchObject({
    x: -0.11,
    y: 0.25,
    spin: pose.spin,
    tilt: pose.tilt,
  });
});
