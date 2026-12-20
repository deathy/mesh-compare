import { describe, expect, it } from "vitest";
import { getColumnCount } from "./layout";

describe("getColumnCount", () => {
  it.each([
    [0, 1],
    [1, 1],
    [2, 2],
    [4, 2],
    [5, 3],
    [8, 3],
    [9, 3],
    [10, 4],
  ])("uses an adaptive grid for %i files", (count, columns) => {
    expect(getColumnCount(count, "auto")).toBe(columns);
  });

  it("respects a manual column choice", () => {
    expect(getColumnCount(8, 2)).toBe(2);
  });
});
