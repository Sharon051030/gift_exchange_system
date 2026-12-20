import * as THREE from "three";
import {
  PAPER_TEAR,
  paperEdges,
  paperTriangles,
  paperVertices,
  type PaperPoint,
} from "@/lib/paper-tear";

export type PaperField = {
  left: number;
  right: number;
  top: number;
  bottom: number;
};

export type Scrap = {
  cells: number[];
  edges: ReturnType<typeof paperEdges>;
  origin: PaperPoint;
  direction: PaperPoint;
  born: number;
  moved?: { position: PaperPoint; age: number; held: boolean };
};

export type PaperFrame = {
  intact: number[];
  edges: ReturnType<typeof paperEdges>;
  scraps: Scrap[];
  grab: { start: PaperPoint; current: PaperPoint } | null;
  time: number;
  field: PaperField;
  reducedMotion: boolean;
};

const { margin, scatterMs } = PAPER_TEAR;
const fieldScale = 1 + 2 * margin;
type Projection = (point: PaperPoint) => [number, number, number];

// Fit the entire design inside the paper and extend its edge colours into
// any extra space, without changing the design's original aspect ratio.
export function paperTextureFit(
  width: number,
  height: number,
  imageWidth: number,
  imageHeight: number,
) {
  const ratio = width / height / (imageWidth / imageHeight);
  return { x: Math.max(1, ratio), y: Math.max(1, 1 / ratio) };
}

function keepInField(point: PaperPoint, field: PaperField): PaperPoint {
  return {
    x: Math.max(field.left, Math.min(field.right, point.x)),
    y: Math.max(field.top, Math.min(field.bottom, point.y)),
  };
}

export function parkScrap(point: PaperPoint, field: PaperField): PaperPoint {
  const clipped = keepInField(point, field);
  if (
    clipped.x <= 0.13 ||
    clipped.x >= 0.87 ||
    clipped.y <= 0.12 ||
    clipped.y >= 0.88
  )
    return clipped;
  const options = [
    { x: Math.max(field.left, -0.1), y: clipped.y },
    { x: Math.min(field.right, 1.1), y: clipped.y },
    { x: clipped.x, y: Math.max(field.top, -0.08) },
    { x: clipped.x, y: Math.min(field.bottom, 1.08) },
  ];
  return options.reduce((best, option) =>
    Math.hypot(option.x - clipped.x, option.y - clipped.y) <
    Math.hypot(best.x - clipped.x, best.y - clipped.y)
      ? option
      : best,
  );
}

function scatterTarget(scrap: Scrap, field: PaperField): PaperPoint {
  const { origin, direction } = scrap;
  const right = Math.abs(direction.x) > 0.25 ? direction.x > 0 : origin.x > 0.5;
  const bottom =
    Math.abs(direction.y) > 0.25 ? direction.y > 0 : origin.y > 0.5;
  const across = right ? field.right - 1 : -field.left;
  if (
    across >= 0.14 ||
    (Math.abs(direction.x) > 0.65 && Math.abs(direction.y) < 0.5)
  ) {
    return keepInField(
      {
        x: right ? 1.14 + origin.y * 0.1 : -0.14 - origin.y * 0.1,
        y: origin.y + direction.y * 0.12,
      },
      field,
    );
  }
  return keepInField(
    { x: origin.x + direction.x * 0.13, y: bottom ? 1.13 : -0.13 },
    field,
  );
}

export function scrapPose(scrap: Scrap, frame: PaperFrame) {
  const age =
    scrap.moved?.age ??
    (frame.reducedMotion
      ? 1
      : Math.max(0, Math.min(1, (frame.time - scrap.born) / scatterMs)));
  const travel = 0.66 + 0.34 * (1 - (1 - age) ** 3);
  const target = scatterTarget(scrap, frame.field);
  const position = scrap.moved?.position ?? {
    x: scrap.origin.x + (target.x - scrap.origin.x) * travel,
    y: scrap.origin.y + (target.y - scrap.origin.y) * travel,
  };
  const side = target.x < scrap.origin.x ? -1 : 1;
  return {
    ...position,
    age,
    spin: (0.3 + scrap.origin.y * 0.46) * travel * side,
    tilt: (0.35 + (scrap.origin.x * 1.9 + scrap.origin.y * 0.8)) * travel,
    lift: scrap.moved?.held ? 72 : Math.sin(Math.PI * travel) * 40 + 10,
  };
}

