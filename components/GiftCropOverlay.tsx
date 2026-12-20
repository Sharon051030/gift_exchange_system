"use client";

import Image from "next/image";
import { useEffect, useRef, type PointerEvent } from "react";
import type { CollageBox } from "@/lib/draw-mosaic";
import {
  LAYOUT_WIDTH,
  panGiftCropImage,
  resizeGiftCropFrame,
  zoomGiftCropImage,
  type CropEdge,
  type GiftCropDraft,
} from "@/lib/gift-layout";

const edges: CropEdge[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const corners: CropEdge[] = ["nw", "ne", "se", "sw"];
const edgeLabels: Record<CropEdge, string> = {
  nw: "左上",
  n: "上方",
  ne: "右上",
  e: "右側",
  se: "右下",
  s: "下方",
  sw: "左下",
  w: "左側",
};
type Gesture = {
  mode: "frame" | "image" | "zoom";
  edge?: CropEdge;
  startX: number;
  startY: number;
  scale: number;
  draft: GiftCropDraft;
};

export function GiftCropOverlay({
  draft,
  cover,
  canvasHeight,
  onChange,
}: {
  draft: GiftCropDraft;
  cover: number;
  canvasHeight: number;
  onChange: (draft: GiftCropDraft) => void;
}) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const visibleRef = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const { image, frame } = draft;
  const src = `/assets/draw/cover-${cover}.webp`;

  useEffect(() => {
    visibleRef.current?.focus({ preventScroll: true });
  }, []);

  function position(box: CollageBox) {
    return {
      left: `${(box.left / LAYOUT_WIDTH) * 100}%`,
      top: `${(box.top / canvasHeight) * 100}%`,
      width: `${(box.width / LAYOUT_WIDTH) * 100}%`,
      height: `${(box.height / canvasHeight) * 100}%`,
    };
  }

  function start(
    event: PointerEvent<HTMLElement>,
    mode: Gesture["mode"],
    edge?: CropEdge,
  ) {
    if (event.button !== 0 || !overlayRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture(event.pointerId);
    gesture.current = {
      mode,
      edge,
      startX: event.clientX,
      startY: event.clientY,
      scale: LAYOUT_WIDTH / overlayRef.current.getBoundingClientRect().width,
      draft,
    };
  }

  function move(event: PointerEvent<HTMLElement>) {
    const active = gesture.current;
    if (!active || !event.currentTarget.hasPointerCapture(event.pointerId))
      return;
    const dx = (event.clientX - active.startX) * active.scale;
    const dy = (event.clientY - active.startY) * active.scale;
    if (active.mode === "image") {
      onChange(panGiftCropImage(active.draft, dx, dy));
      return;
    }
    if (!active.edge) return;
    if (active.mode === "frame") {
      onChange(
        resizeGiftCropFrame(active.draft, active.edge, dx, dy, canvasHeight),
      );
      return;
    }
    const original = active.draft.image;
    const horizontal = (active.edge.includes("w") ? -dx : dx) / original.width;
    const vertical = (active.edge.includes("n") ? -dy : dy) / original.height;
    const anchor = {
      x: active.edge.includes("w")
        ? original.left + original.width
        : original.left,
      y: active.edge.includes("n")
        ? original.top + original.height
        : original.top,
    };
    onChange(
      zoomGiftCropImage(
        active.draft,
        1 + (Math.abs(horizontal) > Math.abs(vertical) ? horizontal : vertical),
        anchor,
      ),
    );
  }

  function end() {
    gesture.current = null;
  }

  return (
    <div
      ref={overlayRef}
      className="gift-crop-overlay"
      aria-label="畫布內裁切模式"
    >
      <div className="gift-crop-original" style={position(image)}>
        <Image
          src={src}
          alt="原始包裝與裁切範圍外的區域"
          fill
          unoptimized
          draggable={false}
        />
        {corners.map((edge) => (
          <button
            key={edge}
            type="button"
            className={`gift-crop-image-handle crop-${edge}`}
            aria-label={`縮放原圖${edgeLabels[edge]}角`}
            onPointerDown={(event) => start(event, "zoom", edge)}
            onPointerMove={move}
            onPointerUp={end}
            onLostPointerCapture={end}
          />
        ))}
      </div>
      <div className="gift-crop-frame" style={position(frame)}>
        <div
          ref={visibleRef}
          className="gift-crop-visible"
          tabIndex={0}
          aria-label="拖曳圖片調整裁切位置"
          onPointerDown={(event) => start(event, "image")}
          onPointerMove={move}
          onPointerUp={end}
          onLostPointerCapture={end}
          onKeyDown={(event) => {
            const direction = {
              ArrowLeft: [-1, 0],
              ArrowRight: [1, 0],
              ArrowUp: [0, -1],
              ArrowDown: [0, 1],
            }[event.key];
            if (!direction) return;
            event.preventDefault();
            onChange(
              panGiftCropImage(
                draft,
                direction[0] * (event.shiftKey ? 10 : 1),
                direction[1] * (event.shiftKey ? 10 : 1),
              ),
            );
          }}
        >
          <span
            style={{
              position: "absolute",
              left: `${((image.left - frame.left) / frame.width) * 100}%`,
              top: `${((image.top - frame.top) / frame.height) * 100}%`,
              width: `${(image.width / frame.width) * 100}%`,
              height: `${(image.height / frame.height) * 100}%`,
            }}
          >
            <Image
              src={src}
              alt="裁切保留區域"
              fill
              unoptimized
              draggable={false}
            />
          </span>
        </div>
        <div className="gift-crop-thirds" aria-hidden="true" />
        {edges.map((edge) => (
          <button
            key={edge}
            type="button"
            className={`gift-crop-frame-handle crop-${edge}`}
            aria-label={`裁切框${edgeLabels[edge]}調整`}
            onPointerDown={(event) => start(event, "frame", edge)}
            onPointerMove={move}
            onPointerUp={end}
            onLostPointerCapture={end}
            onKeyDown={(event) => {
              const direction = {
                ArrowLeft: [-1, 0],
                ArrowRight: [1, 0],
                ArrowUp: [0, -1],
                ArrowDown: [0, 1],
              }[event.key];
              if (!direction) return;
              event.preventDefault();
              const step = event.shiftKey ? 10 : 1;
              onChange(
                resizeGiftCropFrame(
                  draft,
                  edge,
                  direction[0] * step,
                  direction[1] * step,
                  canvasHeight,
                ),
              );
            }}
          />
        ))}
      </div>
    </div>
  );
}
