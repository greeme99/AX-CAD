import { describe, expect, it } from "vitest";
import { stockMapArrays } from "./stockMap";

describe("stockMapArrays", () => {
  it("lays the heights over the blank and measures how deep each point was cut", () => {
    // 3 x 2 grid over x 0..10, y 0..5, top at z 20; one point cut to 15
    const m = stockMapArrays(
      [
        [20, 20],
        [20, 15],
        [20, 20],
      ],
      [0, 0, 0, 10, 5, 20],
    );
    expect(Array.from(m.positions.slice(9, 12))).toEqual([5, 5, 15]);
    expect(Array.from(m.depth)).toEqual([0, 0, 0, 5, 0, 0]);
    expect(m.maxDepth).toBe(5);
    expect(m.indices.length).toBe(2 * 1 * 6);
    expect(Array.from(m.indices.slice(0, 6))).toEqual([0, 2, 1, 2, 3, 1]);
  });
  it("draws nothing for an empty grid", () => {
    const m = stockMapArrays([], [0, 0, 0, 1, 1, 1]);
    expect(m.positions.length).toBe(0);
    expect(m.indices.length).toBe(0);
  });
});
