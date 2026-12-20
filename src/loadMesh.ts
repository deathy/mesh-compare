import * as THREE from "three";
import { MTLLoader } from "three/examples/jsm/loaders/MTLLoader.js";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import { PLYLoader } from "three/examples/jsm/loaders/PLYLoader.js";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import type { MeshEntry } from "./types";

export type MeshMaterial = THREE.MeshStandardMaterial | THREE.MeshPhongMaterial;

export interface LoadedMesh {
  object: THREE.Object3D;
  release: () => void;
}

export function formatOf(file: File): "stl" | "ply" | "obj" | null {
  const extension = file.name.toLowerCase().split(".").pop();
  return extension === "stl" || extension === "ply" || extension === "obj" ? extension : null;
}

export function isCompanion(file: File): boolean {
  return /\.(mtl|jpe?g|png|webp)$/i.test(file.name);
}

function defaultMaterial(color: string, vertexColors = false): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: vertexColors ? "#ffffff" : color,
    vertexColors,
    roughness: 0.62,
    metalness: 0.04,
    side: THREE.DoubleSide,
  });
}

function basename(path: string): string {
  const name = path.replaceAll("\\", "/").split("/").pop() ?? "";
  try { return decodeURIComponent(name).toLowerCase(); }
  catch { return name.toLowerCase(); }
}

const IMAGE = /\.(jpe?g|png|webp)$/i;

/**
 * Picks the image file to use for a texture an MTL declares. Scan exports and
 * renamed copies often name the texture after the OBJ (`scan.obj.jpeg`) while the
 * MTL still points at another name (`scan.jpg`), so when the material declares a
 * single texture, an image named after this OBJ wins over the declared name.
 */
export function textureFor(objName: string, declared: string, declaredTextures: number, images: string[]): string | null {
  const lowered = objName.toLowerCase();
  const own = images.find((name) => name.toLowerCase().startsWith(`${lowered}.`))
    ?? images.find((name) => name.toLowerCase().startsWith(`${lowered.slice(0, -4)}.`));
  if (own && declaredTextures <= 1) return own;
  return images.find((name) => name.toLowerCase() === declared.toLowerCase()) ?? null;
}

/** Wavefront `Tr` is transparency, but some exporters write `Tr 1` for opaque surfaces. */
export function invertsTransparency(materialText: string): boolean {
  return /^\s*Tr\s+1(?:\.0*)?\s*$/im.test(materialText);
}

/**
 * PLYLoader converts vertex colors to linear, and since three 0.187 it keeps byte
 * colors in a normalized Uint8 attribute. The surface statistics read Uint8 colors
 * as sRGB bytes, so store PLY colors as linear floats instead.
 */
function floatVertexColors(geometry: THREE.BufferGeometry) {
  const color = geometry.getAttribute("color");
  if (!color || color.array instanceof Float32Array) return;
  const values = new Float32Array(color.count * 3);
  for (let i = 0; i < color.count; i += 1) {
    values[i * 3] = color.getX(i);
    values[i * 3 + 1] = color.getY(i);
    values[i * 3 + 2] = color.getZ(i);
  }
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(values, 3));
}