function pickScrap(point: PaperPoint, frame: PaperFrame, flatten = false) {
  for (let i = frame.scraps.length - 1; i >= 0; i--) {
    const scrap = frame.scraps[i];
    const pose = scrapPose(scrap, frame);
    if (Math.abs(point.x - pose.x) > 0.47 || Math.abs(point.y - pose.y) > 0.47)
      continue;
    const project = scrapProjection(scrap, frame, flatten);
    for (const id of scrap.cells) {
      const [a, b, c] = paperTriangles[id].vertices.map((vertex) =>
        project(paperVertices[vertex]),
      );
      const ab =
        (b[0] - a[0]) * (point.y - a[1]) - (b[1] - a[1]) * (point.x - a[0]);
      const bc =
        (c[0] - b[0]) * (point.y - b[1]) - (c[1] - b[1]) * (point.x - b[0]);
      const ca =
        (a[0] - c[0]) * (point.y - c[1]) - (a[1] - c[1]) * (point.x - c[0]);
      if ((ab >= 0 && bc >= 0 && ca >= 0) || (ab <= 0 && bc <= 0 && ca <= 0))
        return scrap;
    }
  }
  return null;
}

function sheetProjection(frame: PaperFrame): Projection {
  const grab = frame.grab;
  if (!grab || frame.reducedMotion) return (point) => [point.x, point.y, 0];
  const dx = grab.current.x - grab.start.x;
  const dy = grab.current.y - grab.start.y;
  const tension = Math.min(1, Math.hypot(dx, dy) * 18);
  return (point) => {
    const reach = Math.max(
      0,
      1 - Math.hypot(point.x - grab.start.x, point.y - grab.start.y) / 0.27,
    );
    return [
      point.x + dx * 0.21 * reach,
      point.y + dy * 0.21 * reach,
      Math.sin(reach * Math.PI * 0.75) * tension * 33,
    ];
  };
}

function scrapProjection(
  scrap: Scrap,
  frame: PaperFrame,
  flatten = false,
): Projection {
  const pose = scrapPose(scrap, frame);
  const sin = Math.sin(pose.spin);
  const cos = Math.cos(pose.spin);
  return ({ x, y }) => {
    const dx = x - scrap.origin.x;
    const dy = y - scrap.origin.y;
    const angle = pose.tilt + (flatten ? 0 : dy * 2.9);
    const curl = dx * Math.cos(angle);
    return [
      pose.x + curl * cos - dy * sin,
      pose.y + curl * sin + dy * cos,
      pose.lift + dx * Math.sin(angle) * 280,
    ];
  };
}

