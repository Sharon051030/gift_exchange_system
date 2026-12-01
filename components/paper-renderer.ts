import * as THREE from "three";
import {
  paperEdges,
  paperTriangles,
  paperVertices,
  type PaperPoint,
} from "@/lib/paper-tear";

export type Scrap = {
  cells: number[];
  edges: ReturnType<typeof paperEdges>;
  origin: PaperPoint;
  direction: PaperPoint;
  born: number;
};

export type PaperFrame = {
  removed: ReadonlySet<number>;
  edges: ReturnType<typeof paperEdges>;
  scraps: Scrap[];
  grab: { start: PaperPoint; current: PaperPoint } | null;
  time: number;
  reducedMotion: boolean;
};

const allCells = paperTriangles.map((_, id) => id);
const margin = 0.36;
const fieldScale = 1 + 2 * margin;

function scrapPose(scrap: Scrap, frame: PaperFrame) {
  const age = frame.reducedMotion
    ? 1
    : Math.min(1, (frame.time - scrap.born) / 660);
  const travel = 0.23 + 0.77 * (1 - (1 - age) ** 3);
  const side = scrap.direction.x || (scrap.origin.x < 0.5 ? -0.75 : 0.75);
  const turn = (0.35 + scrap.origin.y * 0.52) * travel * Math.sign(side);
  return {
    x: scrap.origin.x + (side * 0.29 + (scrap.origin.x - 0.5) * 0.22) * travel,
    y: scrap.origin.y + (scrap.direction.y * 0.24 + 0.18 * age * age) * travel,
    spin: turn,
    tilt: (1.18 + scrap.origin.x * 1.2) * travel,
    lift: Math.sin(Math.PI * travel) * 54 + 10,
  };
}

type Projection = (point: PaperPoint) => [number, number, number];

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

function scrapProjection(scrap: Scrap, frame: PaperFrame): Projection {
  const pose = scrapPose(scrap, frame);
  const sin = Math.sin(pose.spin);
  const cos = Math.cos(pose.spin);
  return ({ x, y }) => {
    const dx = x - scrap.origin.x;
    const dy = y - scrap.origin.y;
    const angle = pose.tilt + dy * 5;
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
  renderer.setPixelRatio(Math.min(1.6, window.devicePixelRatio || 1));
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
  const ratio = width / height;
  const crop = new THREE.Vector2(Math.min(1, ratio), Math.min(1, 1 / ratio));
  const material = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { paper: { value: texture }, crop: { value: crop } },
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
      "uniform vec2 crop;\n" +
      "varying vec2 inkUv;\n" +
      "varying vec3 paperPosition;\n" +
      "void main() {\n" +
      "  vec3 normal = normalize(cross(dFdx(paperPosition), dFdy(paperPosition)));\n" +
      "  vec2 uv = (inkUv - .5) * crop + .5;\n" +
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

  return {
    render(frame: PaperFrame) {
      let vertex = 0;
      let edgeVertex = 0;
      function patch(
        cells: Iterable<number>,
        outline: ReturnType<typeof paperEdges>,
        project: Projection,
        offset = 0,
      ) {
        for (const id of cells) {
          for (const index of paperTriangles[id].vertices) {
            const point = paperVertices[index];
            const [x, y, z] = project(point);
            coordinates.setXYZ(vertex, x * width, -y * height, z + offset);
            uv.setXY(vertex++, point.x, 1 - point.y);
          }
        }
        for (const edge of outline) {
          for (const index of edge) {
            const [x, y, z] = project(paperVertices[index]);
            edgePoints.setXYZ(
              edgeVertex++,
              x * width,
              -y * height,
              z + offset + 0.2,
            );
          }
        }
      }

      patch(
        allCells.filter((id) => !frame.removed.has(id)),
        frame.edges,
        sheetProjection(frame),
      );
      for (const scrap of frame.scraps)
        patch(scrap.cells, scrap.edges, scrapProjection(scrap, frame), 18);
      geometry.setDrawRange(0, vertex);
      edgeGeometry.setDrawRange(0, edgeVertex);
      coordinates.needsUpdate = uv.needsUpdate = edgePoints.needsUpdate = true;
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
  const dpr = Math.min(1.6, window.devicePixelRatio || 1);
  canvas.width = Math.round(width * fieldScale * dpr);
  canvas.height = Math.round(height * fieldScale * dpr);
  const crop = Math.max(
    width / image.naturalWidth,
    height / image.naturalHeight,
  );
  const drawWidth = image.naturalWidth * crop;
  const drawHeight = image.naturalHeight * crop;
  const patternX = (width - drawWidth) / 2;
  const patternY = (height - drawHeight) / 2;
  const ink = () =>
    context.drawImage(image, patternX, patternY, drawWidth, drawHeight);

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

  return {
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
      context.clip(path(allCells.filter((id) => !frame.removed.has(id))));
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
        context.rotate(pose.spin);
        const flip = Math.cos(pose.tilt);
        context.scale(flip, 1);
        context.translate(-scrap.origin.x * width, -scrap.origin.y * height);
        context.save();
        context.clip(path(scrap.cells));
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
