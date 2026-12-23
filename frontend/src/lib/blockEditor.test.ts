import { describe, expect, it } from "vitest";
import { ACTION_TYPES, defaultAction, parseEntities, parsePoints, pointsText } from "./blockEditor";

describe("block editor fields", () => {
  it("offers only the actions that change a block, each starting as a no-op", () => {
    expect(Object.keys(ACTION_TYPES)).toEqual(["Move", "Scale", "Rotate", "Flip", "Stretch"]);
    expect(defaultAction("Scale", "W")).toEqual({ action_type: "Scale", trigger_param: "W", entities: [], base_point: [0, 0], scale_expr: "1" });
    expect(defaultAction("Move", "W").distance_x).toBe("0");
  });
  it("reads entity numbers and points, and refuses what is not", () => {
    expect(parseEntities("1, 3")).toEqual([1, 3]);
    expect(parseEntities("")).toEqual([]);
    expect(parseEntities("1, x")).toBe(null);
    expect(parseEntities("-1")).toBe(null);
    expect(parsePoints("0,0; 10,0;10, 10")).toEqual([[0, 0], [10, 0], [10, 10]]);
    expect(parsePoints("0,0; 1")).toBe(null);
    expect(pointsText([[0, 0], [10, 5]])).toBe("0,0; 10,5");
  });
});
