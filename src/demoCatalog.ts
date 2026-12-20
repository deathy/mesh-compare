/** Demo sets listed in the UI. The meshes themselves are generated in demoModels.ts, loaded on demand. */
export type DemoId = "fruit" | "molars" | "knots" | "vase" | "terrain";

export interface DemoInfo {
  id: DemoId;
  title: string;
  summary: string;
  /** Color settings that suit the set, applied when it loads. */
  colorMode?: "clusters" | "redness";
  clusters?: number;
}

export const DEMO_CATALOG: DemoInfo[] = [
  {
    id: "fruit",
    title: "Ripening fruit",
    summary: "Four apples from unripe to ripe, as colored PLY. Try REDNESS.",
    colorMode: "redness",
  },
  {
    id: "vase",
    title: "Format tour",
    summary: "One painted vase as STL, colored PLY and textured OBJ.",
    colorMode: "clusters",
    clusters: 4,
  },
  {
    id: "terrain",
    title: "Rising water",
    summary: "Four terrain tiles as the water level climbs, as colored PLY.",
    colorMode: "clusters",
    clusters: 5,
  },
  {
    id: "knots",
    title: "Resolution ladder",
    summary: "One torus knot at four triangle counts, as STL. Try Wireframe.",
  },
  {
    id: "molars",
    title: "Molar conditions",
    summary: "Healthy, worn, inflamed-gum and stained crowns, as colored PLY.",
    colorMode: "clusters",
    clusters: 5,
  },
];