export function createThreePaper(
  canvas: HTMLCanvasElement,
  image: HTMLImageElement,
  width: number,
  height: number,
) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
  });
  renderer.setPixelRatio(
    Math.min(
      1.5,
      window.devicePixelRatio || 1,
      Math.sqrt(900_000 / (width * height * fieldScale ** 2)),
    ),
  );
  renderer.setSize(width * fieldScale, height * fieldScale, false);
  renderer.setClearColor(0x000000, 0);
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(
    -width * margin,
    width * (1 + margin),
    height * margin,
    -height * (1 + margin),
    1,
    2000,
  );
  camera.position.z = 600;
  const texture = new THREE.Texture(image);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  const { x, y } = paperTextureFit(
    width,
    height,
    image.naturalWidth,
    image.naturalHeight,
  );
  const fit = new THREE.Vector2(x, y);
  const material = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { paper: { value: texture }, fit: { value: fit } },
    vertexShader:
      "" +
      "varying vec2 inkUv;\n" +
      "varying vec3 paperPosition;\n" +
      "void main() {\n" +
      "  inkUv = uv; paperPosition = position;\n" +
      "  gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);\n" +
      "}\n",
    fragmentShader:
      "" +
      "uniform sampler2D paper;\n" +
      "uniform vec2 fit;\n" +
      "varying vec2 inkUv;\n" +
      "varying vec3 paperPosition;\n" +
      "void main() {\n" +
      "  vec3 normal = normalize(cross(dFdx(paperPosition), dFdy(paperPosition)));\n" +
      "  vec2 uv = clamp((inkUv - .5) * fit + .5, 0., 1.);\n" +
      "  vec3 printInk = texture2D(paper, uv).rgb;\n" +
      "  vec3 paperBack = vec3(.84,.77,.64) + printInk * .075;\n" +
      "  float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898,78.233))) * 43758.5453);\n" +
      "  float fold = .61 + .41 * max(0., dot(normal,normalize(vec3(-.45,.58,.84))));\n" +
      "  vec3 tone = gl_FrontFacing ? printInk : paperBack;\n" +
      "  gl_FragColor = vec4(tone * (fold + .019 * grain), 1.);\n" +
      "  #include <colorspace_fragment>\n" +
      "}\n",
  });
  const geometry = new THREE.BufferGeometry();
  const coordinates = new THREE.BufferAttribute(
    new Float32Array(paperTriangles.length * 9),
    3,
  ).setUsage(THREE.DynamicDrawUsage);
  const uv = new THREE.BufferAttribute(
    new Float32Array(paperTriangles.length * 6),
    2,
  ).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute("position", coordinates);
  geometry.setAttribute("uv", uv);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  scene.add(mesh);

  const edgeGeometry = new THREE.BufferGeometry();
  const edgePoints = new THREE.BufferAttribute(
    new Float32Array(paperTriangles.length * 18),
    3,
  ).setUsage(THREE.DynamicDrawUsage);
  edgeGeometry.setAttribute("position", edgePoints);
  const edgeMaterial = new THREE.LineBasicMaterial({
    color: 0xffeacf,
    transparent: true,
    opacity: 0.76,
  });
  const edges = new THREE.LineSegments(edgeGeometry, edgeMaterial);
  edges.frustumCulled = false;
  scene.add(edges);

  let previousOutline: PaperFrame["edges"] | null = null;
  const projected = new Float32Array(paperVertices.length * 3);
  const calculated = new Uint32Array(paperVertices.length);
  let projectionId = 0;
  return {
    pick: pickScrap,
    render(frame: PaperFrame) {
      const topologyChanged = frame.edges !== previousOutline;
      previousOutline = frame.edges;
      let vertex = 0;
      let edgeVertex = 0;
      function patch(
        cells: Iterable<number>,
        outline: ReturnType<typeof paperEdges>,
        project: Projection,
        offset = 0,
      ) {
        projectionId++;
        function writeVertex(
          buffer: THREE.BufferAttribute,
          to: number,
          index: number,
          depth = 0,
        ) {
          const position = index * 3;
          if (calculated[index] !== projectionId) {
            calculated[index] = projectionId;
            const [x, y, z] = project(paperVertices[index]);
            projected[position] = x * width;
            projected[position + 1] = -y * height;
            projected[position + 2] = z + offset;
          }
          buffer.setXYZ(
            to,
            projected[position],
            projected[position + 1],
            projected[position + 2] + depth,
          );
        }
        for (const id of cells) {
          for (const index of paperTriangles[id].vertices) {
            const point = paperVertices[index];
            writeVertex(coordinates, vertex, index);
            if (topologyChanged) uv.setXY(vertex, point.x, 1 - point.y);
            vertex++;
          }
        }
        for (const edge of outline) {
          for (const index of edge) {
            writeVertex(edgePoints, edgeVertex++, index, 0.2);
          }
        }
      }

      patch(frame.intact, frame.edges, sheetProjection(frame));
      for (const scrap of frame.scraps)
        patch(
          scrap.cells,
          scrap.edges,
          scrapProjection(scrap, frame),
          scrap.moved?.held ? 60 : 18,
        );
      geometry.setDrawRange(0, vertex);
      edgeGeometry.setDrawRange(0, edgeVertex);
      coordinates.needsUpdate = edgePoints.needsUpdate = true;
      if (topologyChanged) uv.needsUpdate = true;
      renderer.render(scene, camera);
    },
    dispose(releaseContext = false) {
      geometry.dispose();
      edgeGeometry.dispose();
      material.dispose();
      edgeMaterial.dispose();
      texture.dispose();
      renderer.dispose();
      if (releaseContext) renderer.forceContextLoss();
    },
  };
}

