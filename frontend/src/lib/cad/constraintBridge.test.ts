import { describe, expect, it } from "vitest";
import { applySolved, constraintInput, solvedGeom, solvedOk } from "./constraintBridge";
import type { Geom } from "./geom";

const line: Geom = { type: "LINE", start: [0, 0], end: [100, 0.4] };
const circle: Geom = { type: "CIRCLE", center: [50, 50], radius: 10 };
const ents = [
  { handle: "A", layer: "0", geom: line },
  { handle: "B", layer: "0", geom: circle },
  { handle: "C", layer: "LOCK", geom: { type: "LINE", start: [0, 0], end: [0, 10] } as Geom },
  { handle: "D", layer: "0", geom: { type: "TEXT", insert: [0, 0], height: 2.5, text: "x" } as unknown as Geom },
  { handle: "E", layer: "0" },
];

describe("constraintInput", () => {
  it("sends lines, circles, arcs and points off locked layers, without the type in geom", () => {
    expect(constraintInput(ents, new Set(["LOCK"]))).toEqual([
      { handle: "A", dxf_type: "LINE", geom: { start: [0, 0], end: [100, 0.4] } },
      { handle: "B", dxf_type: "CIRCLE", geom: { center: [50, 50], radius: 10 } },
    ]);
  });
});

describe("solvedGeom", () => {
  it("takes the solved line ends", () => {
    expect(solvedGeom(line, { handle: "A", type: "LINE", start: [0, 0], end: [100, 0] })).toEqual({ type: "LINE", start: [0, 0], end: [100, 0] });
  });
  it("refuses another type or broken numbers", () => {
    expect(solvedGeom(line, { handle: "A", type: "CIRCLE", center: [0, 0], radius: 1 })).toBeNull();
    expect(solvedGeom(circle, { handle: "B", type: "CIRCLE", center: [0, 0], radius: -1 })).toBeNull();
    expect(solvedGeom(line, { handle: "A", type: "LINE", start: [0, Number.NaN], end: [1, 1] })).toBeNull();
  });
});

describe("applySolved", () => {
  it("changes only what was sent and moved", () => {
    const { next, changed } = applySolved(ents, new Set(["A", "B"]), [
      { handle: "A", type: "LINE", start: [0, 0], end: [100, 0] },
      { handle: "B", type: "CIRCLE", center: [50, 50], radius: 10 },
      { handle: "C", type: "LINE", start: [5, 5], end: [6, 6] },
    ]);
    expect(changed).toBe(1);
    expect(next[0].geom).toEqual({ type: "LINE", start: [0, 0], end: [100, 0] });
    expect(next[1]).toBe(ents[1]);
    expect(next[2]).toBe(ents[2]);
  });
});

describe("solvedOk", () => {
  it("applies OK and REDUNDANT, not CONFLICT", () => {
    expect(solvedOk("OK")).toBe(true);
    expect(solvedOk("REDUNDANT")).toBe(true);
    expect(solvedOk("CONFLICT")).toBe(false);
  });
});
