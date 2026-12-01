"use client";

import dynamic from "next/dynamic";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useVisualPreferences } from "./three/visual-preferences";

const OpeningThreeScene = dynamic(
  () =>
    import("./three/OpeningThreeScene").then(
      (module) => module.OpeningThreeScene,
    ),
  { ssr: false },
);

export function OpeningCover() {
  const router = useRouter();
  const { quality, reducedMotion, webglAvailable } = useVisualPreferences(true);
  const [navigating, setNavigating] = useState(false);
  const [sceneReady, setSceneReady] = useState(false);
  const [sceneInView, setSceneInView] = useState(true);
  const pageRef = useRef<HTMLElement>(null);
  const navigationTimer = useRef<number | null>(null);

  useEffect(() => {
    router.prefetch("/draw");
    return () => {
      if (navigationTimer.current !== null)
        window.clearTimeout(navigationTimer.current);
    };
  }, [router]);

  useEffect(() => {
    const page = pageRef.current;
    if (!page) return;
    const observer = new IntersectionObserver(([entry]) =>
      setSceneInView(entry.isIntersecting),
    );
    observer.observe(page);
    return () => observer.disconnect();
  }, []);

  function enterDraw() {
    if (navigationTimer.current !== null) return;
    setNavigating(true);
    const reduce = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    navigationTimer.current = window.setTimeout(
      () => router.push("/draw"),
      reduce ? 0 : 320,
    );
  }

  return (
    <main>
      <header ref={pageRef} className="opening-page is-ready">
        <div className="opening-background" aria-hidden="true" />
        <div className="opening-grain" aria-hidden="true" />
        <div className="opening-utility">
          <Link className="admin-entry" href="/admin">
            主持控制台
          </Link>
        </div>
        <section className="opening-copy" aria-labelledby="cover-title">
          <h1 id="cover-title">
            Christmas<span>Mystery Gift</span>
          </h1>
          <div className="opening-actions">
            <button
              className="primary-cta"
              type="button"
              disabled={navigating}
              onClick={enterDraw}
            >
              前往抽獎
            </button>
          </div>
        </section>
        {!sceneReady ? (
          <Image
            className="opening-fallback-art"
            src="/assets/opening-tree-fallback.png"
            alt="金色星光環繞的立體聖誕樹與禮物盒"
            width={1072}
            height={1434}
            priority
            sizes="(max-width: 760px) 92vw, 58vw"
          />
        ) : null}
        {webglAvailable ? (
          <OpeningThreeScene
            quality={quality}
            reducedMotion={reducedMotion}
            inView={sceneInView}
            onSceneReady={(grain) => {
              pageRef.current?.style.setProperty(
                "--opening-paper",
                `url("${grain}")`,
              );
              setSceneReady(true);
            }}
          />
        ) : null}
      </header>
      {navigating ? (
        <div className="draw-route-handoff" aria-hidden="true" />
      ) : null}
    </main>
  );
}
