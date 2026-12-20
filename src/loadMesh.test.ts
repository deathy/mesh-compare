import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { disposeMesh, invertsTransparency, loadMesh, meshStats, textureFor } from "./loadMesh";
import { extractSurface } from "./surfaceColors";
import type { MeshEntry } from "./types";

function entry(file: File, companions: File[] = []): MeshEntry {
  return { id: "test", file, companions, color: "#77c9d4" };
}

describe("mesh imports", () => {
  it("reads an ASCII PLY with vertex colors and one face", async () => {
    const ply = `ply
format ascii 1.0
element vertex 3
property float x
property float y
property float z
property uchar red
property uchar green
property uchar blue
element face 1
property list uchar int vertex_indices
end_header
0 0 0 255 0 0
1 0 0 0 255 0
0 1 0 0 0 255
3 0 1 2
`;
    const loaded = await loadMesh(entry(new File([ply], "scan.ply")), () => undefined);
    const mesh = loaded.object as THREE.Mesh;
    expect(meshStats(mesh).triangles).toBe(1);
    expect(mesh.geometry.getAttribute("color").count).toBe(3);
    expect((mesh.material as THREE.MeshStandardMaterial).vertexColors).toBe(true);
    disposeMesh(mesh);
    loaded.release();
  });

  it("keeps PLY byte colors as sRGB in the surface statistics", async () => {
    const ply = `ply
format ascii 1.0
element vertex 3
property float x
property float y
property float z
property uchar red
property uchar green
property uchar blue
element face 1
property list uchar int vertex_indices
end_header
0 0 0 230 120 130
1 0 0 230 120 130
0 1 0 230 120 130
3 0 1 2
`;
    const loaded = await loadMesh(entry(new File([ply], "scan.ply")), () => undefined);
    const mesh = loaded.object as THREE.Mesh;
    const rgb = extractSurface(mesh).rgb!;
    expect(rgb[0]).toBeCloseTo(230 / 255, 2);
    expect(rgb[1]).toBeCloseTo(120 / 255, 2);
    expect(rgb[2]).toBeCloseTo(130 / 255, 2);
    disposeMesh(mesh);
    loaded.release();
  });

  it("reads an OBJ whose MTL writes Tr 1 for an opaque material", async () => {
    const obj = `mtllib ./scan.obj.mtl
v 0 0 0
v 1 0 0
v 0 1 0
usemtl surface
f 1 2 3
`;
    const mtl = `newmtl surface
Kd 1 1 1
Tr 1
`;
    const loaded = await loadMesh(entry(
      new File([obj], "scan.obj"),
      [new File([mtl], "scan.obj.mtl")],
    ), () => undefined);
    const material = meshStats(loaded.object).materials[0];
    expect(meshStats(loaded.object).triangles).toBe(1);
    expect(material.opacity).toBe(1);
    disposeMesh(loaded.object);
    loaded.release();
  });

  it("continues to read STL files", async () => {
    const stl = `solid test
facet normal 0 0 1
outer loop
vertex 0 0 0
vertex 1 0 0
vertex 0 1 0
endloop
endfacet
endsolid test
`;
    const loaded = await loadMesh(entry(new File([stl], "scan.stl")), () => undefined);
    expect(meshStats(loaded.object).triangles).toBe(1);
    disposeMesh(loaded.object);
    loaded.release();
  });
});

describe("STL normals", () => {
  it("recomputes normals that the file leaves at zero", async () => {
    const stl = `solid t
facet normal 0 0 0
outer loop
vertex 0 0 0
vertex 1 0 0
vertex 0 1 0
endloop
endfacet
endsolid t
`;
    const loaded = await loadMesh(entry(new File([stl], "scan.stl")), () => undefined);
    const normal = (loaded.object as THREE.Mesh).geometry.getAttribute("normal");
    expect([normal.getX(0), normal.getY(0), normal.getZ(0)]).toEqual([0, 0, 1]);
    disposeMesh(loaded.object);
    loaded.release();
  });
});

describe("OBJ material matching", () => {
  it("prefers a texture named after the OBJ when the MTL declares one texture", () => {
    const images = ["part.obj.jpeg", "part_second.obj.jpeg"];
    expect(textureFor("part.obj", "part.jpg", 1, images)).toBe("part.obj.jpeg");
    expect(textureFor("part_second.obj", "part.obj.jpg", 1, images)).toBe("part_second.obj.jpeg");
    expect(textureFor("scan.obj", "scan.jpg", 1, ["scan.jpg"])).toBe("scan.jpg");
    expect(textureFor("scan.obj", "detail.png", 2, ["scan.obj.jpg", "detail.png"])).toBe("detail.png");
    expect(textureFor("scan.obj", "missing.jpg", 1, ["other.jpg"])).toBeNull();
  });

  it("treats Tr 1 as opaque", () => {
    expect(invertsTransparency("newmtl a\nTr 1.000000\n")).toBe(true);
    expect(invertsTransparency("newmtl a\nTr 0.25\n")).toBe(false);
  });

  it("applies a single MTL material even when usemtl names another one", async () => {
    const obj = "mtllib other.mtl\nv 0 0 0\nv 1 0 0\nv 0 1 0\nusemtl text0\nf 1 2 3\n";
    const mtl = "newmtl material_0\nKd 0.5 0.25 1\nTr 1.000000\n";
    const loaded = await loadMesh(entry(
      new File([obj], "partial.obj"),
      [new File([mtl], "partial.obj.mtl"), new File(["newmtl text0\nKd 0 1 0\n"], "full.obj.mtl")],
    ), () => undefined);
    const material = meshStats(loaded.object).materials[0];
    expect(material.name).toBe("material_0");
    expect(material.opacity).toBe(1);
    disposeMesh(loaded.object);
    loaded.release();
  });
});
