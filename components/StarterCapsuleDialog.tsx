"use client";

import { useEffect, useRef } from "react";

export function StarterCapsuleDialog({
  phase,
  name,
  message,
  reload,
  onDone,
  onRetry,
}: {
  phase: "rolling" | "revealed" | "error";
  name?: string;
  message?: string;
  reload?: boolean;
  onDone(): void;
  onRetry(): void;
}) {
  const dialog = useRef<HTMLDivElement>(null);
  const action = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);
  useEffect(() => {
    if (phase === "rolling") dialog.current?.focus();
    else action.current?.focus();
  }, [phase]);

  return (
    <div
      className="starter-dialog-backdrop"
      onClick={() => {
        if (phase !== "rolling") onDone();
      }}
    >
      <div
        ref={dialog}
        className="starter-dialog"
        data-phase={phase}
        role="dialog"
        aria-modal="true"
        aria-label="抽出起始收禮人"
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === "Escape" && phase !== "rolling") {
            event.preventDefault();
            onDone();
          }
          if (event.key === "Tab" && phase === "rolling") {
            event.preventDefault();
          }
          if (event.key === "Tab" && phase !== "rolling") {
            const buttons = Array.from(
              dialog.current?.querySelectorAll<HTMLButtonElement>("button") ??
                [],
            );
            const first = buttons[0];
            const last = buttons[buttons.length - 1];
            if (event.shiftKey && document.activeElement === first) {
              event.preventDefault();
              last?.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
              event.preventDefault();
              first?.focus();
            }
          }
        }}
      >
        <div
          className="starter-capsule-scene"
          aria-hidden={phase === "rolling"}
        >
          <div className="starter-capsule-shadow" aria-hidden="true" />
          <div className="starter-capsule" aria-hidden="true">
            <div className="starter-capsule-half top" />
            <div className="starter-capsule-half bottom" />
          </div>
          {phase === "revealed" ? (
            <div className="starter-slip" role="status">
              {name}
            </div>
          ) : null}
        </div>
        {phase === "rolling" ? (
          <span role="status" className="sr-only">
            正在抽選起始收禮人
          </span>
        ) : phase === "revealed" ? (
          <button
            ref={action}
            type="button"
            className="starter-dialog-primary"
            onClick={onDone}
          >
            開始抽禮物
          </button>
        ) : (
          <div className="starter-dialog-error">
            <p role="alert">{message}</p>
            <div>
              <button
                ref={action}
                type="button"
                className="starter-dialog-primary"
                onClick={reload ? onDone : onRetry}
              >
                {reload ? "重新載入" : "重試"}
              </button>
              <button
                type="button"
                className="starter-dialog-secondary"
                onClick={onDone}
              >
                返回
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
