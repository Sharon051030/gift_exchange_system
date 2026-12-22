import { buildGiftCollage, type CollageBox } from "./draw-mosaic";

export const COVER_ORDER = [1, 7, 9, 2, 5, 6, 8, 4, 3, 9, 1, 2, 7];
export const COVER_DIMENSIONS = [
  [1600, 1600],
  [1200, 1600],
  [900, 1600],
  [1600, 1600],
  [1600, 1200],
  [900, 1600],
  [1600, 1600],
  [1600, 1406],
  [1080, 1440],
] as const;
export const FLEXIBLE_COVERS = new Set([5, 7, 8]);
export const LAYOUT_WIDTH = 1600;
export const MIN_TILE_SIZE = 24;
export const MAX_LAYOUT_HEIGHT = 9600;

export type GiftCrop = { x: number; y: number; zoom: number };
export const DEFAULT_GIFT_CROP: GiftCrop = { x: 0.5, y: 0.5, zoom: 1 };
export const MAX_GIFT_ZOOM = 100;
export type GiftLayoutBox = CollageBox & { cover?: number; crop?: GiftCrop };
export type GiftLayout = { height: number; boxes: GiftLayoutBox[] };
export type GiftMaterial = {
  id: number;
  name: string;
  width: number;
  height: number;
  image: string;
};
export type GiftCropDraft = { frame: CollageBox; image: CollageBox };
export type CropEdge = "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "nw";

export function giftCover(
  index: number,
  selectedCover?: number,
  materials: readonly GiftMaterial[] = [],
) {
  const cover = selectedCover ?? COVER_ORDER[index % COVER_ORDER.length];
  const custom = materials.find((material) => material.id === cover);
  if (custom)
    return {
      cover,
      ratio: custom.width / custom.height,
      flexible: false,
      src: custom.image,
    };
  if (cover < 1 || cover > COVER_DIMENSIONS.length) return giftCover(index);
  const [width, height] = COVER_DIMENSIONS[cover - 1];
  return {
    cover,
    ratio: width / height,
    flexible: FLEXIBLE_COVERS.has(cover),
    src: `/assets/draw/cover-${cover}.webp`,
  };
}

export function automaticCover(
  index: number,
  materials: readonly GiftMaterial[] = [],
) {
  return giftCover(
    index,
    materials.length ? materials[index % materials.length].id : undefined,
    materials,
  );
}

export function blankGiftLayout(): GiftLayout {
  return { height: 620, boxes: [] };
}

// Existing saved layouts used their slot's default cover. Resolve it before
// editing so moving or deleting a different slot never changes the material.
export function editableGiftLayout(
  layout: GiftLayout,
  materials: readonly GiftMaterial[] = [],
): GiftLayout {
  return {
    ...layout,
    boxes: layout.boxes.map((box, index) => ({
      ...box,
      cover: giftCover(index, box.cover, materials).cover,
    })),
  };
}

export function automaticGiftLayout(
  total: number,
  height = 620,
  materials: readonly GiftMaterial[] = [],
): GiftLayout {
  const covers = Array.from({ length: total }, (_, index) =>
    automaticCover(index, materials),
  );
  const layout = buildGiftCollage(covers, LAYOUT_WIDTH, height);
  return {
    ...layout,
    boxes: layout.boxes.map((box, index) => ({
      ...box,
      cover: covers[index].cover,
    })),
  };
}

export function cropGeometry(
  width: number,
  height: number,
  imageRatio: number,
  crop = DEFAULT_GIFT_CROP,
) {
  const imageWidth = Math.max(width, height * imageRatio) * crop.zoom;
  const imageHeight = imageWidth / imageRatio;
  return {
    left: -(imageWidth - width) * crop.x,
    top: -(imageHeight - height) * crop.y,
    width: imageWidth,
    height: imageHeight,
  };
}

export function cropImageStyle(
  width: number,
  height: number,
  imageRatio: number,
  crop = DEFAULT_GIFT_CROP,
) {
  const geometry = cropGeometry(width, height, imageRatio, crop);
  return {
    position: "absolute" as const,
    left: `${(geometry.left / width) * 100}%`,
    top: `${(geometry.top / height) * 100}%`,
    width: `${(geometry.width / width) * 100}%`,
    height: `${(geometry.height / height) * 100}%`,
  };
}

const clampCrop = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(value, max));

export function beginGiftCrop(
  box: GiftLayoutBox,
  index: number,
): GiftCropDraft {
  const { left, top, width, height } = box;
  const frame = { left, top, width, height };
  const geometry = cropGeometry(
    width,
    height,
    giftCover(index, box.cover).ratio,
    box.crop,
  );
  return {
    frame,
    image: { ...geometry, left: left + geometry.left, top: top + geometry.top },
  };
}

export function resizeGiftCropFrame(
  draft: GiftCropDraft,
  edge: CropEdge,
  dx: number,
  dy: number,
  canvasHeight: number,
): GiftCropDraft {
  const { frame, image } = draft;
  let { left, top } = frame;
  let right = frame.left + frame.width;
  let bottom = frame.top + frame.height;
  const minWidth = Math.min(
    frame.width,
    Math.max(MIN_TILE_SIZE, image.width / MAX_GIFT_ZOOM),
  );
  const minHeight = Math.min(
    frame.height,
    Math.max(MIN_TILE_SIZE, image.height / MAX_GIFT_ZOOM),
  );
  if (edge.includes("w"))
    left = clampCrop(left + dx, Math.max(0, image.left), right - minWidth);
  if (edge.includes("e"))
    right = clampCrop(
      right + dx,
      left + minWidth,
      Math.min(LAYOUT_WIDTH, image.left + image.width),
    );
  if (edge.includes("n"))
    top = clampCrop(top + dy, Math.max(0, image.top), bottom - minHeight);
  if (edge.includes("s"))
    bottom = clampCrop(
      bottom + dy,
      top + minHeight,
      Math.min(canvasHeight, image.top + image.height),
    );
  return {
    image,
    frame: { left, top, width: right - left, height: bottom - top },
  };
}

