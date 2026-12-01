"use client";

import Image from "next/image";
import Link from "next/link";
import dynamic from "next/dynamic";
import {
  useCallback,
  useEffect,
  useReducer,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import type { DrawResult, Participant } from "@/lib/demo-store";
import type { GiftPool } from "@/lib/draw-engine";
import { buildGiftMosaic } from "@/lib/draw-mosaic";
import { participantPhotoUrl } from "@/lib/participant-photo";
import {
  INITIAL_INTERACTION,
  interactionReducer,
  tapCountFor,
} from "@/lib/experience-machine";
import {
  CloseIcon,
  ExpandIcon,
  GiftIcon,
  PauseIcon,
  PlayIcon,
  VolumeIcon,
} from "./Icons";
import {
  useVisualPreferences,
  type QualityLevel,
} from "./three/visual-preferences";

const StageAtmosphere = dynamic(
  () =>
    import("./three/ChristmasThreeScene").then(
      (module) => module.StageAtmosphere,
    ),
  { ssr: false },
);
const PunchThreeEffect = dynamic(
  () =>
    import("./three/ChristmasThreeScene").then(
      (module) => module.PunchThreeEffect,
    ),
  { ssr: false },
);
const RevealAtmosphere = dynamic(
  () =>
    import("./three/ChristmasThreeScene").then(
      (module) => module.RevealAtmosphere,
    ),
  { ssr: false },
);

type EventState = {
  eventName: string;
  pool: GiftPool;
  paused: boolean;
  total: number;
  openedCount: number;
  remaining: number;
  complete: boolean;
  version: string;
  currentDrawer: Participant;
  opened: DrawResult[];
  canControl: boolean;
};

type LoadStatus = "loading" | "ready" | "error";

const COVER_ORDER = [1, 7, 9, 2, 5, 6, 8, 4, 3, 9, 1, 2, 7];

function GiftPortrait({
  participant,
  className,
  portraitOnly = false,
}: {
  participant: Participant;
  className: string;
  portraitOnly?: boolean;
}) {
  const src = participantPhotoUrl(participant);
  return (
    <span
      className={`${className} tone-${participant.avatarTone}`}
      aria-hidden="true"
    >
      {src ? (
        <Image
          src={src}
          alt=""
          fill
          unoptimized={participant.hasPhoto}
          sizes="(max-width: 650px) 67vw, 28vw"
        />
      ) : portraitOnly ? null : (
        participant.initials
      )}
    </span>
  );
}
function usePaperSound(enabled: boolean) {
  return useCallback(
    (kind: "tap" | "reveal") => {
      if (!enabled || typeof window === "undefined") return;
      const AudioContextCtor =
        window.AudioContext ??
        (window as typeof window & { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioContextCtor) return;
      const context = new AudioContextCtor();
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
      oscillator.addEventListener("ended", () => void context.close());
    },
    [enabled],
  );
}

export function DrawExperience({ initialPool }: { initialPool: GiftPool }) {
  const [pool, setPool] = useState<GiftPool>(initialPool);
  const [eventState, setEventState] = useState<EventState | null>(null);
  const [loadStatus, setLoadStatus] = useState<LoadStatus>("loading");
  const [errorMessage, setErrorMessage] = useState("");
  const [interaction, dispatchInteraction] = useReducer(
    interactionReducer,
    INITIAL_INTERACTION,
  );
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [pauseBusy, setPauseBusy] = useState(false);
  const requestKeyRef = useRef("");
  const pendingDrawRef = useRef(false);
  const pendingLoadRef = useRef<AbortController | null>(null);
  const revealTimerRef = useRef<number | null>(null);
  const lastTriggerRef = useRef<HTMLButtonElement | null>(null);
  const playSound = usePaperSound(soundEnabled);
  const { quality, reducedMotion, webglAvailable } = useVisualPreferences();

  const activeSlot = interaction.slotNumber;
  const tapCount = tapCountFor(interaction.phase);
  const committing = interaction.phase === "draw-pending";
  const revealVisible =
    interaction.phase === "reveal" || interaction.phase === "closing";

  useEffect(
    () => () => {
      if (revealTimerRef.current !== null) {
        window.clearTimeout(revealTimerRef.current);
      }
    },
    [],
  );

  useEffect(() => {
    if (interaction.phase !== "breaking") return;
    revealTimerRef.current = window.setTimeout(
      () => dispatchInteraction({ type: "SHOW_REVEAL" }),
      reducedMotion ? 20 : 760,
    );
    return () => {
      if (revealTimerRef.current !== null) {
        window.clearTimeout(revealTimerRef.current);
        revealTimerRef.current = null;
      }
    };
  }, [interaction.phase, reducedMotion]);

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

  function resetInteraction() {
    dispatchInteraction({ type: "RESET" });
    requestKeyRef.current = "";
  }

  function choosePool(nextPool: GiftPool) {
    if (
      nextPool === pool ||
      pendingDrawRef.current ||
      interaction.phase === "draw-pending" ||
      interaction.phase === "breaking" ||
      revealVisible
    ) {
      return;
    }
    resetInteraction();
    setPool(nextPool);
    window.history.replaceState(
      null,
      "",
      nextPool === "bad" ? "/draw?pool=bad" : "/draw",
    );
    void loadState(nextPool);
  }

  async function submitDraw(slotNumber: number) {
    if (!eventState || pendingDrawRef.current) return;
    pendingDrawRef.current = true;
    setErrorMessage("");
    try {
      const response = await fetch("/api/draws", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          pool,
          slotNumber,
          idempotencyKey: requestKeyRef.current,
          expectedVersion: eventState.version,
        }),
      });
      const payload = (await response.json()) as {
        message?: string;
        result?: DrawResult;
        state?: Omit<EventState, "canControl">;
      };
      if (response.status === 409) {
        resetInteraction();
        await loadState(pool);
        setErrorMessage(payload.message ?? "接棒已更新，請重新選擇禮物。");
        return;
      }
      if (!response.ok || !payload.result || !payload.state) {
        throw new Error(payload.message ?? "目前無法確認驚喜，請重試。");
      }
      setEventState({ ...payload.state, canControl: eventState.canControl });
      dispatchInteraction({ type: "DRAW_CONFIRMED", draw: payload.result });
      playSound("reveal");
    } catch (error) {
      dispatchInteraction({ type: "FAIL" });
      setErrorMessage(
        error instanceof Error ? error.message : "目前無法確認驚喜，請重試。",
      );
    } finally {
      pendingDrawRef.current = false;
    }
  }

  function handleSlot(slotNumber: number, trigger: HTMLButtonElement) {
    if (
      !eventState ||
      pendingDrawRef.current ||
      interaction.phase === "draw-pending" ||
      interaction.phase === "breaking" ||
      revealVisible
    ) {
      return;
    }
    const opened = eventState.opened.find(
      (draw) => draw.slotNumber === slotNumber,
    );
    lastTriggerRef.current = trigger;
    if (opened) {
      dispatchInteraction({ type: "REPLAY", draw: opened });
      return;
    }
    if (eventState.paused || eventState.complete) return;
    if (activeSlot !== null && activeSlot !== slotNumber) return;
    if (interaction.phase === "ready") {
      requestKeyRef.current = crypto.randomUUID();
      dispatchInteraction({ type: "SELECT", slotNumber });
      playSound("tap");
      return;
    }
    if (interaction.phase === "hit-1") {
      dispatchInteraction({ type: "HIT_AGAIN" });
      playSound("tap");
      return;
    }
    if (interaction.phase === "hit-2") {
      dispatchInteraction({ type: "REQUEST_DRAW" });
      void submitDraw(slotNumber);
    }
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
      if (payload.paused) resetInteraction();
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

  function closeReveal() {
    if (!revealVisible) return;
    dispatchInteraction({ type: "CLOSE" });
    revealTimerRef.current = window.setTimeout(
      () => {
        const trigger = lastTriggerRef.current;
        resetInteraction();
        window.requestAnimationFrame(() => trigger?.focus());
      },
      reducedMotion ? 20 : 220,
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
  const desktopMosaic = buildGiftMosaic(eventState.total, 8);
  const tabletMosaic = buildGiftMosaic(eventState.total, 5);
  const phoneMosaic = buildGiftMosaic(eventState.total, 3);

  return (
    <main className="stage-page draw-stage" aria-label="交換禮物抽獎舞台">
      {webglAvailable ? (
        <StageAtmosphere quality={quality} reducedMotion={reducedMotion} />
      ) : null}
      <div className="stage-shell" inert={revealVisible ? true : undefined}>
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
            <span>目前抽獎者</span>
            <strong>{eventState.currentDrawer.name}</strong>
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
              : activeSlot
                ? interaction.phase === "breaking"
                  ? `第 ${activeSlot} 格：包裝正式破裂`
                  : interaction.phase === "draw-pending"
                    ? `第 ${activeSlot} 格：正在向伺服器確認結果`
                    : interaction.draw
                      ? `第 ${activeSlot} 格：已揭曉`
                      : `第 ${activeSlot} 格：已戳 ${tapCount} / 3 次`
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
            <p>Merry Christmas</p>
            <h2>{pool === "good" ? "好禮物" : "壞禮物"}接棒完成</h2>
            <span>{eventState.total} 位參加者都已完成，循環回到起點。</span>
          </section>
        ) : null}

        <section
          className="gift-wall draw-mosaic"
          key={eventState.pool}
          aria-label={`${pool === "good" ? "好禮物" : "壞禮物"}格子牆`}
          aria-busy={committing}
        >
          {Array.from({ length: eventState.total }, (_, index) => {
            const slotNumber = index + 1;
            const isActive = activeSlot === slotNumber;
            const breaking = isActive && interaction.phase === "breaking";
            const opened = breaking ? undefined : openedBySlot.get(slotNumber);
            const cover = COVER_ORDER[index % COVER_ORDER.length];
            const lockedByOther = activeSlot !== null && !isActive;
            const slotState = opened
              ? "opened"
              : isActive
                ? interaction.phase
                : "unopened";
            const showPunchEffect =
              webglAvailable &&
              isActive &&
              (interaction.phase === "hit-1" ||
                interaction.phase === "hit-2" ||
                interaction.phase === "draw-pending" ||
                interaction.phase === "breaking");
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
                  className={`gift-slot ${slotState}`}
                  disabled={
                    !opened &&
                    (eventState.paused ||
                      eventState.complete ||
                      lockedByOther ||
                      committing ||
                      interaction.phase === "breaking")
                  }
                  aria-label={
                    opened
                      ? `第 ${slotNumber} 格，已揭曉 ${opened.provider.name}，按下可重播`
                      : `第 ${slotNumber} 格，${isActive ? `已戳 ${tapCount} 次` : "未開啟"}`
                  }
                  onClick={(event) =>
                    handleSlot(slotNumber, event.currentTarget)
                  }
                >
                  {opened ? (
                    <GiftPortrait
                      participant={opened.provider}
                      className="slot-avatar"
                      portraitOnly
                    />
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
                      {!webglAvailable && isActive ? (
                        <span className="crack" aria-hidden="true" />
                      ) : null}
                      {showPunchEffect ? (
                        <PunchThreeEffect
                          phase={
                            interaction.phase as
                              "hit-1" | "hit-2" | "draw-pending" | "breaking"
                          }
                          quality={quality}
                          reducedMotion={reducedMotion}
                        />
                      ) : null}
                      {interaction.phase === "draw-pending" && isActive ? (
                        <span className="slot-status">向伺服器確認中</span>
                      ) : interaction.phase === "breaking" && isActive ? (
                        <span className="slot-status">驚喜揭曉</span>
                      ) : isActive ? (
                        <span className="slot-status">
                          再戳 {3 - tapCount} 次
                        </span>
                      ) : null}
                    </>
                  )}
                </button>
              </div>
            );
          })}
        </section>

        {activeSlot !== null &&
        interaction.phase !== "draw-pending" &&
        interaction.phase !== "breaking" &&
        !revealVisible ? (
          <div className="punch-controls" role="status">
            <span>已選第 {activeSlot} 格，其他格子暫時鎖定。</span>
            <button type="button" onClick={resetInteraction}>
              換一份
            </button>
          </div>
        ) : null}

        <footer className="stage-footer">
          <span>展示資料 · 結果由伺服器決定</span>
          {reducedMotion ? <span>系統已依偏好減少動態效果</span> : null}
        </footer>
      </div>

      {interaction.draw && revealVisible ? (
        <RevealDialog
          draw={interaction.draw}
          closing={interaction.phase === "closing"}
          onClose={closeReveal}
          quality={quality}
          reducedMotion={reducedMotion}
          webglAvailable={webglAvailable}
        />
      ) : null}
    </main>
  );
}

