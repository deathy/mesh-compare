export type LayoutMode = "auto" | 1 | 2 | 3 | 4;

export function getColumnCount(fileCount: number, layout: LayoutMode): number {
  if (layout !== "auto") return layout;
  if (fileCount <= 1) return 1;
  return Math.min(4, Math.ceil(Math.sqrt(fileCount)));
}
