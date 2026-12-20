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
  confirmationProgress,
  paperCoverage,
  paperEdges,
  paperTriangles,
  tearPaper,
  type PaperPoint,
} from "@/lib/paper-tear";
import type { PaperField, PaperFrame, Scrap } from "./paper-renderer";

type Selection = {
  origin: DOMRect;
  ratio: number;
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
  pick(point: PaperPoint, frame: PaperFrame): Scrap | null;
  dispose(releaseContext?: boolean): void;
};
type Motion = Pick<
  typeof import("./paper-renderer"),
  "parkScrap" | "scrapPose"
>;
type GestureBase = {
  id: number;
  rect: DOMRect;
  current: PaperPoint;
  ended: boolean;
};
type TearGesture = GestureBase & {
  kind: "tear";
  start: PaperPoint;
  last: PaperPoint;
  samples: PaperPoint[];
  scrap?: Scrap;
};
type ScrapGesture = GestureBase & {
  kind: "scrap";
  scrap: Scrap;
  offset: PaperPoint;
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
  onBeginTear,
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
  onBeginTear(): void;
  onTear(removedCells: number): void;
}) {
  const surface = useRef<HTMLDivElement>(null);
  const gift = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const meterAction = useRef<HTMLButtonElement>(null);
  const backdrop = useRef<HTMLButtonElement>(null);
  const threeCanvas = useRef<HTMLCanvasElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<Renderer | null>(null);
  const [rendererReady, setRendererReady] = useState(false);
  const [preparedPhoto, setPreparedPhoto] = useState<string | null>(null);
  const [photoRatio, setPhotoRatio] = useState<number | null>(null);
  const [entered, setEntered] = useState(false);
  const [closing, setClosing] = useState(false);
  const [coverage, setCoverage] = useState({
    overall: 0,
    center: 0,
    complete: false,
  });
  const removed = useRef(new Set<number>());
  const intact = useRef(allCells);
  const [initialEdges] = useState(() => paperEdges(allCells));
  const edges = useRef(initialEdges);
  const scraps = useRef<Scrap[]>([]);
  const totals = useRef({ overall: 0, center: 0, complete: false });
  const dirtyScraps = useRef(new Set<Scrap>());
  const gesture = useRef<TearGesture | ScrapGesture | null>(null);
  const paperField = useRef<PaperField>({
    left: -0.3,
    right: 1.3,
    top: -0.3,
    bottom: 1.3,
  });
  const motion = useRef<Motion | null>(null);
  const suppressClick = useRef(false);
  const confirmationSent = useRef(false);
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
    const scale = Math.min(
      origin.width / rect.width,
      origin.height / rect.height,
    );
    return `translate(${x}px, ${y}px) scale(${scale})`;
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
          (meterAction.current ?? dialog.current)?.focus({
            preventScroll: true,
          });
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
    let stopResize: (() => void) | undefined;
    let onContextLost: ((event: Event) => void) | undefined;
    let contextLost = false;
    let renderedWidth = 0;
    let renderedHeight = 0;
    const image = new window.Image();
    function load() {
      if (!live || !image.naturalWidth) return;
      void import("./paper-renderer")
        .then(
          ({ createCanvasPaper, createThreePaper, parkScrap, scrapPose }) => {
            if (!live) return;
            motion.current = { parkScrap, scrapPose };
            function resize() {
              if (!live) return;
              const width = element!.clientWidth;
              const height = element!.clientHeight;
              if (!width || !height) return;
              const across = Math.min(
                0.3,
                ((window.innerWidth - width) / 2 - 12) / width,
              );
              const vertical = Math.min(
                0.3,
                ((window.innerHeight - height) / 2 - 12) / height,
              );
              paperField.current = {
                left: -across,
                right: 1 + across,
                top: -vertical,
                bottom: 1 + vertical,
              };
              if (
                width === renderedWidth &&
                height === renderedHeight &&
                renderer.current
              ) {
                render(performance.now());
                return;
              }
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
            window.addEventListener("resize", resize);
            stopResize = () => window.removeEventListener("resize", resize);
            onContextLost = (event) => {
              event.preventDefault();
              contextLost = true;
              renderedWidth = 0;
              resize();
            };
            webglLayer!.addEventListener("webglcontextlost", onContextLost);
          },
        )
        .catch(() => {});
    }
    image.onload = load;
    image.src = selection.cover;
    return () => {
      live = false;
      observer?.disconnect();
      stopResize?.();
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

  function getFrame(time: number): PaperFrame {
    const drag = gesture.current;
    return {
      intact: intact.current,
      edges: edges.current,
      scraps: scraps.current,
      grab: drag?.kind === "tear" ? drag : null,
      time,
      field: paperField.current,
      reducedMotion,
    };
  }

  function render(time: number) {
    renderer.current?.render(getFrame(time));
  }

  function syncPaper() {
    if (!dirtyScraps.current.size) return 0;
    const previousCount = intact.current.length;
    for (const scrap of dirtyScraps.current)
      scrap.edges = paperEdges(scrap.cells);
    dirtyScraps.current.clear();
    intact.current = allCells.filter((id) => !removed.current.has(id));
    edges.current = paperEdges(intact.current);
    setCoverage({ ...totals.current });
    return previousCount - intact.current.length;
  }

  function animate() {
    if (raf.current) return;
    const tick = (time: number) => {
      raf.current = 0;
      const drag = gesture.current;
      if (drag?.kind === "tear") {
        for (const sample of drag.samples.splice(0)) {
          tearToward(drag, sample, time);
        }
      } else if (drag?.kind === "scrap" && drag.scrap.moved) {
        const carried = {
          x: drag.current.x - drag.offset.x,
          y: drag.current.y - drag.offset.y,
        };
        const field = paperField.current;
        drag.scrap.moved.position = drag.ended
          ? motion.current!.parkScrap(carried, field)
          : {
              x: Math.max(field.left, Math.min(field.right, carried.x)),
              y: Math.max(field.top, Math.min(field.bottom, carried.y)),
            };
        drag.scrap.moved.held = !drag.ended;
      }
      if (drag?.ended) gesture.current = null;
      const newCells = syncPaper();
      render(time);
      if (newCells > 0) {
        onTear(newCells);
        if (totals.current.complete && !confirmationSent.current) {
          confirmationSent.current = true;
          onComplete([...removed.current]);
        }
      }
      if (
        !reducedMotion &&
        scraps.current.some(
          (scrap) => !scrap.moved && time - scrap.born < PAPER_TEAR.scatterMs,
        )
      ) {
        raf.current = window.requestAnimationFrame(tick);
      }
    };
    raf.current = window.requestAnimationFrame(tick);
  }

  function release(
    point: PaperPoint,
    direction: PaperPoint,
    radius: number,
    now: number,
    drag?: TearGesture,
  ) {
    const newCells = tearPaper(removed.current, point, direction, radius);
    if (!newCells.length) return;
    let scrap = drag?.scrap;
    if (
      scrap &&
      !scrap.moved &&
      now - scrap.born < 155 &&
      Math.hypot(point.x - scrap.origin.x, point.y - scrap.origin.y) < 0.24
    ) {
      scrap.cells.push(...newCells);
    } else {
      scrap = {
        cells: newCells,
        origin: point,
        direction,
        born: now,
        edges: [],
      };
      scraps.current.push(scrap);
      if (drag) drag.scrap = scrap;
    }
    dirtyScraps.current.add(scrap);
    const added = paperCoverage(newCells);
    const progress = totals.current;
    progress.overall += added.overall;
    progress.center += added.center;
    progress.complete = confirmationProgress(progress) === 1;
  }

  function tearToward(drag: TearGesture, point: PaperPoint, time: number) {
    const next = {
      x: Math.max(0, Math.min(1, point.x)),
      y: Math.max(0, Math.min(1, point.y)),
    };
    drag.current = next;
    const distance = Math.hypot(next.x - drag.start.x, next.y - drag.start.y);
    const dx = next.x - drag.last.x;
    const dy = next.y - drag.last.y;
    const moved = Math.hypot(dx, dy);
    if (distance < PAPER_TEAR.pull || moved < PAPER_TEAR.pull) return;
    const direction = { x: dx / moved, y: dy / moved };
    const pieces = Math.ceil(moved / PAPER_TEAR.spacing);
    for (let step = drag.scrap ? 1 : 0; step <= pieces; step++) {
      const t = step / pieces;
      release(
        { x: drag.last.x + dx * t, y: drag.last.y + dy * t },
        direction,
        0.098 + Math.min(0.043, distance * 0.07),
        time,
        drag,
      );
    }
    drag.last = next;
  }

  const photoReady = !selection.photo || preparedPhoto === selection.photo;
  const canTear =
    ready &&
    rendererReady &&
    photoReady &&
    entered &&
    !selection.opened &&
    coverage.overall < 1 - 1e-8 &&
    !closing;
  const displayProgress = Math.floor(confirmationProgress(coverage) * 100);

  function coordinates(
    event: { clientX: number; clientY: number },
    rect: DOMRect,
  ): PaperPoint {
    return {
      x: (event.clientX - rect.left) / rect.width,
      y: (event.clientY - rect.top) / rect.height,
    };
  }

  function grab(event: PointerEvent<HTMLDivElement>) {
    if (gesture.current || event.button !== 0 || !event.isPrimary) return;
    suppressClick.current = false;
    if (
      !rendererReady ||
      !entered ||
      !surface.current ||
      closing ||
      !(event.target === surface.current || event.target === backdrop.current)
    )
      return;
    const rect = surface.current.getBoundingClientRect();
    const p = coordinates(event, rect);
    const frame = getFrame(performance.now());
    const piece = renderer.current?.pick(p, frame);
    const base = { id: event.pointerId, rect, current: p, ended: false };
    if (piece && motion.current) {
      const pose = motion.current.scrapPose(piece, frame);
      piece.moved = {
        position: { x: pose.x, y: pose.y },
        age: pose.age,
        held: true,
      };
      gesture.current = {
        ...base,
        kind: "scrap",
        scrap: piece,
        offset: { x: p.x - pose.x, y: p.y - pose.y },
      };
    } else if (canTear && event.target === surface.current) {
      onBeginTear();
      gesture.current = {
        ...base,
        kind: "tear",
        start: p,
        last: p,
        samples: [],
      };
    } else return;
    suppressClick.current = true;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.dataset.dragging = "true";
    animate();
  }

  function pull(event: PointerEvent<HTMLDivElement>) {
    const drag = gesture.current;
    if (!drag) {
      if (
        event.pointerType === "mouse" &&
        backdrop.current &&
        scraps.current.length &&
        surface.current &&
        (event.target === backdrop.current || event.target === surface.current)
      ) {
        const point = coordinates(
          event,
          surface.current.getBoundingClientRect(),
        );
        const layer =
          event.target === backdrop.current
            ? backdrop.current
            : surface.current;
        layer.style.cursor = renderer.current?.pick(
          point,
          getFrame(performance.now()),
        )
          ? "grab"
          : "";
      }
      return;
    }
    if (drag.id !== event.pointerId || drag.ended) return;
    if (drag.kind === "tear") {
      const samples = event.nativeEvent.getCoalescedEvents?.() ?? [];
      for (const sample of samples.length ? samples : [event])
        drag.samples.push(coordinates(sample, drag.rect));
    } else drag.current = coordinates(event, drag.rect);
    animate();
  }

  function stop(event: PointerEvent<HTMLDivElement>) {
    const drag = gesture.current;
    delete event.currentTarget.dataset.dragging;
    if (!drag || drag.id !== event.pointerId || drag.ended) return;
    if (event.type === "pointerup") {
      const lastPoint = coordinates(event, drag.rect);
      if (drag.kind === "tear") drag.samples.push(lastPoint);
      else drag.current = lastPoint;
    }
    drag.ended = true;
    animate();
  }

  function tearWithKeyboard() {
    if (!canTear) return;
    onBeginTear();
    const now = performance.now();
    while (keyboardIndex.current < keyboardSteps.length) {
      const position = keyboardSteps[keyboardIndex.current++];
      const previous = removed.current.size;
      release(
        position,
        { x: position.x < 0.5 ? -0.88 : 0.88, y: 0.44 },
        0.175,
        now,
      );
      if (removed.current.size > previous) break;
    }
    animate();
  }

  function dismiss() {
    if (
      pending ||
      (confirmationSent.current && !complete && !failure) ||
      closingNow.current
    )
      return;
    closingNow.current = true;
    setClosing(true);
    window.cancelAnimationFrame(raf.current);
    raf.current = 0;
    dirtyScraps.current.clear();
    if (!complete) {
      removed.current.clear();
      scraps.current = [];
      edges.current = paperEdges(allCells);
      intact.current = allCells;
      gesture.current = null;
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
      ref={dialog}
      tabIndex={-1}
      className={`paper-dialog${closing ? " is-closing" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label={selection.opened ? "已揭曉的照片" : "拆開禮物包裝"}
      onPointerDown={grab}
      onPointerMove={pull}
      onPointerUp={stop}
      onPointerCancel={stop}
      onLostPointerCapture={stop}
      onClickCapture={(event) => {
        if (!suppressClick.current || !event.detail) return;
        suppressClick.current = false;
        event.stopPropagation();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          dismiss();
        }
        if (event.key !== "Tab") return;
        event.preventDefault();
        (meterAction.current ?? event.currentTarget).focus();
      }}
    >
      <button
        type="button"
        ref={backdrop}
        tabIndex={-1}
        aria-label="點擊陰影返回禮物牆"
        className="paper-backdrop"
        onClick={dismiss}
        aria-disabled={pending}
      />
      <div
        className="paper-gift"
        ref={gift}
        style={
          {
            "--paper-ratio": photoRatio ?? selection.ratio,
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
              sizes="(max-width:600px) 86vw, 700px"
              loading="eager"
              onLoad={(event) => {
                setPreparedPhoto(selection.photo);
                const image = event.currentTarget;
                if (image.naturalWidth && image.naturalHeight) {
                  setPhotoRatio(image.naturalWidth / image.naturalHeight);
                }
              }}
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
                unoptimized
                loading="eager"
                sizes="(max-width:600px) 86vw, 700px"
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
            />
          </>
        ) : null}
      </div>
      {!selection.opened ? (
        <div className="paper-meter" data-error={failure ? true : undefined}>
          <progress
            max={100}
            value={displayProgress}
            aria-label="抽獎確認進度"
          />
          <button
            ref={meterAction}
            type="button"
            className="paper-meter-action"
            aria-label={failure ? "重試抽獎" : "逐步撕開包裝"}
            aria-describedby="paper-meter-status"
            aria-disabled={failure ? pending : !canTear}
            onClick={() =>
              failure && !pending ? onRetry() : tearWithKeyboard()
            }
          />
          <p
            id="paper-meter-status"
            className="sr-only"
            role={failure ? "alert" : "status"}
          >
            {failure
              ? failure
              : complete
                ? "抽獎已確認，可繼續撕開包裝。按 Escape 或點背景返回。"
                : pending && coverage.complete
                  ? "正在確認抽獎結果。"
                  : !ready || !rendererReady || !photoReady
                    ? "準備禮物中。"
                    : "拖曳或按進度條逐步撕開，按 Escape 或點背景返回。"}
          </p>
        </div>
      ) : null}
    </div>
  );
}
