"use client";

import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import type { CSSProperties } from "react";
import * as THREE from "three";
import type { QualityLevel } from "./visual-preferences";

const COLORS = [
  "#b92c3a",
  "#e6b849",
  "#276c43",
  "#bc80ba",
  "#57a5ce",
  "#c8cdd5",
];

function createPieces(count: number) {
  let seed = 3797;
  function random() {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  }
  return Array.from({ length: count }, (_, index) => ({
    x: random(),
    delay: random() * 4 - 2.7,
    duration: 5.8 + random() * 5.8,
    length: 13 + random() * 23,
    width: 0.66 + random() * 0.85,
    drift: 26 + random() * 92,
    phase: random() * Math.PI * 2,
    spin: (0.65 + random() * 1.6) * (index % 2 ? -1 : 1),
    depth: random() * 80 - 40,
    color: COLORS[index % COLORS.length],
  }));
}

function ribbonGeometry() {
  const vertices: number[] = [];
  const indices: number[] = [];
  const segments = 12;
  for (let index = 0; index <= segments; index++) {
    const t = index / segments;
    const twist = t * Math.PI * 1.6 - 0.7;
    const x = Math.sin(t * Math.PI * 2) * 0.13;
    const z = Math.cos(t * Math.PI * 2) * 0.09;
    for (const side of [-1, 1]) {
      vertices.push(
        x + side * Math.cos(twist) * 0.16,
        t - 0.5,
        z + side * Math.sin(twist) * 0.16,
      );
    }
    if (index < segments) {
      const a = index * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(vertices, 3),
  );
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function FallingRibbons({ count, paused }: { count: number; paused: boolean }) {
  const mesh = useRef<THREE.InstancedMesh>(null);
  const elapsed = useRef(0);
  const { size } = useThree();
  const pieces = useMemo(() => createPieces(count), [count]);
  const geometry = useMemo(() => ribbonGeometry(), []);
  const transform = useMemo(() => new THREE.Object3D(), []);
  const color = useMemo(() => new THREE.Color(), []);

  useEffect(() => () => geometry.dispose(), [geometry]);

  useLayoutEffect(() => {
    const ribbons = mesh.current;
    if (!ribbons) return;
    ribbons.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (const [index, piece] of pieces.entries()) {
      ribbons.setColorAt(index, color.set(piece.color));
    }
    if (ribbons.instanceColor) ribbons.instanceColor.needsUpdate = true;
  }, [pieces, color]);

  useFrame((_, delta) => {
    const ribbons = mesh.current;
    if (!ribbons || paused) return;
    elapsed.current += Math.min(delta, 0.05);
    const time = elapsed.current;
    for (const [index, piece] of pieces.entries()) {
      const age = time - piece.delay;
      if (age < 0) {
        transform.position.set(0, size.height + 100, 0);
        transform.scale.setScalar(0);
      } else {
        const cycle = age / piece.duration;
        const progress = cycle - Math.floor(cycle);
        const flutter = Math.sin(age * 1.35 + piece.phase);
        transform.position.set(
          (piece.x - 0.5) * size.width + flutter * piece.drift,
          size.height / 2 + 45 - progress * (size.height + 90),
          piece.depth,
        );
        transform.rotation.set(
          age * piece.spin + piece.phase,
          age * piece.spin * 0.72,
          flutter * 0.58 + piece.phase,
        );
        transform.scale.set(
          piece.length * piece.width,
          piece.length,
          piece.length,
        );
      }
      transform.updateMatrix();
      ribbons.setMatrixAt(index, transform.matrix);
    }
    ribbons.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh
      ref={mesh}
      args={[geometry, undefined, count]}
      frustumCulled={false}
    >
      <meshStandardMaterial
        side={THREE.DoubleSide}
        metalness={0.28}
        roughness={0.44}
      />
    </instancedMesh>
  );
}

export function CompletionRibbonRain({
  quality,
  paused,
  webgl,
}: {
  quality: QualityLevel;
  paused: boolean;
  webgl: boolean;
}) {
  const count = quality === "high" ? 150 : quality === "standard" ? 116 : 78;
  const fallback = useMemo(() => createPieces(44), []);
  return (
    <div
      className="completion-ribbon-rain"
      data-paused={paused}
      aria-hidden="true"
    >
      {webgl ? (
        <Canvas
          orthographic
          camera={{ position: [0, 0, 500], zoom: 1, near: 0.1, far: 1000 }}
          dpr={1}
          gl={{ alpha: true, antialias: true, powerPreference: "low-power" }}
          frameloop={paused ? "demand" : "always"}
        >
          <ambientLight intensity={1.4} />
          <directionalLight position={[-120, 220, 300]} intensity={2.1} />
          <directionalLight position={[220, -120, 100]} intensity={0.8} />
          <FallingRibbons count={count} paused={paused} />
        </Canvas>
      ) : (
        fallback.map((piece, index) => (
          <span
            key={index}
            className="completion-ribbon-fallback"
            style={
              {
                left: `${piece.x * 100}%`,
                "--ribbon-color": piece.color,
                "--ribbon-length": `${piece.length}px`,
                "--ribbon-drift": `${piece.drift * (index % 2 ? 1 : -1)}px`,
                animationDelay: `${piece.delay}s`,
                animationDuration: `${piece.duration}s`,
              } as CSSProperties
            }
          />
        ))
      )}
    </div>
  );
}
