import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { PLYLoader } from "three/examples/jsm/loaders/PLYLoader.js";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import { buildDemo, fbm, objText, plyBytes, stlBytes } from "./demoModels";
import { loadMesh, meshStats } from "./loadMesh";
import { extractSurface } from "./surfaceColors";

describe("demo mesh writers", () => {
  const box = new THREE.BoxGeometry(2, 3, 4);

  it("writes a binary STL three can read back", () => {
    const geometry = new STLLoader().parse(stlBytes(box));
    expect(geometry.getAttribute("position").count).toBe(box.index!.count);
    geometry.computeBoundingBox();
    expect(geometry.boundingBox!.max.toArray()).toEqual([1, 1.5, 2]);
  });

  it("writes a binary PLY whose byte colors survive as sRGB", async () => {
    const colors = new Uint8Array(box.getAttribute("position").count * 3).fill(200);
    const bytes = plyBytes(box, colors);
    const geometry = new PLYLoader().parse(bytes);
    expect(geometry.index!.count).toBe(box.index!.count);
    const loaded = await loadMesh({ id: "t", file: new File([bytes], "box.ply"), companions: [], color: "#fff" }, () => undefined);
    const rgb = extractSurface(loaded.object as THREE.Mesh).rgb!;
    expect(rgb[0]).toBeCloseTo(200 / 255, 2);
  });

  it("writes an OBJ with UVs and normals", () => {
    const text = objText(box, "box.mtl", "paint");
    expect(text).toContain("mtllib box.mtl");
    expect(text.match(/^f /gm)).toHaveLength(box.index!.count / 3);
    expect(text).toMatch(/^f 1\/1\/1 /m);
  });

  it("keeps fractal noise in range and deterministic", () => {
    const value = fbm(1.3, 2.7, -0.4, 5);
    expect(value).toBeGreaterThanOrEqual(0);
    expect(value).toBeLessThanOrEqual(1);
    expect(fbm(1.3, 2.7, -0.4, 5)).toBe(value);
  });
});

describe("demo sets", () => {
  it.each(["fruit", "molars", "knots", "terrain"] as const)("builds %s into loadable colored meshes", async (id) => {
    const files = await buildDemo(id);
    expect(files).toHaveLength(4);
    for (const file of files) {
      const loaded = await loadMesh({ id: file.name, file, companions: [], color: "#fff" }, () => undefined);
      const mesh = loaded.object as THREE.Mesh;
      expect(meshStats(mesh).triangles).toBeGreaterThan(300);
      if (file.name.endsWith(".ply")) expect(extractSurface(mesh).lab).not.toBeNull();
    }
  });
});
