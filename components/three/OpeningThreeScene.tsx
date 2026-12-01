"use client";

import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import {
  createOrbitHalo,
  createSparkMaterial,
  updateOpeningLights,
} from "./opening-light-effects";
import {
  createContactTexture,
  paperCanvas,
  readOpeningPalette,
  seededRandom,
} from "./opening-materials";
import { createChristmasModel } from "./opening-models";
import type { QualityLevel } from "./visual-preferences";

type OpeningSceneProps = {
  quality: QualityLevel;
  reducedMotion: boolean;
  inView: boolean;
  onSceneReady: (grain: string) => void;
};

const FRAME_HEIGHT = 7;
const QUALITY = {
  high: { dpr: 1.65, motes: 220 },
  standard: { dpr: 1.35, motes: 170 },
  low: { dpr: 1, motes: 76 },
} as const;

function fitCamera(camera: THREE.Camera, height: number) {
  if (camera instanceof THREE.OrthographicCamera) {
    camera.zoom = height / FRAME_HEIGHT;
    camera.updateProjectionMatrix();
  }
}

function garlandPoint(t: number, point: THREE.Vector3) {
  const angle = t * Math.PI * 7.3 + 1.9;
  const radius = 0.43 + t * 1.8;
  return point.set(
    Math.cos(angle) * radius,
    2.33 - t * 3.97,
    Math.sin(angle) * radius,
  );
}

function createOpeningAssets(count: number) {
  const palette = readOpeningPalette();
  const grain = paperCanvas();
  const paper = new THREE.CanvasTexture(grain);
  paper.wrapS = paper.wrapT = THREE.RepeatWrapping;
  paper.colorSpace = THREE.SRGBColorSpace;
  paper.anisotropy = 4;
  const contact = createContactTexture();
  const model = createChristmasModel(palette, paper, contact);
  const halo = createOrbitHalo(garlandPoint);
  const sparkMaterial = createSparkMaterial();
  const random = seededRandom(491);
  const sparkSeeds = Array.from({ length: count }, (_, index) => ({
    phase: random(),
    x: random() * 2 - 1,
    y: random() * 2 - 1,
    depth: random(),
    spread: index % 3 ? 0.11 + random() * 0.22 : 0.25 + random() * 0.61,
  }));
  const sparkStyle = new THREE.Float32BufferAttribute(
    sparkSeeds.flatMap(({ phase, depth, x }, index) => [
      index % 11 === 0 ? 0.76 + depth * 0.24 : depth ** 2 * 0.63,
      phase * Math.PI * 2,
      1.0 + (1 + x) * 1.85,
    ]),
    3,
  );
  return {
    grain: grain.toDataURL("image/png"),
    paper,
    contact,
    model,
    halo,
    sparkMaterial,
    sparkStyle,
    sparkSeeds,
  };
}

function makePoints(count: number) {
  return new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(
    THREE.DynamicDrawUsage,
  );
}

function updatePoints(points: THREE.BufferAttribute) {
  points.needsUpdate = true;
}

