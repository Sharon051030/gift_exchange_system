import { expect, it } from "vitest";
import {
  automaticGiftLayout,
  beginGiftCrop,
  cropGeometry,
  editableGiftLayout,
  finishGiftCrop,
  giftCover,
  isGiftLayout,
  overlappingSlots,
  panGiftCropImage,
  resizeGiftCropFrame,
  scaleGiftLayout,
  zoomGiftCropImage,
} from "../lib/gift-layout";

it("crops a canvas tile by dragging its frame while preserving the original image placement", () => {
  const box = { cover: 7, left: 100, top: 80, width: 240, height: 240 };
  const draft = beginGiftCrop(box, 0);
  const resized = resizeGiftCropFrame(draft, "se", -60, -30, 620);
  expect(resized.image).toEqual(draft.image);
  expect(resized.frame).toEqual({
    left: 100,
    top: 80,
    width: 180,
    height: 210,
  });
  const result = finishGiftCrop(box, resized);
  expect(isGiftLayout({ height: 620, boxes: [result] })).toBe(true);
  expect(result.crop?.x).toBe(0);
  expect(result.crop?.y).toBe(0);
  const reopened = beginGiftCrop(result, 0);
  expect(reopened.frame).toEqual(resized.frame);
  expect(reopened.image.width).toBeCloseTo(resized.image.width);
  expect(reopened.image.top).toBeCloseTo(resized.image.top);
  // The ghosted original can be recovered by pulling the crop border out again.
  expect(resizeGiftCropFrame(reopened, "se", 500, 500, 620).frame).toEqual(
    draft.frame,
  );
});

it("keeps the image covering the frame during zoom, panning and resizing beyond the canvas", () => {
  const box = { cover: 5, left: 0, top: 0, width: 240, height: 180 };
  const draft = beginGiftCrop(box, 0);
  const enlarged = zoomGiftCropImage(draft, 2);
  const moved = panGiftCropImage(enlarged, 1000, 1000);
  expect(moved.image.left).toBe(0);
  expect(moved.image.top).toBe(0);
  const cropped = resizeGiftCropFrame(moved, "nw", -100, -100, 620);
  expect(cropped.frame.left).toBe(0);
  expect(cropped.frame.top).toBe(0);
  const saved = finishGiftCrop(box, cropped);
  expect(isGiftLayout({ height: 620, boxes: [saved] })).toBe(true);
  expect(saved.crop?.zoom).toBeCloseTo(2);
  expect(zoomGiftCropImage(cropped, 0.001).image.width).toBeCloseTo(box.width);
});

it("preserves freely chosen materials and crop parameters when sizing a saved canvas", () => {
  const layout = {
    height: 300,
    boxes: [
      {
        cover: 5,
        left: 0,
        top: 0,
        width: 180,
        height: 280,
        crop: { x: 0.1, y: 0.8, zoom: 2 },
      },
      { cover: 1, left: 200, top: 0, width: 280, height: 280 },
    ],
  };
  expect(isGiftLayout(layout)).toBe(true);
  expect(scaleGiftLayout(layout, 800).boxes[0]).toEqual({
    ...layout.boxes[0],
    width: 90,
    height: 140,
  });
  expect(
    isGiftLayout({ ...layout, boxes: [{ ...layout.boxes[0], cover: 99 }] }),
  ).toBe(false);
  expect(
    isGiftLayout({
      ...layout,
      boxes: [{ ...layout.boxes[1], crop: { x: 0.5, y: 0.5, zoom: 2 } }],
    }),
  ).toBe(false);
  expect(
    isGiftLayout({
      ...layout,
      boxes: [{ ...layout.boxes[0], crop: { x: 1.1, y: 0.5, zoom: 2 } }],
    }),
  ).toBe(false);
});

it("resolves the material of old saved layouts and crops without stretching the source", () => {
  const original = automaticGiftLayout(3);
  const legacy = {
    height: original.height,
    boxes: original.boxes.map(({ left, top, width, height }) => ({
      left,
      top,
      width,
      height,
    })),
  };
  expect(isGiftLayout(legacy)).toBe(true);
  expect(editableGiftLayout(legacy)).toEqual(original);
  const crop = cropGeometry(200, 100, 1, { x: 0.25, y: 0.75, zoom: 2 });
  expect(crop).toEqual({ left: -50, top: -225, width: 400, height: 400 });
});

it("accepts the automatic layout and keeps every fixed cover at its original ratio when scaled", () => {
  const original = automaticGiftLayout(15);
  expect(isGiftLayout(original)).toBe(true);
  const scaled = scaleGiftLayout(original, 800);
  expect(scaled.height).toBeCloseTo(original.height / 2);
  scaled.boxes.forEach((box, index) => {
    expect(box.left).toBeCloseTo(original.boxes[index].left / 2);
    if (!giftCover(index).flexible)
      expect(box.width / box.height).toBeCloseTo(giftCover(index).ratio, 5);
  });
});

it("rejects overlaps, out-of-bounds tiles and distortion of locked covers", () => {
  const layout = automaticGiftLayout(15);
  const overlap = structuredClone(layout);
  overlap.boxes[1] = { ...overlap.boxes[0] };
  expect(overlappingSlots(overlap.boxes)).toEqual(new Set([0, 1]));
  expect(isGiftLayout(overlap)).toBe(false);
  const outside = structuredClone(layout);
  outside.boxes[0].left = 1600;
  expect(isGiftLayout(outside)).toBe(false);
  const distorted = structuredClone(layout);
  distorted.boxes[0].width /= 2;
  expect(isGiftLayout(distorted)).toBe(false);
  const flexible = structuredClone(layout);
  flexible.boxes[1].width /= 2;
  expect(giftCover(1).flexible).toBe(true);
  expect(isGiftLayout(flexible)).toBe(true);
});
