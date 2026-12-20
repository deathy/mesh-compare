import * as THREE from "three";

/**
 * Per-triangle surface samples for color statistics. Areas are in squared file
 * units (mm² when the file uses millimetres). Colors are sRGB in 0–1 and CIELAB.
 */
export interface SurfaceSamples {
  /** Area of each triangle. */
  area: Float32Array;
  totalArea: number;
  /** sRGB per triangle (3 values each), or null when the mesh has no color. */
  rgb: Float32Array | null;
  /** CIELAB per triangle (3 values each), or null when the mesh has no color. */
  lab: Float32Array | null;
  /** Meshes in triangle order, for painting classes back onto the surface. */
  parts: SurfacePart[];
}

export interface SurfacePart {
  mesh: THREE.Mesh;
  /** Index of this part's first triangle in the sample arrays. */
  offset: number;
  triangles: number;
}

export interface ColorClass {
  lab: [number, number, number];
  /** Area-weighted mean sRGB of the members (0–1), for display. */
  rgb: [number, number, number];
  label?: string;
}

/**
 * How triangles are assigned to classes: the nearest cluster color, or a fixed
 * CIELAB redness (a*) threshold that splits pink surface from everything else.
 */
export type PaletteRule = { kind: "nearest" } | { kind: "redness"; threshold: number };

export interface Palette {
  classes: ColorClass[];
  rule: PaletteRule;
}

export const EMPTY_PALETTE: Palette = { classes: [], rule: { kind: "nearest" } };

export interface ColorBreakdown {
  labels: Uint8Array;
  /** Area per class, aligned with the palette. */
  areas: number[];
  totalArea: number;
}

const srgbToLinear = (value: number) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
const linearToSrgb = (value: number) =>
  value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;

export function srgbToLab(r: number, g: number, b: number): [number, number, number] {
  const lr = srgbToLinear(r);
  const lg = srgbToLinear(g);
  const lb = srgbToLinear(b);
  const x = (0.4124 * lr + 0.3576 * lg + 0.1805 * lb) / 0.95047;
  const y = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
  const z = (0.0193 * lr + 0.1192 * lg + 0.9505 * lb) / 1.08883;
  const f = (value: number) => (value > 216 / 24389 ? Math.cbrt(value) : (24389 / 27 * value + 16) / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

interface TexturePixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

const texturePixelCache = new WeakMap<object, TexturePixels>();

function texturePixels(texture: THREE.Texture | null | undefined): TexturePixels | null {
  const image = texture?.image as CanvasImageSource & { width?: number; height?: number } | undefined;
  if (!image || !image.width || !image.height) return null;
  const cached = texturePixelCache.get(image);
  if (cached) return cached;
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(image, 0, 0);
  const pixels = { data: context.getImageData(0, 0, image.width, image.height).data, width: image.width, height: image.height };
  texturePixelCache.set(image, pixels);
  return pixels;
}

/** True when every texture the object's materials reference has finished loading. */
export function texturesReady(object: THREE.Object3D): boolean {
  let ready = true;
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const materials = Array.isArray(child.material) ? child.material : [child.material];
    for (const material of materials) {
      const map = (material as THREE.MeshStandardMaterial).map;
      if (map && !(map.image as { width?: number } | undefined)?.width) ready = false;
    }
  });
  return ready;
}

/**
 * Collects per-triangle area and color. Color comes from vertex colors (averaged
 * over the triangle's corners) or from a texture sampled at the three corners and
 * the centroid. Float vertex colors are linear (PLYLoader); byte colors are sRGB.
 */
