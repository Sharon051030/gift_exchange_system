"use client";
import { activityFetch } from "@/lib/activity-client";

import Image from "next/image";
import Link from "next/link";
import dynamic from "next/dynamic";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import type {
  DrawReservation,
  PublicDrawState,
  PublicGift,
} from "@/lib/draw-public";
import type { GiftPool } from "@/lib/draw-engine";
import { buildGiftCollage } from "@/lib/draw-mosaic";
import {
  COVER_DIMENSIONS,
  automaticCover,
  cropGeometry,
  cropImageStyle,
  giftCover,
  type GiftCrop,
  scaleGiftLayout,
} from "@/lib/gift-layout";
import { PaperGiftDialog } from "./PaperGiftDialog";
import { StarterCapsuleDialog } from "./StarterCapsuleDialog";
import { GiftIcon } from "./Icons";
import { usePaperSound } from "./usePaperSound";
import { useVisualPreferences } from "./three/visual-preferences";

const StageAtmosphere = dynamic(
  () =>
    import("./three/ChristmasThreeScene").then(
      (module) => module.StageAtmosphere,
    ),
  { ssr: false },
);
const ChristmasBalloonTitle = dynamic(
  () =>
    import("./three/ChristmasBalloonTitle").then(
      (module) => module.ChristmasBalloonTitle,
    ),
  {
    ssr: false,
    loading: () => (
      <span className="completion-foil-fallback">Marry Christmas!</span>
    ),
  },
);
const CompletionRibbonRain = dynamic(
  () =>
    import("./three/CompletionRibbonRain").then(
      (module) => module.CompletionRibbonRain,
    ),
  { ssr: false },
);
type LoadStatus = "loading" | "ready" | "error";
type StarterFlow =
  | { phase: "rolling" }
  | { phase: "revealed"; name: string; state: PublicDrawState }
  | { phase: "error"; message: string; reload?: boolean };

function croppedCoverSource(
  image: HTMLImageElement,
  width: number,
  height: number,
  crop: GiftCrop,
) {
  const geometry = cropGeometry(
    width,
    height,
    image.naturalWidth / image.naturalHeight,
    crop,
  );
  const scale = image.naturalWidth / geometry.width;
  const source = {
    x: -geometry.left * scale,
    y: -geometry.top * scale,
    width: width * scale,
    height: height * scale,
  };
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(source.width));
  canvas.height = Math.max(1, Math.round(source.height));
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.drawImage(
    image,
    source.x,
    source.y,
    source.width,
    source.height,
    0,
    0,
    canvas.width,
    canvas.height,
  );
  return canvas.toDataURL("image/webp", 0.95);
}

function loadPhotoRatio(url: string): Promise<number | null> {
  return new Promise((resolve) => {
    const image = new window.Image();
    const timer = window.setTimeout(() => finish(null), 3000);
    function finish(ratio: number | null) {
      window.clearTimeout(timer);
      image.onload = null;
      image.onerror = null;
      resolve(ratio);
    }
    image.onload = () => finish(image.naturalWidth / image.naturalHeight);
    image.onerror = () => finish(null);
    image.src = url;
  });
}