function OpeningWorld({
  quality,
  reducedMotion,
  onSceneReady,
}: OpeningSceneProps) {
  const size = useThree((state) => state.size);
  const camera = useThree((state) => state.camera);
  const count = QUALITY[quality].motes;
  const assets = useMemo(() => createOpeningAssets(count), [count]);
  const particles = useMemo(() => makePoints(count), [count]);
  const destination = useMemo(() => new THREE.Vector3(), []);
  const readyRef = useRef(false);
  const width = (size.width / Math.max(1, size.height)) * FRAME_HEIGHT;
  const mobile = size.width <= 760;
  const artScale = mobile
    ? Math.min(0.54, width / 5.15)
    : Math.min(1.07, (width * 0.51) / 4.7);
  const artX = mobile ? 0 : width * 0.247;
  const artY = mobile ? 1.5 : -0.22;

  useLayoutEffect(() => {
    // Match framing to the viewport only on resize. Animation never touches the camera.
    fitCamera(camera, size.height);
  }, [camera, size.height]);

  useEffect(
    () => () => {
      const geometries = new Set<THREE.BufferGeometry>([assets.halo.geometry]);
      const materials = new Set<THREE.Material>([
        assets.halo.material,
        assets.sparkMaterial,
      ]);
      assets.model.group.traverse((part) => {
        if (part instanceof THREE.Mesh) {
          geometries.add(part.geometry);
          if (part.material instanceof THREE.Material)
            materials.add(part.material);
        }
      });
      geometries.forEach((geometry) => geometry.dispose());
      materials.forEach((material) => material.dispose());
      for (const texture of [assets.paper, assets.contact]) texture.dispose();
    },
    [assets],
  );

  useFrame(({ clock, gl }) => {
    const time = reducedMotion ? 0 : clock.elapsedTime;
    updateOpeningLights(
      assets.sparkMaterial,
      assets.halo.material,
      time,
      gl.getPixelRatio(),
      0,
      1,
    );
    for (let i = 0; i < count; i++) {
      const seed = assets.sparkSeeds[i];
      const drift = Math.sin(time * 1.6 + seed.depth * 10) * 0.034;
      garlandPoint(
        THREE.MathUtils.clamp(seed.phase + drift, 0, 1),
        destination,
      );
      particles.setXYZ(
        i,
        artX + (destination.x + seed.x * seed.spread * 0.75) * artScale,
        artY + (destination.y + seed.y * seed.spread * 0.75) * artScale,
        (destination.z + 0.22 + seed.depth * seed.spread) * artScale,
      );
    }
    updatePoints(particles);
    if (!readyRef.current) {
      readyRef.current = true;
      onSceneReady(assets.grain);
    }
  });

  return (
    <>
      <hemisphereLight args={["#fff3d3", "#896344", 1.05]} />
      <ambientLight color="#ffe6b8" intensity={0.22} />
      <directionalLight
        position={[-5.8, 7, 4.5]}
        intensity={4.15}
        color="#ffedc0"
        castShadow={quality !== "low"}
        shadow-mapSize={[1024, 1024]}
        shadow-camera-left={-8}
        shadow-camera-right={8}
        shadow-camera-top={8}
        shadow-camera-bottom={-8}
        shadow-camera-far={28}
        shadow-normalBias={0.028}
        shadow-bias={-0.0003}
        shadow-radius={3}
      />
      <directionalLight position={[3, 2, 4]} intensity={0.46} color="#f2dfb1" />
      <group position={[artX, artY, 0]} scale={artScale}>
        <group rotation={[0.15, 0, 0]}>
          <primitive object={assets.model.group} />
        </group>
        <mesh
          geometry={assets.halo.geometry}
          material={assets.halo.material}
          renderOrder={1}
        />
      </group>
      <points
        material={assets.sparkMaterial}
        frustumCulled={false}
        renderOrder={2}
      >
        <bufferGeometry>
          <primitive object={particles} attach="attributes-position" />
          <primitive object={assets.sparkStyle} attach="attributes-spark" />
        </bufferGeometry>
      </points>
    </>
  );
}

const OPENING_CAMERA = {
  position: [0, 0, 12] as [number, number, number],
  near: 0.1,
  far: 32,
};

export function OpeningThreeScene(props: OpeningSceneProps) {
  return (
    <div className="opening-three-scene" aria-hidden="true">
      <Canvas
        orthographic
        camera={OPENING_CAMERA}
        dpr={QUALITY[props.quality].dpr}
        shadows={props.quality === "low" ? false : "percentage"}
        gl={{ antialias: true, alpha: true }}
        frameloop={props.reducedMotion || !props.inView ? "demand" : "always"}
      >
        <OpeningWorld {...props} />
      </Canvas>
    </div>
  );
}