export function extractSurface(object: THREE.Object3D): SurfaceSamples {
  const parts: SurfacePart[] = [];
  let triangleCount = 0;
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const geometry = child.geometry as THREE.BufferGeometry;
    const triangles = Math.floor((geometry.index?.count ?? geometry.getAttribute("position").count) / 3);
    parts.push({ mesh: child, offset: triangleCount, triangles });
    triangleCount += triangles;
  });

  const area = new Float32Array(triangleCount);
  const rgb = new Float32Array(triangleCount * 3);
  let colored = parts.length > 0;
  let totalArea = 0;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();

  for (const part of parts) {
    const geometry = part.mesh.geometry as THREE.BufferGeometry;
    const position = geometry.getAttribute("position");
    const index = geometry.index;
    const colors = geometry.getAttribute("color");
    const uv = geometry.getAttribute("uv");
    const materials = Array.isArray(part.mesh.material) ? part.mesh.material : [part.mesh.material];
    const materialOfTriangle = (triangle: number) => {
      if (!Array.isArray(part.mesh.material)) return materials[0];
      const group = geometry.groups.find((item) => triangle * 3 >= item.start && triangle * 3 < item.start + item.count);
      return materials[group?.materialIndex ?? 0];
    };
    const byteColors = colors?.array instanceof Uint8Array;
    const vertexColors = Boolean(colors) && materials.some((material) => (material as THREE.MeshStandardMaterial).vertexColors);

    for (let triangle = 0; triangle < part.triangles; triangle += 1) {
      const i0 = index ? index.getX(triangle * 3) : triangle * 3;
      const i1 = index ? index.getX(triangle * 3 + 1) : triangle * 3 + 1;
      const i2 = index ? index.getX(triangle * 3 + 2) : triangle * 3 + 2;
      a.fromBufferAttribute(position, i0);
      b.fromBufferAttribute(position, i1);
      c.fromBufferAttribute(position, i2);
      const triangleArea = b.sub(a).cross(c.sub(a)).length() / 2;
      const target = part.offset + triangle;
      area[target] = triangleArea;
      totalArea += triangleArea;
      if (!colored) continue;

      let r = 0;
      let g = 0;
      let bl = 0;
      const map = uv ? (materialOfTriangle(triangle) as THREE.MeshStandardMaterial).map : null;
      const pixels = map ? texturePixels(map) : null;
      if (vertexColors && colors) {
        for (const vertex of [i0, i1, i2]) {
          const values = [colors.getX(vertex), colors.getY(vertex), colors.getZ(vertex)];
          const srgb = byteColors ? values : values.map(linearToSrgb);
          r += srgb[0] / 3;
          g += srgb[1] / 3;
          bl += srgb[2] / 3;
        }
      } else if (pixels && uv) {
        const us = [uv.getX(i0), uv.getX(i1), uv.getX(i2)];
        const vs = [uv.getY(i0), uv.getY(i1), uv.getY(i2)];
        us.push((us[0] + us[1] + us[2]) / 3);
        vs.push((vs[0] + vs[1] + vs[2]) / 3);
        for (let sample = 0; sample < 4; sample += 1) {
          // Texture V runs upward from the image's bottom row.
          const column = Math.round(Math.min(Math.max(us[sample], 0), 1) * (pixels.width - 1));
          const row = Math.round((1 - Math.min(Math.max(vs[sample], 0), 1)) * (pixels.height - 1));
          const offset = (row * pixels.width + column) * 4;
          r += pixels.data[offset] / 255 / 4;
          g += pixels.data[offset + 1] / 255 / 4;
          bl += pixels.data[offset + 2] / 255 / 4;
        }
      } else {
        colored = false;
        continue;
      }
      rgb[target * 3] = r;
      rgb[target * 3 + 1] = g;
      rgb[target * 3 + 2] = bl;
    }
  }

  let lab: Float32Array | null = null;
  if (colored) {
    lab = new Float32Array(triangleCount * 3);
    for (let triangle = 0; triangle < triangleCount; triangle += 1) {
      const converted = srgbToLab(rgb[triangle * 3], rgb[triangle * 3 + 1], rgb[triangle * 3 + 2]);
      lab.set(converted, triangle * 3);
    }
  }
  return { area, totalArea, rgb: colored ? rgb : null, lab, parts };
}

/** Small deterministic PRNG so the same files always produce the same palette. */
function mulberry32(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function nearest(lab: Float32Array, offset: number, centers: number[][]): number {
  let best = 0;
  let bestDistance = Infinity;
  for (let center = 0; center < centers.length; center += 1) {
    const dl = lab[offset] - centers[center][0];
    const da = lab[offset + 1] - centers[center][1];
    const db = lab[offset + 2] - centers[center][2];
    const distance = dl * dl + da * da + db * db;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = center;
    }
  }
  return best;
}

const MAX_FIT_SAMPLES = 60_000;