export function DrawExperience({ initialPool }: { initialPool: GiftPool }) {
  const [pool, setPool] = useState<GiftPool>(initialPool);
  const [eventState, setEventState] = useState<PublicDrawState | null>(null);
  const [loadStatus, setLoadStatus] = useState<LoadStatus>("loading");
  const [errorMessage, setErrorMessage] = useState("");
  const [selection, setSelection] = useState<{
    slot: number;
    origin: DOMRect;
    ratio: number;
    cover: string;
    recipientName: string | null;
    opened?: PublicGift;
  } | null>(null);
  const [reservation, setReservation] = useState<DrawReservation | null>(null);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState("");
  const [complete, setComplete] = useState(false);
  const [starterFlow, setStarterFlow] = useState<StarterFlow | null>(null);
  const recipientRef = useRef<HTMLDivElement>(null);
  const wallRef = useRef<HTMLDivElement>(null);
  const [wallSize, setWallSize] = useState({ width: 0, height: 0 });
  const [coverRatios, setCoverRatios] = useState(() =>
    COVER_DIMENSIONS.map(([width, height]) => width / height),
  );
  const requesting = useRef(false);
  const selectionRef = useRef(false);
  const pendingLoadRef = useRef<AbortController | null>(null);
  const finishedCells = useRef<number[] | null>(null);
  const refreshOnClose = useRef(false);
  const lastTriggerRef = useRef<HTMLButtonElement | null>(null);
  const paperSound = usePaperSound();
  const { quality, reducedMotion, webglAvailable } = useVisualPreferences();

  useEffect(() => {
    const wall = wallRef.current;
    if (loadStatus !== "ready" || !wall) return;
    function measure() {
      const width = wall!.clientWidth;
      const height = Math.max(
        0,
        window.innerHeight -
          wall!.getBoundingClientRect().top -
          window.scrollY -
          64,
      );
      setWallSize((previous) =>
        previous.width === width && previous.height === height
          ? previous
          : { width, height },
      );
    }
    const observer = new ResizeObserver(measure);
    observer.observe(wall);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [loadStatus, pool, eventState?.eventComplete]);

  const total = eventState?.total ?? 0;
  const materials = eventState?.materials;
  const manualLayout =
    eventState?.manualLayout?.boxes.length === total
      ? eventState.manualLayout
      : null;
  const collage = useMemo(
    () =>
      manualLayout?.boxes.length === total && wallSize.width > 0
        ? scaleGiftLayout(manualLayout, wallSize.width)
        : buildGiftCollage(
            Array.from({ length: total }, (_, index) => {
              const material = automaticCover(index, materials);
              return {
                ratio: coverRatios[material.cover - 1] ?? material.ratio,
                flexible: material.flexible,
              };
            }),
            wallSize.width,
            wallSize.height,
          ),
    [total, coverRatios, wallSize, manualLayout, materials],
  );

  const loadState = useCallback(async (selectedPool: GiftPool) => {
    pendingLoadRef.current?.abort();
    const controller = new AbortController();
    pendingLoadRef.current = controller;
    setLoadStatus("loading");
    setErrorMessage("");
    try {
      const response = await activityFetch(
        `/api/event/state?pool=${selectedPool}`,
        {
          cache: "no-store",
          signal: controller.signal,
        },
      );
      if (!response.ok) throw new Error("活動狀態暫時無法載入。請再試一次。");
      const state = (await response.json()) as PublicDrawState;
      if (controller.signal.aborted) return;
      setEventState(state);
      setLoadStatus("ready");
    } catch (error) {
      if (controller.signal.aborted) return;
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "活動狀態暫時無法載入。請再試一次。",
      );
      setLoadStatus("error");
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadState(initialPool), 0);
    return () => {
      window.clearTimeout(timer);
      pendingLoadRef.current?.abort();
    };
  }, [initialPool, loadState]);

  useEffect(() => {
    if (loadStatus !== "ready" || selection || starterFlow) return;
    const controller = new AbortController();
    let checking = false;
    async function check() {
      if (checking || selectionRef.current || requesting.current) return;
      checking = true;
      try {
        const response = await activityFetch(`/api/event/state?pool=${pool}`, {
          cache: "no-store",
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(8000),
          ]),
        });
        if (!response.ok) return;
        const state = (await response.json()) as PublicDrawState;
        if (
          !controller.signal.aborted &&
          !selectionRef.current &&
          !requesting.current
        ) {
          setEventState((previous) =>
            JSON.stringify(previous) === JSON.stringify(state)
              ? previous
              : state,
          );
        }
      } catch {
        // Keep the last confirmed state visible during a temporary connection loss.
      } finally {
        checking = false;
      }
    }
    // A confirmed redraw, roster change or pause in the host dashboard should
    // update an idle stage without requiring the host to refresh it manually.
    void check();
    const timer = window.setInterval(check, 2000);
    window.addEventListener("focus", check);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", check);
      controller.abort();
    };
  }, [loadStatus, pool, selection, starterFlow]);

  function choosePool(nextPool: GiftPool) {
    if (nextPool === pool || selectionRef.current || starterFlow) return;
    setPool(nextPool);
    window.history.replaceState(
      null,
      "",
      nextPool === "bad" ? "/draw?pool=bad" : "/draw",
    );
    void loadState(nextPool);
  }

  async function drawStarter() {
    if (
      !eventState ||
      eventState.starterDrawn ||
      eventState.paused ||
      requesting.current
    )
      return;
    paperSound.enable();
    requesting.current = true;
    setStarterFlow({ phase: "rolling" });
    setErrorMessage("");
    try {
      const [response] = await Promise.all([
        activityFetch("/api/event/starter", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: AbortSignal.timeout(14000),
          body: JSON.stringify({ pool, expectedVersion: eventState.version }),
        }),
        new Promise<void>((resolve) =>
          window.setTimeout(resolve, reducedMotion ? 0 : 900),
        ),
      ]);
      const payload = (await response.json()) as {
        startingName?: string;
        state?: PublicDrawState;
        message?: string;
      };
      if (
        !response.ok ||
        !payload.state?.starterDrawn ||
        !payload.startingName
      ) {
        setStarterFlow({
          phase: "error",
          message: payload.message ?? "暫時無法抽出起始人，請重試。",
          reload: response.status === 409,
        });
        return;
      }
      setStarterFlow({
        phase: "revealed",
        name: payload.startingName,
        state: payload.state,
      });
      paperSound.reveal();
    } catch {
      setStarterFlow({
        phase: "error",
        message: "暫時無法抽出起始人，請重試。",
      });
    } finally {
      requesting.current = false;
    }
  }

  function closeStarter() {
    if (!starterFlow || starterFlow.phase === "rolling") return;
    if (starterFlow.phase === "revealed") {
      setEventState(starterFlow.state);
      setStarterFlow(null);
      window.requestAnimationFrame(() =>
        recipientRef.current?.focus({ preventScroll: true }),
      );
    } else {
      setStarterFlow(null);
      void loadState(pool);
    }
  }

  async function sendDraw(payload: object) {
    const response = await activityFetch("/api/draws", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(14000),
      body: JSON.stringify({ pool, ...payload }),
    });
    const data = (await response.json()) as {
      message?: string;
      reservation?: DrawReservation;
      state?: PublicDrawState;
    };
    if (!response.ok) {
      refreshOnClose.current ||= response.status === 409;
      throw new Error(data.message ?? "抽獎暫時無法連線，請重試。");
    }
    return data;
  }

  async function reserve(slot: number) {
    if (requesting.current || !eventState) return;
    requesting.current = true;
    setPending(true);
    setFailure("");
    try {
      const payload = await sendDraw({
        stage: "reserve",
        slotNumber: slot,
        expectedVersion: eventState.version,
      });
      if (!payload.reservation) throw new Error("暫時無法準備禮物，請重試。");
      if (payload.reservation.photoUrl) {
        const ratio = await loadPhotoRatio(payload.reservation.photoUrl);
        if (ratio && Number.isFinite(ratio)) {
          setSelection((current) =>
            current?.slot === slot ? { ...current, ratio } : current,
          );
        }
      }
      setReservation(payload.reservation);
      setEventState((state) =>
        state ? { ...state, reservedSlot: slot } : state,
      );
    } catch (error) {
      refreshOnClose.current = true;
      setFailure(
        error instanceof Error && error.name !== "TimeoutError"
          ? error.message
          : "暫時無法準備禮物，請重試。",
      );
    } finally {
      requesting.current = false;
      setPending(false);
    }
  }

  async function confirm(cells: number[]) {
    if (requesting.current || !reservation) return;
    finishedCells.current = cells;
    requesting.current = true;
    setPending(true);
    setFailure("");
    try {
      const payload = await sendDraw({
        stage: "confirm",
        slotNumber: reservation.slotNumber,
        reservationId: reservation.id,
        cells,
      });
      if (!payload.state) throw new Error("目前無法確認結果，請重試。");
      setEventState(payload.state);
      setComplete(true);
      paperSound.reveal();
    } catch (error) {
      refreshOnClose.current = true;
      setFailure(
        error instanceof Error && error.name !== "TimeoutError"
          ? error.message
          : "目前無法確認結果，請重試。",
      );
    } finally {
      requesting.current = false;
      setPending(false);
    }
  }

  function handleSlot(
    slot: number,
    trigger: HTMLButtonElement,
    coverRatio: number,
  ) {
    if (
      !eventState ||
      selectionRef.current ||
      requesting.current ||
      starterFlow
    )
      return;
    const opened = eventState.opened.find((gift) => gift.slotNumber === slot);
    if (
      !opened &&
      (!eventState.starterDrawn ||
        eventState.paused ||
        eventState.complete ||
        (eventState.reservedSlot !== null && eventState.reservedSlot !== slot))
    )
      return;
    if (!opened) paperSound.enable();
    selectionRef.current = true;
    lastTriggerRef.current = trigger;
    refreshOnClose.current = false;
    setComplete(false);
    setReservation(null);
    finishedCells.current = null;
    setFailure("");
    const origin = trigger.getBoundingClientRect();
    const image = trigger.querySelector<HTMLImageElement>(
      opened ? ".slot-avatar img" : ".mosaic-cover img",
    );
    const layoutBox = manualLayout?.boxes[slot - 1];
    const material = layoutBox
      ? giftCover(slot - 1, layoutBox.cover, materials)
      : automaticCover(slot - 1, materials);
    let coverSource = material.src;
    if (
      !opened &&
      layoutBox?.crop &&
      image?.naturalWidth &&
      image.naturalHeight
    ) {
      // Use the selected portion of the original material as the paper texture.
      coverSource =
        croppedCoverSource(
          image,
          layoutBox.width,
          layoutBox.height,
          layoutBox.crop,
        ) ?? coverSource;
    }
    const ratio =
      !opened && layoutBox?.crop
        ? layoutBox.width / layoutBox.height
        : image?.naturalWidth && image.naturalHeight
          ? image.naturalWidth / image.naturalHeight
          : coverRatio;
    setSelection({
      slot,
      origin,
      ratio,
      cover: coverSource,
      opened,
      recipientName: eventState.currentRecipientName,
    });
    if (!opened) void reserve(slot);
  }

  function closeGift() {
    selectionRef.current = false;
    setSelection(null);
    setReservation(null);
    setFailure("");
    const trigger = lastTriggerRef.current;
    if (refreshOnClose.current) void loadState(pool);
    else
      window.requestAnimationFrame(() =>
        trigger?.focus({ preventScroll: true }),
      );
  }

  if (loadStatus !== "ready" || !eventState) {
    return (
      <main className="loading-page draw-loading" aria-label="抽獎舞台載入狀態">
        <div className="loading-gift" aria-hidden="true">
          <span />
        </div>
        {loadStatus === "loading" ? (
          <p role="status">聖誕驚喜裝訂中……</p>
        ) : null}
        {loadStatus === "error" ? (
          <div className="load-error" role="alert">
            <p>{errorMessage}</p>
            <button
              className="secondary-button"
              type="button"
              onClick={() => void loadState(pool)}
            >
              重新載入
            </button>
          </div>
        ) : null}
      </main>
    );
  }

  const openedBySlot = new Map(
    eventState.opened.map((draw) => [draw.slotNumber, draw]),
  );
  const showDialog =
    !!selection && (!!selection.opened || !!reservation || !!failure);
  const currentRecipientName = selection
    ? selection.recipientName
    : eventState.currentRecipientName;

  return (
    <main
      className="stage-page draw-stage"
      aria-label="交換禮物抽獎舞台"
      data-awaiting-starter={
        (!eventState.starterDrawn && !eventState.paused) || undefined
      }
    >
      {eventState.eventComplete && !reducedMotion ? (
        <CompletionRibbonRain
          key={pool}
          quality={quality}
          paused={!!selection || !!starterFlow}
          webgl={webglAvailable}
        />
      ) : webglAvailable ? (
        <StageAtmosphere
          quality={quality}
          reducedMotion={reducedMotion || !!selection || !!starterFlow}
        />
      ) : null}
      <div
        className="stage-shell"
        inert={selection || starterFlow ? true : undefined}
      >
        <header className="status-rail">
          <Link className="stage-brand" href="/" aria-label="返回交換禮物首頁">
            <span className="brand-sprig" aria-hidden="true">
              ✦
            </span>
            {eventState.eventName}
          </Link>
          <div className="pool-and-recipient">
            <div className="pool-switch" aria-label="選擇禮物獎池">
              <button
                type="button"
                className={pool === "good" ? "active" : ""}
                aria-pressed={pool === "good"}
                onClick={() => choosePool("good")}
              >
                <GiftIcon />
                好禮物
              </button>
              <button
                type="button"
                className={pool === "bad" ? "active" : ""}
                aria-pressed={pool === "bad"}
                onClick={() => choosePool("bad")}
              >
                <GiftIcon />
                壞禮物
              </button>
            </div>
            <div
              className="recipient-control"
              ref={recipientRef}
              tabIndex={-1}
              aria-live="polite"
            >
              {eventState.starterDrawn ? (
                <div className="recipient-name">
                  <span>目前收禮人</span>
                  <strong>
                    {eventState.complete && !selection
                      ? "已完成"
                      : (currentRecipientName ?? "等待抽起始人")}
                  </strong>
                </div>
              ) : (
                <button
                  type="button"
                  className="starter-button"
                  disabled={eventState.paused || eventState.total < 2}
                  onClick={() => void drawStarter()}
                >
                  <span className="starter-button-capsule" aria-hidden="true" />{" "}
                  抽起始人
                </button>
              )}
            </div>
          </div>
          <div className="status-fact">
            <span>已揭曉</span>
            <strong>
              {eventState.openedCount} / {eventState.total}
            </strong>
          </div>
        </header>

        <section className="stage-intro" aria-labelledby="wall-title">
          <h1 id="wall-title" className="sr-only">
            交換禮物抽獎
          </h1>
          <div className="turn-instruction" aria-live="polite">
            {eventState.eventComplete
              ? "好禮物與壞禮物獎池皆已完成"
              : eventState.complete
                ? "本獎池已完成，等待另一獎池完成"
                : eventState.total < 2
                  ? "此獎池至少需要兩位參加者，請至後台新增名單。"
                  : !eventState.starterDrawn
                    ? "請先抽出起始收禮人"
                    : eventState.reservedSlot
                      ? `請繼續拆開第 ${eventState.reservedSlot} 格`
                      : `還有 ${eventState.remaining} 份驚喜等待揭曉`}
          </div>
        </section>

        {errorMessage ? (
          <div className="page-alert" role="alert">
            <span>{errorMessage}</span>
            <button type="button" onClick={() => setErrorMessage("")}>
              關閉
            </button>
          </div>
        ) : null}

        {eventState.paused ? (
          <section className="pause-card" role="status">
            <span className="snow-mark" aria-hidden="true">
              ✦
            </span>
            <h2>活動暫停中</h2>
            <p>主持人恢復活動後，舞台會自動更新。</p>
          </section>
        ) : null}

        {eventState.eventComplete ? (
          <section
            className="complete-card completion-balloons"
            role="status"
            aria-label="Marry Christmas!"
          >
            <h2 className="sr-only">Marry Christmas!</h2>
            {webglAvailable ? (
              <ChristmasBalloonTitle
                quality={quality}
                reducedMotion={reducedMotion}
              />
            ) : (
              <span className="completion-foil-fallback" aria-hidden="true">
                Marry Christmas!
              </span>
            )}
          </section>
        ) : null}

        <section
          className="gift-wall draw-mosaic"
          key={eventState.pool}
          aria-label={`${pool === "good" ? "好禮物" : "壞禮物"}格子牆`}
        >
          <div
            ref={wallRef}
            className="draw-mosaic-surface"
            style={{ height: collage.height }}
          >
            {collage.boxes.map((box, index) => {
              const slotNumber = index + 1;
              const isActive = selection?.slot === slotNumber && showDialog;
              const opened = openedBySlot.get(slotNumber);
              const layoutBox = manualLayout?.boxes[index];
              const { cover, flexible, ratio, src } = layoutBox
                ? giftCover(index, layoutBox.cover, materials)
                : automaticCover(index, materials);
              const imageRatio = coverRatios[cover - 1] ?? ratio;
              const isReserved = eventState.reservedSlot === slotNumber;
              const position = {
                left: box.left,
                top: box.top,
                width: box.width,
                height: box.height,
                "--box-delay": `${Math.min(index, 20) * 23}ms`,
              } as CSSProperties;
              return (
                <div
                  key={slotNumber}
                  className="draw-mosaic-cell"
                  style={position}
                >
                  <button
                    type="button"
                    className={`gift-slot ${opened ? "opened" : "unopened"}${isActive ? " paper-lifted" : ""}${isReserved ? " paper-reserved" : ""}`}
                    disabled={
                      !opened &&
                      (!eventState.starterDrawn ||
                        eventState.paused ||
                        eventState.complete ||
                        (eventState.reservedSlot !== null && !isReserved))
                    }
                    aria-label={
                      opened
                        ? `第 ${slotNumber} 格，已揭曉的照片`
                        : `第 ${slotNumber} 格，${isReserved ? "繼續拆封" : "未開啟"}`
                    }
                    onClick={(event) =>
                      handleSlot(slotNumber, event.currentTarget, imageRatio)
                    }
                  >
                    <span
                      className={`mosaic-cover${flexible ? " flexible" : ""}`}
                      aria-hidden="true"
                    >
                      <span
                        style={
                          layoutBox?.crop
                            ? cropImageStyle(
                                box.width,
                                box.height,
                                imageRatio,
                                layoutBox.crop,
                              )
                            : { position: "absolute", inset: 0 }
                        }
                      >
                        <Image
                          src={src}
                          alt=""
                          fill
                          unoptimized
                          loading="eager"
                          onLoad={(event) => {
                            if (cover > COVER_DIMENSIONS.length) return;
                            const image = event.currentTarget;
                            if (!image.naturalWidth || !image.naturalHeight)
                              return;
                            const ratio =
                              image.naturalWidth / image.naturalHeight;
                            setCoverRatios((previous) =>
                              previous[cover - 1] === ratio
                                ? previous
                                : previous.map((value, index) =>
                                    index === cover - 1 ? ratio : value,
                                  ),
                            );
                          }}
                        />
                      </span>
                    </span>
                    {opened ? (
                      <span className="slot-avatar" aria-hidden="true">
                        {opened.photoUrl ? (
                          <Image
                            src={opened.photoUrl}
                            alt=""
                            fill
                            unoptimized
                            sizes="(max-width:600px) 67vw, 28vw"
                          />
                        ) : null}
                      </span>
                    ) : (
                      <span className="slot-number" aria-hidden="true">
                        {String(slotNumber).padStart(2, "0")}
                      </span>
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        </section>

        <footer className="stage-footer">
          <span>展示資料 · 結果由伺服器決定</span>
          {reducedMotion ? <span>系統已依偏好減少動態效果</span> : null}
        </footer>
      </div>

      {starterFlow ? (
        <StarterCapsuleDialog
          phase={starterFlow.phase}
          name={starterFlow.phase === "revealed" ? starterFlow.name : undefined}
          message={
            starterFlow.phase === "error" ? starterFlow.message : undefined
          }
          reload={
            starterFlow.phase === "error" ? starterFlow.reload : undefined
          }
          onDone={closeStarter}
          onRetry={() => void drawStarter()}
        />
      ) : null}

      {selection && showDialog ? (
        <PaperGiftDialog
          key={selection.slot}
          selection={{
            origin: selection.origin,
            ratio: selection.ratio,
            cover: selection.cover,
            photo: selection.opened?.photoUrl ?? reservation?.photoUrl ?? null,
            opened: !!selection.opened,
          }}
          ready={!!reservation}
          pending={pending}
          complete={complete}
          failure={failure}
          webgl={webglAvailable}
          reducedMotion={reducedMotion}
          onClose={closeGift}
          onRetry={() =>
            finishedCells.current
              ? void confirm(finishedCells.current)
              : void reserve(selection.slot)
          }
          onComplete={(cells) => void confirm(cells)}
          onBeginTear={paperSound.enable}
          onTear={paperSound.tear}
        />
      ) : null}
    </main>
  );
}