export function panGiftCropImage(
  draft: GiftCropDraft,
  dx: number,
  dy: number,
): GiftCropDraft {
  const { frame, image } = draft;
  return {
    frame,
    image: {
      ...image,
      left: clampCrop(
        image.left + dx,
        frame.left + frame.width - image.width,
        frame.left,
      ),
      top: clampCrop(
        image.top + dy,
        frame.top + frame.height - image.height,
        frame.top,
      ),
    },
  };
}

export function zoomGiftCropImage(
  draft: GiftCropDraft,
  multiplier: number,
  anchor = {
    x: draft.frame.left + draft.frame.width / 2,
    y: draft.frame.top + draft.frame.height / 2,
  },
): GiftCropDraft {
  const { frame, image } = draft;
  const minimum = Math.max(
    frame.width / image.width,
    frame.height / image.height,
  );
  const scale = clampCrop(multiplier, minimum, minimum * MAX_GIFT_ZOOM);
  const resized = {
    width: image.width * scale,
    height: image.height * scale,
    left: anchor.x + (image.left - anchor.x) * scale,
    top: anchor.y + (image.top - anchor.y) * scale,
  };
  return panGiftCropImage({ frame, image: resized }, 0, 0);
}

export function finishGiftCrop(
  box: GiftLayoutBox,
  draft: GiftCropDraft,
): GiftLayoutBox {
  const { frame, image } = draft;
  const availableX = image.width - frame.width;
  const availableY = image.height - frame.height;
  return {
    ...box,
    ...frame,
    crop: {
      x:
        availableX > 0.0001
          ? clampCrop((frame.left - image.left) / availableX, 0, 1)
          : 0.5,
      y:
        availableY > 0.0001
          ? clampCrop((frame.top - image.top) / availableY, 0, 1)
          : 0.5,
      zoom: clampCrop(
        image.width /
          Math.max(frame.width, (frame.height * image.width) / image.height),
        1,
        MAX_GIFT_ZOOM,
      ),
    },
  };
}

export function overlappingSlots(boxes: CollageBox[]) {
  const slots = new Set<number>();
  for (let i = 0; i < boxes.length; i++) {
    const a = boxes[i];
    for (let j = i + 1; j < boxes.length; j++) {
      const b = boxes[j];
      if (
        Math.min(a.left + a.width, b.left + b.width) -
          Math.max(a.left, b.left) >
          0.01 &&
        Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top) >
          0.01
      ) {
        slots.add(i);
        slots.add(j);
      }
    }
  }
  return slots;
}

export function isGiftLayout(
  value: unknown,
  materials: readonly GiftMaterial[] = [],
): value is GiftLayout {
  if (
    !value ||
    typeof value !== "object" ||
    !("height" in value) ||
    !("boxes" in value)
  )
    return false;
  const { height, boxes } = value;
  if (
    typeof height !== "number" ||
    !Number.isFinite(height) ||
    height <= 0 ||
    height > MAX_LAYOUT_HEIGHT ||
    !Array.isArray(boxes) ||
    boxes.length < 1 ||
    boxes.length > 50
  )
    return false;
  const valid = boxes.every((box: GiftLayoutBox, index) => {
    if (
      !box ||
      ![box.left, box.top, box.width, box.height].every(Number.isFinite)
    )
      return false;
    if (
      box.cover !== undefined &&
      (!Number.isInteger(box.cover) ||
        box.cover < 1 ||
        (box.cover > COVER_DIMENSIONS.length &&
          !materials.some((material) => material.id === box.cover)))
    )
      return false;
    const { left, top, width, height: boxHeight, crop } = box;
    const { ratio, flexible } = giftCover(index, box.cover, materials);
    if (
      crop !== undefined &&
      (!flexible ||
        !crop ||
        ![crop.x, crop.y, crop.zoom].every(Number.isFinite) ||
        crop.x < 0 ||
        crop.x > 1 ||
        crop.y < 0 ||
        crop.y > 1 ||
        crop.zoom < 1 ||
        crop.zoom > MAX_GIFT_ZOOM)
    )
      return false;
    return (
      left >= -0.01 &&
      top >= -0.01 &&
      width >= MIN_TILE_SIZE &&
      boxHeight >= MIN_TILE_SIZE &&
      left + width <= LAYOUT_WIDTH + 0.01 &&
      top + boxHeight <= height + 0.01 &&
      (flexible || Math.abs(width - boxHeight * ratio) <= 0.05)
    );
  });
  return valid && overlappingSlots(boxes).size === 0;
}

export function scaleGiftLayout(layout: GiftLayout, width: number): GiftLayout {
  const scale = width / LAYOUT_WIDTH;
  return {
    height: layout.height * scale,
    boxes: layout.boxes.map((box) => ({
      ...box,
      left: box.left * scale,
      top: box.top * scale,
      width: box.width * scale,
      height: box.height * scale,
    })),
  };
}
