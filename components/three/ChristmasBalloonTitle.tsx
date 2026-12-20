"use client";

import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import type { QualityLevel } from "./visual-preferences";

const WORDS = ["MARRY", "CHRISTMAS!"];
const FONT = '900 160px "Arial Black", Arial, sans-serif';
const LETTER_GAP = 0.075;
const WORD_GAP = 0.34;

type Balloon = {
  geometry: THREE.BufferGeometry;
  width: number;
};

function distanceToEdge(
  mask: Uint8ClampedArray,
  width: number,
  height: number,
) {
  const distance = new Float32Array(width * height);
  for (let i = 0; i < distance.length; i++) {
    distance[i] = mask[i * 4 + 3] > 127 ? width + height : 0;
  }
  const diagonal = Math.SQRT2;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      distance[i] = Math.min(
        distance[i],
        distance[i - 1] + 1,
        distance[i - width] + 1,
        distance[i - width - 1] + diagonal,
        distance[i - width + 1] + diagonal,
      );
    }
  }
  for (let y = height - 2; y >= 1; y--) {
    for (let x = width - 2; x >= 1; x--) {
      const i = y * width + x;
      distance[i] = Math.min(
        distance[i],
        distance[i + 1] + 1,
        distance[i + width] + 1,
        distance[i + width - 1] + diagonal,
        distance[i + width + 1] + diagonal,
      );
    }
  }
  return distance;
}

function createBalloon(letter: string): Balloon {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.font = FONT;
  const cap = context.measureText("H");
  const capHeight = cap.actualBoundingBoxAscent + cap.actualBoundingBoxDescent;
  const metrics = context.measureText(letter);
  const padding = 10;
  const valveHeight = 8;
  const width =
    Math.ceil(metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight) +
    padding * 2;
  const height =
    Math.ceil(
      metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent,
    ) +
    padding * 2 +
    valveHeight;
  canvas.width = width;
  canvas.height = height;
  context.font = FONT;
  context.lineWidth = 10;
  context.lineJoin = "round";
  const textX = padding + metrics.actualBoundingBoxLeft;
  const baseline = padding + metrics.actualBoundingBoxAscent;
  context.strokeText(letter, textX, baseline);
  context.fillText(letter, textX, baseline);
  const outline = context.getImageData(0, 0, width, height).data;
  // Attach the tiny heat-sealed inflation valve at the lowest part of each glyph.
  for (let y = height - valveHeight - 2; y > height / 2; y--) {
    const columns = Array.from({ length: width }, (_, x) => x).filter(
      (x) => outline[(y * width + x) * 4 + 3] > 127,
    );
    if (!columns.length) continue;
    const center = columns.reduce((nearest, x) =>
      Math.abs(x - width / 2) < Math.abs(nearest - width / 2) ? x : nearest,
    );
    context.beginPath();
    context.roundRect(center - 4, y - 3, 8, valveHeight + 3, 2);
    context.fill();
    break;
  }
  const mask = context.getImageData(0, 0, width, height).data;
  const distance = distanceToEdge(mask, width, height);
  const farthest = distance.reduce(
    (maximum, value) => Math.max(maximum, value),
    1,
  );
  const step = 2;
  const columns = Math.floor(width / step);
  const rows = Math.floor(height / step);
  const vertices: number[] = [];
  const indices: number[] = [];
  const indexedVertices = new Map<string, number>();
  const depth = THREE.MathUtils.clamp((farthest / capHeight) * 0.96, 0.1, 0.21);

  function isInside(x: number, y: number) {
    if (x < 0 || y < 0 || x >= columns || y >= rows) return false;
    return mask[((y * step + 1) * width + x * step + 1) * 4 + 3] > 127;
  }

  function vertex(x: number, y: number, side: number) {
    const key = `${x}:${y}:${side}`;
    const existing = indexedVertices.get(key);
    if (existing !== undefined) return existing;
    const px = x * step;
    const py = y * step;
    const d =
      distance[Math.min(height - 1, py) * width + Math.min(width - 1, px)] /
      farthest;
    // A rounded cross-section gives the foil a sealed rim and inflated middle.
    // Short folds near the rim catch the studio reflections as the balloon moves.
    const puff = Math.sqrt(Math.max(0, 1 - (1 - d) ** 2));
    const folds =
      (Math.sin(px * 0.57 + py * 0.26 + Math.sin(py * 0.16) * 2) * 0.007 +
        Math.sin(py * 0.85 - px * 0.31) * 0.0035) *
      Math.exp(-d * 3.5) *
      puff;
    const heightAtPoint = 0.012 + depth * puff + folds;
    const index = vertices.length / 3;
    vertices.push(
      (px - width / 2) / capHeight,
      (height / 2 - py) / capHeight,
      side * heightAtPoint,
    );
    indexedVertices.set(key, index);
    return index;
  }

  function quad(a: number, b: number, c: number, d: number) {
    indices.push(a, b, c, a, c, d);
  }

  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < columns; x++) {
      if (!isInside(x, y)) continue;
      const a = vertex(x, y, 1);
      const b = vertex(x, y + 1, 1);
      const c = vertex(x + 1, y + 1, 1);
      const d = vertex(x + 1, y, 1);
      const aa = vertex(x, y, -1);
      const bb = vertex(x, y + 1, -1);
      const cc = vertex(x + 1, y + 1, -1);
      const dd = vertex(x + 1, y, -1);
      quad(a, b, c, d);
      quad(dd, cc, bb, aa);
      if (!isInside(x - 1, y)) quad(aa, bb, b, a);
      if (!isInside(x + 1, y)) quad(d, c, cc, dd);
      if (!isInside(x, y - 1)) quad(a, d, dd, aa);
      if (!isInside(x, y + 1)) quad(bb, cc, c, b);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(vertices, 3),
  );
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  return { geometry, width: (width - 8) / capHeight };
}