function RevealDialog({
  draw,
  closing,
  onClose,
  quality,
  reducedMotion,
  webglAvailable,
}: {
  draw: DrawResult;
  closing: boolean;
  onClose: () => void;
  quality: QualityLevel;
  reducedMotion: boolean;
  webglAvailable: boolean;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab" || !dialogRef.current) return;
      const focusable = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          "button, [href], [tabindex]:not([tabindex='-1'])",
        ),
      ).filter((element) => !element.hasAttribute("disabled"));
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (reducedMotion || !cardRef.current) return;
    let cancelled = false;
    let cleanup: (() => void) | undefined;
    void import("gsap").then(({ gsap }) => {
      if (cancelled || !cardRef.current) return;
      const context = gsap.context(() => {
        const timeline = gsap.timeline({ defaults: { ease: "power3.out" } });
        timeline
          .fromTo(
            cardRef.current,
            { opacity: 0, y: 34, rotateY: -12, scale: 0.94 },
            { opacity: 1, y: 0, rotateY: 0, scale: 1, duration: 0.62 },
          )
          .fromTo(
            ".postcard-photo",
            { rotateY: 88, x: -34 },
            { rotateY: 0, x: 0, duration: 0.64 },
            "-=0.38",
          )
          .fromTo(
            ".postcard-copy > *",
            { opacity: 0, y: 12 },
            { opacity: 1, y: 0, duration: 0.32, stagger: 0.065 },
            "-=0.28",
          );
      }, dialogRef);
      cleanup = () => context.revert();
    });
    return () => {
      cancelled = true;
      cleanup?.();
    };
  }, [reducedMotion]);

  return (
    <div
      className={`reveal-backdrop ${closing ? "is-closing" : ""}`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      {webglAvailable ? (
        <RevealAtmosphere quality={quality} reducedMotion={reducedMotion} />
      ) : null}
      <div
        className="reveal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="reveal-name"
        aria-describedby="reveal-message"
        ref={dialogRef}
      >
        <div className="reveal-card-inner" ref={cardRef}>
          <button
            ref={closeRef}
            className="dialog-close"
            type="button"
            aria-label="關閉揭曉卡"
            onClick={onClose}
          >
            <CloseIcon />
          </button>
          <div className="postcard-photo">
            <GiftPortrait participant={draw.provider} className="portrait" />
            <small>
              FROM GIFT NO. {String(draw.slotNumber).padStart(2, "0")}
            </small>
          </div>
          <div className="postcard-copy">
            <div className="holly-mark" aria-hidden="true">
              ✦
            </div>
            <h2 id="reveal-name">{draw.provider.name}</h2>
            <p id="reveal-message">{draw.provider.message}</p>
            <div className="next-drawer">下一棒：{draw.provider.name}</div>
            <span className="draw-caption">
              {draw.drawer.name} 抽中了這份
              {draw.pool === "good" ? "好禮物" : "壞禮物"}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