/**
 * Area-weighted k-means (k-means++ start) in CIELAB over all given surfaces, so
 * every mesh is described with the same palette. Fitting uses an evenly strided
 * subset of triangles; classes are returned sorted by total area.
 */
export function fitPalette(surfaces: SurfaceSamples[], count: number, seed = 7): Palette {
  return { classes: fitClusters(surfaces, count, seed), rule: { kind: "nearest" } };
}

/**
 * Two fixed classes shared by every mesh: surface redder than the CIELAB a*
 * threshold ("pink"), and everything else. Swatches show each class's mean color.
 */
export function rednessPalette(surfaces: SurfaceSamples[], threshold: number): Palette {
  const sums = [[0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0]];
  for (const surface of surfaces) {
    if (!surface.lab || !surface.rgb) continue;
    for (let triangle = 0; triangle < surface.area.length; triangle += 1) {
      const sum = sums[surface.lab[triangle * 3 + 1] > threshold ? 0 : 1];
      const weight = surface.area[triangle];
      for (let channel = 0; channel < 3; channel += 1) {
        sum[channel] += surface.rgb[triangle * 3 + channel] * weight;
        sum[channel + 3] += surface.lab[triangle * 3 + channel] * weight;
      }
      sum[6] += weight;
    }
  }
  if (!sums[0][6] && !sums[1][6]) return { classes: [], rule: { kind: "redness", threshold } };
  const fallback = [[0.95, 0.55, 0.6], [0.9, 0.86, 0.8]];
  const classes = sums.map((sum, index): ColorClass => {
    const weight = sum[6];
    const rgb = (weight ? [sum[0] / weight, sum[1] / weight, sum[2] / weight] : fallback[index]) as [number, number, number];
    return {
      rgb,
      lab: (weight ? [sum[3] / weight, sum[4] / weight, sum[5] / weight] : srgbToLab(...rgb)) as [number, number, number],
      label: index === 0 ? `Pink · a* > ${threshold}` : "Other",
    };
  });
  return { classes, rule: { kind: "redness", threshold } };
}

function fitClusters(surfaces: SurfaceSamples[], count: number, seed: number): ColorClass[] {
  const colored = surfaces.filter((surface) => surface.lab && surface.rgb);
  const total = colored.reduce((sum, surface) => sum + surface.area.length, 0);
  if (!total || count < 1) return [];
  const stride = Math.max(1, Math.ceil(total / MAX_FIT_SAMPLES));
  const points: number[] = [];
  const colors: number[] = [];
  const weights: number[] = [];
  let running = 0;
  for (const surface of colored) {
    for (let triangle = 0; triangle < surface.area.length; triangle += 1, running += 1) {
      if (running % stride) continue;
      points.push(surface.lab![triangle * 3], surface.lab![triangle * 3 + 1], surface.lab![triangle * 3 + 2]);
      colors.push(surface.rgb![triangle * 3], surface.rgb![triangle * 3 + 1], surface.rgb![triangle * 3 + 2]);
      weights.push(surface.area[triangle]);
    }
  }
  const lab = Float32Array.from(points);
  const n = weights.length;
  const k = Math.min(count, n);
  const random = mulberry32(seed);
  const pick = (scores: Float64Array) => {
    let sum = 0;
    for (const score of scores) sum += score;
    let threshold = random() * sum;
    for (let item = 0; item < n; item += 1) {
      threshold -= scores[item];
      if (threshold <= 0) return item;
    }
    return n - 1;
  };

  const centers: number[][] = [];
  const closest = new Float64Array(n).fill(Infinity);
  let scores = Float64Array.from(weights);
  while (centers.length < k) {
    const chosen = pick(scores);
    const center = [lab[chosen * 3], lab[chosen * 3 + 1], lab[chosen * 3 + 2]];
    centers.push(center);
    scores = new Float64Array(n);
    for (let item = 0; item < n; item += 1) {
      const dl = lab[item * 3] - center[0];
      const da = lab[item * 3 + 1] - center[1];
      const db = lab[item * 3 + 2] - center[2];
      closest[item] = Math.min(closest[item], dl * dl + da * da + db * db);
      scores[item] = closest[item] * weights[item];
    }
  }

  const labels = new Uint8Array(n);
  for (let iteration = 0; iteration < 50; iteration += 1) {
    const sums = centers.map(() => [0, 0, 0, 0]);
    for (let item = 0; item < n; item += 1) {
      const label = nearest(lab, item * 3, centers);
      labels[item] = label;
      const weight = weights[item];
      sums[label][0] += lab[item * 3] * weight;
      sums[label][1] += lab[item * 3 + 1] * weight;
      sums[label][2] += lab[item * 3 + 2] * weight;
      sums[label][3] += weight;
    }
    let moved = 0;
    sums.forEach((sum, center) => {
      if (!sum[3]) return;
      const next = [sum[0] / sum[3], sum[1] / sum[3], sum[2] / sum[3]];
      moved = Math.max(moved, Math.hypot(next[0] - centers[center][0], next[1] - centers[center][1], next[2] - centers[center][2]));
      centers[center] = next;
    });
    if (moved < 0.01) break;
  }

  const display = centers.map(() => [0, 0, 0, 0]);
  for (let item = 0; item < n; item += 1) {
    const label = nearest(lab, item * 3, centers);
    const weight = weights[item];
    display[label][0] += colors[item * 3] * weight;
    display[label][1] += colors[item * 3 + 1] * weight;
    display[label][2] += colors[item * 3 + 2] * weight;
    display[label][3] += weight;
  }
  return centers
    .map((center, index) => ({
      lab: center as [number, number, number],
      rgb: (display[index][3]
        ? [display[index][0] / display[index][3], display[index][1] / display[index][3], display[index][2] / display[index][3]]
        : [0.5, 0.5, 0.5]) as [number, number, number],
      weight: display[index][3],
    }))
    .filter((item) => item.weight > 0)
    .sort((left, right) => right.weight - left.weight)
    .map(({ lab: centerLab, rgb }) => ({ lab: centerLab, rgb }));
}

