import * as THREE from "three";
import type { DemoId } from "./demoCatalog";

/**
 * Procedurally generated demo meshes. Each set is written out as real STL, PLY or
 * OBJ+MTL+PNG files so it goes through the same loaders as files a user drops in.
 * Sizes are in millimetres; everything is deterministic.
 */

type Rgb = [number, number, number];

// ---------------------------------------------------------------- noise

function hash3(x: number, y: number, z: number, seed: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177) ^ Math.imul(seed, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

const fade = (t: number) => t * t * (3 - 2 * t);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
const smoothstep = (edge0: number, edge1: number, x: number) => fade(clamp01((x - edge0) / (edge1 - edge0)));

/** Smooth value noise in [0, 1]. */
export function valueNoise(x: number, y: number, z: number, seed = 1): number {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const u = fade(x - xi), v = fade(y - yi), w = fade(z - zi);
  const corner = (dx: number, dy: number, dz: number) => hash3(xi + dx, yi + dy, zi + dz, seed);
  return lerp(
    lerp(lerp(corner(0, 0, 0), corner(1, 0, 0), u), lerp(corner(0, 1, 0), corner(1, 1, 0), u), v),
    lerp(lerp(corner(0, 0, 1), corner(1, 0, 1), u), lerp(corner(0, 1, 1), corner(1, 1, 1), u), v),
    w,
  );
}

/** Fractal value noise, roughly in [0, 1]. */
export function fbm(x: number, y: number, z: number, seed = 1, octaves = 4): number {
  let sum = 0, amplitude = 0.5, frequency = 1, norm = 0;
  for (let octave = 0; octave < octaves; octave += 1) {
    sum += amplitude * valueNoise(x * frequency, y * frequency, z * frequency, seed + octave * 31);
    norm += amplitude;
    amplitude *= 0.5;
    frequency *= 2;
  }
  return sum / norm;
}

const mix = (a: Rgb, b: Rgb, t: number): Rgb => {
  const k = clamp01(t);
  return [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
};
const shade = (c: Rgb, factor: number): Rgb => [c[0] * factor, c[1] * factor, c[2] * factor];

// ---------------------------------------------------------------- writers

function triangleIndex(geometry: THREE.BufferGeometry): ArrayLike<number> {
  if (geometry.index) return geometry.index.array;
  return Uint32Array.from({ length: geometry.getAttribute("position").count }, (_, i) => i);
}

/** Binary STL. */
export function stlBytes(geometry: THREE.BufferGeometry): ArrayBuffer {
  const position = geometry.getAttribute("position");
  const index = triangleIndex(geometry);
  const count = index.length / 3;
  const buffer = new ArrayBuffer(84 + count * 50);
  const view = new DataView(buffer);
  const header = "Mesh Compare demo";
  for (let i = 0; i < header.length; i += 1) view.setUint8(i, header.charCodeAt(i));
  view.setUint32(80, count, true);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const ab = new THREE.Vector3(), ac = new THREE.Vector3();
  let offset = 84;
  for (let t = 0; t < count; t += 1) {
    a.fromBufferAttribute(position, index[t * 3]);
    b.fromBufferAttribute(position, index[t * 3 + 1]);
    c.fromBufferAttribute(position, index[t * 3 + 2]);
    const normal = ab.subVectors(b, a).cross(ac.subVectors(c, a)).normalize();
    for (const v of [normal, a, b, c]) {
      view.setFloat32(offset, v.x, true);
      view.setFloat32(offset + 4, v.y, true);
      view.setFloat32(offset + 8, v.z, true);
      offset += 12;
    }
    view.setUint16(offset, 0, true);
    offset += 2;
  }
  return buffer;
}

/** Binary little-endian PLY with float positions and uchar sRGB vertex colors. */
export function plyBytes(geometry: THREE.BufferGeometry, colors: Uint8Array): ArrayBuffer {
  const position = geometry.getAttribute("position");
  const index = triangleIndex(geometry);
  const vertices = position.count;
  const faces = index.length / 3;
  const header = [
    "ply",
    "format binary_little_endian 1.0",
    "comment Mesh Compare demo",
    `element vertex ${vertices}`,
    "property float x", "property float y", "property float z",
    "property uchar red", "property uchar green", "property uchar blue",
    `element face ${faces}`,
    "property list uchar int vertex_indices",
    "end_header",
    "",
  ].join("\n");
  const headerBytes = new TextEncoder().encode(header);
  const buffer = new ArrayBuffer(headerBytes.length + vertices * 15 + faces * 13);
  new Uint8Array(buffer).set(headerBytes);
  const view = new DataView(buffer);
  let offset = headerBytes.length;
  for (let i = 0; i < vertices; i += 1) {
    view.setFloat32(offset, position.getX(i), true);
    view.setFloat32(offset + 4, position.getY(i), true);
    view.setFloat32(offset + 8, position.getZ(i), true);
    view.setUint8(offset + 12, colors[i * 3]);
    view.setUint8(offset + 13, colors[i * 3 + 1]);
    view.setUint8(offset + 14, colors[i * 3 + 2]);
    offset += 15;
  }
  for (let f = 0; f < faces; f += 1) {
    view.setUint8(offset, 3);
    view.setInt32(offset + 1, index[f * 3], true);
    view.setInt32(offset + 5, index[f * 3 + 1], true);
    view.setInt32(offset + 9, index[f * 3 + 2], true);
    offset += 13;
  }
  return buffer;
}

/** Wavefront OBJ with UVs and normals, using one material. */
export function objText(geometry: THREE.BufferGeometry, materialFile: string, material: string): string {
  const position = geometry.getAttribute("position");
  const uv = geometry.getAttribute("uv");
  if (!geometry.getAttribute("normal")) geometry.computeVertexNormals();
  const normal = geometry.getAttribute("normal");
  const index = triangleIndex(geometry);
  const lines = ["# Mesh Compare demo", `mtllib ${materialFile}`, "o demo", `usemtl ${material}`];
  const n = (value: number) => (Math.round(value * 1e5) / 1e5).toString();
  for (let i = 0; i < position.count; i += 1) lines.push(`v ${n(position.getX(i))} ${n(position.getY(i))} ${n(position.getZ(i))}`);
  for (let i = 0; i < uv.count; i += 1) lines.push(`vt ${n(uv.getX(i))} ${n(uv.getY(i))}`);
  for (let i = 0; i < normal.count; i += 1) lines.push(`vn ${n(normal.getX(i))} ${n(normal.getY(i))} ${n(normal.getZ(i))}`);
  for (let f = 0; f < index.length; f += 3) {
    const [a, b, c] = [index[f] + 1, index[f + 1] + 1, index[f + 2] + 1];
    lines.push(`f ${a}/${a}/${a} ${b}/${b}/${b} ${c}/${c}/${c}`);
  }
  return `${lines.join("\n")}\n`;
}

async function pngBytes(width: number, height: number, color: (u: number, v: number) => Rgb): Promise<Blob> {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("2D canvas is not available");
  const image = context.createImageData(width, height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = color((x + 0.5) / width, 1 - (y + 0.5) / height);
      const offset = (y * width + x) * 4;
      image.data[offset] = r;
      image.data[offset + 1] = g;
      image.data[offset + 2] = b;
      image.data[offset + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  return canvas.convertToBlob({ type: "image/png" });
}

function vertexColors(geometry: THREE.BufferGeometry, color: (p: THREE.Vector3, n: THREE.Vector3, i: number) => Rgb): Uint8Array {
  const position = geometry.getAttribute("position");
  if (!geometry.getAttribute("normal")) geometry.computeVertexNormals();
  const normal = geometry.getAttribute("normal");
  const out = new Uint8Array(position.count * 3);
  const p = new THREE.Vector3(), n = new THREE.Vector3();
  for (let i = 0; i < position.count; i += 1) {
    p.fromBufferAttribute(position, i);
    n.fromBufferAttribute(normal, i);
    const [r, g, b] = color(p, n, i);
    out[i * 3] = Math.round(Math.min(255, Math.max(0, r)));
    out[i * 3 + 1] = Math.round(Math.min(255, Math.max(0, g)));
    out[i * 3 + 2] = Math.round(Math.min(255, Math.max(0, b)));
  }
  return out;
}

/** Moves every vertex of a geometry and recomputes normals. */
function displace(geometry: THREE.BufferGeometry, move: (p: THREE.Vector3) => void): THREE.BufferGeometry {
  const position = geometry.getAttribute("position");
  const p = new THREE.Vector3();
  for (let i = 0; i < position.count; i += 1) {
    p.fromBufferAttribute(position, i);
    move(p);
    position.setXYZ(i, p.x, p.y, p.z);
  }
  geometry.deleteAttribute("normal");
  geometry.computeVertexNormals();
  return geometry;
}

// ---------------------------------------------------------------- ripening fruit

function apple(stage: number, seed: number): File {
  const radius = 34 + stage * 7;
  const geometry = displace(new THREE.SphereGeometry(1, 160, 120), (p) => {
    const theta = Math.acos(Math.min(1, Math.max(-1, p.y)));
    const phi = Math.atan2(p.z, p.x);
    let r = 1 + 0.03 * Math.sin(5 * phi + seed) * Math.sin(theta) + 0.05 * (fbm(p.x * 1.5, p.y * 1.5, p.z * 1.5, seed) - 0.5);
    r -= 0.38 * Math.exp(-(theta * theta) / 0.07);
    r -= 0.2 * Math.exp(-((Math.PI - theta) ** 2) / 0.05);
    p.multiplyScalar(r * radius);
    p.y *= 0.86;
    // Wider shoulders, narrower base.
    const widen = 1 + 0.08 * Math.cos(theta);
    p.x *= widen;
    p.z *= widen;
  });
  const sun = new THREE.Vector3(0.8, 0.3, 0.5).normalize();
  const green: Rgb = [118, 168, 58];
  const yellow: Rgb = [222, 200, 86];
  const red: Rgb = [186, 34, 38];
  const deep: Rgb = [118, 18, 28];
  const colors = vertexColors(geometry, (p) => {
    const dir = p.clone().normalize();
    const side = (dir.dot(sun) + 1) / 2;
    const noise = fbm(dir.x * 3, dir.y * 3, dir.z * 3, seed + 7);
    const base = mix(green, yellow, stage * 1.3 + 0.3 * (noise - 0.5));
    const blush = clamp01(stage * 1.5 - 0.35 + 0.9 * (side - 0.5) + 0.5 * (noise - 0.5));
    const phi = Math.atan2(dir.z, dir.x);
    const streak = valueNoise(phi * 9, dir.y * 2.5, 0, seed + 3);
    let color = mix(base, red, blush);
    color = mix(color, deep, blush * smoothstep(0.55, 0.9, streak) * 0.7);
    // Russet around the stem cavity, pale lenticel speckles elsewhere.
    color = mix(color, [150, 120, 60], smoothstep(0.86, 0.97, dir.y));
    if (hash3(Math.floor(phi * 110), Math.floor(dir.y * 90), 0, seed) > 0.992) color = mix(color, [235, 225, 170], 0.6);
    return color;
  });
  const names = ["unripe", "turning", "blushing", "ripe"];
  const step = Math.round(stage * 3);
  return new File([plyBytes(geometry, colors)], `apple-${step + 1}-${names[step]}.ply`);
}

// ---------------------------------------------------------------- molars

type MolarCondition = "healthy" | "worn" | "inflamed" | "stained";

function molar(condition: MolarCondition, seed: number): File {
  const cuspCenters = [[-2.2, -2.0], [2.2, -2.0], [-2.3, 2.1], [2.1, 2.2]];
  const cuspHeight = condition === "worn" ? 1.1 : 1.5;
  // Worn cusps are ground flat; the flats show dentin.
  const wearPlane = condition === "worn" ? 5.45 : Infinity;
  const gumLine = condition === "inflamed" ? -0.6 : -1.9;
  const swelling = condition === "inflamed" ? 0.2 : 0.1;
  const geometry = displace(new THREE.SphereGeometry(1, 180, 160), (p) => {
    const theta = Math.acos(Math.min(1, Math.max(-1, p.y)));
    const phi = Math.atan2(p.z, p.x);
    // Squarish cross-section and steep side walls.
    const exponent = 3.2;
    const square = 1 / (Math.abs(Math.cos(phi)) ** exponent + Math.abs(Math.sin(phi)) ** exponent) ** (1 / exponent);
    const y = 5 * Math.sign(Math.cos(theta)) * Math.abs(Math.cos(theta)) ** 0.8;
    const wall = Math.sin(theta) ** 0.45;
    const bulge = 1 + 0.08 * Math.exp(-((y - 1.5) ** 2) / 3);
    // Gum tissue swells outward around the neck of the tooth.
    const gum = 1 + swelling * smoothstep(gumLine + 0.4, gumLine - 1.2, y);
    const ring = wall * square * bulge * gum;
    let x = 5.2 * ring * Math.cos(phi);
    let z = 4.8 * ring * Math.sin(phi);
    let top = y;
    const onTop = smoothstep(3.2, 4.8, y);
    if (onTop > 0) {
      let cusps = 0;
      for (const [cx, cz] of cuspCenters) cusps += Math.exp(-((x - cx) ** 2 + (z - cz) ** 2) / 2.6);
      const fissure = Math.exp(-(Math.min(Math.abs(x), Math.abs(z)) ** 2) / 0.35);
      top += onTop * (cuspHeight * cusps - 0.9 * fissure + 0.12 * (fbm(x, z, 0, seed) - 0.5));
      top = Math.min(top, wearPlane);
    }
    x += 0.08 * (fbm(x * 0.6, y * 0.6, z * 0.6, seed + 1) - 0.5);
    p.set(x, top, z);
  });
  const enamel: Rgb = [236, 230, 212];
  const fissureTone: Rgb = [212, 192, 150];
  const dentin: Rgb = [218, 178, 112];
  const gumTone: Rgb = condition === "inflamed" ? [204, 58, 78] : [228, 146, 156];
  const colors = vertexColors(geometry, (p, n) => {
    const noise = fbm(p.x * 0.8, p.y * 0.8, p.z * 0.8, seed + 5);
    let color = shade(enamel, 0.96 + 0.08 * noise);
    if (p.y > 3.5) {
      const fissure = Math.exp(-(Math.min(Math.abs(p.x), Math.abs(p.z)) ** 2) / 0.35);
      color = mix(color, fissureTone, fissure * 0.85);
      if (condition === "stained" && fissure > 0.3 && noise > 0.42) color = mix(color, [100, 66, 38], smoothstep(0.42, 0.58, noise));
    }
    if (condition === "worn" && p.y > wearPlane - 0.03 && n.y > 0.97) color = dentin;
    const line = gumLine + 0.4 * Math.sin(Math.atan2(p.z, p.x) * 2) + 0.3 * (noise - 0.5);
    color = mix(color, shade(gumTone, 0.92 + 0.16 * noise), smoothstep(line + 0.12, line - 0.12, p.y));
    return color;
  });
  return new File([plyBytes(geometry, colors)], `molar-${condition}.ply`);
}

// ---------------------------------------------------------------- resolution ladder

function knot(tubular: number, radial: number): File {
  const geometry = new THREE.TorusKnotGeometry(22, 7, tubular, radial, 2, 3);
  const triangles = tubular * radial * 2;
  const label = triangles >= 1000 ? `${Math.round(triangles / 1000)}k` : `${triangles}`;
  return new File([stlBytes(geometry)], `knot-${label}-tris.stl`);
}

// ---------------------------------------------------------------- format tour

function vaseGeometry(): THREE.BufferGeometry {
  const points: THREE.Vector2[] = [];
  const steps = 140;
  for (let i = 0; i <= steps; i += 1) {
    const h = i / steps;
    const radius = 15 + 25 * Math.exp(-(((h - 0.36) / 0.24) ** 2)) - 3 * smoothstep(0.7, 0.85, h) + 7 * smoothstep(0.86, 1, h);
    points.push(new THREE.Vector2(radius, h * 120));
  }
  return new THREE.LatheGeometry(points, 180);
}

/** Glaze pattern in lathe UV space: u around, v from base (0) to lip (1). */
function vasePaint(u: number, v: number): Rgb {
  const terracotta: Rgb = [176, 94, 58];
  const cream: Rgb = [236, 224, 196];
  const teal: Rgb = [38, 116, 122];
  const ochre: Rgb = [214, 158, 58];
  const angle = u * Math.PI * 2;
  const grain = 0.94 + 0.1 * valueNoise(Math.cos(angle) * 6, Math.sin(angle) * 6, v * 30, 11);
  if (v < 0.1) return shade(terracotta, grain);
  if (v < 0.52) {
    const wave = 0.3 + 0.035 * Math.sin(angle * 8);
    return shade(Math.abs(v - wave) < 0.035 ? teal : cream, grain);
  }
  if (v < 0.84) {
    const row = Math.abs(v - 0.68) < 0.045;
    const dot = row && Math.abs(((u * 16) % 1) - 0.5) < 0.22;
    return shade(dot ? ochre : teal, grain);
  }
  return shade(cream, grain);
}

async function vaseFiles(): Promise<File[]> {
  const geometry = vaseGeometry();
  const uv = geometry.getAttribute("uv");
  const colors = vertexColors(geometry, (_p, _n, i) => vasePaint(uv.getX(i), uv.getY(i)));
  const texture = await pngBytes(1024, 512, vasePaint);
  const material = "newmtl glaze\nKa 0 0 0\nKd 1 1 1\nKs 0.15 0.15 0.15\nNs 40\nmap_Kd vase-textured.png\n";
  return [
    new File([stlBytes(geometry)], "vase.stl"),
    new File([plyBytes(geometry, colors)], "vase-colored.ply"),
    new File([objText(geometry, "vase-textured.mtl", "glaze")], "vase-textured.obj"),
    new File([material], "vase-textured.mtl"),
    new File([texture], "vase-textured.png"),
  ];
}

// ---------------------------------------------------------------- rising water

function terrain(stage: number, seed: number): File {
  const size = 90;
  const sea = -3.2 + stage * 2.1;
  const geometry = new THREE.PlaneGeometry(size, size, 180, 180);
  geometry.rotateX(-Math.PI / 2);
  displace(geometry, (p) => {
    const ridges = 1 - Math.abs(2 * fbm(p.x / 28, 0, p.z / 28, seed + 2, 3) - 1);
    const height = 22 * (fbm(p.x / 34, 0, p.z / 34, seed, 5) - 0.5) + 7 * ridges - 3;
    p.y = Math.max(height, sea);
  });
  const colors = vertexColors(geometry, (p, n) => {
    const noise = fbm(p.x / 6, p.y / 6, p.z / 6, seed + 9);
    if (p.y <= sea + 0.01) return mix([62, 120, 168], [40, 82, 130], noise);
    const above = p.y - sea;
    if (above < 0.8) return shade([214, 196, 142], 0.95 + 0.1 * noise);
    if (p.y > 8.5 && n.y > 0.75) return shade([238, 240, 243], 0.97 + 0.05 * noise);
    if (n.y < 0.8 || p.y > 6.5) return shade([124, 117, 108], 0.9 + 0.2 * noise);
    return mix([84, 138, 62], [112, 152, 70], noise);
  });
  return new File([plyBytes(geometry, colors)], `terrain-${stage + 1}-water-${(sea + 3.2).toFixed(1)}mm.ply`);
}

// ---------------------------------------------------------------- sets

export async function buildDemo(id: DemoId): Promise<File[]> {
  switch (id) {
    case "fruit": return [0, 1, 2, 3].map((step) => apple(step / 3, 11 + step));
    case "molars": return (["healthy", "worn", "inflamed", "stained"] as MolarCondition[]).map((condition, i) => molar(condition, 21 + i));
    case "knots": return [[480, 48], [160, 20], [64, 10], [32, 6]].map(([tubular, radial]) => knot(tubular, radial));
    case "vase": return vaseFiles();
    case "terrain": return [0, 1, 2, 3].map((stage) => terrain(stage, 5));
  }
}