export function createCanvasPaper(
  canvas: HTMLCanvasElement,
  image: HTMLImageElement,
  width: number,
  height: number,
) {
  const drawingContext = canvas.getContext("2d");
  if (!drawingContext) return null;
  const context = drawingContext;
  const dpr = Math.min(
    1.4,
    window.devicePixelRatio || 1,
    Math.sqrt(720_000 / (width * height * fieldScale ** 2)),
  );
  canvas.width = Math.round(width * fieldScale * dpr);
  canvas.height = Math.round(height * fieldScale * dpr);
  const fit = paperTextureFit(
    width,
    height,
    image.naturalWidth,
    image.naturalHeight,
  );
  const drawWidth = width / fit.x;
  const drawHeight = height / fit.y;
  const patternX = (width - drawWidth) / 2;
  const patternY = (height - drawHeight) / 2;
  const ink = () => {
    // Extend only the outermost source pixels; the printed image itself is
    // scaled uniformly and remains completely visible.
    if (patternX > 0) {
      context.drawImage(
        image,
        0,
        0,
        1,
        image.naturalHeight,
        0,
        0,
        patternX,
        height,
      );
      context.drawImage(
        image,
        image.naturalWidth - 1,
        0,
        1,
        image.naturalHeight,
        patternX + drawWidth,
        0,
        patternX,
        height,
      );
    } else if (patternY > 0) {
      context.drawImage(
        image,
        0,
        0,
        image.naturalWidth,
        1,
        0,
        0,
        width,
        patternY,
      );
      context.drawImage(
        image,
        0,
        image.naturalHeight - 1,
        image.naturalWidth,
        1,
        0,
        patternY + drawHeight,
        width,
        patternY,
      );
    }
    context.drawImage(image, patternX, patternY, drawWidth, drawHeight);
  };

  function path(cells: number[]) {
    const shape = new Path2D();
    for (const id of cells) {
      const [a, b, c] = paperTriangles[id].vertices.map(
        (index) => paperVertices[index],
      );
      shape.moveTo(a.x * width, a.y * height);
      shape.lineTo(b.x * width, b.y * height);
      shape.lineTo(c.x * width, c.y * height);
      shape.closePath();
    }
    return shape;
  }

  function edgeLine(edges: ReturnType<typeof paperEdges>) {
    context.beginPath();
    for (const [a, b] of edges) {
      const start = paperVertices[a];
      const end = paperVertices[b];
      context.moveTo(start.x * width, start.y * height);
      context.lineTo(end.x * width, end.y * height);
    }
    context.strokeStyle = "#eddcb9";
    context.lineWidth = 1.1;
    context.stroke();
  }

  const paths = new WeakMap<number[], { count: number; path: Path2D }>();
  function cachedPath(cells: number[]) {
    const cached = paths.get(cells);
    if (cached?.count === cells.length) return cached.path;
    const current = path(cells);
    paths.set(cells, { count: cells.length, path: current });
    return current;
  }

  return {
    pick: (point: PaperPoint, frame: PaperFrame) =>
      pickScrap(point, frame, true),
    render(frame: PaperFrame) {
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.setTransform(
        dpr,
        0,
        0,
        dpr,
        margin * width * dpr,
        margin * height * dpr,
      );
      context.save();
      context.clip(cachedPath(frame.intact));
      ink();
      if (frame.grab && !frame.reducedMotion) {
        const { current } = frame.grab;
        const x = current.x * width;
        const y = current.y * height;
        const shade = context.createRadialGradient(
          x - 8,
          y - 10,
          0,
          x,
          y,
          width * 0.2,
        );
        shade.addColorStop(0, "#fff0cc80");
        shade.addColorStop(0.46, "#38200b45");
        shade.addColorStop(1, "#38200b00");
        context.fillStyle = shade;
        context.fillRect(0, 0, width, height);
      }
      context.restore();
      edgeLine(frame.edges);
      for (const scrap of frame.scraps) {
        const pose = scrapPose(scrap, frame);
        context.save();
        context.translate(pose.x * width, pose.y * height);
        const flip = Math.cos(pose.tilt);
        const sin = Math.sin(pose.spin);
        const cos = Math.cos(pose.spin);
        context.transform(
          cos * flip,
          (sin * flip * height) / width,
          (-sin * width) / height,
          cos,
          0,
          0,
        );
        context.translate(-scrap.origin.x * width, -scrap.origin.y * height);
        context.save();
        context.clip(cachedPath(scrap.cells));
        ink();
        if (flip < 0) {
          context.fillStyle = "#f4e9d6e6";
          context.fillRect(0, 0, width, height);
        }
        const fold = context.createLinearGradient(
          (scrap.origin.x - 0.1) * width,
          0,
          (scrap.origin.x + 0.09) * width,
          0,
        );
        fold.addColorStop(0, "#34252060");
        fold.addColorStop(0.47, "#fff8dd60");
        fold.addColorStop(0.68, "#fff5d200");
        fold.addColorStop(1, "#38271b65");
        context.fillStyle = fold;
        context.fillRect(0, 0, width, height);
        context.restore();
        edgeLine(scrap.edges);
        context.restore();
      }
    },
    dispose() {},
  };
}