/** Assigns every triangle to a palette class and sums the areas. */
export function classifySurface(surface: SurfaceSamples, palette: Palette): ColorBreakdown | null {
  if (!surface.lab || !palette.classes.length) return null;
  const centers = palette.classes.map((item) => item.lab);
  const labels = new Uint8Array(surface.area.length);
  const areas = palette.classes.map(() => 0);
  const rule = palette.rule;
  for (let triangle = 0; triangle < surface.area.length; triangle += 1) {
    const label = rule.kind === "redness"
      ? (surface.lab[triangle * 3 + 1] > rule.threshold ? 0 : 1)
      : nearest(surface.lab, triangle * 3, centers);
    labels[triangle] = label;
    areas[label] += surface.area[triangle];
  }
  return { labels, areas, totalArea: surface.totalArea };
}

export function hexColor(rgb: [number, number, number]): string {
  return `#${rgb.map((value) => Math.round(Math.min(Math.max(value, 0), 1) * 255).toString(16).padStart(2, "0")).join("")}`;
}

/**
 * A non-indexed copy of a surface part with every triangle painted in its class
 * color, sharing the original mesh's transform.
 */
export function classOverlay(part: SurfacePart, labels: Uint8Array, classes: ColorClass[]): THREE.Mesh {
  const geometry = part.mesh.geometry as THREE.BufferGeometry;
  const source = geometry.index ? geometry.toNonIndexed() : geometry;
  const positions = source.getAttribute("position").clone();
  const colors = new Float32Array(part.triangles * 9);
  const color = new THREE.Color();
  for (let triangle = 0; triangle < part.triangles; triangle += 1) {
    const [r, g, b] = classes[labels[part.offset + triangle]]?.rgb ?? [0.5, 0.5, 0.5];
    color.setRGB(r, g, b, THREE.SRGBColorSpace);
    for (let corner = 0; corner < 3; corner += 1) colors.set([color.r, color.g, color.b], triangle * 9 + corner * 3);
  }
  if (source !== geometry) source.dispose();
  const overlay = new THREE.BufferGeometry();
  overlay.setAttribute("position", positions);
  overlay.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  overlay.computeVertexNormals();
  const mesh = new THREE.Mesh(overlay, new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.62,
    metalness: 0.04,
    side: THREE.DoubleSide,
  }));
  mesh.position.copy(part.mesh.position);
  mesh.quaternion.copy(part.mesh.quaternion);
  mesh.scale.copy(part.mesh.scale);
  return mesh;
}
