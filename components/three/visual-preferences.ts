"use client";

import { useEffect, useState } from "react";

export type QualityLevel = "high" | "standard" | "low";

function detectDefaultQuality(): QualityLevel {
  const hardwareConcurrency = navigator.hardwareConcurrency ?? 4;
  const deviceMemory = (navigator as Navigator & { deviceMemory?: number })
    .deviceMemory;

  if (
    hardwareConcurrency <= 4 ||
    (deviceMemory !== undefined && deviceMemory <= 4)
  ) {
    return "low";
  }
  if (
    hardwareConcurrency >= 10 &&
    (deviceMemory === undefined || deviceMemory >= 8)
  ) {
    return "high";
  }
  return "standard";
}

function supportsWebGl() {
  try {
    const canvas = document.createElement("canvas");
    return Boolean(
      canvas.getContext("webgl2", { failIfMajorPerformanceCaveat: true }) ??
      canvas.getContext("webgl", { failIfMajorPerformanceCaveat: true }),
    );
  } catch {
    return false;
  }
}

export function useVisualPreferences(useSavedQuality = false) {
  const [quality, setQualityState] = useState<QualityLevel>("standard");
  const [reducedMotion, setReducedMotion] = useState(false);
  const [webglAvailable, setWebglAvailable] = useState(false);
  const [visualReady, setVisualReady] = useState(false);

  useEffect(() => {
    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    let savedQuality: string | null = null;
    if (useSavedQuality) {
      try {
        savedQuality = window.localStorage.getItem("cmg-visual-quality-v1");
      } catch {
        // Some browsers block access to local storage.
      }
    }
    const initialQuality =
      savedQuality === "high" ||
      savedQuality === "standard" ||
      savedQuality === "low"
        ? savedQuality
        : detectDefaultQuality();
    const initializationFrame = window.requestAnimationFrame(() => {
      setQualityState(initialQuality);
      setReducedMotion(motionQuery.matches);
      setWebglAvailable(supportsWebGl());
      setVisualReady(true);
    });

    const handleMotionChange = (event: MediaQueryListEvent) => {
      setReducedMotion(event.matches);
    };
    motionQuery.addEventListener("change", handleMotionChange);
    return () => {
      window.cancelAnimationFrame(initializationFrame);
      motionQuery.removeEventListener("change", handleMotionChange);
    };
  }, [useSavedQuality]);

  return { quality, reducedMotion, webglAvailable, visualReady };
}
