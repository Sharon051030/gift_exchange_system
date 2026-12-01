"use client";

import Image from "next/image";
import Link from "next/link";
import dynamic from "next/dynamic";
import {
  useCallback,
  useEffect,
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
import { buildGiftMosaic } from "@/lib/draw-mosaic";
import { PaperGiftDialog } from "./PaperGiftDialog";
import { ExpandIcon, GiftIcon, PauseIcon, PlayIcon, VolumeIcon } from "./Icons";
import { useVisualPreferences } from "./three/visual-preferences";

const StageAtmosphere = dynamic(
  () =>
    import("./three/ChristmasThreeScene").then(
      (module) => module.StageAtmosphere,
    ),
  { ssr: false },
);
type EventState = PublicDrawState & { canControl: boolean };
type LoadStatus = "loading" | "ready" | "error";
const COVER_ORDER = [1, 7, 9, 2, 5, 6, 8, 4, 3, 9, 1, 2, 7];

function usePaperSound(enabled: boolean) {
  const lastSound = useRef(-Infinity);
  const audio = useRef<AudioContext | null>(null);
  useEffect(
    () => () => {
      const context = audio.current;
      audio.current = null;
      if (context) void context.close().catch(() => {});
    },
    [],
  );
  return useCallback(
    (kind: "tap" | "reveal") => {
      if (!enabled || typeof window === "undefined") return;
      const now = performance.now();
      if (kind === "tap" && now - lastSound.current < 85) return;
      lastSound.current = now;
      const AudioContextCtor =
        window.AudioContext ??
        (window as typeof window & { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioContextCtor) return;
      const context = (audio.current ??= new AudioContextCtor());
      if (context.state === "suspended") void context.resume().catch(() => {});
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = kind === "reveal" ? "sine" : "triangle";
      oscillator.frequency.setValueAtTime(
        kind === "reveal" ? 660 : 120,
        context.currentTime,
      );
      if (kind === "reveal") {
        oscillator.frequency.exponentialRampToValueAtTime(
          990,
          context.currentTime + 0.24,
        );
      }
      gain.gain.setValueAtTime(0.0001, context.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.12, context.currentTime + 0.015);
      gain.gain.exponentialRampToValueAtTime(
        0.0001,
        context.currentTime + (kind === "reveal" ? 0.38 : 0.11),
      );
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start();
      oscillator.stop(context.currentTime + (kind === "reveal" ? 0.4 : 0.12));
      oscillator.addEventListener(
        "ended",
        () => {
          oscillator.disconnect();
          gain.disconnect();
        },
        { once: true },
      );
    },
    [enabled],
  );
}

export function DrawExperience({ initialPool }: { initialPool: GiftPool }) {
  const [pool, setPool] = useState<GiftPool>(initialPool);
  const [eventState, setEventState] = useState<EventState | null>(null);
  const [loadStatus, setLoadStatus] = useState<LoadStatus>("loading");
  const [errorMessage, setErrorMessage] = useState("");
  const [selection, setSelection] = useState<{
    slot: number;
    origin: DOMRect;
    opened?: PublicGift;
  } | null>(null);
  const [reservation, setReservation] = useState<DrawReservation | null>(null);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState("");
  const [complete, setComplete] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [pauseBusy, setPauseBusy] = useState(false);
  const requesting = useRef(false);
  const selectionRef = useRef(false);
  const pendingLoadRef = useRef<AbortController | null>(null);
  const finishedCells = useRef<number[] | null>(null);
  const refreshOnClose = useRef(false);
  const lastTriggerRef = useRef<HTMLButtonElement | null>(null);
  const playSound = usePaperSound(soundEnabled);
  const { quality, reducedMotion, webglAvailable } = useVisualPreferences();

  const loadState = useCallback(async (selectedPool: GiftPool) => {
    pendingLoadRef.current?.abort();
    const controller = new AbortController();
    pendingLoadRef.current = controller;
    setLoadStatus("loading");
    setErrorMessage("");
    try {
      const response = await fetch(`/api/event/state?pool=${selectedPool}`, {
        cache: "no-store",
        signal: controller.signal,
      });
      if (!response.ok) throw new Error("活動狀態暫時無法載入。請再試一次。");
      const state = (await response.json()) as EventState;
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

  function choosePool(nextPool: GiftPool) {
    if (nextPool === pool || selectionRef.current) return;
    setPool(nextPool);
    window.history.replaceState(
      null,
      "",
      nextPool === "bad" ? "/draw?pool=bad" : "/draw",
    );
    void loadState(nextPool);
  }

  async function sendDraw(payload: object) {
    const response = await fetch("/api/draws", {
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
      setEventState((previous) => ({
        ...payload.state!,
        canControl: previous?.canControl ?? false,
      }));
      setComplete(true);
      playSound("reveal");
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

  function handleSlot(slot: number, trigger: HTMLButtonElement) {
    if (!eventState || selectionRef.current || requesting.current) return;
    const opened = eventState.opened.find((gift) => gift.slotNumber === slot);
    if (
      !opened &&
      (eventState.paused ||
        eventState.complete ||
        (eventState.reservedSlot !== null && eventState.reservedSlot !== slot))
    )
      return;
    selectionRef.current = true;
    lastTriggerRef.current = trigger;
    refreshOnClose.current = false;
    setComplete(false);
    setReservation(null);
    finishedCells.current = null;
    setFailure("");
    setSelection({ slot, origin: trigger.getBoundingClientRect(), opened });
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

  async function togglePause() {
    if (!eventState || !eventState.canControl || pauseBusy) return;
    setPauseBusy(true);
    setErrorMessage("");
    try {
      const response = await fetch("/api/event/pause", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ paused: !eventState.paused }),
      });
      const payload = (await response.json()) as {
        paused?: boolean;
        message?: string;
      };
      if (!response.ok || typeof payload.paused !== "boolean") {
        throw new Error(payload.message ?? "暫停狀態無法更新。");
      }
      setEventState((current) =>
        current ? { ...current, paused: payload.paused! } : current,
      );
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "暫停狀態無法更新。",
      );
    } finally {
      setPauseBusy(false);
    }
  }

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      setErrorMessage("瀏覽器目前無法切換全螢幕。");
    }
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
  const desktopMosaic = buildGiftMosaic(eventState.total, 8);
  const tabletMosaic = buildGiftMosaic(eventState.total, 5);
  const phoneMosaic = buildGiftMosaic(eventState.total, 3);

  return (
    <main className="stage-page draw-stage" aria-label="交換禮物抽獎舞台">
      {webglAvailable ? (
        <StageAtmosphere
          quality={quality}
          reducedMotion={reducedMotion || !!selection}
        />
      ) : null}
      <div className="stage-shell" inert={selection ? true : undefined}>
        <header className="status-rail">
          <Link className="stage-brand" href="/" aria-label="返回交換禮物首頁">
            <span className="brand-sprig" aria-hidden="true">
              ✦
            </span>
            {eventState.eventName}
          </Link>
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
          <div className="status-fact">
            <span>已揭曉</span>
            <strong>
              {eventState.openedCount} / {eventState.total}
            </strong>
          </div>
          <div className="rail-actions">
            <button
              type="button"
              className="icon-button"
              aria-label={soundEnabled ? "關閉音效" : "開啟音效"}
              onClick={() => setSoundEnabled((value) => !value)}
            >
              <VolumeIcon />
              <span className="action-label">音效</span>
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label="切換全螢幕"
              onClick={() => void toggleFullscreen()}
            >
              <ExpandIcon />
              <span className="action-label">全螢幕</span>
            </button>
            {eventState.canControl ? (
              <button
                type="button"
                className="pause-button"
                disabled={pauseBusy}
                aria-busy={pauseBusy}
                onClick={() => void togglePause()}
              >
                {eventState.paused ? <PlayIcon /> : <PauseIcon />}
                <span>{eventState.paused ? "繼續" : "暫停"}</span>
              </button>
            ) : null}
          </div>
        </header>

        <section className="stage-intro" aria-labelledby="wall-title">
          <h1 id="wall-title" className="sr-only">
            交換禮物抽獎
          </h1>
          <div className="turn-instruction" aria-live="polite">
            {eventState.complete
              ? "本獎池已完成完整接棒循環"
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
            <p>已完成的驚喜都好好保存著。處理完現場狀況後，再按「繼續」。</p>
          </section>
        ) : null}

        {eventState.complete ? (
          <section className="complete-card" role="status">
            <h2>{pool === "good" ? "好禮物" : "壞禮物"}接棒完成</h2>
            <span>{eventState.total} 位參加者都已完成，循環回到起點。</span>
          </section>
        ) : null}

        <section
          className="gift-wall draw-mosaic"
          key={eventState.pool}
          aria-label={`${pool === "good" ? "好禮物" : "壞禮物"}格子牆`}
        >
          {Array.from({ length: eventState.total }, (_, index) => {
            const slotNumber = index + 1;
            const isActive = selection?.slot === slotNumber;
            const opened = openedBySlot.get(slotNumber);
            const cover = COVER_ORDER[index % COVER_ORDER.length];
            const isReserved = eventState.reservedSlot === slotNumber;
            const position = {
              "--wide-column": desktopMosaic[index].column,
              "--wide-row": desktopMosaic[index].row,
              "--tablet-column": tabletMosaic[index].column,
              "--tablet-row": tabletMosaic[index].row,
              "--phone-column": phoneMosaic[index].column,
              "--phone-row": phoneMosaic[index].row,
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
                    (eventState.paused ||
                      eventState.complete ||
                      (eventState.reservedSlot !== null && !isReserved))
                  }
                  aria-label={
                    opened
                      ? `第 ${slotNumber} 格，已揭曉的照片`
                      : `第 ${slotNumber} 格，${isReserved ? "繼續拆封" : "未開啟"}`
                  }
                  onClick={(event) =>
                    handleSlot(slotNumber, event.currentTarget)
                  }
                >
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
                    <>
                      <span className="slot-number" aria-hidden="true">
                        {String(slotNumber).padStart(2, "0")}
                      </span>
                      <span
                        className="mosaic-cover"
                        data-cover={cover}
                        aria-hidden="true"
                      >
                        <Image
                          src={`/assets/draw/cover-${cover}.webp`}
                          alt=""
                          fill
                          sizes="(max-width: 600px) 67vw, (max-width: 1050px) 40vw, 25vw"
                        />
                      </span>
                    </>
                  )}
                </button>
              </div>
            );
          })}
        </section>

        <footer className="stage-footer">
          <span>展示資料 · 結果由伺服器決定</span>
          {reducedMotion ? <span>系統已依偏好減少動態效果</span> : null}
        </footer>
      </div>

      {selection ? (
        <PaperGiftDialog
          key={selection.slot}
          selection={{
            origin: selection.origin,
            cover: `/assets/draw/cover-${COVER_ORDER[(selection.slot - 1) % COVER_ORDER.length]}.webp`,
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
          onTear={() => playSound("tap")}
        />
      ) : null}
    </main>
  );
}