export async function loadMesh(entry: MeshEntry, onAssetLoaded: () => void): Promise<LoadedMesh> {
  const format = formatOf(entry.file);
  if (format === "stl" || format === "ply") {
    const data = await entry.file.arrayBuffer();
    const geometry = format === "stl" ? new STLLoader().parse(data) : new PLYLoader().parse(data);
    if (format === "ply") floatVertexColors(geometry);
    // Many STL exporters write zero normals, which would render black.
    if (format === "stl" || !geometry.getAttribute("normal")) geometry.computeVertexNormals();
    const hasColor = format === "ply" && Boolean(geometry.getAttribute("color"));
    return {
      object: new THREE.Mesh(geometry, defaultMaterial(entry.color, hasColor)),
      release: () => undefined,
    };
  }
  if (format !== "obj") throw new Error("Unsupported mesh format");

  const text = await entry.file.text();
  const companionFiles = new Map(entry.companions.map((file) => [file.name.toLowerCase(), file]));
  const objectUrls: string[] = [];
  const assetUrls = new Map<string, string>();
  for (const file of entry.companions) {
    if (!/\.(jpe?g|png|webp)$/i.test(file.name)) continue;
    const url = URL.createObjectURL(file);
    objectUrls.push(url);
    assetUrls.set(file.name.toLowerCase(), url);
  }
  const release = () => objectUrls.forEach((url) => URL.revokeObjectURL(url));
  try {
    const manager = new THREE.LoadingManager();
    manager.onLoad = onAssetLoaded;
    const images = entry.companions.map((file) => file.name).filter((name) => IMAGE.test(name));
    let declaredTextures = 0;
    manager.setURLModifier((url) => {
      const name = basename(url);
      if (!IMAGE.test(name)) return assetUrls.get(name) ?? "data:,";
      const chosen = textureFor(entry.file.name, name, declaredTextures, images);
      return (chosen && assetUrls.get(chosen.toLowerCase())) ?? "data:,";
    });
    const loader = new OBJLoader(manager);
    const declaredMaterial = /^mtllib\s+(.+)$/m.exec(text)?.[1]?.trim();
    const stem = entry.file.name.slice(0, -4);
    // A material file named after this OBJ beats `mtllib`, which may name another export.
    const material = [`${entry.file.name}.mtl`, `${stem}.mtl`, declaredMaterial]
      .map((name) => name && companionFiles.get(basename(name)))
      .find((file): file is File => Boolean(file));
    let onlyMaterial: THREE.Material | null = null;
    if (material) {
      const materialText = await material.text();
      declaredTextures = new Set(
        Array.from(materialText.matchAll(/^\s*map_Kd\s+(.+?)\s*$/gim), (match) => basename(match[1])),
      ).size;
      const mtlLoader = new MTLLoader(manager);
      if (invertsTransparency(materialText)) {
        mtlLoader.setMaterialOptions({ invertTrProperty: true });
      }
      const creator = mtlLoader.parse(materialText, "");
      creator.preload();
      loader.setMaterials(creator);
      const names = Object.keys(creator.materialsInfo);
      // With a single material, use it for the whole OBJ even when `usemtl` is
      // missing or names a material from a different export.
      if (names.length === 1) onlyMaterial = creator.create(names[0]);
    }
    const object = loader.parse(text);
    object.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      if (onlyMaterial) child.material = onlyMaterial;
      if (!material) child.material = defaultMaterial(entry.color);
      const materials = Array.isArray(child.material) ? child.material : [child.material];
      materials.forEach((item) => { item.side = THREE.DoubleSide; });
      if (!child.geometry.getAttribute("normal")) child.geometry.computeVertexNormals();
    });
    return { object, release };
  } catch (error) {
    release();
    throw error;
  }
}

export function disposeMesh(object: THREE.Object3D): void {
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    child.geometry.dispose();
    const materials = Array.isArray(child.material) ? child.material : [child.material];
    materials.forEach((material) => {
      if (material instanceof THREE.MeshStandardMaterial || material instanceof THREE.MeshPhongMaterial) {
        material.map?.dispose();
      }
      material.dispose();
    });
  });
}

export function meshStats(object: THREE.Object3D): { triangles: number; materials: MeshMaterial[] } {
  let triangles = 0;
  const materials: MeshMaterial[] = [];
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const geometry = child.geometry as THREE.BufferGeometry;
    triangles += Math.floor((geometry.index?.count ?? geometry.getAttribute("position").count) / 3);
    const meshMaterials = Array.isArray(child.material) ? child.material : [child.material];
    meshMaterials.forEach((material) => {
      if (material instanceof THREE.MeshStandardMaterial || material instanceof THREE.MeshPhongMaterial) {
        materials.push(material);
      }
    });
  });
  return { triangles, materials };
}