function FoilLetters({ reducedMotion }: { reducedMotion: boolean }) {
  const { gl, get, size, invalidate } = useThree();
  const letters = useMemo(() => {
    const unique = new Map<string, Balloon>();
    return WORDS.map((word) =>
      Array.from(word, (letter) => {
        let balloon = unique.get(letter);
        if (!balloon) {
          balloon = createBalloon(letter);
          unique.set(letter, balloon);
        }
        return balloon;
      }),
    );
  }, []);
  const meshes = useRef<THREE.Mesh[]>([]);
  const material = useMemo(
    () =>
      new THREE.MeshPhysicalMaterial({
        color: new THREE.Color("#d6d8dd"),
        metalness: 1,
        roughness: 0.16,
        clearcoat: 0.28,
        clearcoatRoughness: 0.13,
        envMapIntensity: 1.18,
      }),
    [],
  );

  const stacked = size.width < 1100;
  const layout = useMemo(() => {
    const wordScales = [stacked ? 1.27 : 1, 1];
    const wordWidths = letters.map(
      (word, index) =>
        (word.reduce((sum, balloon) => sum + balloon.width, 0) +
          (word.length - 1) * LETTER_GAP) *
        wordScales[index],
    );
    const width = stacked
      ? Math.max(...wordWidths)
      : wordWidths[0] + wordWidths[1] + WORD_GAP;
    const positions: {
      balloon: Balloon;
      position: [number, number, number];
      scale: number;
    }[] = [];
    for (const [wordIndex, word] of letters.entries()) {
      let x = stacked
        ? -wordWidths[wordIndex] / 2
        : -width / 2 + (wordIndex ? wordWidths[0] + WORD_GAP : 0);
      const y = stacked ? (wordIndex === 0 ? 0.73 : -0.72) : 0;
      const scale = wordScales[wordIndex];
      for (const balloon of word) {
        const position: [number, number, number] = [
          x + (balloon.width * scale) / 2,
          y,
          0,
        ];
        x += (balloon.width + LETTER_GAP) * scale;
        positions.push({ balloon, position, scale });
      }
    }
    return { positions, width, height: stacked ? 2.88 : 1.35 };
  }, [letters, stacked]);

  useLayoutEffect(() => {
    const { camera } = get();
    if (!(camera instanceof THREE.OrthographicCamera)) return;
    camera.zoom = Math.min(
      (size.width - 12) / layout.width,
      (size.height - 10) / layout.height,
    );
    camera.updateProjectionMatrix();
    invalidate();
  }, [get, size.width, size.height, layout.width, layout.height, invalidate]);

  useEffect(() => {
    const { scene } = get();
    const pmrem = new THREE.PMREMGenerator(gl);
    const room = new RoomEnvironment();
    room.traverse((object) => {
      if (
        object instanceof THREE.Mesh &&
        object.material instanceof THREE.MeshStandardMaterial &&
        object.material.side === THREE.BackSide
      ) {
        object.material.color.set("#777980");
      }
    });
    const environment = pmrem.fromScene(room, 0.025);
    scene.environment = environment.texture;
    invalidate();
    room.dispose();
    pmrem.dispose();
    return () => {
      scene.environment = null;
      environment.dispose();
    };
  }, [gl, get, invalidate]);

  useEffect(
    () => () => {
      for (const letter of new Set(letters.flat())) letter.geometry.dispose();
      material.dispose();
    },
    [letters, material],
  );

  useFrame(({ clock }) => {
    if (reducedMotion) return;
    const time = clock.elapsedTime;
    layout.positions.forEach(({ position }, index) => {
      const mesh = meshes.current[index];
      if (!mesh) return;
      const phase = index * 1.28;
      mesh.position.y = position[1] + Math.sin(time * 0.85 + phase) * 0.037;
      mesh.rotation.y = Math.sin(time * 0.58 + phase) * 0.1;
      mesh.rotation.z = Math.sin(time * 0.75 + phase) * 0.028;
    });
  });

  return (
    <group>
      {layout.positions.map(({ balloon, position, scale }, index) => (
        <mesh
          key={index}
          ref={(mesh) => {
            if (mesh) meshes.current[index] = mesh;
          }}
          geometry={balloon.geometry}
          material={material}
          position={position}
          scale={scale}
        />
      ))}
    </group>
  );
}

export function ChristmasBalloonTitle({
  quality,
  reducedMotion,
}: {
  quality: QualityLevel;
  reducedMotion: boolean;
}) {
  return (
    <Canvas
      aria-hidden="true"
      orthographic
      camera={{ position: [0, 0, 8], zoom: 60, near: 0.1, far: 30 }}
      dpr={[1, quality === "high" ? 1.75 : 1.35]}
      gl={{ alpha: true, antialias: true, powerPreference: "high-performance" }}
      frameloop={reducedMotion ? "demand" : "always"}
      fallback={
        <span className="completion-foil-fallback">Marry Christmas!</span>
      }
    >
      <ambientLight intensity={0.2} />
      <FoilLetters reducedMotion={reducedMotion} />
    </Canvas>
  );
}
