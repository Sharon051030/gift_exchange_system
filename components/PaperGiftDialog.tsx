"use client";

import Image from "next/image";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from "react";
import {
  PAPER_TEAR,
  paperCoverage,
  paperEdges,
  paperTriangles,
  tearPaper,
  type PaperPoint,
} from "@/lib/paper-tear";
import type { PaperFrame, Scrap } from "./paper-renderer";
import { CloseIcon } from "./Icons";

type Selection = {
  origin: DOMRect;
  cover: string;
  photo: string | null;
  opened: boolean;
};

const allCells = paperTriangles.map((_, id) => id);
const keyboardSteps = Array.from({ length: 25 }, (_, index) => ({
  x: (index % 5) * 0.2 + 0.1,
  y: Math.floor(index / 5) * 0.2 + 0.1,
}));

type Renderer = {
  render(frame: PaperFrame): void;
  dispose(releaseContext?: boolean): void;
};

export function PaperGiftDialog({
  selection,
  ready,
  pending,
  complete,
  failure,
  webgl,
  reducedMotion,
  onClose,
  onRetry,
  onComplete,
  onTear,
}: {
  selection: Selection;
  ready: boolean;
  pending: boolean;
  complete: boolean;
  failure: string;
  webgl: boolean;
  reducedMotion: boolean;
  onClose(): void;
  onRetry(): void;
  onComplete(cells: number[]): void;
  onTear(): void;
}) {
  const surface = useRef<HTMLDivElement>(null);
  const gift = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const threeCanvas = useRef<HTMLCanvasElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<Renderer | null>(null);
  const [rendererReady, setRendererReady] = useState(false);
  const [preparedPhoto, setPreparedPhoto] = useState<string | null>(null);
  const [entered, setEntered] = useState(false);
  const [closing, setClosing] = useState(false);
  const [coverage, setCoverage] = useState({
    overall: 0,
    center: 0,
    complete: false,
  });
  const removed = useRef(new Set<number>());
  const edges = useRef(paperEdges(allCells));
  const scraps = useRef<Scrap[]>([]);
  const pointer = useRef<{
    id: number;
    start: PaperPoint;
    current: PaperPoint;
    last: PaperPoint;
    scrap?: Scrap;
  } | null>(null);
  const frozenAt = useRef<number | null>(null);
  const raf = useRef(0);
  const keyboardIndex = useRef(0);
  const closingNow = useRef(false);
  const enterAnimation = useRef<Animation | null>(null);

  function originTransform() {
    const element = gift.current!;
    const rect = element.getBoundingClientRect();
    const origin = selection.origin;
    const x = origin.left + origin.width / 2 - rect.left - rect.width / 2;
    const y = origin.top + origin.height / 2 - rect.top - rect.height / 2;
    return `translate(${x}px, ${y}px) scale(${origin.width / rect.width}, ${origin.height / rect.height})`;
  }

  useLayoutEffect(() => {
    const element = gift.current;
    if (!element) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const motion = reducedMotion
      ? null
      : element.animate(
          [{ transform: originTransform() }, { transform: "none" }],
          {
            duration: PAPER_TEAR.enterMs,
            easing: "cubic-bezier(0.73, 0, 0.22, 1)",
          },
        );
    enterAnimation.current = motion;
    let live = true;
    const signal = motion ? motion.finished : Promise.resolve();
    void signal
      .then(() => {
        if (live) {
          setEntered(true);
          close.current?.focus({ preventScroll: true });
        }
      })
      .catch(() => {});
    return () => {
      live = false;
      motion?.cancel();
      document.body.style.overflow = previous;
      enterAnimation.current = null;
    };
    // The FLIP starts from the cell measured at the initial click.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (selection.opened) return;
    const element = surface.current;
    const webglLayer = threeCanvas.current;
    const canvasLayer = canvas.current;
    if (!element || !webglLayer || !canvasLayer) return;
    let live = true;
    let observer: ResizeObserver | undefined;
    let onContextLost: ((event: Event) => void) | undefined;
    let contextLost = false;
    let renderedWidth = 0;
    let renderedHeight = 0;
    const image = new window.Image();
    function load() {
      if (!live || !image.naturalWidth) return;
      void import("./paper-renderer")
        .then(({ createCanvasPaper, createThreePaper }) => {
          if (!live) return;
          function resize() {
            if (!live) return;
            const width = element!.clientWidth;
            const height = element!.clientHeight;
            if (!width || !height) return;
            if (
              width === renderedWidth &&
              height === renderedHeight &&
              renderer.current
            )
              return;
            renderedWidth = width;
            renderedHeight = height;
            renderer.current?.dispose();
            let next: Renderer | null = null;
            if (webgl && !contextLost) {
              try {
                next = createThreePaper(webglLayer!, image, width, height);
              } catch {
                contextLost = true;
              }
            }
            webglLayer!.hidden = !next;
            canvasLayer!.hidden = !!next;
            renderer.current =
              next ?? createCanvasPaper(canvasLayer!, image, width, height);
            render(performance.now());
            setRendererReady(Boolean(renderer.current));
          }
          resize();
          observer = new ResizeObserver(resize);
          observer.observe(element!);
          onContextLost = (event) => {
            event.preventDefault();
            contextLost = true;
            renderedWidth = 0;
            resize();
          };
          webglLayer!.addEventListener("webglcontextlost", onContextLost);
        })
        .catch(() => {});
    }
    image.onload = load;
    image.src = selection.cover;
    return () => {
      live = false;
      observer?.disconnect();
      if (onContextLost)
        webglLayer.removeEventListener("webglcontextlost", onContextLost);
      window.cancelAnimationFrame(raf.current);
      raf.current = 0;
      renderer.current?.dispose(true);
      renderer.current = null;
    };
    // Frame rendering reads live model refs and does not reinitialize the scene on gestures.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection.cover, selection.opened, webgl]);

  function render(time: number) {
    renderer.current?.render({
      removed: removed.current,
      edges: edges.current,
      scraps: scraps.current,
      grab: pointer.current,
      time: frozenAt.current ?? time,
      reducedMotion,
    });
  }

  function animate() {
    if (raf.current) return;
    const tick = (time: number) => {
      raf.current = 0;
      render(time);
      if (
        frozenAt.current === null &&
        !reducedMotion &&
        scraps.current.some((scrap) => time - scrap.born < 660)
      ) {
        raf.current = window.requestAnimationFrame(tick);
      }
    };
    raf.current = window.requestAnimationFrame(tick);
  }

  function release(point: PaperPoint, direction: PaperPoint, radius: number) {
    if (frozenAt.current !== null) return;
    const newCells = tearPaper(removed.current, point, direction, radius);
    if (!newCells.length) return;
    const now = performance.now();
    const drag = pointer.current;
    const currentScrap = drag?.scrap;
    if (
      currentScrap &&
      now - currentScrap.born < 155 &&
      Math.hypot(
        point.x - currentScrap.origin.x,
        point.y - currentScrap.origin.y,
      ) < 0.24
    ) {
      currentScrap.cells.push(...newCells);
      currentScrap.edges = paperEdges(currentScrap.cells);
    } else {
      const scrap = {
        cells: newCells,
        origin: point,
        direction,
        born: now,
        edges: paperEdges(newCells),
      };
      scraps.current.push(scrap);
      if (drag) drag.scrap = scrap;
    }
    edges.current = paperEdges(
      allCells.filter((id) => !removed.current.has(id)),
    );
    const progress = paperCoverage(removed.current);
    setCoverage(progress);
    if (progress.complete) {
      frozenAt.current = now;
      if (
        pointer.current &&
        surface.current?.hasPointerCapture(pointer.current.id)
      ) {
        surface.current.releasePointerCapture(pointer.current.id);
      }
      // Keep the exact last geometry, including the fold under the pointer.
      render(now);
      onComplete([...removed.current]);
    }
    onTear();
  }

  const photoReady = !selection.photo || preparedPhoto === selection.photo;
  const canTear =
    ready &&
    rendererReady &&
    photoReady &&
    entered &&
    !selection.opened &&
    !coverage.complete &&
    !closing;
  const displayProgress = Math.min(100, Math.floor(coverage.overall * 100));

  function coordinates(event: PointerEvent) {
    const rect = surface.current!.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
    };
  }

  function grab(event: PointerEvent<HTMLDivElement>) {
    if (!canTear || event.button !== 0 || pointer.current) return;
    const p = coordinates(event);
    pointer.current = { id: event.pointerId, start: p, current: p, last: p };
    event.currentTarget.setPointerCapture(event.pointerId);
    animate();
  }

  function pull(event: PointerEvent<HTMLDivElement>) {
    const drag = pointer.current;
    if (!drag || drag.id !== event.pointerId || frozenAt.current !== null)
      return;
    const p = coordinates(event);
    drag.current = p;
    const distance = Math.hypot(p.x - drag.start.x, p.y - drag.start.y);
    if (distance >= PAPER_TEAR.pull) {
      const dx = p.x - drag.last.x;
      const dy = p.y - drag.last.y;
      const moved = Math.hypot(dx, dy);
      if (moved >= PAPER_TEAR.pull) {
        const direction = { x: dx / moved, y: dy / moved };
        const pieces = Math.ceil(moved / PAPER_TEAR.spacing);
        for (
          let step = 0;
          step <= pieces && frozenAt.current === null;
          step++
        ) {
          const t = step / pieces;
          release(
            { x: drag.last.x + dx * t, y: drag.last.y + dy * t },
            direction,
            0.098 + Math.min(0.043, distance * 0.07),
          );
        }
        drag.last = p;
      }
    }
    animate();
  }

  function stop(event: PointerEvent<HTMLDivElement>) {
    if (pointer.current?.id !== event.pointerId || frozenAt.current !== null)
      return;
    pointer.current = null;
    animate();
  }

  function tearWithKeyboard() {
    if (!canTear) return;
    while (
      keyboardIndex.current < keyboardSteps.length &&
      frozenAt.current === null
    ) {
      const position = keyboardSteps[keyboardIndex.current++];
      const previous = removed.current.size;
      release(position, { x: position.x < 0.5 ? -0.88 : 0.88, y: 0.44 }, 0.175);
      if (removed.current.size > previous) break;
    }
    animate();
  }

  function dismiss() {
    if (pending || closingNow.current) return;
    closingNow.current = true;
    setClosing(true);
    if (frozenAt.current === null) {
      removed.current.clear();
      scraps.current = [];
      edges.current = paperEdges(allCells);
      pointer.current = null;
      render(performance.now());
    }
    enterAnimation.current?.cancel();
    const element = gift.current;
    if (!element || reducedMotion) {
      onClose();
      return;
    }
    const animation = element.animate(
      [{ transform: "none" }, { transform: originTransform() }],
      {
        duration: PAPER_TEAR.returnMs,
        easing: "cubic-bezier(0.6, 0.02, 0.28, 1)",
        fill: "forwards",
      },
    );
    void animation.finished.then(onClose).catch(() => {});
  }

  return (
    <div
      className={`paper-dialog${closing ? " is-closing" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label={selection.opened ? "已揭曉的照片" : "拆開禮物包裝"}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          dismiss();
        }
        if (event.key !== "Tab") return;
        const controls = Array.from(
          event.currentTarget.querySelectorAll<HTMLButtonElement>(
            "button:not([disabled]):not([tabindex='-1'])",
          ),
        );
        if (!controls.length) {
          event.preventDefault();
          return;
        }
        if (event.shiftKey && document.activeElement === controls[0]) {
          event.preventDefault();
          controls.at(-1)?.focus();
        } else if (
          !event.shiftKey &&
          document.activeElement === controls.at(-1)
        ) {
          event.preventDefault();
          controls[0]?.focus();
        }
      }}
    >
      <button
        type="button"
        tabIndex={-1}
        aria-label="點擊陰影返回禮物牆"
        className="paper-backdrop"
        onClick={dismiss}
        disabled={pending}
      />
      <button
        type="button"
        ref={close}
        className="paper-close"
        disabled={pending}
        onClick={dismiss}
        aria-label="返回禮物牆"
      >
        <CloseIcon />
      </button>
      <div
        className="paper-gift"
        ref={gift}
        style={
          {
            "--paper-ratio": Math.max(
              0.46,
              Math.min(2.7, selection.origin.width / selection.origin.height),
            ),
          } as CSSProperties
        }
      >
        <div className="paper-content">
          {selection.photo ? (
            <Image
              alt=""
              src={selection.photo}
              fill
              unoptimized
              sizes="(max-width:600px) 76vw, 520px"
              loading="eager"
              onLoad={() => setPreparedPhoto(selection.photo)}
              onError={() => setPreparedPhoto(selection.photo)}
            />
          ) : null}
        </div>
        {!selection.opened ? (
          <>
            {!rendererReady ? (
              <Image
                className="paper-cover-still"
                src={selection.cover}
                alt=""
                fill
                loading="eager"
                sizes="(max-width:600px) 76vw, 520px"
              />
            ) : null}
            <canvas
              hidden
              className="paper-render"
              ref={threeCanvas}
              aria-hidden="true"
            />
            <canvas
              hidden
              className="paper-render"
              ref={canvas}
              aria-hidden="true"
            />
            <div
              ref={surface}
              className={`paper-pointer${canTear ? " can-tear" : ""}`}
              aria-hidden="true"
              onPointerDown={grab}
              onPointerMove={pull}
              onPointerUp={stop}
              onPointerCancel={stop}
              onLostPointerCapture={stop}
            />
          </>
        ) : null}
      </div>
      {!selection.opened ? (
        <div className="paper-instructions">
          {failure ? (
            <p role="alert">{failure}</p>
          ) : (
            <p role="status">
              {complete
                ? "拆封完成，點擊陰影返回"
                : pending && coverage.complete
                  ? "正在確認抽獎結果…"
                  : !ready || !rendererReady || !photoReady
                    ? "準備禮物中…"
                    : coverage.complete
                      ? "等待確認拆封"
                      : "按住包裝紙拖曳拆封"}
            </p>
          )}
          {failure ? (
            <button type="button" onClick={onRetry}>
              重試
            </button>
          ) : !coverage.complete ? (
            <div className="paper-progress-row">
              <progress
                max={100}
                value={displayProgress}
                aria-label="包裝紙揭露比例"
              />
              <span aria-hidden="true">{displayProgress}%</span>
              <button
                type="button"
                disabled={!canTear}
                onClick={tearWithKeyboard}
              >
                逐步撕開
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
