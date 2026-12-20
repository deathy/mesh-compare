import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { classifySurface, extractSurface, fitPalette, rednessPalette, srgbToLab } from "./surfaceColors";

/** Two unit squares side by side: left one red, right one white (byte sRGB colors). */
function twoColorPatch(): THREE.Mesh {
  const positions = [
    0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0,
    1, 0, 0, 3, 0, 0, 3, 1, 0, 1, 0, 0, 3, 1, 0, 1, 1, 0,
  ];
  const colors = new Uint8Array(36);
  for (let vertex = 0; vertex < 12; vertex += 1) {
    colors.set(vertex < 6 ? [230, 120, 130] : [240, 235, 225], vertex * 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Uint8BufferAttribute(colors, 3, true));
  return new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true }));
}

describe("surface color statistics", () => {
  it("converts sRGB to CIELAB", () => {
    const [l, a, b] = srgbToLab(1, 1, 1);
    expect(l).toBeCloseTo(100, 1);
    expect(Math.abs(a)).toBeLessThan(0.5);
    expect(Math.abs(b)).toBeLessThan(0.5);
  });

  it("measures triangle areas and colors", () => {
    const surface = extractSurface(twoColorPatch());
    expect(surface.totalArea).toBeCloseTo(3);
    expect(Array.from(surface.area)).toEqual([0.5, 0.5, 1, 1]);
    expect(surface.rgb?.[0]).toBeCloseTo(230 / 255);
  });

  it("reports area per palette color", () => {
    const surface = extractSurface(twoColorPatch());
    const palette = fitPalette([surface], 2);
    const breakdown = classifySurface(surface, palette)!;
    // Classes are sorted by area: white (2 mm²) first, then pink (1 mm²).
    expect(breakdown.areas[0]).toBeCloseTo(2);
    expect(breakdown.areas[1]).toBeCloseTo(1);
    expect(palette.classes[0].rgb[1]).toBeGreaterThan(palette.classes[1].rgb[1]);
  });

  it("splits pink from other surface with a fixed redness threshold", () => {
    const surface = extractSurface(twoColorPatch());
    // The pink patch has a* ≈ 43, the off-white one a* ≈ 0.
    const palette = rednessPalette([surface], 25);
    const breakdown = classifySurface(surface, palette)!;
    expect(palette.classes.map((item) => item.label)).toEqual(["Pink · a* > 25", "Other"]);
    expect(breakdown.areas[0]).toBeCloseTo(1);
    expect(breakdown.areas[1]).toBeCloseTo(2);
    // Above the pink patch's redness, everything is "Other".
    expect(classifySurface(surface, rednessPalette([surface], 50))!.areas).toEqual([0, 3]);
  });

  it("has no color statistics for uncolored meshes", () => {
    const mesh = twoColorPatch();
    mesh.geometry.deleteAttribute("color");
    (mesh.material as THREE.MeshStandardMaterial).vertexColors = false;
    const surface = extractSurface(mesh);
    expect(surface.lab).toBeNull();
    expect(surface.totalArea).toBeCloseTo(3);
    expect(fitPalette([surface], 4).classes).toEqual([]);
  });
});
