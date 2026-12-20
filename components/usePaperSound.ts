"use client";

import { useCallback, useEffect, useRef } from "react";
import { createPaperTearSamples } from "@/lib/paper-sound";

export function usePaperSound() {
  const audio = useRef<AudioContext | null>(null);
  const tears = useRef<AudioBuffer[]>([]);
  const lastRip = useRef(-Infinity);
  const nextVariant = useRef(0);

  useEffect(
    () => () => {
      const context = audio.current;
      audio.current = null;
      tears.current = [];
      lastRip.current = -Infinity;
      if (context) void context.close().catch(() => {});
    },
    [],
  );

  // Call from the gift click and the pointer/keyboard gesture so browsers can
  // enable audio even when the actual tear is rendered in an animation frame.
  const enable = useCallback(() => {
    try {
      const AudioContextCtor =
        window.AudioContext ??
        (window as typeof window & { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioContextCtor) return null;
      const context = (audio.current ??= new AudioContextCtor());
      if (context.state !== "running") void context.resume().catch(() => {});
      if (!tears.current.length) {
        tears.current = [0.145, 0.19, 0.225, 0.165].map((duration) => {
          const samples = createPaperTearSamples(context.sampleRate, duration);
          const buffer = context.createBuffer(
            1,
            samples.length,
            context.sampleRate,
          );
          buffer.getChannelData(0).set(samples);
          return buffer;
        });
      }
      return context;
    } catch {
      // Audio is an enhancement; a blocked or unavailable device must not stop the draw.
      return null;
    }
  }, []);

  const tear = useCallback((removedCells: number) => {
    const context = audio.current;
    if (
      !context ||
      context.state !== "running" ||
      !tears.current.length ||
      removedCells <= 0
    )
      return;
    const now = context.currentTime;
    if (now - lastRip.current < 0.075) return;
    lastRip.current = now;
    try {
      const source = context.createBufferSource();
      const gain = context.createGain();
      source.buffer =
        tears.current[nextVariant.current++ % tears.current.length];
      source.playbackRate.value = 0.9 + Math.random() * 0.22;
      const strength = Math.min(1, Math.sqrt(removedCells / 65));
      gain.gain.value = 0.3 + strength * 0.27;
      source.connect(gain);
      gain.connect(context.destination);
      source.addEventListener(
        "ended",
        () => {
          source.disconnect();
          gain.disconnect();
        },
        { once: true },
      );
      source.start(now);
    } catch {
      // The output device can disappear during an event; paper tearing continues.
    }
  }, []);

  const reveal = useCallback(() => {
    const context = audio.current;
    if (!context || context.state !== "running") return;
    try {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const now = context.currentTime;
      oscillator.type = "sine";
      oscillator.frequency.setValueAtTime(660, now);
      oscillator.frequency.exponentialRampToValueAtTime(990, now + 0.24);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.12, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.38);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.addEventListener(
        "ended",
        () => {
          oscillator.disconnect();
          gain.disconnect();
        },
        { once: true },
      );
      oscillator.start(now);
      oscillator.stop(now + 0.4);
    } catch {
      // The result is still confirmed even if the chime cannot play.
    }
  }, []);

  return { enable, tear, reveal };
}
